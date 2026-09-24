/**
 * Drawing the avatar.
 *
 * One image, re-textured per frame from `AvatarArt`, which draws the player's appearance
 * with `@carstasy/avatar-rig`. Every layer — body, face, hair, clothes — is already
 * resolved into that one frame, so there is nothing to compose here and nothing to keep in
 * step: the view's only judgement is *which* frame.
 *
 * The walk and the run come from `walkPhase`, which the simulation advances by distance,
 * so the feet never slide; getting in and out come from how far through the transition the
 * sim is. Breathing and the turnaround are the only things driven by the clock, and both
 * are visual only: the sim turns an avatar instantly, and the few frames of it swinging
 * round through the front view are drawn over that, not simulated.
 *
 * Lit like everything else in the street (CLAUDE.md invariant 6): the same ambient
 * multiply the cars take, set through `setLighting`, never a day and a night set of art.
 *
 * ## The shadow is its own sprite
 *
 * As a car's is (see `vehicle-view.ts`), and for the same reasons. It belongs to the
 * ground, so it is placed from the ground row rather than from the feet, and a jump leaves
 * it on the pavement fading; it multiplies the road rather than covering it, so it has no
 * colour of its own to go wrong at night; and its strength comes from the hour through the
 * same curve the cars use (`ground-shadow.ts`), so a person and the car beside them agree
 * about where the sun is. One sheet for every look and every frame, forged to
 * `avatars/shadow/ground.png` and swappable like any other asset.
 */

import Phaser from 'phaser';
import { ENTER_FRAMES, IDLE_BREATH_SECONDS, IDLE_FRAMES, INTERACT_FRAMES, RUN_FRAMES, TURN_FRAMES, TURN_SECONDS, WALK_FRAMES, cycleFrame } from '@carstasy/avatar-rig';
import type { AvatarFrame, AvatarLook } from '@carstasy/avatar-rig';
import { AVATAR_SHADOW_CONTRACT, AVATAR_SPRITE_CONTRACT } from '@carstasy/game-data';
import { Facing, PlayerState } from '@carstasy/shared-types';
import { isRunningPace } from '@carstasy/physics';
import type { AvatarSimState } from '@carstasy/physics';
import type { AvatarArt } from './avatar-art.js';
import { shadowAlphaFor, shadowLiftScale } from './ground-shadow.js';
import { DEPTH_BIAS, depthFor, localPositionOnCamera } from './world-geometry.js';
import type { CameraSnapshot } from './world-geometry.js';

export interface PoseOptions {
  enterSeconds: number;
  exitSeconds: number;
  interactSeconds: number;
}

/** How far through a timed transition the avatar is, `0..1`. */
function progressOf(state: AvatarSimState, totalSeconds: number): number {
  if (totalSeconds <= 0) return 1;
  const remaining = Math.max(0, Math.min(totalSeconds, state.transitionRemainingSeconds));
  return 1 - remaining / totalSeconds;
}

/** One of `frames`, by progress through them. */
function byProgress<T>(frames: readonly T[], progress: number): T {
  return frames[Math.min(frames.length - 1, Math.floor(progress * frames.length))] as T;
}

/**
 * The frame for a sim state, before any turnaround is laid over it.
 *
 * Getting out plays getting in backwards: the same crouch under the roof line, the same
 * turn to face the street, in the other order.
 */
export function frameFor(state: AvatarSimState, options: PoseOptions, idleSeconds: number): AvatarFrame {
  switch (state.state) {
    case PlayerState.Walking:
      return isRunningPace(Math.abs(state.velocityMs)) ? cycleFrame(RUN_FRAMES, state.walkPhase) : cycleFrame(WALK_FRAMES, state.walkPhase);
    case PlayerState.Entering:
      return byProgress(ENTER_FRAMES, progressOf(state, options.enterSeconds));
    case PlayerState.Exiting:
      return byProgress([...ENTER_FRAMES].reverse(), progressOf(state, options.exitSeconds));
    case PlayerState.Interacting:
      return byProgress(INTERACT_FRAMES, progressOf(state, options.interactSeconds));
    default:
      return cycleFrame(IDLE_FRAMES, idleSeconds / IDLE_BREATH_SECONDS);
  }
}

/** Whether the avatar's own body is drawn. In a car it is the car that draws them. */
export function isAvatarVisible(state: AvatarSimState): boolean {
  return state.state !== PlayerState.Driving && state.state !== PlayerState.Passenger;
}

/** The avatar's ground shadow texture: `avatars/shadow/ground.png`. The scene preloads it. */
export const AVATAR_SHADOW_TEXTURE_KEY = 'avatar_shadow_ground';

export class AvatarView {
  private readonly image: Phaser.GameObjects.Image;
  /** `null` when the shadow sheet failed to load: the avatar is still drawn, just unshadowed. */
  private readonly shadow: Phaser.GameObjects.Image | null = null;
  /** How far above the ground the feet are drawn, px. Fades the shadow. */
  private liftPx = 0;
  private look: AvatarLook;
  private currentKey: string | null = null;
  private ambientTint = 0xffffff;
  /** Seconds of breathing, for the idle cycle. Visual only. */
  private idleSeconds = 0;
  /** The facing last drawn, and when a turn away from it began. */
  private drawnFacing: Facing | null = null;
  private turnElapsed = Infinity;
  private turnFrom: Facing = Facing.Right;

