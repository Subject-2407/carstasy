import { describe, expect, it } from 'vitest';
import { DriveType } from '@carstasy/shared-types';
import { GRAVITY_MS2, VEHICLE_SEDAN_001, getSurfaceProperties } from '@carstasy/game-data';
import {
  MAX_SLIP_RATIO,
  SLIP_REFERENCE_SPEED_MS,
  computeAxleLoads,
  computeLongitudinalForce,
  computeSlipRatio,
  normalisedTyreForce,
  wheelSideInertia,
} from '../src/tyre.js';

const model = VEHICLE_SEDAN_001;
const tyres = model.tyres;
const asphalt = getSurfaceProperties('asphalt');

const force = (slipRatio: number, overrides: Record<string, number> = {}) =>
  computeLongitudinalForce({
    slipRatio,
    normalLoadN: 9000,
    peakFrictionCoefficient: tyres.peakFrictionCoefficient,
    peakSlipRatio: tyres.peakSlipRatio,
    postPeakFalloffSharpness: tyres.postPeakFalloffSharpness,
    slidingGripRatio: asphalt.slidingGripRatio,
    ...overrides,
  });

describe('computeSlipRatio', () => {
  it('is zero when the wheels match the road', () => {
    expect(computeSlipRatio(20, 20)).toBe(0);
  });

  it('is positive under wheelspin and negative under lockup', () => {
    expect(computeSlipRatio(22, 20)).toBeGreaterThan(0);
    expect(computeSlipRatio(18, 20)).toBeLessThan(0);
  });

  it('stays finite from a standstill, which is when a launch happens', () => {
    // The textbook definition divides by road speed and blows up at exactly the
    // moment the player is trying to pull away.
    const slip = computeSlipRatio(4, 0);
    expect(Number.isFinite(slip)).toBe(true);
    expect(slip).toBeCloseTo(4 / SLIP_REFERENCE_SPEED_MS, 6);
  });

  it('uses road speed once the car is moving properly', () => {
    expect(computeSlipRatio(33, 30)).toBeCloseTo(3 / 30, 6);
  });

  it('clamps rather than producing an unbounded value', () => {
    expect(computeSlipRatio(1000, 0)).toBe(MAX_SLIP_RATIO);
    expect(computeSlipRatio(-1000, 0)).toBe(-MAX_SLIP_RATIO);
  });

  it('is symmetric for a car travelling backwards', () => {
    expect(computeSlipRatio(-22, -20)).toBeCloseTo(-computeSlipRatio(22, 20), 9);
  });
});

