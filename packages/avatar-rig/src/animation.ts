/**
 * Every frame an avatar can be drawn in, as poses — and the animations that string them
 * together.
 *
 * Frames are named, finite and known ahead of time, because the client draws a look's
 * whole set once when the look changes and then only ever swaps textures. A pose computed
 * fresh every render frame would look smoother on paper and cost a rasterisation per
 * avatar per frame, and at 112 px nobody can see the difference between an eight-frame
 * walk and a continuous one; everybody can see a dropped frame.
 *
 * Every cycle is driven by a **phase**, not a clock: the walk and run by distance
 * travelled (the sim's `walkPhase`), so feet never slide; the transitions by how far
 * through the transition the sim is. Idle breathing is the one exception — nothing
 * advances it but time, and it changes nothing about the world.
 *
 * Standing frames face the three-quarter view the street is drawn in; the seated frames
 * are in profile, because a car is.
 */

import { IDLE_POSE } from './figure.js';
import type { Pose } from './figure.js';

// ---------------------------------------------------------------------------
// Frames
// ---------------------------------------------------------------------------

export const IDLE_FRAMES = ['idle_0', 'idle_1', 'idle_2', 'idle_3'] as const;
export const WALK_FRAMES = ['walk_0', 'walk_1', 'walk_2', 'walk_3', 'walk_4', 'walk_5', 'walk_6', 'walk_7'] as const;
export const RUN_FRAMES = ['run_0', 'run_1', 'run_2', 'run_3', 'run_4', 'run_5', 'run_6', 'run_7'] as const;
export const INTERACT_FRAMES = ['interact_0', 'interact_1', 'interact_2'] as const;
/** Turning to face the other way: from three-quarter, through facing the camera. */
export const TURN_FRAMES = ['turn_0', 'turn_1'] as const;
/** Getting into a car: turning side-on and ducking. Getting out plays these backwards. */
export const ENTER_FRAMES = ['enter_0', 'enter_1', 'enter_2'] as const;
export const SEATED_FRAMES = ['seat_driver', 'seat_passenger'] as const;

export type AvatarFrame =
  | (typeof IDLE_FRAMES)[number]
  | (typeof WALK_FRAMES)[number]
  | (typeof RUN_FRAMES)[number]
  | (typeof INTERACT_FRAMES)[number]
  | (typeof TURN_FRAMES)[number]
  | (typeof ENTER_FRAMES)[number]
  | (typeof SEATED_FRAMES)[number];

/** The frames drawn standing, on the avatar's own canvas. */
export const STANDING_FRAMES: readonly AvatarFrame[] = Object.freeze([
  ...IDLE_FRAMES,
  ...WALK_FRAMES,
  ...RUN_FRAMES,
  ...INTERACT_FRAMES,
  ...TURN_FRAMES,
  ...ENTER_FRAMES,
]);

/** How long one breath takes, seconds. Unhurried: a person standing still, not panting. */
export const IDLE_BREATH_SECONDS = 3.2;
/** How long a turnaround takes on screen, seconds. Visual only — the sim turns instantly. */
export const TURN_SECONDS = 0.18;

// ---------------------------------------------------------------------------
// Poses
// ---------------------------------------------------------------------------

const TAU = Math.PI * 2;

/**
 * One frame of the walk, `phase` in `0..1` across a full stride (two steps).
 *
 * The near foot is ahead at phase 0 and behind at 0.5. A foot swings off the ground only
 * while it is travelling forward, and the heel peels up just before it does — the push-off
 * that separates a walk from two legs sliding past each other. The body is lowest with the
 * feet apart and highest as they pass, and the arms swing against the legs.
 */
function walkPose(phase: number): Pose {
  const phi = phase * TAU;
  const near = Math.cos(phi);
  const far = -near;
  const nearForward = -Math.sin(phi); // > 0 while the near foot is travelling forward
  const farForward = -nearForward;
  const stride = 0.1;
  const swing = (forward: number): number => Math.max(0, forward) * 0.028;
  const pushOff = (position: number, forward: number): number => (position < -0.3 && forward > -0.2 ? (1 - position) * 0.008 : 0);
  return {
    ...IDLE_POSE,
    nearFoot: near * stride,
    farFoot: far * stride,
    nearLift: swing(nearForward),
    farLift: swing(farForward),
    nearHeel: pushOff(near, nearForward),
    farHeel: pushOff(far, farForward),
    nearUpperArm: -4 - near * 16,
    nearForearm: -4 - near * 16 + 14 + Math.max(0, -near) * 10,
    farUpperArm: -4 - far * 14,
    farForearm: -4 - far * 14 + 12 + Math.max(0, -far) * 10,
    bob: -0.005 * Math.cos(2 * phi),
    lean: 3,
    fingerCurl: 46,
  };
}

/**
 * One frame of the run.
 *
 * Longer strides, both feet off the ground for part of the cycle, a forward lean, knees
 * driving high on the recovery, and arms bent near a right angle pumping from the shoulder.
 */
function runPose(phase: number): Pose {
  const phi = phase * TAU;
  const near = Math.cos(phi);
  const far = -near;
  const nearForward = -Math.sin(phi);
  const farForward = -nearForward;
  const stride = 0.15;
  const recover = (forward: number, position: number): number => Math.max(0, forward) * 0.075 + (position < 0 ? -position * 0.03 : 0);
  return {
    ...IDLE_POSE,
    nearFoot: near * stride,
    farFoot: far * stride,
    nearLift: recover(nearForward, near),
    farLift: recover(farForward, far),
    nearHeel: near < -0.5 ? 0.012 : 0,
    farHeel: far < -0.5 ? 0.012 : 0,
    nearUpperArm: -12 - near * 26,
    nearForearm: -12 - near * 26 + 80,
    farUpperArm: -12 - far * 22,
    farForearm: -12 - far * 22 + 78,
    armSplay: 0.034,
    fingerCurl: 70,
    // Highest in the flight phase between contacts.
    bob: 0.012 * Math.abs(Math.sin(phi)) - 0.006,
    lean: 12,
    headTurn: 20,
  };
}

