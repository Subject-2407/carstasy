/**
 * Drawing a vehicle from its parts.
 *
 * This is the whole of the client's knowledge about how a car looks, and it is
 * deliberately ignorant of what a car *is*. It takes a `ResolvedVehicle` — a list of
 * layers, already ordered, already told whether they take paint and whether they glow —
 * and turns it into display objects. It never asks what a turbo is, never branches on a
 * slot name, and never reads the simulation except to spin the wheels.
 *
 * That separation is the point of the exercise. Fitting a spoiler is a change to
 * `Vehicle.fitted`; the resolver turns that into one more entry in `spriteLayers`; this
 * adds one more image. No file in between learns a new noun.
 *
 * ## One container per car
 *
 * Every layer of a vehicle lives in the vehicle's own `Container`, which carries a
 * single world depth. Two things follow, and both matter:
 *
 * - **The depth budget is spent once.** `DEPTH_BIAS` allows ten integers between an
 *   entity and the effects above it, and a car can have a dozen layers. Ordering them
 *   against each other by world depth would have eaten the budget and then collided
 *   with the next car in the next lane.
 * - **Ordering is insertion order, which is deterministic.** Layers are added in
 *   ascending `layer`, and Phaser draws a container's children in list order. No sort,
 *   no ties to break, no dependence on whether a sort happens to be stable.
 *
 * ## Wheels are the one special case
 *
 * Everything else is one image at the shared origin. Wheels are two images at a fixed
 * axle offset, animated across six forged frames, and they mirror by negating that
 * offset — so the `wheel` slot delegates to `WheelView`, which already does all of
 * that. It is a special case in one place rather than a general mechanism nothing else
 * would ever use.
 */

import Phaser from 'phaser';
import type { ResolvedSpriteLayer, ResolvedVehicle } from '@carstasy/game-data';
import { getPaletteColour, partSpriteAssetId } from '@carstasy/game-data';
import type { Facing, PartSlot, VehicleModel } from '@carstasy/shared-types';
import type { VehicleSimState } from '@carstasy/physics';
import { WheelView } from './wheel-view.js';
import { wheelTextureKeys } from './wheel-motion.js';

/** White. What a tint means when nothing is tinting. */
const NO_TINT = 0xffffff;

const paletteTint = (paletteId: string): number =>
  Number.parseInt(getPaletteColour(paletteId).hex.slice(1), 16);

