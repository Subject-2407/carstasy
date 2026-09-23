/**
 * Rolling wheels: the sprites.
 *
 * Two images over the body's arches, both the same forged texture, each turned to its
 * own axle's angle. One sprite per rim rather than a flip-book — see `wheel-motion.ts`
 * for why that trade flipped when the render scale doubled.
 *
 * The wheel is the only part of a vehicle that is **not** on the shared vehicle canvas,
 * and rotation is the whole reason. A sprite turns about its own origin, so a wheel
 * drawn at its axle position on a 256x128 canvas whose origin is the car's
 * ground-contact centreline would swing round the car rather than spin in place.
 * `VehicleSpriteContract.wheelCanvas` gives it a small square canvas with the axle at
 * the middle instead, and the axle *positions* still come from the vehicle's own
 * `wheelCentres` — so nothing about alignment or swappability changes.
 *
 * All the arithmetic lives in `wheel-motion.ts`; this file only places what that
 * decides.
 */

import Phaser from 'phaser';
import type { VehicleModel } from '@carstasy/shared-types';
import { Facing } from '@carstasy/shared-types';
import type { VehicleSimState } from '@carstasy/physics';
import { advanceWheels, wheelAngleRadians, wheelTextureKey } from './wheel-motion.js';
import type { WheelAngles } from './wheel-motion.js';

export { advanceWheels, wheelAngleRadians, wheelTextureKey } from './wheel-motion.js';
export type { WheelAngles } from './wheel-motion.js';

/**
 * The pair of wheel sprites for one car.
 *
 * Both are the same texture. Where each one goes is its axle's offset from the
 * vehicle's own origin, taken straight from `sprite.wheelCentres`, so the art and the
 * metadata cannot drift apart.
 */
export class WheelView {
  private readonly front: Phaser.GameObjects.Image;
  private readonly rear: Phaser.GameObjects.Image;
  /** Axle offsets from the vehicle origin, in native pixels. */
  private readonly frontOffset: { x: number; y: number };
  private readonly rearOffset: { x: number; y: number };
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
     * rebuilding the key from a part lookup each time would be work for an answer that
     * only changes when somebody visits a garage.
     */
    variant: string | null = null,
  ) {
    const key = variant === null ? wheelTextureKey(model) : wheelTextureKey(model, variant);

    // Centre origin: the axle is the middle of the wheel canvas, and it is what the
    // sprite rotates about.
    const make = (): Phaser.GameObjects.Image => scene.add.image(0, 0, key).setOrigin(0.5, 0.5);

    this.front = make();
    this.rear = make();
    container.add(this.rear);
    container.add(this.front);

    const { origin, wheelCentres } = model.sprite;
    const offsetOf = (index: number): { x: number; y: number } => {
      const centre = wheelCentres[index];
      if (centre === undefined) return { x: 0, y: 0 };
      return { x: centre.x - origin.x, y: centre.y - origin.y };
    };
    this.frontOffset = offsetOf(0);
    this.rearOffset = offsetOf(1);
  }

  /** Advance the rotation. Separate from `render` so it can run on the sim's clock. */
  advance(state: VehicleSimState, handbrake: boolean, deltaSeconds: number): void {
    this.angles = advanceWheels(this.angles, state, this.model, handbrake, deltaSeconds);
  }

  /** Place and turn both wheels for a car drawn at `x`, `y` with the given depth. */
  render(x: number, y: number, depth: number, facing: Facing): void {
    const flipped = facing === Facing.Left;
    const direction = flipped ? -1 : 1;

    /*
     * A mirrored car turns its wheels the other way on screen for the same road speed,
     * so the angle is negated with the facing rather than the sprite being flipped. A
     * `setFlipX` on a rotated image mirrors the rotation too, which sends the wheels
     * backwards the moment the car turns round — the one bug this arrangement is prone
     * to, and the reason the wheel is drawn radially symmetric enough not to need a
     * flip in the first place.
     *
     * **This is the only place the facing is applied.** `wheel-motion.ts` counts both
     * axles in the car's own frame, so one negation here is right for both. It used to
     * be right for only one: the free axle was counted in world x, which already carried
     * the sign of travel, and negating it a second time spun the rear of a left-facing
     * car backwards.
     */
    const place = (
      image: Phaser.GameObjects.Image,
      offset: { x: number; y: number },
      turns: number,
    ): void => {
      image
        .setPosition(Math.round(x + offset.x * direction), Math.round(y + offset.y))
        .setRotation(wheelAngleRadians(turns) * direction)
        .setDepth(depth);
    };

    place(this.rear, this.rearOffset, this.angles.rearTurns);
    place(this.front, this.frontOffset, this.angles.frontTurns);
  }

  /** Whether either axle is marking the road, for the skid VFX and tyre audio. */
  get skidding(): { front: boolean; rear: boolean } {
    return { front: this.angles.frontSkidding, rear: this.angles.rearSkidding };
  }

  /**
   * Light the rims with the world's own ambient, the way every panel above them is lit.
   *
   * They were the one thing on a car that was not. A rim is not on the shared canvas and
   * so is not in `VehicleView`'s layer list, and being outside the loop meant being
   * outside the tint — four wheels at noon brightness under a car that had gone dark,
   * which at midnight read as the car hovering over two glowing discs.
   *
   * Takes one pre-multiplied tint rather than an ambient and a soot level, for the same
   * reason the layers do: Phaser gives an `Image` a single tint channel, and two setters
   * would each undo the other.
   */
  setTint(tint: number): void {
    this.front.setTint(tint);
    this.rear.setTint(tint);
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
