import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { Facing } from '@carstasy/shared-types';
import { createVehicleSimState } from '@carstasy/physics';
import type { VehicleSimState } from '@carstasy/physics';
import {
  advanceWheels,
  wheelAngleRadians,
  wheelCircumferenceM,
} from '../src/world/wheel-motion.js';

const model = VEHICLE_SEDAN_001;
const dt = FIXED_TIMESTEP_SECONDS;
const rest = { frontTurns: 0, rearTurns: 0, frontSkidding: false, rearSkidding: false };

/** A car doing `velocityMs` with its wheels rolling exactly at road speed. */
function rolling(velocityMs: number, overrides: Partial<VehicleSimState> = {}): VehicleSimState {
  return createVehicleSimState(model, {
    velocityMs,
    wheelAngularVelocity: velocityMs / model.tyres.radiusM,
    ...overrides,
  });
}

/**
 * The same car, pointing left and driving forwards.
 *
 * Forwards for a left-facing car is *negative* along world x, which is the whole point:
 * `velocityMs` carries the direction of travel and `wheelAngularVelocity` carries the
 * direction relative to the car, and the two disagree by a sign the moment the car turns
 * round.
 */
function rollingLeft(
  forwardMs: number,
  overrides: Partial<VehicleSimState> = {},
): VehicleSimState {
  return createVehicleSimState(model, {
    velocityMs: -forwardMs,
    facing: Facing.Left,
    wheelAngularVelocity: forwardMs / model.tyres.radiusM,
    ...overrides,
  });
}

describe('wheel rotation follows the road', () => {
  it('turns once per circumference travelled', () => {
    /*
     * The property that stops the wheels looking like they are sliding: a wheel that
     * does not turn exactly once per circumference reads as skating, and it reads that
     * way at every speed rather than only at the extremes.
     */
    const speed = 10;
    const seconds = 3;
    let angles = rest;
    for (let tick = 0; tick < seconds / dt; tick++) {
      angles = advanceWheels(angles, rolling(speed), model, false, dt);
    }

    const expected = (speed * seconds) / wheelCircumferenceM(model);
    expect(angles.frontTurns).toBeCloseTo(expected, 6);
    expect(angles.rearTurns).toBeCloseTo(expected, 6);
  });

  it('rolls backwards when the car reverses', () => {
    const angles = advanceWheels(rest, rolling(-5), model, false, dt);
    expect(angles.frontTurns).toBeLessThan(0);
    expect(angles.rearTurns).toBeLessThan(0);
  });

  it('does not turn at all when the car is stopped', () => {
    const angles = advanceWheels(rest, rolling(0), model, false, dt);
    expect(angles.frontTurns).toBe(0);
    expect(angles.rearTurns).toBe(0);
  });
});

describe('both axles agree about which way is forwards', () => {
  it('turns both axles the same way when the car faces left', () => {
    /*
     * The bug this exists for: the driven axle is published by the sim in the car's own
     * frame, the free one was being read out of world-signed `velocityMs`, and the
     * renderer then negated both for a mirrored car. The front pair came out right and
     * the rear pair spun backwards — a car driving away down the street with its rear
     * wheels rolling towards you.
     */
    const angles = advanceWheels(rest, rollingLeft(10), model, false, dt);
    expect(angles.frontTurns).toBeGreaterThan(0);
    expect(angles.rearTurns).toBeGreaterThan(0);
    expect(angles.rearTurns).toBeCloseTo(angles.frontTurns, 9);
  });

  it('turns both axles backwards when a left-facing car reverses', () => {
    // Reversing while facing left means travelling *right*: velocityMs is positive and
    // both axles must still count backwards.
    const angles = advanceWheels(rest, rollingLeft(-4), model, false, dt);
    expect(angles.frontTurns).toBeLessThan(0);
    expect(angles.rearTurns).toBeLessThan(0);
  });

  it('mirrors a right-facing car exactly', () => {
    // Same road speed, opposite facing: the turn counts must be identical, because the
    // facing is applied once by the renderer and never in here.
    const right = advanceWheels(rest, rolling(9), model, false, dt);
    const left = advanceWheels(rest, rollingLeft(9), model, false, dt);
    expect(left.frontTurns).toBeCloseTo(right.frontTurns, 9);
    expect(left.rearTurns).toBeCloseTo(right.rearTurns, 9);
  });
});

