/**
 * The determinism gate (P1-T7).
 *
 * **This is the test every subsequent physics change has to satisfy.** The client
 * predicts a tick and the server later re-runs it; if the two disagree by any amount
 * the error compounds into a visible desync, so "close enough" is not a category that
 * exists here. Everything below compares bit-exact state hashes.
 *
 * Two properties matter, and they are different:
 *
 * - **Reproducibility** — the same input stream from the same start always produces
 *   the same end state. This is what makes prediction possible at all.
 * - **Resumability** — replaying from a mid-stream snapshot produces the same tail as
 *   never having stopped. This is what makes *reconciliation* possible: on a server
 *   correction the client rewinds and replays its unacknowledged inputs.
 */

import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT_FRAME } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import type { VehicleEnvironment } from '../src/surface.js';
import {
  cloneVehicleSimState,
  createVehicleSimState,
  hashVehicleSimState,
  toDynamicState,
} from '../src/state.js';
import type { VehicleSimState } from '../src/state.js';
import { stepVehicle, stepVehicleSequence } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
const DT = FIXED_TIMESTEP_SECONDS;
const DRY: VehicleEnvironment = { ...DRY_ASPHALT_ENVIRONMENT };
const ICE: VehicleEnvironment = { surface: 'ice', gripMultiplier: 1, slopeRatio: 0 };

/**
 * Build a long, varied input stream.
 *
 * Generated from the *seeded* RNG rather than `Math.random`, so the stream itself is
 * reproducible — a determinism test driven by a non-reproducible input stream would be
 * testing nothing at all.
 */
function makeInputStream(seed: string, length: number): InputFrame[] {
  const rng = createRng(seed);
  const frames: InputFrame[] = [];
  for (let tick = 0; tick < length; tick++) {
    frames.push({
      ...NEUTRAL_INPUT_FRAME,
      seq: tick,
      tick,
      // Weighted toward actually driving. A stream that stalls the car in the first
      // second leaves the rest of the simulation untouched and tests almost nothing.
      throttle: Math.round((0.4 + rng.nextFloat() * 0.6) * 255) / 255,
      brake: rng.chance(0.1) ? Math.round(rng.nextFloat() * 255) / 255 : 0,
      clutch: rng.chance(0.12) ? Math.round(rng.nextFloat() * 255) / 255 : 0,
      steer: rng.chance(0.3) ? Math.round((rng.nextFloat() * 2 - 1) * 255) / 255 : 0,
      handbrake: rng.chance(0.02),
      shiftUp: rng.chance(0.04),
      shiftDown: rng.chance(0.02),
      toggleReverse: rng.chance(0.004),
      interact: rng.chance(0.05),
      startEngine: rng.chance(0.05),
    });
  }
  return frames;
}

const start = () => createVehicleSimState(model, { gear: 1, clutchEngagement: 0 });

/**
 * A scripted clean run: launch on a feathered clutch, hold throttle, upshift on a
 * fixed cadence. Keeps the car alive and moving, which some assertions need.
 */
function makeCleanRun(length: number): InputFrame[] {
  const frames: InputFrame[] = [];
  for (let tick = 0; tick < length; tick++) {
    const shifting = tick > 90 && tick % 90 < 14;
    frames.push({
      ...NEUTRAL_INPUT_FRAME,
      seq: tick,
      tick,
      throttle: 1,
      clutch: tick < 45 ? Math.max(0, 1 - tick / 45) : shifting ? 1 : 0,
      shiftUp: shifting && tick % 90 === 8,
    });
  }
  return frames;
}

