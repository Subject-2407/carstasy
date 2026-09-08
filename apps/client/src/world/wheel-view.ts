/**
 * Rolling wheels: the sprites.
 *
 * Two images laid over the body's own baked wheels, each showing a pre-rendered
 * rotation frame from the forge. Frames rather than `setRotation`, because rotating a
 * texture by an arbitrary angle resamples it and softens every pixel — which the architecture contract
 * invariant 8 forbids, and which on a twelve-pixel rim is the difference between a
 * wheel and a grey smudge.
 *
 * All the arithmetic lives in `wheel-motion.ts`; this file only places what that
 * decides.
 */

import Phaser from 'phaser';
import type { VehicleModel } from '@carstasy/shared-types';
import { Facing } from '@carstasy/shared-types';
import type { VehicleSimState } from '@carstasy/physics';
import { advanceWheels, wheelFrameFor, wheelTextureKeys } from './wheel-motion.js';
import type { WheelAngles } from './wheel-motion.js';

export { WHEEL_FRAME_COUNT, advanceWheels, wheelFrameFor, wheelTextureKeys } from './wheel-motion.js';
export type { WheelAngles } from './wheel-motion.js';

/** The forged wheel sprite sits at the front wheel centre on the shared canvas. */
const WHEEL_SPRITE_INDEX = 0;

/**
 * The pair of wheel sprites for one car.
 *
 * Both are the same forged sprite on the shared vehicle canvas, drawn at the front
 * wheel's position. The rear one is simply shifted along by the wheelbase, which is why
 * the forge produces one wheel rather than a set per corner.
 */
export class WheelView {
  private readonly front: Phaser.GameObjects.Image;
  private readonly rear: Phaser.GameObjects.Image;
  private readonly rearOffsetPx: number;
  private angles: WheelAngles = {
    frontTurns: 0,
    rearTurns: 0,
    frontSkidding: false,
    rearSkidding: false,
  };

  constructor(
    scene: Phaser.Scene,
    container: Phaser.GameObjects.Container,
    private readonly model: VehicleModel,
    /**
     * Which rim is fitted. `null` means the factory one.
     *
     * Held rather than re-derived per frame: `render` runs sixty times a second and
     * rebuilding the key list from a part lookup each time would be work for an answer
     * that only changes when somebody visits a garage.
     */
    private readonly variant: string | null = null,
  ) {
    const { sprite } = model;
    const keys = this.keys();
    const first = keys[0] as string;

    const make = (): Phaser.GameObjects.Image =>
      scene.add
        .image(0, 0, first)
        .setOrigin(sprite.origin.x / sprite.canvasWidth, sprite.origin.y / sprite.canvasHeight);

    this.front = make();
    this.rear = make();
    container.add(this.rear);
    container.add(this.front);

    const wheels = sprite.wheelCentres;
    const front = wheels[WHEEL_SPRITE_INDEX] as { x: number; y: number } | undefined;
    const rear = wheels[1] as { x: number; y: number } | undefined;
    this.rearOffsetPx = front === undefined || rear === undefined ? 0 : rear.x - front.x;
  }

  /** Advance the rotation. Separate from `render` so it can run on the sim's clock. */
  advance(state: VehicleSimState, handbrake: boolean, deltaSeconds: number): void {
    this.angles = advanceWheels(this.angles, state, this.model, handbrake, deltaSeconds);
  }

  /** Place and frame both wheels for a car drawn at `x`, `y` with the given depth. */
  render(x: number, y: number, depth: number, facing: Facing): void {
    const flipped = facing === Facing.Left;
    // Mirrored with the body, so the rear wheel stays at the rear either way round.
    const rearX = x + (flipped ? -this.rearOffsetPx : this.rearOffsetPx);

    const keys = this.keys();
    const frontKey = keys[wheelFrameFor(this.angles.frontTurns)] as string;
    const rearKey = keys[wheelFrameFor(this.angles.rearTurns)] as string;

    this.front
      .setTexture(frontKey)
      .setFlipX(flipped)
      .setPosition(Math.round(x), Math.round(y))
      .setDepth(depth);
    this.rear
      .setTexture(rearKey)
      .setFlipX(flipped)
      .setPosition(Math.round(rearX), Math.round(y))
      .setDepth(depth);
  }

  private keys(): string[] {
    return this.variant === null
      ? wheelTextureKeys(this.model)
      : wheelTextureKeys(this.model, this.variant);
  }

  /** Whether either axle is marking the road, for the skid VFX and tyre audio. */
  get skidding(): { front: boolean; rear: boolean } {
    return { front: this.angles.frontSkidding, rear: this.angles.rearSkidding };
  }

  setVisible(visible: boolean): void {
    this.front.setVisible(visible);
    this.rear.setVisible(visible);
  }

  destroy(): void {
    this.front.destroy();
    this.rear.destroy();
  }
}