describe('normalisedTyreForce', () => {
  it('is zero at zero slip and exactly 1 at the peak', () => {
    expect(normalisedTyreForce(0, 0.5, 0.75)).toBe(0);
    expect(normalisedTyreForce(1, 0.5, 0.75)).toBe(1);
    expect(normalisedTyreForce(-1, 0.5, 0.75)).toBe(-1);
  });

  it('rises steeply from zero, because a tyre resists small slip stiffly', () => {
    // Half the peak slip should give well over half the peak force.
    expect(normalisedTyreForce(0.5, 0.5, 0.75)).toBeGreaterThan(0.7);
  });

  it('rises monotonically up to the peak', () => {
    let previous = -1;
    for (let s = 0; s <= 1.0001; s += 0.01) {
      const value = normalisedTyreForce(s, 0.5, 0.75);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('falls away past the peak, so a slide costs something', () => {
    const atPeak = normalisedTyreForce(1, 0.5, 0.75);
    const justPast = normalisedTyreForce(1.5, 0.5, 0.75);
    const wellPast = normalisedTyreForce(3, 0.5, 0.75);
    expect(justPast).toBeLessThan(atPeak);
    expect(wellPast).toBeLessThan(justPast);
  });

  it('settles at the surface sliding fraction rather than falling to zero', () => {
    // A full slide still transmits force; a car sliding on asphalt is not on ice.
    expect(normalisedTyreForce(10, 0.5, 0.75)).toBeCloseTo(0.75, 6);
    expect(normalisedTyreForce(10, 0.5, 0.4)).toBeCloseTo(0.4, 6);
  });

  it('falls away faster with a sharper falloff', () => {
    const gentle = normalisedTyreForce(1.5, 0.2, 0.75);
    const sharp = normalisedTyreForce(1.5, 1.5, 0.75);
    expect(sharp).toBeLessThan(gentle);
  });

  it('is odd-symmetric, so braking and driving behave alike', () => {
    for (const s of [0.3, 0.9, 1.4, 4]) {
      expect(normalisedTyreForce(-s, 0.5, 0.7)).toBeCloseTo(-normalisedTyreForce(s, 0.5, 0.7), 12);
    }
  });
});

describe('computeLongitudinalForce', () => {
  it('peaks at the tyre peak slip ratio', () => {
    const atPeak = force(tyres.peakSlipRatio);
    expect(atPeak).toBeCloseTo(tyres.peakFrictionCoefficient * 9000, 6);
    expect(force(tyres.peakSlipRatio * 0.5)).toBeLessThan(atPeak);
    expect(force(tyres.peakSlipRatio * 2)).toBeLessThan(atPeak);
  });

  it('scales with load', () => {
    expect(force(tyres.peakSlipRatio, { normalLoadN: 4500 })).toBeCloseTo(
      force(tyres.peakSlipRatio) / 2,
      6,
    );
  });

  it('produces nothing from an unloaded wheel', () => {
    expect(force(tyres.peakSlipRatio, { normalLoadN: 0 })).toBe(0);
    expect(force(tyres.peakSlipRatio, { normalLoadN: -100 })).toBe(0);
  });

  it('drops with surface grip', () => {
    const dry = force(tyres.peakSlipRatio, {
      peakFrictionCoefficient: tyres.peakFrictionCoefficient * getSurfaceProperties('asphalt').gripMultiplier,
    });
    const icy = force(tyres.peakSlipRatio, {
      peakFrictionCoefficient: tyres.peakFrictionCoefficient * getSurfaceProperties('ice').gripMultiplier,
    });
    expect(icy).toBeLessThan(dry * 0.2);
  });

  it('never exceeds the friction circle', () => {
    for (let slip = -MAX_SLIP_RATIO; slip <= MAX_SLIP_RATIO; slip += 0.05) {
      expect(Math.abs(force(slip))).toBeLessThanOrEqual(
        tyres.peakFrictionCoefficient * 9000 + 1e-9,
      );
    }
  });

  it('guards against a degenerate peak slip ratio', () => {
    expect(force(0.1, { peakSlipRatio: 0 })).toBe(0);
  });
});

describe('computeAxleLoads', () => {
  const weightN = model.chassis.massKg * GRAVITY_MS2;

  it('splits static weight by the declared fraction at rest', () => {
    const loads = computeAxleLoads(model.chassis, DriveType.Fwd, 0, 0);
    expect(loads.drivenN).toBeCloseTo(weightN * model.chassis.drivenAxleWeightFraction, 6);
    expect(loads.drivenN + loads.nonDrivenN).toBeCloseTo(weightN, 6);
  });

  it('unloads a front-driven axle under acceleration', () => {
    // This is why a front-wheel-drive car is traction limited off the line.
    const resting = computeAxleLoads(model.chassis, DriveType.Fwd, 0, 0);
    const launching = computeAxleLoads(model.chassis, DriveType.Fwd, 6, 0);
    expect(launching.drivenN).toBeLessThan(resting.drivenN);
  });

  it('loads a rear-driven axle under acceleration', () => {
    // The single biggest difference in how the two drive types launch.
    const resting = computeAxleLoads(model.chassis, DriveType.Rwd, 0, 0);
    const launching = computeAxleLoads(model.chassis, DriveType.Rwd, 6, 0);
    expect(launching.drivenN).toBeGreaterThan(resting.drivenN);
  });

  it('loads a front-driven axle under braking', () => {
    const braking = computeAxleLoads(model.chassis, DriveType.Fwd, -8, 20);
    const resting = computeAxleLoads(model.chassis, DriveType.Fwd, 0, 20);
    expect(braking.drivenN).toBeGreaterThan(resting.drivenN);
  });

  it('gives all-wheel drive the whole vehicle weight', () => {
    const loads = computeAxleLoads(model.chassis, DriveType.Awd, 6, 0);
    expect(loads.drivenN).toBeCloseTo(weightN, 6);
    expect(loads.nonDrivenN).toBe(0);
  });

  it('conserves total load under any acceleration', () => {
    for (const a of [-12, -5, 0, 5, 12]) {
      const loads = computeAxleLoads(model.chassis, DriveType.Fwd, a, 30);
      expect(loads.drivenN + loads.nonDrivenN).toBeCloseTo(weightN, 4);
    }
  });

  it('never reports a negative load', () => {
    // An axle can lift off the road; it cannot pull down on it.
    for (const a of [-100, 100]) {
      const loads = computeAxleLoads(model.chassis, DriveType.Rwd, a, 0);
      expect(loads.drivenN).toBeGreaterThanOrEqual(0);
      expect(loads.nonDrivenN).toBeGreaterThanOrEqual(0);
    }
  });

  it('adds downforce for a vehicle that generates it, and trims it in dirty air', () => {
    const winged = { ...model.chassis, liftCoefficient: 1.2 };
    const parked = computeAxleLoads(winged, DriveType.Rwd, 0, 0);
    const flatOut = computeAxleLoads(winged, DriveType.Rwd, 0, 60);
    const inDraft = computeAxleLoads(winged, DriveType.Rwd, 0, 60, 'front', 0.4);
    expect(flatOut.drivenN).toBeGreaterThan(parked.drivenN);
    expect(flatOut.aeroLoadN).toBeGreaterThan(0);
    expect(inDraft.aeroLoadN).toBeLessThan(flatOut.aeroLoadN);
    expect(inDraft.aeroLoadN).toBeGreaterThan(0);
  });

  it('adds no downforce for a road car', () => {
    expect(model.chassis.liftCoefficient).toBe(0);
    const parked = computeAxleLoads(model.chassis, DriveType.Fwd, 0, 0);
    const flatOut = computeAxleLoads(model.chassis, DriveType.Fwd, 0, 60);
    expect(flatOut.drivenN).toBeCloseTo(parked.drivenN, 6);
  });

  it('tracks real front and rear weight transfer even on AWD cars', () => {
    const parked = computeAxleLoads(model.chassis, DriveType.Awd, 0, 0, 'front');
    const accelerating = computeAxleLoads(model.chassis, DriveType.Awd, 6, 0, 'front');
    const braking = computeAxleLoads(model.chassis, DriveType.Awd, -6, 0, 'front');

    expect(parked.drivenN).toBeCloseTo(weightN, 4);
    expect(parked.frontN + parked.rearN).toBeCloseTo(weightN, 4);
    expect(accelerating.frontN).toBeLessThan(parked.frontN);
    expect(accelerating.rearN).toBeGreaterThan(parked.rearN);
    expect(braking.frontN).toBeGreaterThan(parked.frontN);
    expect(braking.rearN).toBeLessThan(parked.rearN);
  });
});

describe('wheelSideInertia', () => {
  it('adds the driveline to the wheels', () => {
    expect(wheelSideInertia(tyres, 1.2)).toBeCloseTo(tyres.inertiaKgM2 + 1.2, 9);
  });
});