  constructor(
    scene: Phaser.Scene,
    container: Phaser.GameObjects.Container,
    private readonly art: AvatarArt,
    look: AvatarLook,
    private readonly options: PoseOptions,
  ) {
    const contract = AVATAR_SPRITE_CONTRACT;
    this.look = look;
    this.image = scene.add
      .image(0, 0, '__DEFAULT')
      /*
       * The contract states the origin in pixels and Phaser wants a fraction of the
       * canvas. Converting here rather than hardcoding a fraction means changing the
       * contract moves the avatar with it.
       */
      .setOrigin(contract.originX / contract.canvasWidth, contract.originY / contract.canvasHeight)
      .setVisible(false);

    /*
     * Added before the figure so that, at equal depth, it would still be underneath —
     * though it never is at equal depth: it takes the shadow band, below every entity.
     */
    if (scene.textures.exists(AVATAR_SHADOW_TEXTURE_KEY)) {
      const sheet = AVATAR_SHADOW_CONTRACT;
      this.shadow = scene.add
        .image(0, 0, AVATAR_SHADOW_TEXTURE_KEY)
        .setOrigin(sheet.originX / sheet.width, sheet.originY / sheet.height)
        .setBlendMode(Phaser.BlendModes.MULTIPLY)
        .setVisible(false);
      container.add(this.shadow);
      this.applyShadowAlpha();
    }
    container.add(this.image);
  }

  /** Wear a different appearance. The art for it is drawn in the background as it is needed. */
  setLook(look: AvatarLook): void {
    this.look = look;
    this.currentKey = null;
    this.art.prefetch(look);
  }

  /** The same ambient multiply the street and the cars are lit with. */
  setLighting(ambientTint: number): void {
    if (ambientTint === this.ambientTint) return;
    this.ambientTint = ambientTint;
    this.image.setTint(ambientTint);
    this.applyShadowAlpha();
  }

  /** The sun's strength, softened by how far off the ground the feet are. The car's curve. */
  private applyShadowAlpha(): void {
    this.shadow?.setAlpha(shadowAlphaFor(this.ambientTint) * shadowLiftScale(this.liftPx));
  }

  private hide(): void {
    this.image.setVisible(false);
    this.shadow?.setVisible(false);
  }

  /** Move and re-pose the avatar for a sim state. `deltaSeconds` is render time, for breathing and turning. */
  update(state: AvatarSimState, camera: CameraSnapshot, deltaSeconds = 0): void {
    const visible = isAvatarVisible(state);
    if (!visible) {
      this.hide();
      this.drawnFacing = null;
      return;
    }

    this.idleSeconds = state.state === PlayerState.Idle ? this.idleSeconds + deltaSeconds : 0;

    // A change of facing on foot plays the turn: round through the front view.
    const onFoot = state.state === PlayerState.Idle || state.state === PlayerState.Walking;
    if (this.drawnFacing !== null && state.facing !== this.drawnFacing && onFoot) {
      this.turnFrom = this.drawnFacing;
      this.turnElapsed = 0;
    }
    this.drawnFacing = state.facing;

    let frame = frameFor(state, this.options, this.idleSeconds);
    let flipFacing = state.facing;
    if (this.turnElapsed < TURN_SECONDS && onFoot) {
      const t = this.turnElapsed / TURN_SECONDS;
      // Old facing, part round; square to the camera; new facing, part round.
      frame = t < 1 / 3 ? TURN_FRAMES[0] : t < 2 / 3 ? TURN_FRAMES[1] : TURN_FRAMES[0];
      if (t < 1 / 3) flipFacing = this.turnFrom;
      this.turnElapsed += deltaSeconds;
    }

    const key = this.art.standing(this.look, frame);
    if (key === null) {
      this.hide();
      return;
    }
    if (key !== this.currentKey) {
      this.image.setTexture(key);
      this.currentKey = key;
    }

    const at = localPositionOnCamera({ xM: state.positionM, lateralM: state.lateralM, altitudeM: state.altitudeM }, camera);
    this.image
      .setVisible(true)
      .setPosition(at.x, at.y)
      .setFlipX(flipFacing === Facing.Left)
      .setDepth(depthFor(state.lateralM, DEPTH_BIAS.entity));

    if (this.shadow !== null) {
      // On the ground row, not under the feet: the two part company in the air.
      const ground = localPositionOnCamera({ xM: state.positionM, lateralM: state.lateralM, altitudeM: 0 }, camera);
      const lift = ground.y > at.y ? ground.y - at.y : 0;
      if (lift !== this.liftPx) {
        this.liftPx = lift;
        this.applyShadowAlpha();
      }
      this.shadow
        .setVisible(true)
        .setPosition(ground.x, ground.y)
        .setFlipX(flipFacing === Facing.Left)
        .setDepth(depthFor(state.lateralM, DEPTH_BIAS.shadow));
    }
  }

  destroy(): void {
    this.image.destroy();
    this.shadow?.destroy();
  }
}
