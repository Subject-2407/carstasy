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
 *
 * ## The shadow is not in the container, and that is the point
 *
 * Everything above is the *car*. The shadow belongs to the **ground**, so it is a
 * sibling of the container rather than a child of it: its own display object, its own
 * depth just under the car's lateral band, positioned from the ground row rather than
 * from the car's. A car that leaves the road — a ramp, a kerb, a jump — rises and its
 * shadow stays on the tarmac, fading as it goes, which is the whole reason the architecture contract
 * lists the shadow as an exception to the shared canvas in the first place. As a child
 * it was welded to the car and rose with it, which read as a decal.
 *
 * **It multiplies the road instead of covering it.** A shadow is not a dark thing lying
 * on the ground, it is less light reaching the ground, and the difference shows at
 * night. Drawn normally it was the one sprite in the frame nobody had ambient-lit: a
 * blue-grey blob at noon brightness sitting on a road the hour had already darkened and
 * turned blue, which at midnight was the most saturated thing under the car. Multiplied,
 * it has no colour of its own at all — it darkens whatever is beneath it, so it is cool
 * over cold asphalt, warm under a sodium lamp, and at midnight a faint dimming of an
 * already dark street rather than a blue patch. Nothing has to tint it to keep it in
 * step with the world, because it is made of the world.
 *
 * ## Lamps are bodywork, and light is drawn over them
 *
 * A headlight or a tail lamp is a **panel**, cut from the same master drawing as the
 * bonnet next to it, and it is drawn like one: always there, ambient-lit, taking its
 * place in the silhouette. What being lit adds is an additive copy of that same texture
 * over the top — the lens pixels are already the brightest thing on the panel, so they
 * blow out and the dark housing around them barely moves.
 *
 * Both halves of that were previously one image with `ADD` on it permanently, and both
 * failure modes followed from it. Off, the panel was *hidden*, which left a hole in the
 * bodywork with the almost-black backdrop showing through — a car with two black
 * rectangles at noon. On, it was the topmost child of the container, so the additive
 * blend mode was still set when Phaser composited the container's post-FX target, and
 * the entire car was drawn additively over the street: the translucent car that appeared
 * the instant you touched the brakes.
 */

import Phaser from 'phaser';
import type { ResolvedSpriteLayer, ResolvedVehicle } from '@carstasy/game-data';
import {
  PIXELS_PER_METER,
  VEHICLE_SHADOW_CONTRACT,
  getPaletteColour,
  partSpriteAssetId,
} from '@carstasy/game-data';
import type { Facing, PartSlot, VehicleModel } from '@carstasy/shared-types';
import type { VehicleSimState } from '@carstasy/physics';
import { WheelView } from './wheel-view.js';
import { emissiveGlowAlphaFor } from './ambient-light.js';
import { shadowAlphaFor, shadowLiftScale } from './ground-shadow.js';
import { ensureHeadlightBeamForTexture } from './light-textures.js';
import type { HeadlightBeamProfile } from './light-textures.js';
import { wheelTextureKey } from './wheel-motion.js';
import {
  advanceTurnTransition,
  createTurnTransitionState,
  evaluateTurnTransition,
} from './turn-transition.js';
import type { TurnTransitionPose, TurnTransitionState } from './turn-transition.js';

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
  /** True when high-beam headlights are active (implies `headlights` is on). */
  highBeams?: boolean;
  brakeLights: boolean;
  /** Underglow, which is on whenever it is fitted and the player wants it. */
  underglow: boolean;
}

/**
 * Where the road is under a car, and how deep to draw what is lying on it.
 *
 * Passed in rather than derived, because the caller already has both: it converts the
 * car's pose to screen space once and knows the depth banding. Deriving them in here
 * would be a second copy of `world-geometry`'s arithmetic, and a second copy is how a
 * shadow ends up a pixel off the road it is supposed to be lying on.
 */
export interface VehicleGroundPose {
  /** Screen y of the car's own lateral position at zero altitude. */
  y: number;
  /** Draw depth for the shadow: the car's lateral band, just under the car itself. */
  depth: number;
}