describe('reproducibility', () => {
  it('produces an identical state hash for an identical input stream', () => {
    const inputs = makeInputStream('replay', 3600);
    const a = stepVehicleSequence(start(), inputs, model, DRY, DT);
    const b = stepVehicleSequence(start(), inputs, model, DRY, DT);
    expect(hashVehicleSimState(a)).toBe(hashVehicleSimState(b));
    expect(a).toEqual(b);
  });

  it('produces the same hash across every tick, not just the last one', () => {
    // A divergence that self-corrects by the end is still a divergence.
    const inputs = makeInputStream('per-tick', 600);
    const hashesA: string[] = [];
    const hashesB: string[] = [];

    let a = start();
    for (const input of inputs) {
      a = stepVehicle(a, input, model, DRY, DT).state;
      hashesA.push(hashVehicleSimState(a));
    }
    let b = start();
    for (const input of inputs) {
      b = stepVehicle(b, input, model, DRY, DT).state;
      hashesB.push(hashVehicleSimState(b));
    }
    expect(hashesA).toEqual(hashesB);
  });

  it('diverges for a different input stream', () => {
    // Guards against a hash that is accidentally constant.
    const a = stepVehicleSequence(start(), makeInputStream('one', 600), model, DRY, DT);
    const b = stepVehicleSequence(start(), makeInputStream('two', 600), model, DRY, DT);
    expect(hashVehicleSimState(a)).not.toBe(hashVehicleSimState(b));
  });

  it('diverges for a single changed input frame', () => {
    /*
     * Driven by a scripted clean run rather than the random stream. A stall resets RPM
     * to exactly zero and the rest-snap sets velocity to exactly zero, so a stalled,
     * stopped car is an absorbing state that *erases* small differences — a random
     * stream that kills the engine in the first second genuinely cannot demonstrate
     * divergence, however sensitive the hash is.
     */
    const inputs = makeCleanRun(600);
    const nudged = inputs.map((input, index) =>
      index === 120 ? { ...input, throttle: 0.2 } : input,
    );
    const a = stepVehicleSequence(start(), inputs, model, DRY, DT);
    const b = stepVehicleSequence(start(), nudged, model, DRY, DT);
    expect(a.engineRunning).toBe(true);
    expect(a.velocityMs).toBeGreaterThan(10);
    expect(hashVehicleSimState(a)).not.toBe(hashVehicleSimState(b));
  });

  it('diverges for a different environment', () => {
    const inputs = makeInputStream('env', 600);
    const dry = stepVehicleSequence(start(), inputs, model, DRY, DT);
    const ice = stepVehicleSequence(start(), inputs, model, ICE, DT);
    expect(hashVehicleSimState(dry)).not.toBe(hashVehicleSimState(ice));
  });

  it('is unaffected by how much real time passes between ticks', () => {
    /*
     * The direct check that no wall clock leaks into the sim. Both runs use identical
     * inputs; only elapsed real time differs.
     */
    const inputs = makeInputStream('wall-clock', 300);
    const a = stepVehicleSequence(start(), inputs, model, DRY, DT);

    // Burn some real time deterministically.
    let waste = 0;
    for (let i = 0; i < 3_000_000; i++) waste += i % 7;
    expect(waste).toBeGreaterThan(0);

    const b = stepVehicleSequence(start(), inputs, model, DRY, DT);
    expect(hashVehicleSimState(a)).toBe(hashVehicleSimState(b));
  });
});

describe('resumability', () => {
  it('replays from a mid-stream snapshot to the identical end state', () => {
    // This is exactly what client reconciliation does on a server correction.
    const inputs = makeInputStream('resume', 1200);
    const whole = stepVehicleSequence(start(), inputs, model, DRY, DT);

    const splitAt = 700;
    const partial = stepVehicleSequence(start(), inputs.slice(0, splitAt), model, DRY, DT);
    const snapshot = cloneVehicleSimState(partial);
    const resumed = stepVehicleSequence(snapshot, inputs.slice(splitAt), model, DRY, DT);

    expect(hashVehicleSimState(resumed)).toBe(hashVehicleSimState(whole));
  });

  it('replays identically from many different split points', () => {
    const inputs = makeInputStream('splits', 900);
    const expected = hashVehicleSimState(stepVehicleSequence(start(), inputs, model, DRY, DT));

    for (const splitAt of [1, 37, 150, 449, 800, 899]) {
      const head = stepVehicleSequence(start(), inputs.slice(0, splitAt), model, DRY, DT);
      const tail = stepVehicleSequence(
        cloneVehicleSimState(head),
        inputs.slice(splitAt),
        model,
        DRY,
        DT,
      );
      expect(hashVehicleSimState(tail), `split at ${splitAt}`).toBe(expected);
    }
  });

  it('replays identically when broken into many small chunks', () => {
    const inputs = makeInputStream('chunked', 600);
    const expected = hashVehicleSimState(stepVehicleSequence(start(), inputs, model, DRY, DT));

    let state = start();
    for (let offset = 0; offset < inputs.length; offset += 7) {
      state = stepVehicleSequence(
        cloneVehicleSimState(state),
        inputs.slice(offset, offset + 7),
        model,
        DRY,
        DT,
      );
    }
    expect(hashVehicleSimState(state)).toBe(expected);
  });

  it('leaves the snapshot it replayed from untouched', () => {
    const inputs = makeInputStream('immutable', 300);
    const head = stepVehicleSequence(start(), inputs.slice(0, 150), model, DRY, DT);
    const snapshotHash = hashVehicleSimState(head);
    stepVehicleSequence(head, inputs.slice(150), model, DRY, DT);
    expect(hashVehicleSimState(head)).toBe(snapshotHash);
  });
});

