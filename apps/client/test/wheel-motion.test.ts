import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { createVehicleSimState } from '@carstasy/physics';
import type { VehicleSimState } from '@carstasy/physics';
import {
  WHEEL_FRAME_COUNT,
  advanceWheels,
  wheelCircumferenceM,
  wheelFrameFor,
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

describe('frames', () => {
  it('spans the rim’s quarter-turn period', () => {
    // The rim is four-fold symmetric, so a quarter turn is the whole visual cycle.
    expect(wheelFrameFor(0)).toBe(0);
    expect(wheelFrameFor(0.25)).toBe(0);
    expect(wheelFrameFor(1)).toBe(0);
  });

  it('advances through every frame across a quarter turn', () => {
    // Sampled at the middle of each frame's slice rather than on its edge: an edge lands
    // on a float boundary where `step / n * n` can fall a hair short of `step`, and which
    // side of a frame boundary that lands on is neither interesting nor visible.
    const seen = new Set<number>();
    for (let step = 0; step < WHEEL_FRAME_COUNT; step++) {
      seen.add(wheelFrameFor((0.25 * (step + 0.5)) / WHEEL_FRAME_COUNT));
    }
    expect(seen.size).toBe(WHEEL_FRAME_COUNT);
  });

  it('indexes forwards when reversing rather than off the end of the set', () => {
    /*
     * A plain `Math.floor` of a negative remainder indexes backwards and hands Phaser
     * `undefined` for a texture — the wheels vanish the moment the car reverses.
     */
    for (const turns of [-0.01, -0.2, -1.7, -12.3]) {
      const frame = wheelFrameFor(turns);
      expect(Number.isInteger(frame), `${turns}`).toBe(true);
      expect(frame, `${turns}`).toBeGreaterThanOrEqual(0);
      expect(frame, `${turns}`).toBeLessThan(WHEEL_FRAME_COUNT);
    }
  });
});
