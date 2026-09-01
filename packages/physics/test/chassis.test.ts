import { describe, expect, it } from 'vitest';
import { DriveType } from '@carstasy/shared-types';
import {
  FIXED_TIMESTEP_SECONDS,
  GRAVITY_MS2,
  VEHICLE_SEDAN_001,
  getSurfaceProperties,
} from '@carstasy/game-data';
import {
  FRONT_BRAKE_BIAS,
  applyBrakeToWheel,
  computeBrakeTorques,
  computeDragForceN,
  computeGradeForceN,
  computeRollingResistanceN,
} from '../src/chassis.js';

const model = VEHICLE_SEDAN_001;
const { chassis, tyres } = model;
const DT = FIXED_TIMESTEP_SECONDS;

describe('computeDragForceN', () => {
  it('opposes motion in both directions', () => {
    expect(computeDragForceN(chassis, 30)).toBeLessThan(0);
    expect(computeDragForceN(chassis, -30)).toBeGreaterThan(0);
  });

  it('is symmetric, so reverse is not aerodynamically favoured', () => {
    expect(computeDragForceN(chassis, -30)).toBeCloseTo(-computeDragForceN(chassis, 30), 9);
  });

  it('grows with the square of speed', () => {
    const at20 = Math.abs(computeDragForceN(chassis, 20));
    const at40 = Math.abs(computeDragForceN(chassis, 40));
    expect(at40 / at20).toBeCloseTo(4, 6);
  });

  it('is zero at rest, and positive zero at that', () => {
    // -0 compares unequal to 0 under Object.is and leaks into state comparisons.
    expect(computeDragForceN(chassis, 0)).toBe(0);
    expect(Object.is(computeDragForceN(chassis, 0), -0)).toBe(false);
  });

  it('is the dominant resistance at speed', () => {
    // Around 224 km/h the car is drag limited, which is what caps its top speed.
    const drag = Math.abs(computeDragForceN(chassis, 62));
    const rolling = Math.abs(computeRollingResistanceN(chassis, tyres, 62, 1, DT));
    expect(drag).toBeGreaterThan(rolling * 3);
  });
});

describe('computeRollingResistanceN', () => {
  it('opposes motion in both directions', () => {
    expect(computeRollingResistanceN(chassis, tyres, 10, 1, DT)).toBeLessThan(0);
    expect(computeRollingResistanceN(chassis, tyres, -10, 1, DT)).toBeGreaterThan(0);
  });

  it('vanishes at a standstill instead of jittering a parked car', () => {
    // A constant resistance would shove a stationary car back and forth forever.
    expect(computeRollingResistanceN(chassis, tyres, 0, 1, DT)).toBe(0);
  });

  it('never applies more than it takes to stop the car', () => {
    // At a crawl the full force would reverse the car inside one tick, so it is capped
    // at exactly the stopping force — which still brings the car to rest, unlike the
    // dead band this replaced.
    const crawlMs = 0.001;
    const forceN = computeRollingResistanceN(chassis, tyres, crawlMs, 1, DT);
    expect(forceN).toBeLessThan(0);
    expect(forceN).toBeCloseTo(-(crawlMs * chassis.massKg) / DT, 9);
    expect(crawlMs + (forceN / chassis.massKg) * DT).toBeCloseTo(0, 12);
  });

  it('scales with the surface', () => {
    const road = Math.abs(computeRollingResistanceN(chassis, tyres, 10, 1, DT));
    const mud = Math.abs(
      computeRollingResistanceN(
        chassis,
        tyres,
        10,
        getSurfaceProperties('mud').rollingResistanceMultiplier,
        DT,
      ),
    );
    expect(mud).toBeGreaterThan(road * 2);
  });

  it('is independent of speed once moving', () => {
    expect(computeRollingResistanceN(chassis, tyres, 5, 1, DT)).toBeCloseTo(
      computeRollingResistanceN(chassis, tyres, 50, 1, DT),
      9,
    );
  });
});

describe('computeGradeForceN', () => {
  it('retards the car uphill and pulls it downhill', () => {
    expect(computeGradeForceN(chassis, 0.1)).toBeLessThan(0);
    expect(computeGradeForceN(chassis, -0.1)).toBeGreaterThan(0);
  });

  it('is zero on the flat, and positive zero at that', () => {
    expect(computeGradeForceN(chassis, 0)).toBe(0);
    expect(Object.is(computeGradeForceN(chassis, 0), -0)).toBe(false);
  });

  it('matches m*g*slope, with no trigonometry involved', () => {
    // Using rise-over-run rather than an angle keeps the result bit-identical
    // across JavaScript engines, which Math.sin is not guaranteed to be.
    expect(computeGradeForceN(chassis, 0.08)).toBeCloseTo(
      -chassis.massKg * GRAVITY_MS2 * 0.08,
      6,
    );
  });
});

