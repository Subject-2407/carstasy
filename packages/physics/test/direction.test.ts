import { describe, expect, it } from 'vitest';
import { Facing, NEUTRAL_GEAR, REVERSE_GEAR, VehicleMotionState } from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS } from '@carstasy/game-data';
import {
  DRIFT_MIN_SPEED_MS,
  TURNAROUND_INTENT_SECONDS,
  TURNAROUND_MAX_SPEED_MS,
  TURNAROUND_SECONDS,
  createDirectionState,
  forwardSpeedMs,
  isTravellingBackwards,
  resolveMotionState,
  updateDirection,
} from '../src/direction.js';
import type { DirectionState, DirectionUpdateInput } from '../src/direction.js';

const DT = FIXED_TIMESTEP_SECONDS;

const step = (state: DirectionState, overrides: Partial<DirectionUpdateInput> = {}) =>
  updateDirection(state, {
    steer: 0,
    velocityMs: 0,
    gear: NEUTRAL_GEAR,
    slipRatio: 0,
    spinImpulseTurns: 0,
    deltaSeconds: DT,
    ...overrides,
  });

/** Hold an input for a duration and return the final state. */
function hold(state: DirectionState, overrides: Partial<DirectionUpdateInput>, seconds: number) {
  let current = state;
  let flips = 0;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const result = step(current, overrides);
    if (result.facingFlipped) flips++;
    current = result.state;
  }
  return { state: current, flips };
}

describe('createDirectionState', () => {
  it('defaults to facing right but accepts either', () => {
    expect(createDirectionState().facing).toBe(Facing.Right);
    expect(createDirectionState(Facing.Left).facing).toBe(Facing.Left);
  });
});

describe('turnaround', () => {
  it('flips facing after steering against it while nearly stopped', () => {
    const start = createDirectionState(Facing.Right);
    const { state, flips } = hold(start, { steer: -1 }, TURNAROUND_INTENT_SECONDS + TURNAROUND_SECONDS + 0.1);
    expect(state.facing).toBe(Facing.Left);
    expect(flips).toBe(1);
  });

  it('flips back again', () => {
    let state = hold(createDirectionState(Facing.Right), { steer: -1 }, 1).state;
    expect(state.facing).toBe(Facing.Left);
    state = hold(state, { steer: 1 }, 1).state;
    expect(state.facing).toBe(Facing.Right);
  });

  it('needs steering held, so a flick while parking does not spin the car round', () => {
    // The intent timer is the difference between a three-point turn and an accident.
    const { state } = hold(createDirectionState(Facing.Right), { steer: -1 }, TURNAROUND_INTENT_SECONDS * 0.5);
    expect(state.turnaroundRemainingSeconds).toBe(0);
    expect(state.facing).toBe(Facing.Right);
  });

  it('resets the intent timer when steering is released', () => {
    let state = hold(createDirectionState(), { steer: -1 }, TURNAROUND_INTENT_SECONDS * 0.8).state;
    expect(state.counterSteerSeconds).toBeGreaterThan(0);
    state = step(state, { steer: 0 }).state;
    expect(state.counterSteerSeconds).toBe(0);
  });

  it('ignores steering that is with the current facing', () => {
    const { state } = hold(createDirectionState(Facing.Right), { steer: 1 }, 1);
    expect(state.facing).toBe(Facing.Right);
  });

  it('ignores a light steering input', () => {
    const { state } = hold(createDirectionState(Facing.Right), { steer: -0.2 }, 1);
    expect(state.facing).toBe(Facing.Right);
  });

  it('will not start above the speed limit', () => {
    // Pivoting a car doing 30 m/s is not a turnaround, it is a crash.
    const { state } = hold(
      createDirectionState(Facing.Right),
      { steer: -1, velocityMs: TURNAROUND_MAX_SPEED_MS + 5 },
      1,
    );
    expect(state.facing).toBe(Facing.Right);
  });

  it('reports itself as in progress, so drive can be cut', () => {
    let state = createDirectionState(Facing.Right);
    let sawTurning = false;
    for (let i = 0; i < Math.round(1 / DT); i++) {
      const result = step(state, { steer: -1 });
      if (result.turningAround) sawTurning = true;
      state = result.state;
    }
    expect(sawTurning).toBe(true);
  });

  it('completes even if steering is released mid-turn', () => {
    // Once committed, the animation has to finish somewhere.
    let state = hold(createDirectionState(Facing.Right), { steer: -1 }, TURNAROUND_INTENT_SECONDS + 0.02).state;
    expect(state.turnaroundRemainingSeconds).toBeGreaterThan(0);
    state = hold(state, { steer: 0 }, TURNAROUND_SECONDS + 0.05).state;
    expect(state.facing).toBe(Facing.Left);
  });

  it('flips exactly once per turnaround', () => {
    const { flips } = hold(createDirectionState(Facing.Right), { steer: -1 }, TURNAROUND_SECONDS + 0.3);
    expect(flips).toBe(1);
  });
});

