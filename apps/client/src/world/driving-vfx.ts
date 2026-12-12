/**
 * World-space driving VFX and dynamic vehicle lamp illumination.
 *
 * Lives inside the `gameplay` parallax container so every light pool, headlamp beam,
 * tyre smoke puff, bonnet steam wisp, and Carstasy exhaust flash moves, zooms, and
 * depth-sorts cleanly with the road and vehicles.
 *
 * All display objects are pre-allocated or keyed per vehicle and reused — zero per-frame
 * Phaser object allocation.
 */

import Phaser from 'phaser';
import { getPaletteColour } from '@carstasy/game-data';
import type { Facing } from '@carstasy/shared-types';
import { roadLightAlphaFor } from './ambient-light.js';
import { VFX_TEXTURES } from './light-textures.js';
import type { VehicleLightState } from './vehicle-view.js';

function paletteHexInt(id: string): number {
  return Number.parseInt(getPaletteColour(id).hex.slice(1), 16);
}

interface Particle {
  sprite: Phaser.GameObjects.Image;
  active: boolean;
  ageS: number;
  lifeS: number;
  vx: number;
  vy: number;
  startScale: number;
  endScale: number;
  startAlpha: number;
  gravityY: number;
}

export interface AfterimageLayerSpec {
  textureKey: string;
  originX: number;
  originY: number;
}

interface AfterimageGhost {
  container: Phaser.GameObjects.Container;
  sprites: Phaser.GameObjects.Image[];
  active: boolean;
  ageS: number;
  lifeS: number;
  startAlpha: number;
}

interface VehicleLightRig {
  headBeam: Phaser.GameObjects.Image;
  headPool: Phaser.GameObjects.Image;
  tailGlow: Phaser.GameObjects.Image;
  tailPool: Phaser.GameObjects.Image;
  underglowPool: Phaser.GameObjects.Image;
  exhaustFlash: Phaser.GameObjects.Image;
  exhaustFlashRemainingS: number;
}

export interface VehicleLightInput {
  id: string;
  x: number;
  y: number;
  groundY: number;
  carDepth: number;
  groundDepth: number;
  facing: Facing;
  headlightOffsetPx: { x: number; y: number };
  taillightOffsetPx: { x: number; y: number };
  exhaustOffsetPx: { x: number; y: number };
  lights: Readonly<VehicleLightState>;
  hasUnderglow: boolean;
  ambientTint: number;
  lightingEnabled: boolean;
  particlesEnabled: boolean;
}

const PARTICLE_POOL_SIZE = 72;
const AFTERIMAGE_POOL_SIZE = 6;
const AFTERIMAGE_INTERVAL_S = 0.045;
const AFTERIMAGE_LIFE_S = 0.26;
const EXHAUST_FLASH_DURATION_S = 0.14;