/** Multiply two packed RGB tints channel by channel, the way a shader would. */
function multiplyTint(a: number, b: number): number {
  const r = (((a >> 16) & 0xff) * ((b >> 16) & 0xff)) / 255;
  const g = (((a >> 8) & 0xff) * ((b >> 8) & 0xff)) / 255;
  const bl = ((a & 0xff) * (b & 0xff)) / 255;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

/** Which of a vehicle's lamps are lit right now. */
export interface VehicleLightState {
  headlights: boolean;
  brakeLights: boolean;
  /** Underglow, which is on whenever it is fitted and the player wants it. */
  underglow: boolean;
}

export interface VehicleViewOptions {
  /** Palette id the body is tinted with. Never a second copy of the artwork. */
  paintPaletteId: string;
}

interface Layer {
  slot: PartSlot | null;
  image: Phaser.GameObjects.Image;
  tintable: boolean;
  emissive: boolean;
}

/**
 * Texture keys a build needs, so `preload` can queue them without naming slots.
 *
 * Exported as a function of the build rather than of the model, because which textures
 * a car needs is a property of what is bolted to it. Mirrors `avatarTextureKeys` — the
 * scene asks the view what it will want and never maintains a list of its own.
 */
export function vehicleTextureKeys(build: ResolvedVehicle): readonly string[] {
  const keys: string[] = [];
  for (const layer of build.spriteLayers) {
    if (layer.slot === 'wheel') continue;
    keys.push(layer.assetId);
  }
  keys.push(...wheelTextureKeys(build.model, wheelVariantOf(build) ?? undefined));
  return keys;
}

/** The fitted wheel's variant name, or `null` when the factory wheel is on. */
function wheelVariantOf(build: ResolvedVehicle): string | null {
  const wheel = build.parts.find((part) => part.slot === 'wheel');
  return wheel?.sprite?.variant ?? null;
}

export class VehicleView {
  private readonly container: Phaser.GameObjects.Container;
  private layers: Layer[] = [];
  private wheels: WheelView | null = null;
  private paintTint: number;
  private ambientTint = NO_TINT;
  private lights: VehicleLightState = {
    headlights: false,
    brakeLights: false,
    underglow: true,
  };
  /**
   * How sooty the car is, `0..1`.
   *
   * The whole of cosmetic damage. There are no dent or scratch sprites, deliberately:
   * every one of them would have to be authored again for every body kit and every
   * future car, and a scuffed, darkened, smoking car reads as "that went badly" from
   * across the screen in a way a two-pixel dent never would.
   */
  private soot = 0;
  private visible = true;

  constructor(
    private readonly scene: Phaser.Scene,
    parent: Phaser.GameObjects.Container,
    private build: ResolvedVehicle,
    options: VehicleViewOptions,
  ) {
    this.paintTint = paletteTint(options.paintPaletteId);
    this.container = scene.add.container(0, 0);
    parent.add(this.container);
    this.assemble();
  }

  /** Build the layer stack. Called on construction and whenever the parts change. */
  private assemble(): void {
    for (const layer of this.layers) layer.image.destroy();
    this.wheels?.destroy();
    this.layers = [];
    this.wheels = null;
    this.container.removeAll(false);

    const { sprite } = this.build.model;
    const originX = sprite.origin.x / sprite.canvasWidth;
    const originY = sprite.origin.y / sprite.canvasHeight;

    for (const spec of this.build.spriteLayers) {
      if (spec.slot === 'wheel') {
        /*
         * Added at its own point in the stack rather than always last, so a caliper or a
         * wide arch can sit in front of the rim and a diffuser behind it, purely by
         * having a higher or lower layer number in the slot table.
         */
        this.wheels = new WheelView(
          this.scene,
          this.container,
          this.build.model,
          wheelVariantOf(this.build),
        );
        continue;
      }

      /*
       * A missing texture is drawn as nothing rather than as Phaser's magenta
       * placeholder. Art lands after data by design — the roadmap's whole decoupling
       * rule is that content must never block the engine — so a part whose sprite has
       * not been forged yet should leave the car looking stock, not broken.
       */
      if (!this.scene.textures.exists(spec.assetId)) continue;

      const image = this.scene.add.image(0, 0, spec.assetId).setOrigin(originX, originY);
      if (spec.emissive) image.setBlendMode(Phaser.BlendModes.ADD);
      this.container.add(image);
      this.layers.push({
        slot: spec.slot,
        image,
        tintable: spec.tintable,
        emissive: spec.emissive,
      });
    }

    this.applyTints();
    this.applyLights();
    this.container.setVisible(this.visible);
  }

  /** Swap in a new configuration, keeping position, paint and lighting. */
  rebuild(build: ResolvedVehicle): void {
    this.build = build;
    this.assemble();
  }

  /** Advance the wheels. On the **sim** clock, not the render clock. */
  advance(state: VehicleSimState, handbrake: boolean, deltaSeconds: number): void {
    this.wheels?.advance(state, handbrake, deltaSeconds);
  }

  /**
   * Place the car for this frame.
   *
   * `x` and `y` arrive already snapped by `localPositionOnCamera`, and are applied to
   * the container alone. Every layer sits at the container's origin, so none of them
   * rounds independently — which is exactly the whole-pixel jitter against a static
   * background that the shared-canvas contract exists to avoid.
   */
  render(x: number, y: number, depth: number, facing: Facing): void {
    this.container.setPosition(x, y).setDepth(depth);
    const flipped = facing === -1;
    for (const layer of this.layers) layer.image.setFlipX(flipped);
    this.wheels?.render(0, 0, depth, facing);
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.container.setVisible(visible);
  }

  setPaint(paletteId: string): void {
    const tint = paletteTint(paletteId);
    if (tint === this.paintTint) return;
    this.paintTint = tint;
    this.applyTints();
  }

  /**
   * Apply the world's ambient light, and how battered the car is.
   *
   * Vehicles were not ambient-lit at all before this: a car drove through midnight at
   * full daylight brightness while every building around it darkened. Paint and ambient
   * are pre-multiplied into one tint per layer rather than fighting over the single
   * tint channel Phaser gives an `Image` — which is why the two arrive together here
   * instead of through separate setters that would each overwrite the other.
   */
  setLighting(ambientTint: number, soot: number): void {
    const clampedSoot = soot < 0 ? 0 : soot > 1 ? 1 : soot;
    if (ambientTint === this.ambientTint && clampedSoot === this.soot) return;
    this.ambientTint = ambientTint;
    this.soot = clampedSoot;
    this.applyTints();
  }

  setLights(lights: VehicleLightState): void {
    if (
      lights.headlights === this.lights.headlights &&
      lights.brakeLights === this.lights.brakeLights &&
      lights.underglow === this.lights.underglow
    ) {
      return;
    }
    this.lights = { ...lights };
    this.applyLights();
  }

  private applyTints(): void {
    /*
     * Soot darkens toward the deepest ink step rather than toward black, for the same
     * reason the palette's own outline ramp never reaches black: a true black hole in a
     * pixel-art frame reads as a missing sprite, not as a dirty car.
     */
    const sootFloor = paletteTint('ink_02');
    const sootTint = multiplyTint(
      NO_TINT,
      lerpTint(NO_TINT, sootFloor, this.soot * SOOT_MAX_DARKENING),
    );

    for (const layer of this.layers) {
      if (layer.emissive) {
        /*
         * A lamp multiplied by the night it is pushing back is dimmest at midnight,
         * which is exactly backwards. Emissive layers are declared on the part and
         * skipped here by that declaration — never by a condition someone has to
         * remember to update when a new glowing thing is added.
         */
        layer.image.clearTint();
        continue;
      }
      const base = layer.tintable ? this.paintTint : NO_TINT;
      layer.image.setTint(multiplyTint(multiplyTint(base, this.ambientTint), sootTint));
    }
  }

  private applyLights(): void {
    for (const layer of this.layers) {
      if (!layer.emissive) continue;
      const on =
        layer.slot === 'headlight'
          ? this.lights.headlights
          : layer.slot === 'taillight'
            ? this.lights.brakeLights || this.lights.headlights
            : this.lights.underglow;
      layer.image.setVisible(on);
    }
  }

  /** Whether either axle is marking the road, for the skid VFX and tyre audio. */
  get skidding(): { front: boolean; rear: boolean } {
    return this.wheels?.skidding ?? { front: false, rear: false };
  }

  /** Where the car's bonnet is, in container-local pixels — where smoke comes from. */
  get bonnetOffsetPx(): { x: number; y: number } {
    const { sprite } = this.build.model;
    const hood = sprite.attachmentPoints.hood;
    if (hood === undefined) return { x: 0, y: -sprite.canvasHeight / 4 };
    return { x: hood.x - sprite.origin.x, y: hood.y - sprite.origin.y };
  }

  get model(): VehicleModel {
    return this.build.model;
  }

  /** The layers currently drawn, for the debug panel and for tests. */
  get drawnLayers(): readonly ResolvedSpriteLayer[] {
    return this.build.spriteLayers;
  }

  destroy(): void {
    for (const layer of this.layers) layer.image.destroy();
    this.wheels?.destroy();
    this.container.destroy();
  }
}

/**
 * How far soot is allowed to darken a car at total cosmetic ruin.
 *
 * Short of the ink step it is heading for. A completely black car would lose its
 * silhouette against a night street, and the point of the effect is that the car still
 * reads as *your* car, only in a worse state.
 */
const SOOT_MAX_DARKENING = 0.55;

/** Blend two packed RGB tints. Used only for soot, which is a darkening, not a light. */
function lerpTint(from: number, to: number, t: number): number {
  const mix = (shift: number): number => {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    return Math.round(a + (b - a) * t) & 0xff;
  };
  return (mix(16) << 16) | (mix(8) << 8) | mix(0);
}

/** The asset id of one part's artwork on one vehicle. Re-exported for `preload`. */
export { partSpriteAssetId };
