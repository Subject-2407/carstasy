/**
 * Snappy "whip-turn" visual transition for 2D side-view vehicles changing facing (SRS §11.4).
 *
 * Pure, headless, and vehicle-agnostic: reads only the canonical direction state from
 * `@carstasy/physics` and outputs a brief, subtle horizontal tuck across the flip seam,
 * integer-snapped suspension squat & rebound, apex-synced visual facing, headlamp/taillight
 * attenuation, motion-smear flag, and tyre-scrub intensity.
 *
 * Design notes:
 * - Keeps the car at exact `1:1` width throughout the approach arc (no slow accordion squish).
 * - Only tucks briefly (~0.12 s total, down to `TURN_MIN_SCALE_X = 0.82`) right across the
 *   facing flip so wheels stay round and the manoeuvre reads as a weighty whip-turn.
 * - Pairs the tuck with a suspension squat/rebound, brief motion smear, and apex smoke burst.
 */

import { Facing } from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';

/** Subtle horizontal tuck at the flip apex — shallow enough to keep wheels looking round. */
export const TURN_MIN_SCALE_X = 0.82;

/** Ground shadow tucks slightly less than the body to stay soft and grounded. */
export const TURN_MIN_SHADOW_SCALE_X = 0.88;

/** Downward suspension squat under turnaround braking/load, in native pixels. */
export const TURN_MAX_BODY_SQUAT_PX = 2;

/** Brief upward rebound on exit as tyres catch grip, in native pixels. */
export const TURN_REBOUND_PX = -1;

/** Duration of the whip-in tuck (1.0 -> TURN_MIN_SCALE_X) before swapping facing, seconds. */
const WHIP_IN_SECONDS = 0.045;

/** Duration of the whip-out open (TURN_MIN_SCALE_X -> 1.0) after swapping facing, seconds. */
const WHIP_OUT_SECONDS = 0.085;

/** Duration of the subtle suspension rebound settle after the whip opens, seconds. */
const REBOUND_SECONDS = 0.11;

/** Rate at which approach-arc suspension squat builds and eases, per second. */
const SQUAT_BUILD_RATE = 4.5;
const SQUAT_EASE_RATE = 7.0;

/** Speed above which a turn produces visible tyre scrub smoke, m/s. */
const SCRUB_MIN_SPEED_MS = 3.0;
const SCRUB_FULL_SPEED_MS = 12.0;

/** Minimal slice of `VehicleSimState` needed to drive the visual turn transition. */
export interface TurnTransitionInput {
  readonly facing: Facing;
  readonly velocityMs: number;
  readonly turnaroundArcRemainingSeconds: number;
  readonly turnaroundSlipRemainingSeconds: number;
  readonly spinTurns: number;
  readonly spinPhaseTurns: number;
}

/** Persistent per-vehicle animation state advanced on the simulation clock. */
export interface TurnTransitionState {
  /** Facing currently displayed by the sprites; swaps at the peak of the whip tuck. */
  visualFacing: Facing;
  /** Whip tuck intensity (`0` = 1:1 side-view, `1` = peak tuck at flip apex). */
  whipT: number;
  /** Approach suspension squat progress (`0..1`). */
  squatT: number;
  /** Remaining time on the post-flip chassis rebound (`0..REBOUND_SECONDS`). */
  reboundRemainingS: number;
  /** True on the tick `visualFacing` swaps at the apex (triggers apex smoke burst). */
  apexBurst: boolean;
  /** Latest computed tyre scrub intensity (`0..1`) for VFX reuse. */
  scrubIntensity: number;
}

/** Frame-ready visual transform derived from `TurnTransitionState`. */
export interface TurnTransitionPose {
  /** Facing to apply to mirrored sprites and directional lights. */
  readonly visualFacing: Facing;
  /** Horizontal scale for the vehicle container (`TURN_MIN_SCALE_X..1`). */
  readonly scaleX: number;
  /** Horizontal scale for the ground shadow (`TURN_MIN_SHADOW_SCALE_X..1`). */
  readonly shadowScaleX: number;
  /** Integer-snapped vertical suspension offset for bodywork (`-1..TURN_MAX_BODY_SQUAT_PX`). */
  readonly bodyOffsetY: number;
  /** Directional light attenuation (`0` at flip apex, `1` when straight). */
  readonly lightFactor: number;
  /** Tyre scrub intensity (`0..1`) during active turns. */
  readonly scrubIntensity: number;
  /** True while the brief whip-turn smear window is active. */
  readonly smearActive: boolean;
  /** True on the apex flip tick for a one-shot tyre-smoke cover puff. */
  readonly apexBurst: boolean;
}