export class DrivingVfx {
  private readonly particles: Particle[] = [];
  private readonly afterimages: AfterimageGhost[] = [];
  private readonly rigs = new Map<string, VehicleLightRig>();
  private readonly colHeadBeam: number;
  private readonly colHeadPool: number;
  private readonly colTail: number;
  private readonly colBrake: number;
  private readonly colUnderglow: number;
  private readonly colSmoke: number;
  private readonly colSteam: number;
  private readonly colFlash: number;
  private readonly colSpark: number;
  private smokeAccumS = 0;
  private steamAccumS = 0;
  private afterimageAccumS = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly container: Phaser.GameObjects.Container,
  ) {
    this.colHeadBeam = paletteHexInt('light_head_03');
    this.colHeadPool = paletteHexInt('light_head_02');
    this.colTail = paletteHexInt('light_tail_03');
    this.colBrake = paletteHexInt('light_brake_02');
    this.colUnderglow = paletteHexInt('accent_blue_02');
    this.colSmoke = paletteHexInt('smoke_02');
    this.colSteam = paletteHexInt('smoke_03');
    this.colFlash = paletteHexInt('fx_warm_03');
    this.colSpark = paletteHexInt('fx_warm_02');

    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const sprite = scene.add
        .image(0, 0, VFX_TEXTURES.smokePuff)
        .setVisible(false)
        .setOrigin(0.5, 0.5);
      container.add(sprite);
      this.particles.push({
        sprite,
        active: false,
        ageS: 0,
        lifeS: 1,
        vx: 0,
        vy: 0,
        startScale: 1,
        endScale: 2,
        startAlpha: 0.6,
        gravityY: 0,
      });
    }

    for (let i = 0; i < AFTERIMAGE_POOL_SIZE; i++) {
      const ghostContainer = scene.add.container(0, 0).setVisible(false);
      container.add(ghostContainer);
      this.afterimages.push({
        container: ghostContainer,
        sprites: [],
        active: false,
        ageS: 0,
        lifeS: AFTERIMAGE_LIFE_S,
        startAlpha: 0.5,
      });
    }
  }

  /** Advance active particles and exhaust flash timers by `deltaSeconds`. */
  update(deltaSeconds: number, particlesEnabled: boolean): void {
    const dt = Math.max(0, deltaSeconds);

    for (const rig of this.rigs.values()) {
      if (rig.exhaustFlashRemainingS > 0) {
        rig.exhaustFlashRemainingS = Math.max(0, rig.exhaustFlashRemainingS - dt);
        if (rig.exhaustFlashRemainingS <= 0 || !particlesEnabled) {
          rig.exhaustFlash.setVisible(false);
        } else {
          const t = rig.exhaustFlashRemainingS / EXHAUST_FLASH_DURATION_S;
          rig.exhaustFlash.setAlpha(t * 0.95);
        }
      }
    }

    for (const p of this.particles) {
      if (!p.active) continue;
      if (!particlesEnabled) {
        p.active = false;
        p.sprite.setVisible(false);
        continue;
      }
      p.ageS += dt;
      if (p.ageS >= p.lifeS) {
        p.active = false;
        p.sprite.setVisible(false);
        continue;
      }
      const t = p.ageS / p.lifeS;
      p.vy += p.gravityY * dt;
      p.sprite.x += p.vx * dt;
      p.sprite.y += p.vy * dt;
      p.sprite.setScale(p.startScale + (p.endScale - p.startScale) * t);
      p.sprite.setAlpha(p.startAlpha * (1 - t));
    }

    for (const ghost of this.afterimages) {
      if (!ghost.active) continue;
      if (!particlesEnabled) {
        ghost.active = false;
        ghost.container.setVisible(false);
        continue;
      }
      ghost.ageS += dt;
      if (ghost.ageS >= ghost.lifeS) {
        ghost.active = false;
        ghost.container.setVisible(false);
        continue;
      }
      const remaining = 1 - ghost.ageS / ghost.lifeS;
      ghost.container.setAlpha(ghost.startAlpha * remaining * remaining);
    }
  }

  /**
   * Stamp golden pixel-art afterimage ghosts behind the car while a Carstasy surge is live.
   *
   * Each ghost stays pinned to the road position where it was stamped and fades out as
   * the car pulls ahead, matching the player's exact fitted panels and body kit.
   */
  emitCarstasyAfterimage(
    x: number,
    y: number,
    facing: Facing,
    carDepth: number,
    layers: readonly AfterimageLayerSpec[],
    deltaSeconds: number,
  ): void {
    if (layers.length === 0) return;
    this.afterimageAccumS += Math.max(0, deltaSeconds);
    if (this.afterimageAccumS < AFTERIMAGE_INTERVAL_S) return;
    this.afterimageAccumS = 0;

    let slot = this.afterimages.find((g) => !g.active);
    if (slot === undefined) {
      slot = this.afterimages.reduce((a, b) => (a.ageS > b.ageS ? a : b));
    }

    const flipped = facing === -1;
    // Lazily grow this slot's sprite array once to match the car's panel count, then reuse.
    while (slot.sprites.length < layers.length) {
      const img = this.scene.add
        .image(0, 0, layers[0]!.textureKey)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTint(this.colFlash);
      slot.container.add(img);
      slot.sprites.push(img);
    }

    for (let i = 0; i < slot.sprites.length; i++) {
      const img = slot.sprites[i]!;
      const spec = layers[i];
      if (spec === undefined) {
        img.setVisible(false);
        continue;
      }
      img
        .setTexture(spec.textureKey)
        .setOrigin(spec.originX, spec.originY)
        .setFlipX(flipped)
        .setTint(this.colFlash)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setVisible(true);
    }

    slot.active = true;
    slot.ageS = 0;
    slot.lifeS = AFTERIMAGE_LIFE_S;
    slot.startAlpha = 0.52;
    slot.container
      .setPosition(Math.round(x), Math.round(y))
      .setDepth(carDepth - 0.15)
      .setAlpha(slot.startAlpha)
      .setVisible(true);
  }

  /** Sync a vehicle's headlamp beam, road illumination pools, brake glow, and exhaust flash anchor. */
  syncVehicleLight(input: VehicleLightInput): void {
    const rig = this.ensureRig(input.id);
    const dir = input.facing === -1 ? -1 : 1;
    const flipped = dir < 0;

    // Exhaust flash sits at the tailpipe tip regardless of dynamic lighting toggle.
    const exX = Math.round(input.x + input.exhaustOffsetPx.x * dir);
    const exY = Math.round(input.y + input.exhaustOffsetPx.y);
    rig.exhaustFlash
      .setPosition(exX, exY)
      .setDepth(input.carDepth + 1)
      .setFlipX(flipped)
      .setOrigin(flipped ? 0 : 1, 0.5);
    if (!input.particlesEnabled || rig.exhaustFlashRemainingS <= 0) {
      rig.exhaustFlash.setVisible(false);
    }

    if (!input.lightingEnabled) {
      rig.headBeam.setVisible(false);
      rig.headPool.setVisible(false);
      rig.tailGlow.setVisible(false);
      rig.tailPool.setVisible(false);
      rig.underglowPool.setVisible(false);
      return;
    }

    const strength = roadLightAlphaFor(input.ambientTint);

    // Headlights: forward beam cone + illuminated road patch ahead of the bumper.
    if (input.lights.headlights) {
      const hlX = Math.round(input.x + input.headlightOffsetPx.x * dir);
      const hlY = Math.round(input.y + input.headlightOffsetPx.y);
      rig.headBeam
        .setPosition(hlX, hlY)
        .setOrigin(flipped ? 1 : 0, 0.36)
        .setFlipX(flipped)
        .setDepth(input.carDepth + 2)
        .setAlpha(0.46 * strength)
        .setVisible(true);

      const poolX = Math.round(hlX + dir * 155);
      rig.headPool
        .setPosition(poolX, Math.round(input.groundY + 2))
        .setScale(1.35, 0.72)
        .setDepth(input.groundDepth + 0.5)
        .setAlpha(0.54 * strength)
        .setVisible(true);
    } else {
      rig.headBeam.setVisible(false);
      rig.headPool.setVisible(false);
    }

    // Taillights / Brake lights: red lens halo + asphalt reflection behind the rear bumper.
    const braking = input.lights.brakeLights;
    const tailOn = braking || input.lights.headlights;
    if (tailOn) {
      const tlX = Math.round(input.x + input.taillightOffsetPx.x * dir);
      const tlY = Math.round(input.y + input.taillightOffsetPx.y);
      const tint = braking ? this.colBrake : this.colTail;
      // Brake lights remain clearly noticeable even at dusk/late afternoon.
      const brakeStrength = Math.max(0.28, strength);
      rig.tailGlow
        .setPosition(tlX - dir * 6, tlY)
        .setTint(tint)
        .setScale(braking ? 0.38 : 0.22, braking ? 0.65 : 0.38)
        .setDepth(input.carDepth + 2)
        .setAlpha((braking ? 0.65 : 0.35) * brakeStrength)
        .setVisible(true);

      rig.tailPool
        .setPosition(Math.round(tlX - dir * 34), Math.round(input.groundY + 2))
        .setTint(tint)
        .setScale(braking ? 0.68 : 0.42, braking ? 0.55 : 0.36)
        .setDepth(input.groundDepth + 0.5)
        .setAlpha((braking ? 0.5 : 0.25) * strength)
        .setVisible(true);
    } else {
      rig.tailGlow.setVisible(false);
      rig.tailPool.setVisible(false);
    }

    // Underglow road pool when an underglow part is fitted and electrics are on.
    if (input.hasUnderglow && input.lights.underglow) {
      rig.underglowPool
        .setPosition(Math.round(input.x), Math.round(input.groundY + 2))
        .setScale(0.95, 0.45)
        .setDepth(input.groundDepth + 0.4)
        .setAlpha(0.42 * strength)
        .setVisible(true);
    } else {
      rig.underglowPool.setVisible(false);
    }
  }

  /** Emit tyre smoke puffs from wheel contact patches when skidding or drifting. */
  emitTyreSmoke(
    x: number,
    groundY: number,
    velocityPxS: number,
    depth: number,
    intensity: number,
    deltaSeconds: number,
  ): void {
    this.smokeAccumS += Math.max(0, deltaSeconds) * (14 + intensity * 26);
    while (this.smokeAccumS >= 1) {
      this.smokeAccumS -= 1;
      this.spawnParticle({
        texture: VFX_TEXTURES.smokePuff,
        x: x + (Math.random() - 0.5) * 10,
        y: groundY - 3 - Math.random() * 4,
        depth,
        tint: this.colSmoke,
        blend: Phaser.BlendModes.NORMAL,
        vx: -velocityPxS * 0.14 + (Math.random() - 0.5) * 24,
        vy: -18 - Math.random() * 22,
        startScale: 0.75 + Math.random() * 0.35,
        endScale: 2.1 + Math.random() * 0.9,
        startAlpha: Math.min(0.68, 0.32 + intensity * 0.35),
        lifeS: 0.45 + Math.random() * 0.3,
        gravityY: -12,
      });
    }
  }

  /** Emit rising bonnet steam/smoke when the engine is overheating or badly damaged. */
  emitBonnetSteam(
    x: number,
    y: number,
    velocityPxS: number,
    depth: number,
    severity: number,
    deltaSeconds: number,
  ): void {
    this.steamAccumS += Math.max(0, deltaSeconds) * (5 + severity * 14);
    while (this.steamAccumS >= 1) {
      this.steamAccumS -= 1;
      this.spawnParticle({
        texture: VFX_TEXTURES.smokePuff,
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 4,
        depth,
        tint: severity > 0.65 ? this.colSmoke : this.colSteam,
        blend: Phaser.BlendModes.NORMAL,
        vx: -velocityPxS * 0.2 + (Math.random() - 0.5) * 14,
        vy: -34 - Math.random() * 26,
        startScale: 0.55 + Math.random() * 0.25,
        endScale: 1.9 + Math.random() * 0.6,
        startAlpha: 0.35 + severity * 0.3,
        lifeS: 0.55 + Math.random() * 0.35,
        gravityY: -16,
      });
    }
  }

  /** Trigger a crisp exhaust backfire flame + spark burst on a landed Carstasy shift. */
  triggerCarstasyFlash(
    vehicleId: string,
    exhaustX: number,
    exhaustY: number,
    facing: Facing,
    depth: number,
    particlesEnabled: boolean,
  ): void {
    if (!particlesEnabled) return;
    const rig = this.ensureRig(vehicleId);
    rig.exhaustFlashRemainingS = EXHAUST_FLASH_DURATION_S;
    rig.exhaustFlash.setVisible(true).setAlpha(0.95);

    const dir = facing === -1 ? -1 : 1;
    for (let i = 0; i < 6; i++) {
      this.spawnParticle({
        texture: VFX_TEXTURES.spark,
        x: exhaustX - dir * (4 + Math.random() * 8),
        y: exhaustY + (Math.random() - 0.5) * 6,
        depth: depth + 2,
        tint: i % 2 === 0 ? this.colFlash : this.colSpark,
        blend: Phaser.BlendModes.ADD,
        vx: -dir * (110 + Math.random() * 140),
        vy: (Math.random() - 0.5) * 65 - 15,
        startScale: 1.2,
        endScale: 0.4,
        startAlpha: 0.95,
        lifeS: 0.16 + Math.random() * 0.14,
        gravityY: 160,
      });
    }
  }

  /** Trigger a spark burst at a vehicle collision impact point. */
  triggerCollisionSparks(
    x: number,
    y: number,
    severity: number,
    depth: number,
    particlesEnabled: boolean,
  ): void {
    if (!particlesEnabled) return;
    const count = Math.min(12, Math.max(4, Math.round(severity * 14)));
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = 70 + Math.random() * (120 + severity * 140);
      this.spawnParticle({
        texture: VFX_TEXTURES.spark,
        x,
        y,
        depth: depth + 2,
        tint: i % 2 === 0 ? this.colFlash : this.colSpark,
        blend: Phaser.BlendModes.ADD,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        startScale: 1.3,
        endScale: 0.5,
        startAlpha: 1,
        lifeS: 0.18 + Math.random() * 0.22,
        gravityY: 260,
      });
    }
  }

  /** Remove a vehicle's light rig if that vehicle is despawned. */
  removeVehicle(id: string): void {
    const rig = this.rigs.get(id);
    if (rig === undefined) return;
    rig.headBeam.destroy();
    rig.headPool.destroy();
    rig.tailGlow.destroy();
    rig.tailPool.destroy();
    rig.underglowPool.destroy();
    rig.exhaustFlash.destroy();
    this.rigs.delete(id);
  }

  destroy(): void {
    for (const id of [...this.rigs.keys()]) this.removeVehicle(id);
    for (const p of this.particles) p.sprite.destroy();
    this.particles.length = 0;
    for (const ghost of this.afterimages) ghost.container.destroy(true);
    this.afterimages.length = 0;
  }

  private ensureRig(id: string): VehicleLightRig {
    const existing = this.rigs.get(id);
    if (existing !== undefined) return existing;

    const makeLight = (texture: string, tint: number): Phaser.GameObjects.Image => {
      const img = this.scene.add
        .image(0, 0, texture)
        .setBlendMode(Phaser.BlendModes.ADD)
        .setTint(tint)
        .setVisible(false);
      this.container.add(img);
      return img;
    };

    const rig: VehicleLightRig = {
      headBeam: makeLight(VFX_TEXTURES.headlightBeam, this.colHeadBeam),
      headPool: makeLight(VFX_TEXTURES.roadPool, this.colHeadPool),
      tailGlow: makeLight(VFX_TEXTURES.roadPool, this.colTail),
      tailPool: makeLight(VFX_TEXTURES.roadPool, this.colTail),
      underglowPool: makeLight(VFX_TEXTURES.roadPool, this.colUnderglow),
      exhaustFlash: makeLight(VFX_TEXTURES.exhaustFlash, this.colFlash),
      exhaustFlashRemainingS: 0,
    };
    this.rigs.set(id, rig);
    return rig;
  }

  private spawnParticle(spec: {
    texture: string;
    x: number;
    y: number;
    depth: number;
    tint: number;
    blend: Phaser.BlendModes | number;
    vx: number;
    vy: number;
    startScale: number;
    endScale: number;
    startAlpha: number;
    lifeS: number;
    gravityY: number;
  }): void {
    let slot = this.particles.find((p) => !p.active);
    if (slot === undefined) {
      // Recycle oldest particle so bursts never stall.
      slot = this.particles.reduce((a, b) => (a.ageS > b.ageS ? a : b));
    }
    slot.active = true;
    slot.ageS = 0;
    slot.lifeS = spec.lifeS;
    slot.vx = spec.vx;
    slot.vy = spec.vy;
    slot.startScale = spec.startScale;
    slot.endScale = spec.endScale;
    slot.startAlpha = spec.startAlpha;
    slot.gravityY = spec.gravityY;
    slot.sprite
      .setTexture(spec.texture)
      .setPosition(spec.x, spec.y)
      .setDepth(spec.depth)
      .setTint(spec.tint)
      .setBlendMode(spec.blend)
      .setScale(spec.startScale)
      .setAlpha(spec.startAlpha)
      .setVisible(true);
  }
}
