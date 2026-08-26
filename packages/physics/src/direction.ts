/**
 * Two-way direction and the turnaround state machine (P1-T5).
 *
 * A vehicle faces either way and nothing may assume otherwise (the architecture invariant,
 * The design specification). The critical distinction, and the one that is easy to get wrong, is:
 *
 * - **facing** is which way the car points. Only a turnaround or a spin changes it.
 * - **velocity sign** is which way the car is travelling.
 *
 * They are independent. A car facing right with negative velocity is reversing; a car
 * facing right and rolling backwards down a hill is also negative velocity. Collapsing
 * the two into one value is what makes reverse and left-facing driving impossible to
 * tell apart, and it is why the sim keeps them separate.
 *
 * A turnaround is a timed state rather than an instant flip because the sprite needs
 * somewhere to play its transition animation — an instant mirror reads as
 * a glitch.
 */

import { Facing, VehicleMotionState } from '@carstasy/shared-types';
import type { GearIndex } from '@carstasy/shared-types';
import { NEUTRAL_GEAR, REVERSE_GEAR } from '@carstasy/shared-types';

/** Seconds a turnaround takes. Long enough to animate, short enough not to annoy. */
export const TURNAROUND_SECONDS = 0.45;

/** A turnaround can only be started below this speed, m/s. */
export const TURNAROUND_MAX_SPEED_MS = 0.8;

/** Steering must be held against the current facing for this long to start one, seconds. */
export const TURNAROUND_INTENT_SECONDS = 0.18;

/** Steering input beyond this counts as intent rather than a twitch. */
export const TURNAROUND_STEER_THRESHOLD = 0.5;

/** Slip ratio beyond which the driven wheels are considered to be sliding. */
export const DRIFT_SLIP_THRESHOLD = 0.35;

/** Below this speed a drift is just wheelspin on the spot, not a drift, m/s. */
export const DRIFT_MIN_SPEED_MS = 3;

/** Speed below which the vehicle counts as stopped, m/s. */
export const STOPPED_SPEED_MS = 0.15;

/**
 * Direction-related state, held alongside the rest of the vehicle state.
 */
export interface DirectionState {
  facing: Facing;
  /** Seconds remaining in an active turnaround; `0` when not turning. */
  turnaroundRemainingSeconds: number;
  /** How long steering has been held against the current facing, seconds. */
  counterSteerSeconds: number;
  /**
   * Rotation still to be performed by an active spin, in turns. Signed by direction.
   *
   * Tracked as a quantity rather than resolved by a coin flip, so the final facing is
   * a consequence of the impact and re-simulates identically on the server.
   */
  spinTurns: number;

  /**
   * Rotation completed since the last facing flip, in turns.
   *
   * Separate from `spinTurns` because the flip depends on how far the car has
   * *turned*, not on how much turning is left. Reading the remainder instead means a
   * spin that has almost finished looks like a tiny rotation and never flips at all.
   * Keeping the progress also makes multi-turn spins land correctly: every half turn
   * flips again.
   */
  spinPhaseTurns: number;
}

export function createDirectionState(facing: Facing = Facing.Right): DirectionState {
  return {
    facing,
    turnaroundRemainingSeconds: 0,
    counterSteerSeconds: 0,
    spinTurns: 0,
    spinPhaseTurns: 0,
  };
}

export interface DirectionUpdateInput {
  steer: number;
  velocityMs: number;
  gear: GearIndex;
  slipRatio: number;
  /** Set by the collision response when an impact imparts rotation. */
  spinImpulseTurns: number;
  deltaSeconds: number;
}

export interface DirectionUpdateResult {
  state: DirectionState;
  /** True on the tick facing actually flipped, so the renderer can start a transition. */
  facingFlipped: boolean;
  /** True while a turnaround is in progress; drive torque is suppressed. */
  turningAround: boolean;
}

/**
 * Advance the direction state machine.
 *
 * Turnaround requires the car to be nearly stopped *and* steering held against the
 * current facing for a moment. The hold is what stops a flick of the stick while
 * parking from spinning the car round; the intent timer is the difference between a
 * deliberate three-point turn and an accident.
 */
