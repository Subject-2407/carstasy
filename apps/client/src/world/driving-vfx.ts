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
import { deriveHeadlightTints } from './headlight-state.js';
import { VFX_TEXTURES } from './light-textures.js';
import type { HeadlightBeamProfile } from './light-textures.js';
import type { VehicleLightState } from './vehicle-view.js';
import { ROAD_LIGHT_POOL_DEPTH } from './world-geometry.js';

function paletteHexInt(id: string): number {
  return Number.parseInt(getPaletteColour(id).hex.slice(1), 16);
}

/** Multiply two packed 0xRRGGBB tints channel by channel. */
function multiplyTint(a: number, b: number): number {
  const r = (((a >> 16) & 0xff) * ((b >> 16) & 0xff)) / 255;
  const g = (((a >> 8) & 0xff) * ((b >> 8) & 0xff)) / 255;
  const bl = ((a & 0xff) * (b & 0xff)) / 255;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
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
  /** Resolved layer tint (paint/glass × ambient lighting × soot), 0xRRGGBB. */
  tint: number;
  /** Layer opacity (e.g. glazing film alpha). */
  alpha: number;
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
  headGlow: Phaser.GameObjects.Image;
  headPool: Phaser.GameObjects.Image;
  tailGlow: Phaser.GameObjects.Image;
  tailPool: Phaser.GameObjects.Image;
  underglowPool: Phaser.GameObjects.Image;
}

export interface VehicleLightInput {
  id: string;
  x: number;
  y: number;
  groundY: number;
  carDepth: number;
  groundDepth: number;
  facing: Facing;
  headlightBeam: HeadlightBeamProfile;
  /** Resolved 0xRRGGBB headlight colour from vehicle spec / fitted headlight mod (optional). */
  headlightTint?: number;
  taillightOffsetPx: { x: number; y: number };
  lights: Readonly<VehicleLightState>;
  hasUnderglow: boolean;
  ambientTint: number;
  lightingEnabled: boolean;
  particlesEnabled: boolean;
  /** Directional light attenuation during a yaw/U-turn transition (`0..1`, default `1`). */
  yawLightFactor?: number;
  /** Horizontal foreshortening scale during a yaw/U-turn transition (`0..1`, default `1`). */
  yawScaleX?: number;
}

const PARTICLE_POOL_SIZE = 72;
const AFTERIMAGE_POOL_SIZE = 4;
const AFTERIMAGE_INTERVAL_S = 0.032;
const AFTERIMAGE_LIFE_S = 0.1;
const AFTERIMAGE_START_ALPHA = 0.62;