describe('spin', () => {
  it('flips facing when a collision spins the car more than half a turn', () => {
    // Deterministic: the outcome follows from the impulse, not a coin flip.
    let state = createDirectionState(Facing.Right);
    state = step(state, { spinImpulseTurns: 0.8 }).state;
    expect(state.spinTurns).toBeGreaterThan(0);
    const { state: settled } = hold(state, {}, 2);
    expect(settled.facing).toBe(Facing.Left);
    expect(settled.spinTurns).toBe(0);
  });

  it('leaves facing alone after a small spin', () => {
    let state = createDirectionState(Facing.Right);
    state = step(state, { spinImpulseTurns: 0.2 }).state;
    const { state: settled } = hold(state, {}, 2);
    expect(settled.facing).toBe(Facing.Right);
  });

  it('flips once per half turn, so a full spin comes back round', () => {
    // The flip follows accumulated rotation, not the remainder: a spin that has
    // nearly finished must not look like a tiny rotation that never flipped.
    let state = createDirectionState(Facing.Right);
    state = step(state, { spinImpulseTurns: 1.05 }).state;
    const { state: settled, flips } = hold(state, {}, 3);
    expect(flips).toBe(2);
    expect(settled.facing).toBe(Facing.Right);
    expect(settled.spinTurns).toBe(0);
  });

  it('is reproducible for the same impulse', () => {
    const run = () => {
      let state = createDirectionState(Facing.Right);
      state = step(state, { spinImpulseTurns: 0.65 }).state;
      return hold(state, {}, 2).state;
    };
    expect(run()).toEqual(run());
  });

  it('blocks a turnaround while spinning', () => {
    let state = createDirectionState(Facing.Right);
    state = step(state, { spinImpulseTurns: 0.3 }).state;
    state = step(state, { steer: -1 }).state;
    expect(state.counterSteerSeconds).toBe(0);
  });

  it('spins either way', () => {
    let state = createDirectionState(Facing.Left);
    state = step(state, { spinImpulseTurns: -0.9 }).state;
    expect(hold(state, {}, 2).state.facing).toBe(Facing.Right);
  });
});

describe('resolveMotionState', () => {
  const base = {
    velocityMs: 20,
    gear: 3,
    slipRatio: 0,
    brakePedal: 0,
    engineRunning: true,
    turningAround: false,
    spinTurns: 0,
  };

  it('reports a stalled engine above everything else', () => {
    expect(resolveMotionState({ ...base, engineRunning: false, brakePedal: 1 })).toBe(
      VehicleMotionState.Stalled,
    );
  });

  it('reports a spin above a brake, because a spinning car is not merely braking', () => {
    expect(resolveMotionState({ ...base, spinTurns: 0.4, brakePedal: 1 })).toBe(
      VehicleMotionState.Spin,
    );
  });

  it('reports a turnaround', () => {
    expect(resolveMotionState({ ...base, velocityMs: 0, turningAround: true })).toBe(
      VehicleMotionState.Turnaround,
    );
  });

  it('reports a drift only when actually moving', () => {
    expect(resolveMotionState({ ...base, slipRatio: 0.8, velocityMs: 20 })).toBe(
      VehicleMotionState.Drift,
    );
    // Wheelspin on the spot is not a drift.
    expect(resolveMotionState({ ...base, slipRatio: 0.8, velocityMs: DRIFT_MIN_SPEED_MS - 1 })).not.toBe(
      VehicleMotionState.Drift,
    );
  });

  it('reports parked, braking, reverse, coasting and forward', () => {
    expect(resolveMotionState({ ...base, velocityMs: 0 })).toBe(VehicleMotionState.Parked);
    expect(resolveMotionState({ ...base, brakePedal: 0.5 })).toBe(VehicleMotionState.Braking);
    expect(resolveMotionState({ ...base, gear: REVERSE_GEAR, velocityMs: -5 })).toBe(
      VehicleMotionState.Reverse,
    );
    expect(resolveMotionState({ ...base, gear: NEUTRAL_GEAR })).toBe(VehicleMotionState.Coasting);
    expect(resolveMotionState(base)).toBe(VehicleMotionState.Forward);
  });

  it('detects a drift under braking too, not just under power', () => {
    expect(resolveMotionState({ ...base, slipRatio: -0.9, brakePedal: 1 })).toBe(
      VehicleMotionState.Drift,
    );
  });
});

describe('isTravellingBackwards', () => {
  it('is about facing, not the sign of velocity', () => {
    /*
     * The distinction the whole module exists for: a left-facing car driving forwards
     * has negative velocity and is not reversing at all.
     */
    expect(isTravellingBackwards(-10, Facing.Left)).toBe(false);
    expect(isTravellingBackwards(10, Facing.Left)).toBe(true);
    expect(isTravellingBackwards(-10, Facing.Right)).toBe(true);
    expect(isTravellingBackwards(10, Facing.Right)).toBe(false);
  });

  it('is false when stopped, whichever way it faces', () => {
    expect(isTravellingBackwards(0, Facing.Right)).toBe(false);
    expect(isTravellingBackwards(0, Facing.Left)).toBe(false);
  });
});

describe('forwardSpeedMs', () => {
  it('is positive when moving the way the car points', () => {
    expect(forwardSpeedMs(20, Facing.Right)).toBe(20);
    expect(forwardSpeedMs(-20, Facing.Left)).toBe(20);
  });

  it('is negative when reversing, whichever way the car faces', () => {
    expect(forwardSpeedMs(-20, Facing.Right)).toBe(-20);
    expect(forwardSpeedMs(20, Facing.Left)).toBe(-20);
  });
});
