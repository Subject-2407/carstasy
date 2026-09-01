/**
 * Drawing the avatar.
 *
 * Five images, one per modular slot, at one position with one origin — which is the
 * whole payoff of the shared-canvas contract: composition needs no offsets, so the
 * view is five `setTexture` calls and nothing else.
 *
 * Choosing the pose is the only judgement here, and the one that matters is the walk:
 * the frame comes from `walkPhase`, which the simulation advances by *distance*. A
 * cycle driven by a timer slides its feet whenever the avatar is below full pace, and
 * accelerating away from standing is exactly where that reads worst.
 */

import Phaser from 'phaser';
import { AVATAR_SPRITE_CONTRACT } from '@carstasy/game-data';
import { Facing, PlayerState } from '@carstasy/shared-types';
import type { AvatarSimState } from '@carstasy/physics';
import { DEPTH_BIAS, depthFor, localPositionOnCamera } from './world-geometry.js';
import type { CameraSnapshot } from './world-geometry.js';

/** Slots in composition order, back to front. */
export const AVATAR_SLOTS = ['body', 'bottom', 'top', 'shoes', 'hair'] as const;
export type AvatarSlot = (typeof AVATAR_SLOTS)[number];

/** The eleven poses the set covers. */
export const AVATAR_POSES = [
  'idle_01',
  'walk_01',
  'walk_02',
  'walk_03',
  'walk_04',
  'enter_01',
  'enter_02',
  'enter_03',
  'exit_01',
  'exit_02',
  'exit_03',
] as const;
export type AvatarPose = (typeof AVATAR_POSES)[number];

/** Texture key for one slot in one pose. Matches how the forge names its output. */
export function avatarTextureKey(slot: AvatarSlot, pose: AvatarPose): string {
  return `avatar_${slot}_${slot === 'body' ? 'base' : 'default'}_${pose}`;
}

/** Every key the view can ask for, so a scene can preload them all. */
export function avatarTextureKeys(): readonly { slot: AvatarSlot; pose: AvatarPose; key: string }[] {
  return AVATAR_SLOTS.flatMap((slot) =>
    AVATAR_POSES.map((pose) => ({ slot, pose, key: avatarTextureKey(slot, pose) })),
  );
}

/** How far through a timed transition the avatar is, `0..1`. */
function progressOf(state: AvatarSimState, totalSeconds: number): number {
  if (totalSeconds <= 0) return 1;
  const remaining = Math.max(0, Math.min(totalSeconds, state.transitionRemainingSeconds));
  return 1 - remaining / totalSeconds;
}

/** Pick one of three frames by progress. */
function tripleFrame(progress: number): 1 | 2 | 3 {
  if (progress < 1 / 3) return 1;
  if (progress < 2 / 3) return 2;
  return 3;
}

export interface PoseOptions {
  enterSeconds: number;
  exitSeconds: number;
  interactSeconds: number;
}

/**
 * The pose for a sim state.
 *
 * `Interacting` borrows the entering frames rather than having its own. Opening a door
 * and getting into a car are the same reach at this size, and three more poses per
 * slot — fifteen files — to say so differently is not a trade worth making.
 */
export function poseFor(state: AvatarSimState, options: PoseOptions): AvatarPose {
  switch (state.state) {
    case PlayerState.Walking: {
      // Four frames across one stride, from the distance-driven phase.
      const frame = Math.min(4, Math.floor(state.walkPhase * 4) + 1);
      return `walk_0${frame}` as AvatarPose;
    }
    case PlayerState.Entering:
      return `enter_0${tripleFrame(progressOf(state, options.enterSeconds))}` as AvatarPose;
    case PlayerState.Interacting:
      return `enter_0${tripleFrame(progressOf(state, options.interactSeconds))}` as AvatarPose;
    case PlayerState.Exiting:
      return `exit_0${tripleFrame(progressOf(state, options.exitSeconds))}` as AvatarPose;
    default:
      return 'idle_01';
  }
}

/** Whether the avatar's own body should be drawn at all. */
export function isAvatarVisible(state: AvatarSimState): boolean {
  // Inside a car the driver is not drawn separately; the vehicle is what you see.
  return state.state !== PlayerState.Driving && state.state !== PlayerState.Passenger;
}

export class AvatarView {
  private readonly slots = new Map<AvatarSlot, { image: Phaser.GameObjects.Image; order: number }>();
  private currentPose: AvatarPose | null = null;

  constructor(
    scene: Phaser.Scene,
    container: Phaser.GameObjects.Container,
    private readonly options: PoseOptions,
  ) {
    const contract = AVATAR_SPRITE_CONTRACT;
    AVATAR_SLOTS.forEach((slot, order) => {
      const key = avatarTextureKey(slot, 'idle_01');
      const image = scene.add
        .image(0, 0, scene.textures.exists(key) ? key : '__MISSING')
        /*
         * The contract states the origin in pixels and Phaser wants a fraction of the
         * canvas. Converting here rather than hardcoding a fraction means changing the
         * contract moves every slot with it, together.
         */
        .setOrigin(contract.originX / contract.canvasWidth, contract.originY / contract.canvasHeight)
        .setDepth(order);
      container.add(image);
      this.slots.set(slot, { image, order });
    });
  }

  /** Move and re-pose the avatar for a sim state. */
  update(state: AvatarSimState, camera: CameraSnapshot): void {
    const visible = isAvatarVisible(state);
    const pose = poseFor(state, this.options);
    const at = localPositionOnCamera(
      { xM: state.positionM, lateralM: state.lateralM, altitudeM: state.altitudeM },
      camera,
    );
    const depth = depthFor(state.lateralM, DEPTH_BIAS.entity);

    for (const [slot, { image, order }] of this.slots) {
      image.setVisible(visible);
      if (!visible) continue;

      // Re-texturing every frame is wasted work and can stall on a texture lookup.
      if (pose !== this.currentPose) {
        const key = avatarTextureKey(slot, pose);
        if (image.scene.textures.exists(key)) image.setTexture(key);
      }
      image.setPosition(at.x, at.y);
      image.setFlipX(state.facing === Facing.Left);
      /*
       * Composition order comes from the stored slot index, not from the image's
       * current depth: reading its own depth back and adding to it drifts a slot
       * further forward every frame, and the hair ends up in front of the traffic.
       */
      image.setDepth(depth + order);
    }

    this.currentPose = pose;
  }

  destroy(): void {
    for (const { image } of this.slots.values()) image.destroy();
    this.slots.clear();
  }
}