/** Initial resting state for a newly spawned vehicle facing `facing`. */
export function createTurnTransitionState(facing: Facing = Facing.Right): TurnTransitionState {
  return {
    visualFacing: facing,
    whipT: 0,
    squatT: 0,
    reboundRemainingS: 0,
    apexBurst: false,
    scrubIntensity: 0,
  };
}

/**
 * Advance the whip-turn transition by `deltaSeconds` toward the simulation's direction state.
 */
export function advanceTurnTransition(
  current: TurnTransitionState,
  input: TurnTransitionInput,
  deltaSeconds: number,
): TurnTransitionState {
  const dt = Math.max(0, deltaSeconds);
  if (dt === 0) {
    return current.apexBurst ? { ...current, apexBurst: false } : current;
  }

  let { visualFacing, whipT, squatT, reboundRemainingS } = current;
  let apexBurst = false;

  // 1. Whip tuck across the facing flip (covers U-turns, drift-turns, and collision spins).
  if (visualFacing !== input.facing) {
    reboundRemainingS = 0;
    whipT = Math.min(1, whipT + dt / WHIP_IN_SECONDS);
    if (whipT >= 1) {
      visualFacing = input.facing;
      whipT = 1;
      apexBurst = true;
    }
  } else if (whipT > 0) {
    const prevWhip = whipT;
    whipT = Math.max(0, whipT - dt / WHIP_OUT_SECONDS);
    if (prevWhip > 0 && whipT === 0) {
      squatT = 0;
      reboundRemainingS = REBOUND_SECONDS;
    }
  } else if (reboundRemainingS > 0) {
    reboundRemainingS = Math.max(0, reboundRemainingS - dt);
  }

  // 2. Suspension squat during hard turnaround approach braking / active whip.
  const loadingSuspension =
    input.turnaroundArcRemainingSeconds > 0 || whipT > 0 || input.spinTurns !== 0;
  if (loadingSuspension) {
    squatT = Math.min(1, squatT + SQUAT_BUILD_RATE * dt);
  } else if (squatT > 0 && reboundRemainingS <= 0) {
    squatT = Math.max(0, squatT - SQUAT_EASE_RATE * dt);
  }

  // 3. Tyre scrub intensity during active turnaround / whip when moving.
  const speed = Math.abs(input.velocityMs);
  const speedFactor = clamp01(
    (speed - SCRUB_MIN_SPEED_MS) / (SCRUB_FULL_SPEED_MS - SCRUB_MIN_SPEED_MS),
  );
  const turning =
    whipT > 0.05 ||
    input.turnaroundArcRemainingSeconds > 0 ||
    input.turnaroundSlipRemainingSeconds > 0 ||
    input.spinTurns !== 0;
  const scrubBase = Math.max(whipT, input.turnaroundArcRemainingSeconds > 0 ? 0.55 : 0.4);
  const scrubIntensity = turning ? clamp01(scrubBase * speedFactor) : 0;

  return {
    visualFacing,
    whipT,
    squatT,
    reboundRemainingS,
    apexBurst,
    scrubIntensity,
  };
}

/** Project `TurnTransitionState` into frame-ready sprite, shadow, and VFX parameters. */
export function evaluateTurnTransition(state: TurnTransitionState): TurnTransitionPose {
  const whip = clamp01(state.whipT);
  // Smooth ease-in-out curve on the brief whip tuck so it snaps cleanly without harsh corners.
  const easedWhip = whip * whip * (3 - 2 * whip);

  const scaleX = whip <= 0 ? 1 : 1 - (1 - TURN_MIN_SCALE_X) * easedWhip;
  const shadowScaleX = whip <= 0 ? 1 : 1 - (1 - TURN_MIN_SHADOW_SCALE_X) * easedWhip;

  let bodyOffsetY = 0;
  if (state.squatT > 0.01) {
    bodyOffsetY = Math.round(state.squatT * TURN_MAX_BODY_SQUAT_PX);
  } else if (state.reboundRemainingS > 0) {
    const reboundPhase = Math.sin((state.reboundRemainingS / REBOUND_SECONDS) * Math.PI);
    bodyOffsetY = reboundPhase > 0.35 ? TURN_REBOUND_PX : 0;
  }

  // Dip directional beams cleanly across the brief whip window so lights don't snap 180°.
  const lightFactor = whip <= 0 ? 1 : clamp01(1 - easedWhip);

  return {
    visualFacing: state.visualFacing,
    scaleX,
    shadowScaleX,
    bodyOffsetY,
    lightFactor,
    scrubIntensity: state.scrubIntensity,
    smearActive: whip > 0.15,
    apexBurst: state.apexBurst,
  };
}
