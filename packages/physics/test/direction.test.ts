import { describe, expect, it } from 'vitest';
import { Facing, NEUTRAL_GEAR, REVERSE_GEAR, VehicleMotionState } from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS } from '@carstasy/game-data';
import {
  DRIFT_MIN_SPEED_MS,
  TURNAROUND_INTENT_SECONDS,
  TURNAROUND_MIN_SPEED_MS,
  TURNAROUND_STEER_THRESHOLD,
  createDirectionState,
  forwardSpeedMs,
  isTravellingBackwards,
  resolveMotionState,
  updateDirection,
} from '../src/direction.js';
import type { DirectionState, DirectionUpdateInput } from '../src/direction.js';

const DT = FIXED_TIMESTEP_SECONDS;

/** A moderate cruising speed, comfortably above `TURNAROUND_MIN_SPEED_MS`. */
const CRUISING_MS = 15;

const step = (state: DirectionState, overrides: Partial<DirectionUpdateInput> = {}) =>
  updateDirection(state, {
    steer: 0,
    velocityMs: CRUISING_MS,
    gear: NEUTRAL_GEAR,
    slipRatio: 0,
    spinImpulseTurns: 0,
    turnaroundModifier: false,
    handlingRating: 50,
    gripStrength: 1,
    // Open road by default — these tests are about the state machine, not the kerb.
    // The one that cares about running out of room overrides it.
    lateralRoomM: 100,
    lateralRateMs: 1.4,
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

/** Run a turnaround to completion (both phases) and return the final state. */
function completeTurnaround(overrides: Partial<DirectionUpdateInput> = {}) {
  const { state } = hold(
    createDirectionState(Facing.Right),
    { steer: -1, turnaroundModifier: true, ...overrides },
    5,
  );
  return state;
}

describe('createDirectionState', () => {
  it('defaults to facing right but accepts either', () => {
    expect(createDirectionState().facing).toBe(Facing.Right);
    expect(createDirectionState(Facing.Left).facing).toBe(Facing.Left);
  });
});

describe('turnaround', () => {
  it('does nothing on plain steer, however hard, at any speed', () => {
    // Ordinary steering is lane-change only now — never a turnaround on its own.
    const { state } = hold(createDirectionState(Facing.Right), { steer: -1 }, 3);
    expect(state.facing).toBe(Facing.Right);
  });

  it('does nothing on the modifier alone, without steer', () => {
    const { state } = hold(
      createDirectionState(Facing.Right),
      { steer: 0, turnaroundModifier: true },
      3,
    );
    expect(state.facing).toBe(Facing.Right);
  });

  it('will not start below the minimum speed — a stationary car no longer turns around', () => {
    const { state } = hold(
      createDirectionState(Facing.Right),
      { steer: -1, turnaroundModifier: true, velocityMs: TURNAROUND_MIN_SPEED_MS - 0.1 },
      3,
    );
    expect(state.facing).toBe(Facing.Right);
  });

  it('starts once moving, modifier held, and steer at or beyond the threshold', () => {
    const state = completeTurnaround();
    expect(state.facing).toBe(Facing.Left);
  });

  it('ignores steer short of the threshold even with the modifier held', () => {
    const { state } = hold(
      createDirectionState(Facing.Right),
      { steer: TURNAROUND_STEER_THRESHOLD - 0.2, turnaroundModifier: true },
      3,
    );
    expect(state.facing).toBe(Facing.Right);
  });

  it('needs the hold, so a flick does not commit the car to a U-turn', () => {
    const { state } = hold(
      createDirectionState(Facing.Right),
      { steer: -1, turnaroundModifier: true },
      TURNAROUND_INTENT_SECONDS * 0.5,
    );
    expect(state.turnaroundArcRemainingSeconds).toBe(0);
    expect(state.facing).toBe(Facing.Right);
  });

  it('resets the intent timer when either the modifier or steer lets go', () => {
    let state = hold(
      createDirectionState(),
      { steer: -1, turnaroundModifier: true },
      TURNAROUND_INTENT_SECONDS * 0.8,
    ).state;
    expect(state.counterSteerSeconds).toBeGreaterThan(0);
    state = step(state, { steer: -1, turnaroundModifier: false }).state;
    expect(state.counterSteerSeconds).toBe(0);
  });

  it('turns around on either steer direction, car-relative like ordinary steering', () => {
    expect(completeTurnaround({ steer: 1 }).facing).toBe(Facing.Left);
    expect(completeTurnaround({ steer: -1 }).facing).toBe(Facing.Left);
  });

  it('aborts, never flipping, if the modifier or steer is released before the flip', () => {
    // Held, not merely triggered: let go mid-arc and the car simply carries on the way
    // it was already pointed, however far round it had got.
    let state = hold(
      createDirectionState(Facing.Right),
      { steer: -1, turnaroundModifier: true },
      TURNAROUND_INTENT_SECONDS + 0.02,
    ).state;
    expect(state.turnaroundArcRemainingSeconds).toBeGreaterThan(0);

    const released = hold(state, { steer: 0, turnaroundModifier: false }, 4);
    expect(released.flips).toBe(0);
    expect(released.state.facing).toBe(Facing.Right);
    expect(released.state.turnaroundArcRemainingSeconds).toBe(0);
    expect(released.state.turnaroundSlipRemainingSeconds).toBe(0);
  });

  it('lets go of the abort cleanly — the next commit is allowed straight away', () => {
    // Nothing latched by an abort: releasing is a decision, not a penalty.
    let state = hold(
      createDirectionState(Facing.Right),
      { steer: -1, turnaroundModifier: true },
      TURNAROUND_INTENT_SECONDS + 0.02,
    ).state;
    state = hold(state, { steer: 0, turnaroundModifier: false }, 0.1).state;
    expect(state.turnaroundLatched).toBe(false);

    const again = hold(state, { steer: -1, turnaroundModifier: true }, 5);
    expect(again.flips).toBe(1);
  });

  it('ends the exit early when released after the flip, leaving the slide to the player', () => {
    // The flip cannot be taken back, so letting go here hands control over mid-slide
    // rather than undoing anything.
    let state = createDirectionState(Facing.Right);
    for (let i = 0; i < 600; i++) {
      const result = step(state, { steer: -1, turnaroundModifier: true });
      state = result.state;
      if (result.facingFlipped) break;
    }
    expect(state.turnaroundSlipRemainingSeconds).toBeGreaterThan(0);

    const released = step(state, { steer: 0, turnaroundModifier: false });
    expect(released.state.turnaroundSlipRemainingSeconds).toBe(0);
    expect(released.justCompleted).toBe(true);
    expect(released.turningAround).toBe(true);
  });

  it('flips exactly once per turnaround', () => {
    const { flips } = hold(createDirectionState(Facing.Right), { steer: -1, turnaroundModifier: true }, 5);
    expect(flips).toBe(1);
  });

  it('turns around once however long the modifier and steer are held', () => {
    // The latch: without it, finishing a turn while still holding the input would wait
    // out the intent timer and start straight into another one.
    const { state, flips } = hold(
      createDirectionState(Facing.Right),
      { steer: -1, turnaroundModifier: true },
      6,
    );
    expect(flips).toBe(1);
    expect(state.facing).toBe(Facing.Left);
  });

  it('flips back again once the input is released between turns', () => {
    let state = completeTurnaround({ steer: -1 });
    expect(state.facing).toBe(Facing.Left);

    // Released, so the latch clears and a second turn may be asked for.
    state = hold(state, { steer: 0, turnaroundModifier: false }, 0.1).state;
    state = hold(state, { steer: 1, turnaroundModifier: true }, 5).state;
    expect(state.facing).toBe(Facing.Right);
  });

  it('reports itself as turning around throughout both phases', () => {
    let state = createDirectionState(Facing.Right);
    let sawTurning = false;
    for (let i = 0; i < Math.round(5 / DT); i++) {
      const result = step(state, { steer: -1, turnaroundModifier: true });
      if (result.turningAround) sawTurning = true;
      state = result.state;
    }
    expect(sawTurning).toBe(true);
  });

  it('blocks a turnaround while spinning', () => {
    let state = createDirectionState(Facing.Right);
    state = step(state, { spinImpulseTurns: 0.3 }).state;
    state = step(state, { steer: -1, turnaroundModifier: true }).state;
    expect(state.counterSteerSeconds).toBe(0);
  });

  describe('grip decides the split between the controlled arc and the slide', () => {
    it('reserves only its guaranteed minimum for the exit curve at full grip', () => {
      let state = createDirectionState(Facing.Right);
      state = hold(state, { steer: -1, turnaroundModifier: true }, TURNAROUND_INTENT_SECONDS + DT).state;
      // Committed: capture the split the instant it was decided. Even at perfect grip
      // there is always a brief exit curve — see `TURNAROUND_EXIT_MIN_FRACTION` — so
      // slip is never quite zero, just small next to the arc.
      expect(state.turnaroundArcRemainingSeconds).toBeGreaterThan(0);
      expect(state.turnaroundSlipRemainingSeconds).toBeGreaterThan(0);
      expect(state.turnaroundSlipRemainingSeconds).toBeLessThan(state.turnaroundArcRemainingSeconds);
    });

    it('shortens the arc and lengthens the slip as grip gets worse', () => {
      const commit = (gripStrength: number) => {
        let state = createDirectionState(Facing.Right);
        state = hold(
          state,
          { steer: -1, turnaroundModifier: true, gripStrength },
          TURNAROUND_INTENT_SECONDS + DT,
        ).state;
        return state;
      };

      const dryAsphalt = commit(1);
      const ice = commit(0.3);

      expect(ice.turnaroundArcRemainingSeconds).toBeLessThan(dryAsphalt.turnaroundArcRemainingSeconds);
      expect(ice.turnaroundSlipRemainingSeconds).toBeGreaterThan(dryAsphalt.turnaroundSlipRemainingSeconds);
      /*
       * Poor grip does both: it lengthens the whole manoeuvre — a car that cannot lean
       * on its tyres waits for the road to bite — *and* spends more of that greater
       * length sliding rather than carving.
       */
      const dryTotal = dryAsphalt.turnaroundArcRemainingSeconds + dryAsphalt.turnaroundSlipRemainingSeconds;
      const iceTotal = ice.turnaroundArcRemainingSeconds + ice.turnaroundSlipRemainingSeconds;
      expect(iceTotal).toBeGreaterThan(dryTotal);
    });

    it('comes round sooner the more grip and handling there is to lean on', () => {
      const commit = (gripStrength: number, handlingRating: number) =>
        hold(
          createDirectionState(Facing.Right),
          { steer: -1, turnaroundModifier: true, gripStrength, handlingRating },
          TURNAROUND_INTENT_SECONDS + DT,
        ).state;
      const total = (s: DirectionState) =>
        s.turnaroundArcRemainingSeconds + s.turnaroundSlipRemainingSeconds;

      // Same speed each time, so only the car and the road differ.
      expect(total(commit(1, 50))).toBeLessThan(total(commit(0.5, 50)));
      expect(total(commit(1, 90))).toBeLessThan(total(commit(1, 50)));
    });

    it('flips almost immediately at very poor grip — the oversteer case', () => {
      const overrides = { steer: -1, turnaroundModifier: true, velocityMs: 30, gripStrength: 0.05 };
      let state = createDirectionState(Facing.Right);
      state = hold(state, overrides, TURNAROUND_INTENT_SECONDS + DT).state;
      // Committed with almost none of the total manoeuvre spent as arc — most of it
      // is the slide that follows. Comfortably more time than the tiny arc left, but
      // nowhere near the whole manoeuvre's total length.
      const after = hold(state, overrides, 0.5);
      expect(after.flips).toBe(1);
      expect(after.state.facing).toBe(Facing.Left);
      // And it is now drifting, not merely "turning around".
      expect(after.state.turnaroundSlipRemainingSeconds).toBeGreaterThan(0);
    });
  });

  describe('speed and handling decide how long the whole manoeuvre takes', () => {
    it('takes longer at higher speed', () => {
      const commit = (velocityMs: number) => {
        const state = hold(
          createDirectionState(Facing.Right),
          { steer: -1, turnaroundModifier: true, velocityMs },
          TURNAROUND_INTENT_SECONDS + DT,
        ).state;
        return state.turnaroundArcRemainingSeconds + state.turnaroundSlipRemainingSeconds;
      };
      expect(commit(25)).toBeGreaterThan(commit(3));
    });

    it('takes less time with better handling', () => {
      const commit = (handlingRating: number) => {
        const state = hold(
          createDirectionState(Facing.Right),
          { steer: -1, turnaroundModifier: true, handlingRating },
          TURNAROUND_INTENT_SECONDS + DT,
        ).state;
        return state.turnaroundArcRemainingSeconds + state.turnaroundSlipRemainingSeconds;
      };
      expect(commit(90)).toBeLessThan(commit(10));
    });
  });

  describe('drifting', () => {
    it('is false during the arc phase and true during the slip phase', () => {
      let state = createDirectionState(Facing.Right);
      const commit = hold(
        state,
        { steer: -1, turnaroundModifier: true, gripStrength: 0.4 },
        TURNAROUND_INTENT_SECONDS + DT,
      );
      state = commit.state;
      expect(state.turnaroundArcRemainingSeconds).toBeGreaterThan(0);

      let sawArcNotDrifting = false;
      let sawSlipDrifting = false;
      for (let i = 0; i < Math.round(5 / DT); i++) {
        const result = step(state, { steer: -1, turnaroundModifier: true, gripStrength: 0.4 });
        if (result.turningAround && !result.drifting) sawArcNotDrifting = true;
        if (result.drifting) sawSlipDrifting = true;
        state = result.state;
      }
      expect(sawArcNotDrifting).toBe(true);
      expect(sawSlipDrifting).toBe(true);
    });
  });
});

describe('spin', () => {
  const step0 = (state: DirectionState, overrides: Partial<DirectionUpdateInput> = {}) =>
    updateDirection(state, {
      steer: 0,
      velocityMs: 0,
      gear: NEUTRAL_GEAR,
      slipRatio: 0,
      spinImpulseTurns: 0,
      turnaroundModifier: false,
      handlingRating: 50,
      gripStrength: 1,
      lateralRoomM: 100,
      lateralRateMs: 1.4,
      deltaSeconds: DT,
      ...overrides,
    });

  function hold0(state: DirectionState, overrides: Partial<DirectionUpdateInput>, seconds: number) {
    let current = state;
    let flips = 0;
    for (let i = 0; i < Math.round(seconds / DT); i++) {
      const result = step0(current, overrides);
      if (result.facingFlipped) flips++;
      current = result.state;
    }
    return { state: current, flips };
  }

  it('flips facing when a collision spins the car more than half a turn', () => {
    // Deterministic: the outcome follows from the impulse, not a coin flip.
    let state = createDirectionState(Facing.Right);
    state = step0(state, { spinImpulseTurns: 0.8 }).state;
    expect(state.spinTurns).toBeGreaterThan(0);
    const { state: settled } = hold0(state, {}, 2);
    expect(settled.facing).toBe(Facing.Left);
    expect(settled.spinTurns).toBe(0);
  });

  it('leaves facing alone after a small spin', () => {
    let state = createDirectionState(Facing.Right);
    state = step0(state, { spinImpulseTurns: 0.2 }).state;
    const { state: settled } = hold0(state, {}, 2);
    expect(settled.facing).toBe(Facing.Right);
  });

  it('flips once per half turn, so a full spin comes back round', () => {
    // The flip follows accumulated rotation, not the remainder: a spin that has
    // nearly finished must not look like a tiny rotation that never flipped.
    let state = createDirectionState(Facing.Right);
    state = step0(state, { spinImpulseTurns: 1.05 }).state;
    const { state: settled, flips } = hold0(state, {}, 3);
    expect(flips).toBe(2);
    expect(settled.facing).toBe(Facing.Right);
    expect(settled.spinTurns).toBe(0);
  });

  it('is reproducible for the same impulse', () => {
    const run = () => {
      let state = createDirectionState(Facing.Right);
      state = step0(state, { spinImpulseTurns: 0.65 }).state;
      return hold0(state, {}, 2).state;
    };
    expect(run()).toEqual(run());
  });

  it('spins either way', () => {
    let state = createDirectionState(Facing.Left);
    state = step0(state, { spinImpulseTurns: -0.9 }).state;
    expect(hold0(state, {}, 2).state.facing).toBe(Facing.Right);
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
    drifting: false,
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

  it('reports drifting above turning around — the slip phase is a turnaround, but a drifting one', () => {
    expect(resolveMotionState({ ...base, turningAround: true, drifting: true })).toBe(
      VehicleMotionState.Drift,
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