export class DrivingVfx {
  private readonly particles: Particle[] = [];
  private readonly afterimages: AfterimageGhost[] = [];
  private readonly rigs = new Map<string, VehicleLightRig>();
  private readonly colHeadBeam: number;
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
        startAlpha: AFTERIMAGE_START_ALPHA,
      });
    }
  }

  /** Advance active particles and afterimage timers by `deltaSeconds`. */
  update(deltaSeconds: number, particlesEnabled: boolean): void {
    const dt = Math.max(0, deltaSeconds);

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
      ghost.container.setAlpha(ghost.startAlpha * remaining * Math.sqrt(remaining));
    }
  }

  /**
   * Stamp brief pixel-art afterimage ghosts behind the car while a Carstasy surge is live.
   *
   * Each ghost stays pinned to the road position where it was stamped and fades out quickly
   * using the car's own lit panel tints (no artificial glow), so it matches both the car's
   * paint and the current ambient lighting — dark at night, bright in daylight.
   */
  emitCarstasyAfterimage(
    x: number,
    y: number,
    facing: Facing,
    carDepth: number,
    layers: readonly AfterimageLayerSpec[],
    deltaSeconds: number,
    scaleX = 1,
  ): void {
    this.emitAfterimage(x, y, facing, carDepth, layers, deltaSeconds, {
      intervalS: AFTERIMAGE_INTERVAL_S,
      lifeS: AFTERIMAGE_LIFE_S,
      startAlpha: AFTERIMAGE_START_ALPHA,
      scaleX,
    });
  }

  /**
   * Generalized afterimage / motion-smear emitter sharing the pre-allocated ghost pool.
   * Reused by both Carstasy surge trails and brief whip-turn motion smears.
   */
  emitAfterimage(
    x: number,
    y: number,
    facing: Facing,
    carDepth: number,
    layers: readonly AfterimageLayerSpec[],
    deltaSeconds: number,
    options: {
      intervalS: number;
      lifeS: number;
      startAlpha: number;
      scaleX?: number;
    },
  ): void {
    if (layers.length === 0) return;
    this.afterimageAccumS += Math.max(0, deltaSeconds);
    if (this.afterimageAccumS < options.intervalS) return;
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
        .setBlendMode(Phaser.BlendModes.NORMAL);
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
        .setTint(spec.tint)
        .setAlpha(spec.alpha)
        .setBlendMode(Phaser.BlendModes.NORMAL)
        .setVisible(true);
    }

    slot.active = true;
    slot.ageS = 0;
    slot.lifeS = options.lifeS;
    slot.startAlpha = options.startAlpha;
    slot.container
      .setPosition(Math.round(x), Math.round(y))
      .setDepth(carDepth - 0.15)
      .setScale(options.scaleX ?? 1, 1)
      .setAlpha(slot.startAlpha)
      .setVisible(true);
  }

  /** Sync a vehicle's headlamp beam, road illumination pools, and brake glow. */
  syncVehicleLight(input: VehicleLightInput): void {
    const rig = this.ensureRig(input.id);
    const dir = input.facing === -1 ? -1 : 1;
    const flipped = dir < 0;

    if (!input.lightingEnabled) {
      rig.headBeam.setVisible(false);
      rig.headGlow.setVisible(false);
      rig.headPool.setVisible(false);
      rig.tailGlow.setVisible(false);
      rig.tailPool.setVisible(false);
      rig.underglowPool.setVisible(false);
      return;
    }

    const strength = roadLightAlphaFor(input.ambientTint);
    const yawLight = input.yawLightFactor ?? 1;
    const yawScaleX = input.yawScaleX ?? 1;

    // Headlights: sprite-shaped forward beam cone + compact lens halo + ray-aligned road reflection.
    const headIntensity = Math.max(0, Math.min(1, input.lights.headlightIntensity ?? 1));
    if (input.lights.headlights && yawLight > 0.04 && headIntensity > 0.01) {
      const highBeam = input.lights.highBeams === true;
      const beam = input.headlightBeam;
      const tints = deriveHeadlightTints(input.headlightTint ?? this.colHeadBeam);
      const beamThrowScale = 0.45 + 0.55 * headIntensity;
      if (rig.headBeam.texture.key !== beam.textureKey) {
        rig.headBeam.setTexture(beam.textureKey);
      }
      const hlX = Math.round(input.x + beam.anchorOffsetPx.x * yawScaleX * dir);
      const hlY = Math.round(input.y + beam.anchorOffsetPx.y);
      rig.headBeam
        .setPosition(hlX, hlY)
        .setOrigin(flipped ? 1 - beam.originX : beam.originX, beam.originY)
        .setFlipX(flipped)
        .setTint(tints.beamTint)
        .setScale(yawScaleX * beamThrowScale, 0.75 + 0.25 * headIntensity)
        .setDepth(input.carDepth + 2)
        .setAlpha((highBeam ? 0.58 : 0.42) * strength * yawLight * headIntensity)
        .setVisible(true);

      const glow = beam.lensGlow;
      const glowX = Math.round(input.x + glow.offsetPx.x * yawScaleX * dir);
      const glowY = Math.round(input.y + glow.offsetPx.y);
      const headGlowStrength = Math.max(highBeam ? 0.34 : 0.24, strength) * yawLight * headIntensity;
      const glowBoost = highBeam ? 1.12 : 1;
      rig.headGlow
        .setPosition(glowX, glowY)
        .setTint(tints.glowTint)
        .setScale(glow.scaleX * glowBoost * yawScaleX, glow.scaleY * glowBoost)
        .setDepth(input.carDepth + 2)
        .setAlpha(Math.min(0.62, glow.alpha * (highBeam ? 1.28 : 1)) * headGlowStrength)
        .setVisible(true);

      const poolX = Math.round(hlX + dir * beam.roadPoolAheadPx * beamThrowScale * yawScaleX);
      rig.headPool
        .setPosition(poolX, Math.round(input.groundY - 8))
        .setTint(tints.poolTint)
        .setScale(beam.roadPoolScaleX * 1.16 * beamThrowScale * yawScaleX, beam.roadPoolScaleY * 1.18)
        .setDepth(ROAD_LIGHT_POOL_DEPTH + 1)
        .setAlpha((highBeam ? 0.56 : 0.44) * strength * yawLight * headIntensity)
        .setVisible(true);
    } else {
      rig.headBeam.setVisible(false);
      rig.headGlow.setVisible(false);
      rig.headPool.setVisible(false);
    }

    // Taillights / Brake lights: red lens halo + compact asphalt reflection behind the rear bumper.
    const braking = input.lights.brakeLights;
    const tailIntensity = Math.max(0, Math.min(1, input.lights.taillightIntensity ?? 1));
    const tailOn = (braking || input.lights.headlights) && yawLight > 0.04 && tailIntensity > 0.01;
    if (tailOn) {
      const tlX = Math.round(input.x + input.taillightOffsetPx.x * yawScaleX * dir);
      const tlY = Math.round(input.y + input.taillightOffsetPx.y);
      const tint = braking ? this.colBrake : this.colTail;
      // Brake lights remain clearly noticeable even at dusk/late afternoon.
      const brakeStrength = Math.max(0.28, strength) * yawLight * tailIntensity;
      rig.tailGlow
        .setPosition(tlX - dir * Math.round(5 * yawScaleX), tlY)
        .setTint(tint)
        .setScale((braking ? 0.35 : 0.2) * yawScaleX, braking ? 0.48 : 0.36)
        .setDepth(input.carDepth + 2)
        .setAlpha((braking ? 0.38 : 0.32) * brakeStrength)
        .setVisible(true);

      rig.tailPool
        .setPosition(Math.round(tlX - dir * 35 * yawScaleX), Math.round(input.groundY - 7))
        .setTint(tint)
        .setScale((braking ? 0.4 : 0.3) * yawScaleX, braking ? 0.4 : 0.28)
        .setDepth(ROAD_LIGHT_POOL_DEPTH + 1)
        .setAlpha((braking ? 0.32 : 0.24) * strength * yawLight * tailIntensity)
        .setVisible(true);
    } else {
      rig.tailGlow.setVisible(false);
      rig.tailPool.setVisible(false);
    }

    // Underglow road pool when an underglow part is fitted and electrics are on.
    if (input.hasUnderglow && input.lights.underglow) {
      rig.underglowPool
        .setPosition(Math.round(input.x), Math.round(input.groundY + 2))
        .setScale(0.96 * yawScaleX, 0.46)
        .setDepth(ROAD_LIGHT_POOL_DEPTH + 0.5)
        .setAlpha(0.42 * strength)
        .setVisible(true);
    } else {
      rig.underglowPool.setVisible(false);
    }
  }

  /** Emit a short one-shot tyre smoke puff burst (e.g. at a whip-turn flip apex). */
  triggerTyreSmokeBurst(
    x: number,
    groundY: number,
    velocityPxS: number,
    depth: number,
    count: number,
    ambientTint = 0xffffff,
  ): void {
    const litSmoke = multiplyTint(this.colSmoke, ambientTint);
    for (let i = 0; i < count; i++) {
      this.spawnParticle({
        texture: VFX_TEXTURES.smokePuff,
        x: x + (Math.random() - 0.5) * 18,
        y: groundY - 3 - Math.random() * 6,
        depth,
        tint: litSmoke,
        blend: Phaser.BlendModes.NORMAL,
        vx: -velocityPxS * 0.12 + (Math.random() - 0.5) * 44,
        vy: -20 - Math.random() * 24,
        startScale: 0.85 + Math.random() * 0.35,
        endScale: 2.3 + Math.random() * 0.8,
        startAlpha: 0.44 + Math.random() * 0.16,
        lifeS: 0.35 + Math.random() * 0.22,
        gravityY: -10,
      });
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
    ambientTint = 0xffffff,
  ): void {
    const litSmoke = multiplyTint(this.colSmoke, ambientTint);
    this.smokeAccumS += Math.max(0, deltaSeconds) * (14 + intensity * 26);
    while (this.smokeAccumS >= 1) {
      this.smokeAccumS -= 1;
      this.spawnParticle({
        texture: VFX_TEXTURES.smokePuff,
        x: x + (Math.random() - 0.5) * 10,
        y: groundY - 3 - Math.random() * 4,
        depth,
        tint: litSmoke,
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
    ambientTint = 0xffffff,
  ): void {
    const baseTint = severity > 0.65 ? this.colSmoke : this.colSteam;
    const litTint = multiplyTint(baseTint, ambientTint);
    this.steamAccumS += Math.max(0, deltaSeconds) * (5 + severity * 14);
    while (this.steamAccumS >= 1) {
      this.steamAccumS -= 1;
      this.spawnParticle({
        texture: VFX_TEXTURES.smokePuff,
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 4,
        depth,
        tint: litTint,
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

  /** Trigger a spark burst at a vehicle collision impact point (with directional scrape ribbons on side hits). */
  triggerCollisionSparks(
    x: number,
    y: number,
    severity: number,
    depth: number,
    particlesEnabled: boolean,
    options: { isSide?: boolean; scrapeDirection?: -1 | 1; scrapeSpeedMs?: number } = {},
  ): void {
    if (!particlesEnabled) return;
    const isSide = options.isSide === true;
    const scrapeDir = options.scrapeDirection ?? -1;
    const scrapeBoost = isSide ? Math.min(1.8, 0.7 + (options.scrapeSpeedMs ?? 0) * 0.06) : 1;
    const count = Math.min(isSide ? 18 : 12, Math.max(4, Math.round(severity * (isSide ? 18 : 14))));
    for (let i = 0; i < count; i++) {
      let vx: number;
      let vy: number;
      if (isSide) {
        // Directional movie-style metal-scrape sparks streaming back along the flank.
        const spreadX = (Math.random() - 0.5) * 34;
        const streamSpeed = (110 + Math.random() * (160 + severity * 170)) * scrapeBoost;
        vx = scrapeDir * streamSpeed + (Math.random() - 0.5) * 65;
        vy = -30 - Math.random() * 95;
        this.spawnParticle({
          texture: VFX_TEXTURES.spark,
          x: x + spreadX,
          y: y + (Math.random() - 0.5) * 14,
          depth: depth + 2,
          tint: i % 3 === 0 ? this.colFlash : this.colSpark,
          blend: Phaser.BlendModes.ADD,
          vx,
          vy,
          startScale: 1.45,
          endScale: 0.4,
          startAlpha: 1,
          lifeS: 0.2 + Math.random() * 0.26,
          gravityY: 280,
        });
      } else {
        const angle = Math.random() * Math.PI * 2;
        const speed = 70 + Math.random() * (120 + severity * 140);
        vx = Math.cos(angle) * speed;
        vy = Math.sin(angle) * speed - 40;
        this.spawnParticle({
          texture: VFX_TEXTURES.spark,
          x,
          y,
          depth: depth + 2,
          tint: i % 2 === 0 ? this.colFlash : this.colSpark,
          blend: Phaser.BlendModes.ADD,
          vx,
          vy,
          startScale: 1.3,
          endScale: 0.5,
          startAlpha: 1,
          lifeS: 0.18 + Math.random() * 0.22,
          gravityY: 260,
        });
      }
    }
  }

  /** Remove a vehicle's light rig if that vehicle is despawned. */
  removeVehicle(id: string): void {
    const rig = this.rigs.get(id);
    if (rig === undefined) return;
    rig.headBeam.destroy();
    rig.headGlow.destroy();
    rig.headPool.destroy();
    rig.tailGlow.destroy();
    rig.tailPool.destroy();
    rig.underglowPool.destroy();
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

    const defaultHeadTints = deriveHeadlightTints(this.colHeadBeam);
    const rig: VehicleLightRig = {
      headBeam: makeLight(VFX_TEXTURES.headlightBeam, defaultHeadTints.beamTint),
      headGlow: makeLight(VFX_TEXTURES.roadPool, defaultHeadTints.glowTint),
      headPool: makeLight(VFX_TEXTURES.roadPool, defaultHeadTints.poolTint),
      tailGlow: makeLight(VFX_TEXTURES.roadPool, this.colTail),
      tailPool: makeLight(VFX_TEXTURES.roadPool, this.colTail),
      underglowPool: makeLight(VFX_TEXTURES.roadPool, this.colUnderglow),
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
