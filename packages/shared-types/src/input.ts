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
   * Continuous, and the vehicle's ordinary lateral intent: held while under way it
   * changes lane (`lane.ts`). Turning the car around is a *separate* deliberate action
   * — see `turnaroundModifier` — rather than something this axis does on its own below
   * some speed, so a driver can never trigger a U-turn by accident while just trying to
   * change lane at a crawl.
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

  /**
   * `-1..1` movement across the depth of the scene, on foot. Negative is away from
   * the camera.
   *
   * The pedestrian counterpart to `steer`'s lane duty, and an axis rather than a pair
   * of edges because the movement is continuous: a held key glides across the road
   * rather than teleporting surface to surface.
   */
  walkDepth: number;

  /**
   * Held to jog rather than walk, on foot.
   *
   * A modifier on the walking axes rather than an axis of its own: a player does not pick a
   * speed, they pick a gait, and the simulation decides how fast that gait is. Ignored in a
   * vehicle, where the same key is the clutch.
   */
  sprint: boolean;

  handbrake: boolean;
  /**
   * Asking for nitrous (Vehicle Feature Design §35).
   *
   * Held rather than edged: it is a valve, not a switch, and letting go part way
   * through a shot to save the rest of the bottle is exactly the decision the system
   * is there to create.
   */
  nitrous: boolean;
  shiftUp: boolean;
  shiftDown: boolean;
  toggleReverse: boolean;

  /**
   * Held alongside `steer` at or near full deflection, while moving, to commit to
   * turning the vehicle around (`direction.ts`). Its own signal rather than a steer
   * threshold on its own, so an ordinary hard lane change at speed can never be
   * mistaken for a driver deliberately asking to reverse direction.
   */
  turnaroundModifier: boolean;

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
  walkDepth: 0,
  sprint: false,
  handbrake: false,
  nitrous: false,
  shiftUp: false,
  shiftDown: false,
  toggleReverse: false,
  turnaroundModifier: false,
  interact: false,
  startEngine: false,
});

/** Every rebindable action (SRS §54 accessibility: controls must be rebindable). */
export const InputAction = {
  Throttle: 'throttle',
  Brake: 'brake',
  Clutch: 'clutch',
  SteerLeft: 'steer_left',
  SteerRight: 'steer_right',
  Handbrake: 'handbrake',
  Nitrous: 'nitrous',
  ShiftUp: 'shift_up',
  ShiftDown: 'shift_down',
  ToggleReverse: 'toggle_reverse',
  TurnaroundModifier: 'turnaround_modifier',
  Interact: 'interact',
  StartEngine: 'start_engine',
  WalkLeft: 'walk_left',
  WalkRight: 'walk_right',
  /** On foot only. The vehicle changes lane with `SteerLeft`/`SteerRight`. */
  WalkUp: 'walk_up',
  WalkDown: 'walk_down',
  /** On foot only: hold to jog. Shares a key with the clutch, which is driving only. */
  Sprint: 'sprint',
  ToggleDebugHud: 'toggle_debug_hud',
} as const;
export type InputAction = (typeof InputAction)[keyof typeof InputAction];
