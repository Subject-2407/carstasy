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
  /** `-1..1` steering / lane intent. Negative is left. */
  steer: number;

  handbrake: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  toggleReverse: boolean;
  interact: boolean;
}

/** A frame with no intent at all. Used for padding gaps in the input buffer. */
export const NEUTRAL_INPUT_FRAME: Readonly<InputFrame> = Object.freeze({
  seq: 0,
  tick: 0,
  throttle: 0,
  brake: 0,
  clutch: 0,
  steer: 0,
  handbrake: false,
  shiftUp: false,
  shiftDown: false,
  toggleReverse: false,
  interact: false,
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
  WalkLeft: 'walk_left',
  WalkRight: 'walk_right',
  ToggleDebugHud: 'toggle_debug_hud',
} as const;
export type InputAction = (typeof InputAction)[keyof typeof InputAction];