describe('computeBrakeTorques', () => {
  const nonDrivenLoadN = 5000;
  const mu = tyres.peakFrictionCoefficient;

  it('produces nothing with the pedal up', () => {
    const result = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 0, false, nonDrivenLoadN, mu);
    expect(result.drivenAxleTorqueNm).toBe(0);
    expect(result.nonDrivenAxleForceN).toBe(0);
  });

  it('scales with the pedal', () => {
    const half = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 0.5, false, nonDrivenLoadN, mu);
    const full = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 1, false, nonDrivenLoadN, mu);
    expect(half.drivenAxleTorqueNm).toBeCloseTo(full.drivenAxleTorqueNm / 2, 6);
  });

  it('sends most of the torque to the front axle', () => {
    const fwd = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 1, false, nonDrivenLoadN, mu);
    expect(fwd.drivenAxleTorqueNm).toBeCloseTo(chassis.maxBrakeTorqueNm * FRONT_BRAKE_BIAS, 6);

    // On a rear-driven car the driven axle is the rear, so it gets the smaller share.
    const rwd = computeBrakeTorques(chassis, tyres, DriveType.Rwd, 1, false, nonDrivenLoadN, mu);
    expect(rwd.drivenAxleTorqueNm).toBeCloseTo(
      chassis.maxBrakeTorqueNm * (1 - FRONT_BRAKE_BIAS),
      6,
    );
  });

  it('puts the handbrake on the rear axle', () => {
    // Which is the *non*-driven axle on this front-driven car.
    const fwd = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 0, true, nonDrivenLoadN, mu);
    expect(fwd.drivenAxleTorqueNm).toBe(0);
    expect(fwd.nonDrivenAxleForceN).toBeGreaterThan(0);

    // And the driven axle on a rear-driven one, where it can break traction.
    const rwd = computeBrakeTorques(chassis, tyres, DriveType.Rwd, 0, true, nonDrivenLoadN, mu);
    expect(rwd.drivenAxleTorqueNm).toBeCloseTo(chassis.handbrakeTorqueNm, 6);
  });

  it('clamps the non-driven axle to the grip it actually has', () => {
    // Past its grip the axle is simply locked and sliding; more torque changes nothing.
    const plenty = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 1, true, 20000, mu);
    const barely = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 1, true, 200, mu);
    expect(barely.nonDrivenAxleForceN).toBeLessThan(plenty.nonDrivenAxleForceN);
    expect(barely.nonDrivenAxleForceN).toBeCloseTo(mu * 200, 6);
  });

  it('gives all-wheel drive every brake on the driven axle', () => {
    const awd = computeBrakeTorques(chassis, tyres, DriveType.Awd, 1, false, nonDrivenLoadN, mu);
    expect(awd.drivenAxleTorqueNm).toBeCloseTo(chassis.maxBrakeTorqueNm, 6);
    expect(awd.nonDrivenAxleForceN).toBe(0);
  });

  it('clamps an out-of-range pedal', () => {
    const over = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 5, false, nonDrivenLoadN, mu);
    const full = computeBrakeTorques(chassis, tyres, DriveType.Fwd, 1, false, nonDrivenLoadN, mu);
    expect(over.drivenAxleTorqueNm).toBe(full.drivenAxleTorqueNm);
  });
});

describe('applyBrakeToWheel', () => {
  const inertia = tyres.inertiaKgM2;

  it('opposes rotation in both directions', () => {
    expect(applyBrakeToWheel(50, 500, inertia, DT)).toBeLessThan(0);
    expect(applyBrakeToWheel(-50, 500, inertia, DT)).toBeGreaterThan(0);
  });

  it('never drives a wheel backwards', () => {
    /*
     * A brake stops a wheel; it does not reverse it. Integrating the torque blindly
     * spins the wheels backwards for a tick at the moment the car stops, which shows
     * up as a spike of slip and a stab of skid audio exactly then.
     */
    const omega = 0.4;
    const torque = applyBrakeToWheel(omega, 100_000, inertia, DT);
    const next = omega + (torque / inertia) * DT;
    expect(next).toBeGreaterThanOrEqual(-1e-9);
    expect(next).toBeCloseTo(0, 9);
  });

  it('passes the full torque through when the wheel is spinning fast', () => {
    expect(applyBrakeToWheel(200, 800, inertia, DT)).toBeCloseTo(-800, 6);
  });

  it('does nothing to a stopped wheel', () => {
    expect(applyBrakeToWheel(0, 5000, inertia, DT)).toBe(0);
  });

  it('does nothing without brake torque', () => {
    expect(applyBrakeToWheel(100, 0, inertia, DT)).toBe(0);
  });
});
