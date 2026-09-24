/**
 * Camera handoff between an avatar and the vehicle they are boarding (P2-T7).
 *
 * The camera follows whichever body the player is driving, and the interesting part is
 * the second in between. A hard switch on the tick the seat is taken jumps the camera
 * by however far apart the two bodies were, and the follow smoothing then chases the
 * jump — which reads as the world lurching, not as getting into a car.
 *
 * So the target is *blended* across the enter and exit animations, which already have
 * a duration and already report their progress. By the time the player is seated the
 * camera has been looking at the car for a while, and there is nothing to catch up on.
 *
 * Pure, and no Phaser: it takes two targets and a state, and returns the one target
 * the camera should follow.
 */

import { AVATAR_ENTER_SECONDS, AVATAR_EXIT_SECONDS } from '@carstasy/game-data';
import { PlayerState } from '@carstasy/shared-types';
import { clamp01, lerp } from '@carstasy/utilities';
import type { CameraTarget } from './camera.js';

/** How far through a timed transition the avatar is, `0..1`. */
export function transitionProgress(state: PlayerState, remainingSeconds: number): number {
  const total =
    state === PlayerState.Entering
      ? AVATAR_ENTER_SECONDS
      : state === PlayerState.Exiting
        ? AVATAR_EXIT_SECONDS
        : 0;
  if (total <= 0) return 1;
  return clamp01(1 - remainingSeconds / total);
}

/**
 * How much of the vehicle the camera should be looking at, `0` avatar to `1` vehicle.
 *
 * Note the asymmetry, which is not an oversight. Entering runs 0 to 1 and exiting runs
 * 1 to 0, so both end pointing at the body the player is about to be controlling —
 * which is the only thing the blend is for.
 */
export function vehicleWeight(state: PlayerState, remainingSeconds: number): number {
  switch (state) {
    case PlayerState.Driving:
    case PlayerState.Passenger:
      return 1;
    case PlayerState.Entering:
      return transitionProgress(state, remainingSeconds);
    case PlayerState.Exiting:
      return 1 - transitionProgress(state, remainingSeconds);
    default:
      return 0;
  }
}

/** Blend two camera targets. */
export function blendTargets(
  avatar: CameraTarget,
  vehicle: CameraTarget,
  weight: number,
): CameraTarget {
  const blend = clamp01(weight);
  return {
    positionM: lerp(avatar.positionM, vehicle.positionM, blend),
    altitudeM: lerp(avatar.altitudeM, vehicle.altitudeM, blend),
    /*
     * Velocity and facing are *not* blended. They drive the look-ahead offset and the
     * rest anchor, and a half-blended velocity would swing the camera forward and back
     * during the animation for no reason the player could name. They snap at the
     * halfway point instead, while the two targets are closest together and the change
     * costs the least.
     */
    velocityMs: blend >= 0.5 ? vehicle.velocityMs : avatar.velocityMs,
    facing: blend >= 0.5 ? vehicle.facing : avatar.facing,
    dynamics: blend >= 0.5 ? vehicle.dynamics ?? null : avatar.dynamics ?? null,
    /*
     * The framing, by contrast, *is* blended: it is what slides the body from the
     * centre of the frame (on foot) into the corner (driving) across the animation.
     */
    vehicleWeight: lerp(avatar.vehicleWeight ?? 0, vehicle.vehicleWeight ?? 1, blend),
    screenYPx:
      avatar.screenYPx === undefined || vehicle.screenYPx === undefined
        ? (vehicle.screenYPx ?? avatar.screenYPx)
        : lerp(avatar.screenYPx, vehicle.screenYPx, blend),
  };
}

export interface HandoffInput {
  playerState: PlayerState;
  /** Seconds left in the current transition; zero outside one. */
  transitionRemainingSeconds: number;
  avatar: CameraTarget;
  /** The vehicle being boarded, occupied or left. `null` when there is none. */
  vehicle: CameraTarget | null;
}

/**
 * The single target the camera should follow this frame.
 *
 * Falls back to the avatar whenever there is no vehicle to look at, including
 * mid-transition — a car that has been destroyed or has driven out of interest should
 * leave the camera on the player, not on nothing.
 */
export function handoffTarget(input: HandoffInput): CameraTarget {
  if (input.vehicle === null) return input.avatar;
  const weight = vehicleWeight(input.playerState, input.transitionRemainingSeconds);
  if (weight <= 0) return input.avatar;
  if (weight >= 1) return input.vehicle;
  return blendTargets(input.avatar, input.vehicle, weight);
}

/** Whether the camera is currently following the vehicle rather than the avatar. */
export function isFollowingVehicle(state: PlayerState): boolean {
  return state === PlayerState.Driving || state === PlayerState.Passenger;
}