export function updateDirection(
  state: DirectionState,
  input: DirectionUpdateInput,
): DirectionUpdateResult {
  const { steer, velocityMs, deltaSeconds } = input;
  let { facing, turnaroundRemainingSeconds, counterSteerSeconds, spinTurns, spinPhaseTurns } =
    state;
  let facingFlipped = false;

  // --- Spin ----------------------------------------------------------------
  if (input.spinImpulseTurns !== 0) {
    spinTurns += input.spinImpulseTurns;
  }
  if (spinTurns !== 0) {
    // The spin unwinds at a fixed rate; whatever it rotates through this tick is
    // added to the progress, and every completed half turn flips the facing.
    const perTick = deltaSeconds / Math.max(0.2, TURNAROUND_SECONDS);
    const magnitude = Math.abs(spinTurns);
    const rotated = Math.min(perTick, magnitude);

    spinPhaseTurns += rotated;
    while (spinPhaseTurns >= 0.5) {
      spinPhaseTurns -= 0.5;
      facing = facing === Facing.Right ? Facing.Left : Facing.Right;
      facingFlipped = true;
    }

    const remaining = magnitude - rotated;
    if (remaining <= 0) {
      spinTurns = 0;
      // Any part-turn left over does not flip anything; the car settles as it points.
      spinPhaseTurns = 0;
    } else {
      spinTurns = spinTurns > 0 ? remaining : -remaining;
    }
  }

  // --- Turnaround ----------------------------------------------------------
  if (turnaroundRemainingSeconds > 0) {
    turnaroundRemainingSeconds -= deltaSeconds;
    if (turnaroundRemainingSeconds <= 0) {
      turnaroundRemainingSeconds = 0;
      facing = facing === Facing.Right ? Facing.Left : Facing.Right;
      facingFlipped = true;
      counterSteerSeconds = 0;
    }
    return {
      state: { facing, turnaroundRemainingSeconds, counterSteerSeconds, spinTurns, spinPhaseTurns },
      facingFlipped,
      turningAround: turnaroundRemainingSeconds > 0,
    };
  }

  const steeringAgainstFacing =
    Math.abs(steer) >= TURNAROUND_STEER_THRESHOLD && Math.sign(steer) !== facing;

  if (steeringAgainstFacing && Math.abs(velocityMs) <= TURNAROUND_MAX_SPEED_MS && spinTurns === 0) {
    counterSteerSeconds += deltaSeconds;
    if (counterSteerSeconds >= TURNAROUND_INTENT_SECONDS) {
      turnaroundRemainingSeconds = TURNAROUND_SECONDS;
      counterSteerSeconds = 0;
    }
  } else {
    counterSteerSeconds = 0;
  }

  return {
    state: { facing, turnaroundRemainingSeconds, counterSteerSeconds, spinTurns, spinPhaseTurns },
    facingFlipped,
    turningAround: turnaroundRemainingSeconds > 0,
  };
}

export interface MotionStateInput {
  velocityMs: number;
  gear: GearIndex;
  slipRatio: number;
  brakePedal: number;
  engineRunning: boolean;
  turningAround: boolean;
  spinTurns: number;
}

/**
 * Classify what the vehicle is doing, for animation, audio and the HUD.
 *
 * Ordered by precedence: the states that override everything come first. A stalled
 * car is stalled whatever else is true, and a spinning car is not meaningfully
 * "braking" even if the pedal is down.
 */
export function resolveMotionState(input: MotionStateInput): VehicleMotionState {
  if (!input.engineRunning) return VehicleMotionState.Stalled;
  if (input.spinTurns !== 0) return VehicleMotionState.Spin;
  if (input.turningAround) return VehicleMotionState.Turnaround;

  const speed = Math.abs(input.velocityMs);

  if (
    Math.abs(input.slipRatio) >= DRIFT_SLIP_THRESHOLD &&
    speed >= DRIFT_MIN_SPEED_MS
  ) {
    return VehicleMotionState.Drift;
  }

  if (speed <= STOPPED_SPEED_MS) return VehicleMotionState.Parked;
  if (input.brakePedal > 0.05) return VehicleMotionState.Braking;
  if (input.gear === REVERSE_GEAR) return VehicleMotionState.Reverse;
  if (input.gear === NEUTRAL_GEAR) return VehicleMotionState.Coasting;
  return VehicleMotionState.Forward;
}

/**
 * Whether the vehicle is travelling backwards **relative to the way it faces**.
 *
 * Distinct from "velocity is negative": a left-facing car driving forwards has
 * negative velocity and is not reversing at all. The renderer needs this to decide
 * whether to show reversing cues; the sim needs it to pick tyre and gearbox audio.
 */
export function isTravellingBackwards(velocityMs: number, facing: Facing): boolean {
  if (Math.abs(velocityMs) <= STOPPED_SPEED_MS) return false;
  return Math.sign(velocityMs) !== facing;
}

/**
 * Signed forward speed in the direction the vehicle faces, m/s.
 *
 * Positive means moving the way it points. This is the value a speedometer and the
 * gear-appropriateness checks want, and computing it here once stops every caller
 * from re-deriving it with a different sign convention.
 */
export function forwardSpeedMs(velocityMs: number, facing: Facing): number {
  return velocityMs * facing;
}
