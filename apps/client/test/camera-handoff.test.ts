import { describe, expect, it } from 'vitest';
import { AVATAR_ENTER_SECONDS, AVATAR_EXIT_SECONDS } from '@carstasy/game-data';
import { Facing, PlayerState } from '@carstasy/shared-types';
import {
  blendTargets,
  handoffTarget,
  isFollowingVehicle,
  transitionProgress,
  vehicleWeight,
} from '../src/game/camera-handoff.js';
import type { CameraTarget } from '../src/game/camera.js';

const avatar: CameraTarget = {
  positionM: 100,
  velocityMs: 1.5,
  altitudeM: 0,
  facing: Facing.Right,
};

const vehicle: CameraTarget = {
  positionM: 106,
  velocityMs: 0,
  altitudeM: 0,
  facing: Facing.Left,
};

describe('transitionProgress', () => {
  it('runs zero to one across a transition', () => {
    expect(transitionProgress(PlayerState.Entering, AVATAR_ENTER_SECONDS)).toBe(0);
    expect(transitionProgress(PlayerState.Entering, AVATAR_ENTER_SECONDS / 2)).toBeCloseTo(0.5, 10);
    expect(transitionProgress(PlayerState.Entering, 0)).toBe(1);
  });

  it('is complete in any state that is not a transition', () => {
    expect(transitionProgress(PlayerState.Idle, 0)).toBe(1);
  });
});

describe('vehicleWeight', () => {
  it('is fully on the avatar on foot and fully on the vehicle when seated', () => {
    expect(vehicleWeight(PlayerState.Idle, 0)).toBe(0);
    expect(vehicleWeight(PlayerState.Walking, 0)).toBe(0);
    expect(vehicleWeight(PlayerState.Driving, 0)).toBe(1);
    expect(vehicleWeight(PlayerState.Passenger, 0)).toBe(1);
  });

  it('runs the two transitions in opposite directions', () => {
    /*
     * Not an oversight. Entering goes 0 to 1 and exiting 1 to 0, so both finish
     * pointing at the body the player is about to be controlling — which is the only
     * thing the blend is for.
     */
    expect(vehicleWeight(PlayerState.Entering, AVATAR_ENTER_SECONDS)).toBe(0);
    expect(vehicleWeight(PlayerState.Entering, 0)).toBe(1);
    expect(vehicleWeight(PlayerState.Exiting, AVATAR_EXIT_SECONDS)).toBe(1);
    expect(vehicleWeight(PlayerState.Exiting, 0)).toBe(0);
  });

  it('stays on the avatar inside an interior', () => {
    expect(vehicleWeight(PlayerState.InInterior, 0)).toBe(0);
  });
});

describe('blendTargets', () => {
  it('slides the framing from centred to corner across the animation', () => {
    const on: CameraTarget = { positionM: 0, velocityMs: 0, altitudeM: 0, facing: 1, vehicleWeight: 0 };
    const car: CameraTarget = { positionM: 2, velocityMs: 0, altitudeM: 0, facing: 1, vehicleWeight: 1 };
    expect(blendTargets(on, car, 0).vehicleWeight).toBe(0);
    expect(blendTargets(on, car, 0.25).vehicleWeight).toBeCloseTo(0.25, 9);
    expect(blendTargets(on, car, 1).vehicleWeight).toBe(1);
  });

  it('interpolates position, so the camera never jumps between two bodies', () => {
    /*
     * The failure this exists for: switching targets on the tick the seat is taken
     * moves the camera by however far apart the two bodies were, and the follow
     * smoothing then chases the jump. It reads as the world lurching rather than as
     * getting into a car.
     */
    expect(blendTargets(avatar, vehicle, 0).positionM).toBe(100);
    expect(blendTargets(avatar, vehicle, 0.5).positionM).toBe(103);
    expect(blendTargets(avatar, vehicle, 1).positionM).toBe(106);
  });

  it('snaps velocity and facing at the halfway point rather than blending them', () => {
    /*
     * Both drive the look-ahead offset and the rest anchor. A half-blended velocity
     * swings the camera forward and back during the animation for no reason a player
     * could name, so they change once, while the two targets are closest together.
     */
    expect(blendTargets(avatar, vehicle, 0.49).velocityMs).toBe(avatar.velocityMs);
    expect(blendTargets(avatar, vehicle, 0.51).velocityMs).toBe(vehicle.velocityMs);
    expect(blendTargets(avatar, vehicle, 0.49).facing).toBe(Facing.Right);
    expect(blendTargets(avatar, vehicle, 0.51).facing).toBe(Facing.Left);
  });

  it('clamps a weight outside 0..1', () => {
    expect(blendTargets(avatar, vehicle, -3).positionM).toBe(100);
    expect(blendTargets(avatar, vehicle, 4).positionM).toBe(106);
  });
});

describe('handoffTarget', () => {
  it('follows the avatar on foot and the vehicle when seated', () => {
    expect(
      handoffTarget({
        playerState: PlayerState.Walking,
        transitionRemainingSeconds: 0,
        avatar,
        vehicle,
      }),
    ).toBe(avatar);

    expect(
      handoffTarget({
        playerState: PlayerState.Driving,
        transitionRemainingSeconds: 0,
        avatar,
        vehicle,
      }),
    ).toBe(vehicle);
  });

  it('is between the two part way through boarding', () => {
    const midway = handoffTarget({
      playerState: PlayerState.Entering,
      transitionRemainingSeconds: AVATAR_ENTER_SECONDS / 2,
      avatar,
      vehicle,
    });
    expect(midway.positionM).toBeGreaterThan(avatar.positionM);
    expect(midway.positionM).toBeLessThan(vehicle.positionM);
  });

  it('falls back to the avatar when there is no vehicle, even mid-transition', () => {
    // A car destroyed or driven out of interest should leave the camera on the
    // player, not on nothing.
    expect(
      handoffTarget({
        playerState: PlayerState.Entering,
        transitionRemainingSeconds: 0.1,
        avatar,
        vehicle: null,
      }),
    ).toBe(avatar);
  });

  it('knows which body it is following', () => {
    expect(isFollowingVehicle(PlayerState.Driving)).toBe(true);
    expect(isFollowingVehicle(PlayerState.Passenger)).toBe(true);
    expect(isFollowingVehicle(PlayerState.Entering)).toBe(false);
    expect(isFollowingVehicle(PlayerState.Idle)).toBe(false);
  });
});