describe('the hash itself', () => {
  it('covers every field of the sim state', () => {
    /*
     * The failure this guards against is mundane and expensive: someone adds a field
     * to `VehicleSimState`, forgets to add it to the hash, and the determinism gate
     * quietly stops watching part of the simulation. Perturbing each field in turn and
     * requiring the hash to move keeps the two in step.
     */
    const base = stepVehicleSequence(start(), makeInputStream('coverage', 120), model, DRY, DT);
    const baseHash = hashVehicleSimState(base);

    const perturb = (state: VehicleSimState, key: keyof VehicleSimState): VehicleSimState => {
      const value = state[key];
      const next = cloneVehicleSimState(state);
      if (typeof value === 'number') {
        (next[key] as number) = value + 1;
      } else if (typeof value === 'boolean') {
        (next[key] as boolean) = !value;
      } else if (typeof value === 'string') {
        (next[key] as string) = `${value}_x`;
      }
      return next;
    };

    const scalarKeys = (Object.keys(base) as (keyof VehicleSimState)[]).filter(
      (key) => typeof base[key] !== 'object',
    );
    expect(scalarKeys.length).toBeGreaterThan(20);

    for (const key of scalarKeys) {
      expect(hashVehicleSimState(perturb(base, key)), `field ${String(key)} is not hashed`).not.toBe(
        baseHash,
      );
    }

    // The nested direction state too.
    for (const key of Object.keys(base.direction) as (keyof typeof base.direction)[]) {
      const next = cloneVehicleSimState(base);
      (next.direction[key] as number) = (base.direction[key] as number) + 1;
      expect(
        hashVehicleSimState(next),
        `direction.${String(key)} is not hashed`,
      ).not.toBe(baseHash);
    }
  });

  it('catches a difference far below anything visible', () => {
    const base = cloneVehicleSimState(
      stepVehicleSequence(start(), makeInputStream('ulp', 120), model, DRY, DT),
    );
    // Set explicitly: scaling a value that happens to be zero by an epsilon is still
    // zero, and the test would pass while proving nothing.
    base.velocityMs = 23.456789;
    const nudged = cloneVehicleSimState(base);
    nudged.velocityMs = base.velocityMs + Number.EPSILON * 16;
    expect(nudged.velocityMs).not.toBe(base.velocityMs);
    expect(nudged.velocityMs - base.velocityMs).toBeLessThan(1e-13);
    expect(hashVehicleSimState(nudged)).not.toBe(hashVehicleSimState(base));
  });

  it('is stable across repeated calls', () => {
    const state = stepVehicleSequence(start(), makeInputStream('stable', 60), model, DRY, DT);
    expect(hashVehicleSimState(state)).toBe(hashVehicleSimState(state));
  });

  it('formats as eight hex characters, so it is loggable', () => {
    const state = stepVehicleSequence(start(), makeInputStream('format', 60), model, DRY, DT);
    expect(hashVehicleSimState(state)).toMatch(/^[0-9a-f]{8}$/);
  });
});

describe('state projection', () => {
  it('drops the sim-private bookkeeping from the broadcast view', () => {
    // A latch and a timer are how this simulation reaches its answer, not part of it.
    const state = stepVehicleSequence(start(), makeInputStream('project', 120), model, DRY, DT);
    const dynamic = toDynamicState(state) as unknown as Record<string, unknown>;
    for (const privateKey of [
      'revLimiterLatched',
      'previousAccelerationMs2',
      'clutchOpenSeconds',
      'shiftClutchOpenSeconds',
      'shiftFromGear',
      'shiftUsedClutch',
      'perfectShiftRewardTorqueNm',
      'shiftTorqueDeficitNms',
      'direction',
      'tick',
    ]) {
      expect(dynamic[privateKey], privateKey).toBeUndefined();
    }
  });

  it('carries every field the network and the HUD need', () => {
    const state = stepVehicleSequence(start(), makeInputStream('carry', 120), model, DRY, DT);
    const dynamic = toDynamicState(state);
    expect(dynamic.positionM).toBe(state.positionM);
    expect(dynamic.engineRpm).toBe(state.engineRpm);
    expect(dynamic.gear).toBe(state.gear);
    expect(dynamic.slipRatio).toBe(state.slipRatio);
    expect(dynamic.facing).toBe(state.facing);
    expect(dynamic.motionState).toBe(state.motionState);
  });
});

describe('cloneVehicleSimState', () => {
  it('deep-copies the nested direction state', () => {
    const state = start();
    const copy = cloneVehicleSimState(state);
    copy.direction.spinTurns = 0.5;
    expect(state.direction.spinTurns).toBe(0);
  });
});