interface Layer {
  slot: PartSlot | null;
  textureKey: string;
  image: Phaser.GameObjects.Image;
  tintable: boolean;
  emissive: boolean;
  /**
   * A tint of this layer's own, independent of the paint.
   *
   * Only the glazing has one. Glass is a second material with two dials — a film colour
   * and a darkness — that a player sets separately from the body colour, and `tintable`
   * cannot say that: it is a yes/no about the *paint*.
   */
  tintPaletteId: string | null;
  /**
   * An additive copy of this layer's own texture, drawn over it while the lamp is lit.
   * `null` for everything that is not a lamp.
   *
   * The same arrangement `street-view.ts` gives a traffic signal: the head is an
   * ordinary sprite and the lens is additive over it. One texture, two draws — never a
   * second "lit" asset, which invariant 7 forbids and which would have to be authored
   * again for every aftermarket lamp in the catalogue.
   */
  glow: Phaser.GameObjects.Image | null;
}

/**
 * The slots whose artwork contains a lens that can be lit.
 *
 * A list rather than a flag on the part, because *being a lamp* is a property of the
 * slot — every headlight is a headlight — while `emissive` is a property of one
 * particular sprite. Underglow is emissive and is not a lamp: it is light and nothing
 * else, with no housing to draw when it is off.
 */
const LAMP_SLOTS: ReadonlySet<PartSlot> = new Set<PartSlot>(['headlight', 'taillight']);

/**
 * How hard a lit lens is pushed over its own housing.
 *
 * Additive, so these are how much of the lens's own colour is added back on top of
 * itself. A tail lamp has two levels and that difference is information the player
 * behind is reading: the marker level says the lights are on, the brake level says the
 * car in front is slowing down, and they have to be told apart at a glance.
 */
const LAMP_GLOW = Object.freeze({
  headlight: 0.82,
  headlightHigh: 1,
  /** Tail lamps as running lights: lit, but not shouting. */
  taillightMarker: 0.35,
  taillightBrake: 1,
});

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
  const variant = wheelVariantOf(build);
  keys.push(variant === null ? wheelTextureKey(build.model) : wheelTextureKey(build.model, variant));
  keys.push(shadowTextureKey(build.model));
  keys.push(backdropTextureKey(build.model));
  keys.push(cabinTextureKey(build.model));
  return keys;
}

/**
 * Where a vehicle's cabin lives: `sprites/base/cabin.png`. The seats, the wheel and the
 * dash, drawn sparse, over the backdrop and under the people sitting in it.
 *
 * The backdrop has holes where the glass is, so what shows through a window is this, the
 * occupants, and past them the street on the far side of the car. A vehicle with no cabin
 * artwork simply shows the street.
 */
function cabinTextureKey(model: ResolvedVehicle['model']): string {
  return `${model.id}_cabin`;
}

/**
 * Where a vehicle's backdrop lives. `sprites/base/backdrop.png`, by the usual rule.
 *
 * An almost-black block under the whole stack, with the cabin drawn on it. The wheel
 * openings are *holes* in the bodywork rather than dark painted into a panel — six
 * versions tried the latter and every one left a few pixels where a straight edge met a
 * round one and the street showed through the car — and a window is a hole with glass in
 * it. This is what shows through both.
 *
 * Not a part, for the same reason the shadow is not: nothing can be fitted to it, and a
 * catalogue entry must not be able to replace the thing that stops the car having holes.
 */
function backdropTextureKey(model: ResolvedVehicle['model']): string {
  return `${model.id}_backdrop`;
}

