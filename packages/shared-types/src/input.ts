/**
 * The client → server input contract.
 *
 * An `InputFrame` is **intent**, never truth (CLAUDE.md invariant 1). The server
 * re-simulates it; the client also applies it immediately for prediction, and both
 * ends must reach the same result, so the frame is the *only* per-tick input to the
 * physics step.
 *
 * Analog axes are quantized to 8 bits at the point of capture. Prediction and
 * authority must see bit-identical numbers, and a float that survives one
 * serialization round-trip but not another is a desync waiting to happen.
 */

import type { InputSequence, Tick } from './ids.js';

/** Number of discrete steps an analog axis is quantized to. */
export const AXIS_QUANTIZATION_STEPS = 255;

/** Quantize a unipolar `0..1` axis onto the wire grid. */
export function quantizeUnitAxis(value: number): number {
  const clamped = value < 0 ? 0 : value > 1 ? 1 : value;
  return Math.round(clamped * AXIS_QUANTIZATION_STEPS) / AXIS_QUANTIZATION_STEPS;
}

/** Quantize a bipolar `-1..1` axis onto the wire grid. */
export function quantizeSignedAxis(value: number): number {
  const clamped = value < -1 ? -1 : value > 1 ? 1 : value;
  return Math.round(clamped * AXIS_QUANTIZATION_STEPS) / AXIS_QUANTIZATION_STEPS;
}

/**
 * One tick of player intent.
 *
 * `shiftUp` / `shiftDown` / `toggleReverse` / `interact` are **edge** signals: they
 * are true only on the tick the press occurred, so a replayed input stream produces
 * exactly one shift per press regardless of frame rate.
 */
export interface InputFrame {
  /** Monotonic sequence number; the server echoes the last one it consumed. */
  seq: InputSequence;
  /** The fixed-timestep tick this frame applies to. */
  tick: Tick;

  /** `0..1` accelerator. */
  throttle: number;
  /** `0..1` foot brake. */
  brake: number;
  /** `0..1` clutch *pedal travel*: `0` is fully engaged, `1` is fully disengaged. */
  clutch: number;
  /**
   * `-1..1` steering. Negative is left.
   *
   * Continuous, and about the *x* axis: it is what turns the car around and what
   * provokes a spin. Lane changes are discrete and have their own edge signals below.
   */
  steer: number;

  /**
   * `-1..1` walking, for a player on foot. Negative is left.
   *
   * Its own axis rather than a second use of `steer`, even though a player is never
   * driving and walking at once. The two are separately rebindable (SRS §54), so a
   * player who steers with the arrows and walks with A and D would otherwise have
   * every footstep also turn whatever car they were in.
   */
  walk: number;

  handbrake: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  toggleReverse: boolean;

  /**
   * Use whatever is in front of you: get in, get out, open a door.
   *
   * Held rather than edged, because every one of those is a thing you hold a moment.
   */
  interact: boolean;

  /**
   * Turn the key.
   *
   * Its own signal rather than a second job for `interact`, which is how it started.
   * Once `interact` also meant "get out", the two were the same button doing opposite
   * things while driving: pressing it to restart a stalled engine put the player on the
   * pavement instead. Two different actions sharing one signal is a bug with a delay
   * fuse — it works right up until the second action exists.
   */
  startEngine: boolean;

  /**
   * Move one lane up the screen — away from the camera, toward a lower lane index.
   *
   * An edge signal, like a gear change, because a lane change is discrete: you move
   * to the *next* lane, not a bit of the way toward it. Holding the key must not
   * walk the car across four lanes, and a replayed input stream must produce exactly
   * one lane change per press however the frame rate varied when it was recorded.
   */
  laneUp: boolean;
  /** Move one lane down the screen — toward the camera, toward a higher lane index. */
  laneDown: boolean;
}

/** A frame with no intent at all. Used for padding gaps in the input buffer. */
export const NEUTRAL_INPUT_FRAME: Readonly<InputFrame> = Object.freeze({
  seq: 0,
  tick: 0,
  throttle: 0,
  brake: 0,
  clutch: 0,
  steer: 0,
  walk: 0,
  handbrake: false,
  shiftUp: false,
  shiftDown: false,
  toggleReverse: false,
  interact: false,
  startEngine: false,
  laneUp: false,
  laneDown: false,
});

/** Every rebindable action (SRS §54 accessibility: controls must be rebindable). */
export const InputAction = {
  Throttle: 'throttle',
  Brake: 'brake',
  Clutch: 'clutch',
  SteerLeft: 'steer_left',
  SteerRight: 'steer_right',
  Handbrake: 'handbrake',
  ShiftUp: 'shift_up',
  ShiftDown: 'shift_down',
  ToggleReverse: 'toggle_reverse',
  Interact: 'interact',
  StartEngine: 'start_engine',
  LaneUp: 'lane_up',
  LaneDown: 'lane_down',
  WalkLeft: 'walk_left',
  WalkRight: 'walk_right',
  ToggleDebugHud: 'toggle_debug_hud',
} as const;
export type InputAction = (typeof InputAction)[keyof typeof InputAction];