describe('the driven axle shows what the tyres are doing', () => {
  it('outruns the road under wheelspin', () => {
    /*
     * The sedan is front-wheel drive, so the front axle carries the sim's own wheel
     * speed and the rear rolls at road speed. Spinning up the driven pair is the whole
     * reason the two are derived separately rather than from one number.
     */
    expect(model.driveType).toBe('fwd');
    const spinning = rolling(5, { wheelAngularVelocity: (5 / model.tyres.radiusM) * 3 });
    const angles = advanceWheels(rest, spinning, model, false, dt);

    expect(angles.frontTurns).toBeGreaterThan(angles.rearTurns);
  });

  it('falls behind the road under lockup', () => {
    const locked = rolling(5, { wheelAngularVelocity: 0 });
    const angles = advanceWheels(rest, locked, model, false, dt);

    expect(angles.frontTurns).toBe(0);
    expect(angles.rearTurns).toBeGreaterThan(0);
  });

  it('marks the road once the driven tyres are properly sliding', () => {
    const sliding = rolling(12, { slipRatio: 0.6 });
    const angles = advanceWheels(rest, sliding, model, false, dt);
    expect(angles.frontSkidding).toBe(true);
  });

  it('does not call a slow shuffle a skid', () => {
    // Slip is meaningless at a crawl: dividing by a near-zero road speed makes every
    // manoeuvre in a car park look like a drift.
    const crawling = rolling(0.4, { slipRatio: 0.9 });
    const angles = advanceWheels(rest, crawling, model, false, dt);
    expect(angles.frontSkidding).toBe(false);
    expect(angles.rearSkidding).toBe(false);
  });
});

describe('the handbrake locks the rear only', () => {
  it('stops the rear turning while the front keeps rolling', () => {
    /*
     * The cue a single lumped wheel speed cannot give, and the reason the split exists
     * at all. `chassis.ts` already applies handbrake torque to the rear axle alone; this
     * is the same split in the picture, so what is seen matches what is simulated.
     */
    const angles = advanceWheels(rest, rolling(8), model, true, dt);
    expect(angles.frontTurns).toBeGreaterThan(0);
    expect(angles.rearTurns).toBe(0);
    expect(angles.rearSkidding).toBe(true);
  });

  it('leaves a parked car alone', () => {
    // Pulling the handbrake on a stationary car should not start it laying rubber.
    const angles = advanceWheels(rest, rolling(0), model, true, dt);
    expect(angles.rearSkidding).toBe(false);
  });
});

describe('angles', () => {
  it('turns a full revolution into a full circle', () => {
    expect(wheelAngleRadians(0)).toBe(0);
    expect(wheelAngleRadians(0.25)).toBeCloseTo(Math.PI / 2, 10);
    expect(wheelAngleRadians(0.5)).toBeCloseTo(Math.PI, 10);
  });

  it('bounds the angle however far the car has driven', () => {
    /*
     * Turn counts grow without limit — a car crossing an area racks up thousands —
     * and handing a renderer an ever-larger float costs it precision in exactly the
     * place a wheel angle is most visible. Wrapping is what keeps the last revolution
     * as accurate as the first.
     */
    for (const turns of [0, 1, 17.25, 4821.5, 1e6 + 0.75]) {
      const angle = wheelAngleRadians(turns);
      expect(angle, `${turns}`).toBeGreaterThanOrEqual(0);
      expect(angle, `${turns}`).toBeLessThan(Math.PI * 2);
    }
    // Same fractional turn, same angle, a million revolutions apart.
    expect(wheelAngleRadians(1e6 + 0.75)).toBeCloseTo(wheelAngleRadians(0.75), 9);
  });

  it('turns backwards when reversing rather than jumping a revolution', () => {
    /*
     * A plain remainder of a negative turn count is negative, and the old frame-index
     * version of this bug handed Phaser `undefined` for a texture — the wheels simply
     * vanished the moment the car reversed. Rotation cannot vanish, but it can jump a
     * whole turn at the zero crossing, which reads as the wheel snapping.
     */
    for (const turns of [-0.01, -0.2, -1.7, -12.3]) {
      const angle = wheelAngleRadians(turns);
      expect(angle, `${turns}`).toBeGreaterThanOrEqual(0);
      expect(angle, `${turns}`).toBeLessThan(Math.PI * 2);
    }
    // Just either side of zero stays continuous: no full-turn discontinuity.
    const before = wheelAngleRadians(-0.001);
    const after = wheelAngleRadians(0.001);
    expect(Math.PI * 2 - before).toBeCloseTo(after, 9);
  });
});