/** Where a vehicle's ground shadow lives. `sprites/base/shadow.png`, by the usual rule. */
function shadowTextureKey(model: ResolvedVehicle['model']): string {
  return `${model.id}_shadow`;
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
  private shadow: Phaser.GameObjects.Image | null = null;
  private backdrop: Phaser.GameObjects.Image | null = null;
  private cabin: Phaser.GameObjects.Image | null = null;
  /**
   * The people inside, drawn over the cabin and **under the bodywork**.
   *
   * Under every panel rather than just under the glass: an occupant texture is a whole
   * seated person on the car's canvas, and the doors are what hide their legs. Only the
   * glass is see-through, so only what is behind the glass shows — the same arrangement
   * that makes the backdrop's holes work.
   */
  private occupants: Phaser.GameObjects.Image[] = [];
  private occupantKeys: readonly string[] = [];
  /** How far off the road the car is drawn, native pixels. Fades the shadow. */
  private liftPx = 0;
  private paintTint: number;
  private ambientTint = NO_TINT;
  private lights: VehicleLightState = {
    headlights: false,
    highBeams: false,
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
  private headlightBeam: HeadlightBeamProfile | null = null;
  private headlightHighBeam: HeadlightBeamProfile | null = null;
  private turnTransition: TurnTransitionState | null = null;
  private pendingTurnApexBurst = false;
  private appliedBodyOffsetY = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    /**
     * The world-space container everything is drawn into.
     *
     * Held, not just used once, because the shadow is parented to it directly rather
     * than to the car's own container — see the note at the top of the file.
     */
    private readonly parent: Phaser.GameObjects.Container,
    private build: ResolvedVehicle,
  ) {
    this.paintTint = paletteTint(build.paintPaletteId);
    this.container = scene.add.container(0, 0);
    parent.add(this.container);
    this.assemble();
  }

  /**
   * The car's own root display container (panels, cabin, occupant, wheels, lamp glows —
   * excluding the ground shadow, which remains on the road).
   */
  get displayContainer(): Phaser.GameObjects.Container {
    return this.container;
  }

  /** Build the layer stack. Called on construction and whenever the parts change. */
  private assemble(): void {
    for (const layer of this.layers) {
      layer.image.destroy();
      layer.glow?.destroy();
    }
    this.wheels?.destroy();
    this.shadow?.destroy();
    this.backdrop?.destroy();
    this.cabin?.destroy();
    for (const occupant of this.occupants) occupant.destroy();
    this.layers = [];
    this.wheels = null;
    this.shadow = null;
    this.backdrop = null;
    this.cabin = null;
    this.occupants = [];
    this.container.removeAll(false);

    const { sprite } = this.build.model;
    const originX = sprite.origin.x / sprite.canvasWidth;
    const originY = sprite.origin.y / sprite.canvasHeight;
    // Lowering ride height drops the bodywork/cabin over the wheels while the tyres
    // remain planted on the asphalt at y = 0. Integer-snapped to keep pixels crisp.
    const dropY = this.bodyDropPx;

    /*
     * The shadow goes into the **parent**, not into the car.
     *
     * It is a sprite rather than pixels baked into the body for the same reason there
     * are no day/night duplicates anywhere else: a shadow is a
     * lighting result, and it has to be able to fade, harden and disappear as the sun
     * moves. Not part of `spriteLayers`, because it is not a *part* — nothing can be
     * fitted to the shadow slot and no catalogue entry should be able to replace it.
     *
     * And not a child of the car either. Inside the container it inherited the car's
     * position, its facing and anything applied to the container as a whole, which made
     * it a decal on the underside of the bodywork rather than a mark on the road. Out
     * here it carries its own position and its own depth, and the day a light source has
     * a direction it can be offset and stretched away from the car without the car
     * moving with it.
     */
    const shadowKey = shadowTextureKey(this.build.model);
    if (this.scene.textures.exists(shadowKey)) {
      /*
       * Its own origin, from its own contract. It was taking the *vehicle's* — which is
       * a fraction of a 256-pixel-tall sheet applied to a sixteen-pixel one, and landed
       * the contact line a pixel below where `VEHICLE_SHADOW_CONTRACT` says it is. A
       * sprite on its own canvas has to be given that canvas's numbers.
       */
      this.shadow = this.scene.add
        .image(0, 0, shadowKey)
        .setOrigin(
          VEHICLE_SHADOW_CONTRACT.originX / VEHICLE_SHADOW_CONTRACT.width,
          VEHICLE_SHADOW_CONTRACT.originY / VEHICLE_SHADOW_CONTRACT.height,
        )
        .setBlendMode(Phaser.BlendModes.MULTIPLY);
      this.parent.add(this.shadow);
    }

    /*
     * Then the backdrop, over the shadow and under every panel. It is oversized on
     * purpose — much larger than the stock wheel opening, so that a wider arch still has
     * something behind it — and every pixel of it that is not in a hole is covered by a
     * panel drawn on top, so oversizing costs nothing.
     */
    const backdropKey = backdropTextureKey(this.build.model);
    if (this.scene.textures.exists(backdropKey)) {
      this.backdrop = this.scene.add.image(0, dropY, backdropKey).setOrigin(originX, originY);
      this.container.add(this.backdrop);
    }
    const cabinKey = cabinTextureKey(this.build.model);
    if (this.scene.textures.exists(cabinKey)) {
      this.cabin = this.scene.add.image(0, dropY, cabinKey).setOrigin(originX, originY);
      this.container.add(this.cabin);
    }
    for (const key of this.occupantKeys) {
      if (!this.scene.textures.exists(key)) continue;
      const occupant = this.scene.add.image(0, dropY, key).setOrigin(originX, originY);
      this.container.add(occupant);
      this.occupants.push(occupant);
    }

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

      const image = this.scene.add.image(0, dropY, spec.assetId).setOrigin(originX, originY);
      if (spec.emissive) image.setBlendMode(Phaser.BlendModes.ADD);
      if (spec.opacity < 1) image.setAlpha(spec.opacity);
      this.container.add(image);

      /*
       * A lamp gets a second, additive copy of itself immediately above the panel, off
       * until something lights it. Drawn from the same texture on purpose: the lens is
       * already the brightest region of the artwork, so adding it to itself blows the
       * lens out while the ink housing around it hardly moves. A lamp fitted from the
       * catalogue tomorrow lights up with no extra asset and no code.
       *
       * Headlights sort highest of anything on a car, so this glow is usually the
       * container's **last** child, and Phaser leaves the blend mode it set in place
       * when the container finishes. Every render path that follows resets it — except
       * a post-FX pipeline, which composites the container's own render target then and
       * there. **Do not attach one to this container** without giving the stack a
       * normal-blended child to finish on; that is precisely what turned the whole car
       * translucent the moment the brake lights came on.
       */
      const glow =
        spec.slot !== null && LAMP_SLOTS.has(spec.slot)
          ? this.scene.add
              .image(0, dropY, spec.assetId)
              .setOrigin(originX, originY)
              .setBlendMode(Phaser.BlendModes.ADD)
              .setVisible(false)
          : null;
      if (glow !== null) this.container.add(glow);

      this.layers.push({
        slot: spec.slot,
        textureKey: spec.assetId,
        image,
        tintable: spec.tintable,
        emissive: spec.emissive,
        tintPaletteId: spec.tintChannel === null ? null : spec.tintPaletteId,
        glow,
      });
    }

    const headlightLayer = this.layers.find((layer) => layer.slot === 'headlight');
    const headlightFallback = {
      x: this.headlightOffsetPx.x,
      y: this.headlightOffsetPx.y - this.bodyDropPx,
    };
    this.headlightBeam = ensureHeadlightBeamForTexture(
      this.scene,
      headlightLayer?.textureKey ?? null,
      sprite.origin,
      headlightFallback,
      'low',
    );
    this.headlightHighBeam = ensureHeadlightBeamForTexture(
      this.scene,
      headlightLayer?.textureKey ?? null,
      sprite.origin,
      headlightFallback,
      'high',
    );

    this.applyTints();
    this.applyLights();
    this.appliedBodyOffsetY = 0;
    this.container.setVisible(this.visible);
    this.shadow?.setVisible(this.visible);
  }

  /**
   * Swap in a new configuration, keeping position and lighting.
   *
   * The paint comes along with it. Colour is a fitted part now, so a repaint arrives
   * here as an ordinary rebuild rather than through a setter of its own — which is what
   * makes fitting a colour work with no case for it anywhere in the renderer.
   */
  rebuild(build: ResolvedVehicle): void {
    this.build = build;
    this.paintTint = paletteTint(build.paintPaletteId);
    this.assemble();
  }

  /** Advance the wheels and yaw turn transition. On the **sim** clock, not the render clock. */
  advance(state: VehicleSimState, handbrake: boolean, deltaSeconds: number): void {
    this.wheels?.advance(state, handbrake, deltaSeconds);
    if (this.turnTransition === null) {
      this.turnTransition = createTurnTransitionState(state.facing);
    } else {
      this.turnTransition = advanceTurnTransition(
        this.turnTransition,
        {
          facing: state.facing,
          velocityMs: state.velocityMs,
          turnaroundArcRemainingSeconds: state.direction.turnaroundArcRemainingSeconds,
          turnaroundSlipRemainingSeconds: state.direction.turnaroundSlipRemainingSeconds,
          spinTurns: state.direction.spinTurns,
          spinPhaseTurns: state.direction.spinPhaseTurns,
        },
        deltaSeconds,
      );
      if (this.turnTransition.apexBurst) {
        this.pendingTurnApexBurst = true;
      }
    }
  }

  /** Consume a one-shot turn-apex burst flag (true once per facing flip across render frames). */
  consumeTurnApexBurst(): boolean {
    if (!this.pendingTurnApexBurst) return false;
    this.pendingTurnApexBurst = false;
    return true;
  }

  /** Current visual yaw transition pose (scale, squat, apex-synced facing, light factor). */
  get turnPose(): TurnTransitionPose {
    if (this.turnTransition === null) {
      return evaluateTurnTransition(createTurnTransitionState());
    }
    return evaluateTurnTransition(this.turnTransition);
  }

  /**
   * Who is sitting in the car: one texture per visible occupant, or none.
   *
   * Each is drawn on the car's own canvas at its own origin like every other layer, so a
   * seated avatar needs no offsets — it is drawn where it sits. Rebuilds the stack only
   * when the list actually changes.
   */
  setOccupants(textureKeys: readonly string[]): void {
    if (textureKeys.length === this.occupantKeys.length && textureKeys.every((key, i) => key === this.occupantKeys[i])) return;
    this.occupantKeys = [...textureKeys];
    this.assemble();
  }

  /** The texture of the glass this car is fitted with: the only place an occupant shows. */
  get glassTextureKey(): string | null {
    return this.build.spriteLayers.find((layer) => layer.slot === 'window')?.assetId ?? null;
  }

  /**
   * Place the car for this frame.
   *
   * `x` and `y` arrive already snapped by `localPositionOnCamera`, and are applied to
   * the container alone. Every layer sits at the container's origin, so none of them
   * rounds independently — which is exactly the whole-pixel jitter against a static
   * background that the shared-canvas contract exists to avoid.
   */
  render(x: number, y: number, depth: number, facing: Facing, ground: VehicleGroundPose): void {
    if (this.turnTransition === null) {
      this.turnTransition = createTurnTransitionState(facing);
    }
    const pose = evaluateTurnTransition(this.turnTransition);
    const visualFacing = pose.visualFacing;

    this.container.setPosition(x, y).setDepth(depth).setScale(pose.scaleX, 1);
    if (pose.bodyOffsetY !== this.appliedBodyOffsetY) {
      this.appliedBodyOffsetY = pose.bodyOffsetY;
      this.applyBodyY();
    }

    const flipped = visualFacing === -1;
    for (const layer of this.layers) {
      layer.image.setFlipX(flipped);
      layer.glow?.setFlipX(flipped);
    }
    this.backdrop?.setFlipX(flipped);
    this.cabin?.setFlipX(flipped);
    for (const occupant of this.occupants) occupant.setFlipX(flipped);
    this.wheels?.render(0, 0, depth, visualFacing);

    /*
     * The shadow is placed from the ground row, not from the car's. The two are the same
     * number for a car on the road and they are not the same number for a car that has
     * left it, which is the whole reason it is drawn out here.
     *
     * Its x is the car's, for now. When a light source gains a direction, this is the
     * one line that has to change — nothing else in the stack assumes the two are
     * vertically aligned.
     */
    if (this.shadow !== null) {
      const lift = y < ground.y ? ground.y - y : 0;
      if (lift !== this.liftPx) {
        this.liftPx = lift;
        this.applyShadowAlpha();
      }
      this.shadow
        .setPosition(x, ground.y)
        .setDepth(ground.depth)
        .setFlipX(flipped)
        .setScale(pose.shadowScaleX, 1);
    }
  }

  /** Shift bodywork layers vertically for ride height + turn suspension squat while wheels stay grounded. */
  private applyBodyY(): void {
    const bodyY = this.bodyDropPx + this.appliedBodyOffsetY;
    this.backdrop?.setY(bodyY);
    this.cabin?.setY(bodyY);
    for (const occupant of this.occupants) occupant.setY(bodyY);
    for (const layer of this.layers) {
      layer.image.setY(bodyY);
      layer.glow?.setY(bodyY);
    }
  }

  setVisible(visible: boolean): void {
    this.visible = visible;
    this.container.setVisible(visible);
    this.shadow?.setVisible(visible);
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
    const lightChanged = ambientTint !== this.ambientTint;
    this.ambientTint = ambientTint;
    this.soot = clampedSoot;
    this.applyTints();
    // The hour decides how hard a lit lens may be pushed, so moving it re-runs the
    // lamps as well. Guarded on the light alone: soot does not dim a headlight.
    if (lightChanged) this.applyLights();
  }

  setLights(lights: VehicleLightState): void {
    const highBeams = lights.headlights && lights.highBeams === true;
    if (
      lights.headlights === this.lights.headlights &&
      highBeams === (this.lights.highBeams === true) &&
      lights.brakeLights === this.lights.brakeLights &&
      lights.underglow === this.lights.underglow
    ) {
      return;
    }
    this.lights = { ...lights, highBeams };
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

    this.applyShadowAlpha();
    /*
     * The backdrop and the cabin take the ambient light like everything else. They are
     * the inside of the car and the dark behind the wheels; a cabin that stayed at noon
     * brightness through midnight would glow through the glass.
     */
    this.backdrop?.setTint(multiplyTint(NO_TINT, this.ambientTint));
    this.cabin?.setTint(multiplyTint(NO_TINT, this.ambientTint));
    for (const occupant of this.occupants) occupant.setTint(multiplyTint(NO_TINT, this.ambientTint));
    /*
     * The rims take exactly what an untinted panel takes: the world's light and the soot
     * on the car, and no paint — a wheel has its own finish and is never the body colour.
     * They are tinted here rather than in `WheelView` so there is one expression of "what
     * colour is this car right now" instead of two that can drift apart.
     */
    this.wheels?.setTint(multiplyTint(multiplyTint(NO_TINT, this.ambientTint), sootTint));

    for (const layer of this.layers) {
      /*
       * Light is never multiplied by the night it is pushing back. An emissive layer's
       * artwork and a lamp's additive glow are both exempt, and both by declaration —
       * never by a condition someone has to remember to update when a new glowing thing
       * is added to the catalogue.
       */
      // Emissive artwork and a lamp's additive glow are exempt from ambient darkening.
      // Custom aftermarket/factory headlight colours tint the headlight's additive lens glow.
      if (layer.glow !== null) {
        if (layer.slot === 'headlight' && this.build.headlightColourPaletteId !== 'light_head_03') {
          layer.glow.setTint(this.headlightTint);
        } else {
          layer.glow.clearTint();
        }
      }
      if (layer.emissive) {
        layer.image.clearTint();
        continue;
      }
      /*
       * Three sources, one channel. Paint for the bodywork, the glazing film for the
       * glass, nothing for everything else — then the world's light and the soot on top
       * of whichever it was. Pre-multiplied here rather than fought over, because Phaser
       * gives an `Image` exactly one tint and two setters would each undo the other.
       */
      const base =
        layer.tintPaletteId !== null
          ? paletteTint(layer.tintPaletteId)
          : layer.tintable
            ? this.paintTint
            : NO_TINT;
      layer.image.setTint(multiplyTint(multiplyTint(base, this.ambientTint), sootTint));
    }
  }

  /**
   * How dark the shadow is drawn: the sun's doing, softened by how far the car is off
   * the road. Its own method because two independent things set it — the world clock
   * through `setLighting`, and altitude through `render` — and they run at different
   * rates.
   */
  private applyShadowAlpha(): void {
    this.shadow?.setAlpha(shadowAlphaFor(this.ambientTint) * shadowLiftScale(this.liftPx));
  }

  private applyLights(): void {
    /*
     * A lamp is a light source and is still subject to the hour — not because the dark
     * dims it, but because daylight leaves it nowhere to go. The glow is additive over
     * artwork that is *already* at noon brightness, so at full strength two channels
     * clip and a red lens turns into a white rectangle. `emissiveGlowAlphaFor` is the
     * same curve the building windows and the street lamps answer to, and it only ever
     * turns a glow down, so night is untouched and a brake light still reads at noon.
     */
    const headroom = emissiveGlowAlphaFor(this.ambientTint);
    for (const layer of this.layers) {
      if (layer.glow !== null) {
        /*
         * A lamp's *housing* is bodywork and is always drawn. Only the light over it
         * comes and goes, which is why nothing here touches `layer.image`: hiding the
         * panel is what used to leave a hole in the car through the whole daylight half
         * of the region clock.
         */
        const glow = this.lampGlow(layer.slot) * headroom;
        layer.glow.setVisible(glow > 0).setAlpha(glow);
        continue;
      }
      /*
       * What is left that is emissive is light with no housing behind it — underglow.
       * Hiding that one *is* right: there is nothing to see when it is off.
       */
      if (layer.emissive) layer.image.setVisible(this.lights.underglow);
    }
  }

  /** How brightly the lens in this slot is glowing, `0` when it is not lit at all. */
  private lampGlow(slot: PartSlot | null): number {
    if (slot === 'headlight') {
      if (!this.lights.headlights) return 0;
      return this.lights.highBeams === true ? LAMP_GLOW.headlightHigh : LAMP_GLOW.headlight;
    }
    if (slot === 'taillight') {
      if (this.lights.brakeLights) return LAMP_GLOW.taillightBrake;
      return this.lights.headlights ? LAMP_GLOW.taillightMarker : 0;
    }
    return 0;
  }

  /** Whether either axle is marking the road, for the skid VFX and tyre audio. */
  get skidding(): { front: boolean; rear: boolean } {
    return this.wheels?.skidding ?? { front: false, rear: false };
  }

  /**
   * Vertical body drop in native pixels from ride-height tuning (positive = lowered).
   * Wheels and shadow stay at `y = 0` on the road while the body drops over the arches.
   */
  get bodyDropPx(): number {
    const deltaM = this.build.model.defaultSetup.rideHeightM - this.build.setup.rideHeightM;
    return Math.round(deltaM * PIXELS_PER_METER);
  }

  /** Where the car's bonnet is, in container-local pixels — where smoke comes from. */
  get bonnetOffsetPx(): { x: number; y: number } {
    const { sprite } = this.build.model;
    const hood = sprite.attachmentPoints.hood;
    if (hood === undefined) return { x: 0, y: -sprite.canvasHeight / 4 + this.bodyDropPx };
    return { x: hood.x - sprite.origin.x, y: hood.y - sprite.origin.y + this.bodyDropPx };
  }

  /** Right-facing local offset of the headlight lens from the ground-contact origin, native px. */
  get headlightOffsetPx(): { x: number; y: number } {
    const { sprite } = this.build.model;
    const pt = sprite.attachmentPoints.headlight ?? sprite.attachmentPoints.front_bumper;
    if (pt !== undefined) return { x: pt.x - sprite.origin.x, y: pt.y - sprite.origin.y + this.bodyDropPx };
    return { x: Math.round(sprite.canvasWidth * 0.3), y: -Math.round(sprite.canvasHeight * 0.24) + this.bodyDropPx };
  }

  /** Sprite-derived headlight beam texture and anchor adjusted for current ride height & beam mode. */
  get headlightBeamProfile(): HeadlightBeamProfile {
    const high = this.lights.highBeams === true;
    const cached = high ? this.headlightHighBeam : this.headlightBeam;
    const base =
      cached ??
      ensureHeadlightBeamForTexture(
        this.scene,
        null,
        this.build.model.sprite.origin,
        {
          x: this.headlightOffsetPx.x,
          y: this.headlightOffsetPx.y - this.bodyDropPx,
        },
        high ? 'high' : 'low',
      );
    return {
      ...base,
      anchorOffsetPx: {
        x: base.anchorOffsetPx.x,
        y: base.anchorOffsetPx.y + this.bodyDropPx,
      },
      lensGlow: {
        ...base.lensGlow,
        offsetPx: {
          x: base.lensGlow.offsetPx.x,
          y: base.lensGlow.offsetPx.y + this.bodyDropPx,
        },
      },
    };
  }

  /** Right-facing local offset of the taillight lens from the ground-contact origin, native px. */
  get taillightOffsetPx(): { x: number; y: number } {
    const { sprite } = this.build.model;
    const pt = sprite.attachmentPoints.taillight ?? sprite.attachmentPoints.rear_bumper;
    if (pt !== undefined) return { x: pt.x - sprite.origin.x, y: pt.y - sprite.origin.y + this.bodyDropPx };
    return { x: -Math.round(sprite.canvasWidth * 0.3), y: -Math.round(sprite.canvasHeight * 0.26) + this.bodyDropPx };
  }

  /** Right-facing local offset of the tailpipe tip from the ground-contact origin, native px. */
  get exhaustOffsetPx(): { x: number; y: number } {
    const { sprite } = this.build.model;
    const pt = sprite.attachmentPoints.exhaust ?? sprite.attachmentPoints.rear_bumper;
    if (pt !== undefined) {
      return { x: pt.x - sprite.origin.x, y: Math.min(-6, pt.y - sprite.origin.y + this.bodyDropPx) };
    }
    return { x: -Math.round(sprite.canvasWidth * 0.31), y: Math.min(-6, -14 + this.bodyDropPx) };
  }

  /** Current lamp state, read by `DrivingVfx` to drive headlamp cones and brake road glow. */
  get lightState(): Readonly<VehicleLightState> {
    return this.lights;
  }

  /**
   * Resolved 0xRRGGBB tint for this vehicle's headlights (from fitted headlight part or
   * factory model spec), used by `DrivingVfx` so beam, lens halo, and road reflection match.
   */
  get headlightTint(): number {
    return Number.parseInt(getPaletteColour(this.build.headlightColourPaletteId).hex.slice(1), 16);
  }

  /** Whether the current build carries an aftermarket underglow layer. */
  get hasUnderglow(): boolean {
    return this.layers.some((layer) => layer.emissive && layer.glow === null);
  }

  /**
   * Texture keys, origins, tints, and alphas of the vehicle's current bodywork silhouette,
   * for stamping Carstasy afterimage ghosts that match the car's exact paint, body kit,
   * and current world lighting.
   */
  get afterimageLayers(): readonly {
    textureKey: string;
    originX: number;
    originY: number;
    tint: number;
    alpha: number;
  }[] {
    const out: {
      textureKey: string;
      originX: number;
      originY: number;
      tint: number;
      alpha: number;
    }[] = [];
    for (const layer of this.layers) {
      if (layer.emissive) continue;
      if (!layer.image.visible) continue;
      out.push({
        textureKey: layer.textureKey,
        originX: layer.image.originX,
        originY: layer.image.originY,
        tint: layer.image.tintTopLeft,
        alpha: layer.image.alpha,
      });
    }
    return out;
  }

  get model(): VehicleModel {
    return this.build.model;
  }

  /** The layers currently drawn, for the debug panel and for tests. */
  get drawnLayers(): readonly ResolvedSpriteLayer[] {
    return this.build.spriteLayers;
  }

  destroy(): void {
    for (const layer of this.layers) {
      layer.image.destroy();
      layer.glow?.destroy();
    }
    this.wheels?.destroy();
    this.backdrop?.destroy();
    this.cabin?.destroy();
    for (const occupant of this.occupants) occupant.destroy();
    // Not a child of the container, so `container.destroy()` does not take it with it.
    this.shadow?.destroy();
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