/** Breathing: `t` in `0..1` across one breath. The chest rises and the shoulders with it. */
function idlePose(t: number): Pose {
  const breath = (1 - Math.cos(t * TAU)) / 2;
  return {
    ...IDLE_POSE,
    breath: breath * 0.007,
    bob: breath * 0.004,
    nearUpperArm: IDLE_POSE.nearUpperArm - breath * 1.5,
    farUpperArm: IDLE_POSE.farUpperArm - breath * 1.5,
  };
}

/** Reaching for a door handle or a pickup with the near hand. */
function interactPose(t: number): Pose {
  const reach = t < 0.5 ? t * 2 : 1 - (t - 0.5) * 0.6;
  return {
    ...IDLE_POSE,
    nearUpperArm: -3 + reach * 58,
    nearForearm: 16 + reach * 62,
    fingerCurl: 42 - reach * 30,
    lean: reach * 6,
    headTurn: 28 - reach * 14,
  };
}

/** Part way round: the body turns towards the camera, the head a little ahead of it. */
function turnPose(t: number): Pose {
  return {
    ...IDLE_POSE,
    yaw: 45 + t * 45,
    headTurn: 28 * (1 - t),
    nearFoot: IDLE_POSE.nearFoot * (1 - t),
    farFoot: IDLE_POSE.farFoot * (1 - t),
  };
}

/**
 * Getting into a car: `t` in `0..1`. Turns side-on to the door, reaches, and ducks under
 * the roofline with the knees bending — the hip drops and the legs solve for it.
 */
function enterPose(t: number): Pose {
  return {
    ...IDLE_POSE,
    yaw: 45 * (1 - t),
    headTurn: 28 * (1 - t) * (1 - t),
    bob: -0.13 * t * t,
    lean: 22 * t,
    nearFoot: 0.03 + 0.05 * t,
    farFoot: -0.03,
    nearUpperArm: -3 + 40 * Math.min(1, t * 1.6),
    nearForearm: 16 + 50 * Math.min(1, t * 1.6),
  };
}

/**
 * Seated, in profile, on a canvas whose origin is the car's floor under the hip.
 *
 * The hip is at seat height, the torso reclined as a car seat reclines it, the knees up
 * where a low seat puts them, and the feet forward on the floor. A driver's hands are on
 * the wheel; a passenger's are in their lap.
 */
function seatedPose(driver: boolean): Pose {
  return {
    ...IDLE_POSE,
    yaw: 0,
    headTurn: 0,
    bob: SEAT_HIP_HEIGHT - STANDING_HIP,
    lean: -16,
    nearFoot: 0.25,
    farFoot: 0.23,
    nearLift: 0,
    farLift: 0,
    nearUpperArm: driver ? 42 : 4,
    nearForearm: driver ? 84 : 56,
    farUpperArm: driver ? 38 : 2,
    farForearm: driver ? 80 : 54,
    armSplay: 0.012,
    fingerCurl: driver ? 70 : 40,
  };
}

/**
 * Seat height above the car's floor, fractions of stature — about 26 cm on a 1.75 m adult,
 * which is a saloon seat measured from the pan under the driver's heels.
 */
export const SEAT_HIP_HEIGHT = 0.27;

/**
 * How far a seated occupant's hip sits above the origin of the canvas they are drawn on,
 * metres. The client puts that origin this far below a vehicle's seat point, so the hip
 * lands on the seat whatever the occupant's height — a tall driver's head nearer the roof,
 * not a tall driver sitting higher.
 */
export const SEAT_HIP_M = 0.45;

/** A seated pose for an occupant of a given height, hip at `SEAT_HIP_M` above the origin. */
export function seatedPoseFor(role: 'driver' | 'passenger', heightM: number): Pose {
  return { ...seatedPose(role === 'driver'), bob: SEAT_HIP_M / heightM - STANDING_HIP };
}

/** Hip height standing, fractions of stature; the rig's proportions put it there for both bodies. */
const STANDING_HIP = 0.52;

/** The pose for a frame. */
export function poseForFrame(frame: AvatarFrame): Pose {
  const [kind, index] = frame.split('_') as [string, string];
  const n = Number(index);
  switch (kind) {
    case 'idle':
      return idlePose(n / IDLE_FRAMES.length);
    case 'walk':
      return walkPose(n / WALK_FRAMES.length);
    case 'run':
      return runPose(n / RUN_FRAMES.length);
    case 'interact':
      return interactPose((n + 1) / INTERACT_FRAMES.length);
    case 'turn':
      return turnPose((n + 1) / TURN_FRAMES.length);
    case 'enter':
      return enterPose((n + 1) / ENTER_FRAMES.length);
    case 'seat':
      return seatedPose(index === 'driver');
    default:
      return IDLE_POSE;
  }
}

// ---------------------------------------------------------------------------
// Choosing a frame
// ---------------------------------------------------------------------------

/** Pick the frame of a phase-driven cycle. */
export function cycleFrame<T>(frames: readonly T[], phase: number): T {
  const wrapped = ((phase % 1) + 1) % 1;
  return frames[Math.min(frames.length - 1, Math.floor(wrapped * frames.length))] as T;
}
