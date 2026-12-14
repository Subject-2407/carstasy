/**
 * Procedural runtime textures for dynamic light illumination and driving VFX particles.
 *
 * Generated once per game session from pure canvas buffers (white + alpha, tinted at
 * runtime from `@carstasy/game-data`'s master palette), so every effect stays palette-
 * locked and needs zero extra asset slots on disk.
 */

import Phaser from 'phaser';
import {
  computeHeadlightLensGlow,
  computeHeadlightRoadPool,
  extractHeadlightAperture,
  extractLampEmitterOffset,
} from './headlight-aperture.js';
import type {
  HeadlightRoadPoolMetrics,
  LampEmitterOffset,
  LensGlowProfile,
} from './headlight-aperture.js';
import { VIGNETTE_TEXTURE_KEY } from './screen-vignette.js';
import { rasterizeSoftHeadlightBeam, rasterizeSoftLampCone } from './soft-light-raster.js';
export type {
  HeadlightAperture,
  HeadlightContourRow,
  HeadlightRoadPoolMetrics,
  LampEmitterOffset,
  LensGlowProfile,
} from './headlight-aperture.js';
export {
  computeHeadlightLensGlow,
  computeHeadlightRoadPool,
  extractHeadlightAperture,
  extractLampEmitterOffset,
} from './headlight-aperture.js';
export {
  rasterizeSoftHeadlightBeam,
  rasterizeSoftLampCone,
  softConeTransverseWeight,
} from './soft-light-raster.js';

export interface HeadlightBeamProfile {
  textureKey: string;
  /** Local offset from vehicle ground-contact origin (right-facing, native px). */
  anchorOffsetPx: { x: number; y: number };
  /** Normalized Phaser sprite origin (0..1) for right-facing placement. */
  originX: number;
  originY: number;
  /** Horizontal distance ahead of the lens where the ray meets the road, native px. */
  roadPoolAheadPx: number;
  /** Horizontal scale for the headlight's road reflection pool (`VFX_TEXTURES.roadPool`). */
  roadPoolScaleX: number;
  /** Vertical scale for the headlight's road reflection pool (`VFX_TEXTURES.roadPool`). */
  roadPoolScaleY: number;
  /** Compact lens halo shaped to this headlight sprite's aperture. */
  lensGlow: LensGlowProfile;
}

/** Write a pure RGBA buffer into a Phaser CanvasTexture and refresh it. */
function blitRgbaToCanvasTexture(
  canvasTex: Phaser.Textures.CanvasTexture,
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): void {
  const ctx = canvasTex.getContext();
  const imgData = ctx.createImageData(width, height);
  imgData.data.set(rgba);
  ctx.putImageData(imgData, 0, 0);
  canvasTex.refresh();
}

const HEADLIGHT_BEAM_CACHE = new WeakMap<
  Phaser.Textures.TextureManager,
  Map<string, HeadlightBeamProfile>
>();

const LAMP_EMITTER_CACHE = new WeakMap<
  Phaser.Textures.TextureManager,
  Map<string, LampEmitterOffset | null>
>();

/** Read raw RGBA pixel data from a loaded Phaser texture (shared by aperture & lamp scanners). */
function readTextureRgba(
  scene: Phaser.Scene,
  textureKey: string,
): { rgba: Uint8ClampedArray; width: number; height: number } | null {
  if (!scene.textures.exists(textureKey) || typeof document === 'undefined') return null;
  const source = scene.textures.get(textureKey).getSourceImage() as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap
    | undefined;
  const width = source && 'width' in source ? source.width : 0;
  const height = source && 'height' in source ? source.height : 0;
  if (source === undefined || width <= 0 || height <= 0) return null;

  const probe = document.createElement('canvas');
  probe.width = width;
  probe.height = height;
  const probeCtx = probe.getContext('2d');
  if (probeCtx === null) return null;
  probeCtx.drawImage(source, 0, 0);
  return { rgba: probeCtx.getImageData(0, 0, width, height).data, width, height };
}

/**
 * Measure (and cache) the exact luminaire bulb offset inside a streetlamp `_glow_` sprite
 * so cantilevered arms and centred globes alike cast cones from their real bulb position.
 */
export function ensureLampEmitterOffset(
  scene: Phaser.Scene,
  glowTextureKey: string | null,
  fallbackHeightPx: number,
): LampEmitterOffset {
  const dropFallback = Math.max(48, Math.round(fallbackHeightPx * 0.86));
  const fallback: LampEmitterOffset = {
    offsetX: 0,
    offsetY: -dropFallback,
    dropHeightPx: dropFallback,
  };
  if (glowTextureKey === null || !scene.textures.exists(glowTextureKey)) return fallback;

  let cache = LAMP_EMITTER_CACHE.get(scene.textures);
  if (cache === undefined) {
    cache = new Map();
    LAMP_EMITTER_CACHE.set(scene.textures, cache);
  }
  if (cache.has(glowTextureKey)) {
    return cache.get(glowTextureKey) ?? fallback;
  }

  const pixels = readTextureRgba(scene, glowTextureKey);
  const measured =
    pixels !== null ? extractLampEmitterOffset(pixels.rgba, pixels.width, pixels.height) : null;
  cache.set(glowTextureKey, measured);
  return measured ?? fallback;
}

/**
 * Build (or return cached) a procedural headlight beam texture tailored to a specific
 * headlight sprite texture's lens shape, mounting height, front contour, and beam variant
 * (`'low'` dipped beam vs `'high'` long-range high beam).
 */
export function ensureHeadlightBeamForTexture(
  scene: Phaser.Scene,
  headlightTextureKey: string | null,
  vehicleOrigin: { x: number; y: number },
  fallbackOffsetPx: { x: number; y: number },
  variant: 'low' | 'high' = 'low',
): HeadlightBeamProfile {
  const isHigh = variant === 'high';
  const fallbackMountH = Math.max(16, -fallbackOffsetPx.y);
  const fallbackReach = isHigh ? 740 : 450;
  const fallbackPool = computeHeadlightRoadPool(fallbackMountH, fallbackReach, variant);
  const fallback: HeadlightBeamProfile = {
    textureKey: isHigh ? VFX_TEXTURES.headlightHighBeam : VFX_TEXTURES.headlightBeam,
    anchorOffsetPx: fallbackOffsetPx,
    originX: 0.04,
    originY: isHigh ? 0.42 : 0.24,
    roadPoolAheadPx: fallbackPool.aheadPx,
    roadPoolScaleX: fallbackPool.scaleX,
    roadPoolScaleY: fallbackPool.scaleY,
    lensGlow: computeHeadlightLensGlow(null, vehicleOrigin, fallbackOffsetPx),
  };

  if (headlightTextureKey === null || !scene.textures.exists(headlightTextureKey)) {
    return fallback;
  }

  let cache = HEADLIGHT_BEAM_CACHE.get(scene.textures);
  if (cache === undefined) {
    cache = new Map();
    HEADLIGHT_BEAM_CACHE.set(scene.textures, cache);
  }
  const cacheKey = `${headlightTextureKey}@${vehicleOrigin.x},${vehicleOrigin.y}:${variant}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const pixels = readTextureRgba(scene, headlightTextureKey);
  if (pixels === null) return fallback;

  const aperture = extractHeadlightAperture(pixels.rgba, pixels.width, pixels.height);
  if (aperture === null) {
    cache.set(cacheKey, fallback);
    return fallback;
  }

  const baseKey = isHigh ? VFX_TEXTURES.headlightHighBeam : VFX_TEXTURES.headlightBeam;
  const beamKey = `${baseKey}_${headlightTextureKey}`;
  const mountHeightPx = Math.max(16, vehicleOrigin.y - aperture.centerY);
  const contourPadPx = Math.min(28, Math.max(8, Math.ceil(aperture.frontX - aperture.minFrontX) + 6));
  const beamReachPx = isHigh
    ? Math.round(Math.min(840, Math.max(660, 580 + mountHeightPx * 3.4)))
    : Math.round(Math.min(500, Math.max(390, 340 + mountHeightPx * 2.3)));
  const topScatterPx = isHigh
    ? Math.round(64 + aperture.heightPx * 1.1 + mountHeightPx * 0.55)
    : Math.round(32 + aperture.heightPx * 0.7);
  // Extend bottom scatter well past `mountHeightPx` so the soft cone envelopes the road reflection.
  const bottomDropPx = Math.round(mountHeightPx + (isHigh ? 92 : 92));

  const canvasW = contourPadPx + beamReachPx;
  const canvasH = topScatterPx + Math.ceil(aperture.heightPx / 2) + bottomDropPx;
  const lensCenterY = topScatterPx + aperture.heightPx / 2;
  // Low beam stays dipped near/just below lens height while fanning generously onto the asphalt;
  // high beam spreads much wider vertically and throws far down the road.
  const farTopY = isHigh
    ? 6
    : Math.max(6, lensCenterY - Math.round(aperture.heightPx * 0.8) - 8);
  const farBottomY = canvasH - 6;

  if (!scene.textures.exists(beamKey)) {
    const canvasTex = scene.textures.createCanvas(beamKey, canvasW, canvasH);
    if (canvasTex !== null) {
      const rgba = rasterizeSoftHeadlightBeam({
        width: canvasW,
        height: canvasH,
        contourPadPx,
        beamReachPx,
        lensCenterY,
        lensHalfHeightPx: Math.max(2, aperture.heightPx / 2),
        farTopY,
        farBottomY,
        mountHeightPx,
        aperture,
      });
      blitRgbaToCanvasTexture(canvasTex, rgba, canvasW, canvasH);
    }
  }

  const roadPool = computeHeadlightRoadPool(mountHeightPx, beamReachPx, variant);
  const profile: HeadlightBeamProfile = {
    textureKey: beamKey,
    anchorOffsetPx: {
      x: aperture.frontX - vehicleOrigin.x,
      y: aperture.centerY - vehicleOrigin.y,
    },
    originX: contourPadPx / canvasW,
    originY: lensCenterY / canvasH,
    roadPoolAheadPx: roadPool.aheadPx,
    roadPoolScaleX: roadPool.scaleX,
    roadPoolScaleY: roadPool.scaleY,
    lensGlow: computeHeadlightLensGlow(aperture, vehicleOrigin, fallbackOffsetPx),
  };
  cache.set(cacheKey, profile);
  return profile;
}

export const VFX_TEXTURES = Object.freeze({
  headlightBeam: 'vfx_headlight_beam',
  headlightHighBeam: 'vfx_headlight_high_beam',
  roadPool: 'vfx_road_pool',
  lampCone: 'vfx_lamp_cone',
  smokePuff: 'vfx_smoke_puff',
  exhaustFlash: 'vfx_exhaust_flash',
  spark: 'vfx_spark',
  vignette: VIGNETTE_TEXTURE_KEY,
});

/** Idempotently build all procedural VFX and light textures on the scene's TextureManager. */
export function ensureLightTextures(scene: Phaser.Scene): void {
  buildHeadlightBeam(scene, VFX_TEXTURES.headlightBeam, 'low');
  buildHeadlightBeam(scene, VFX_TEXTURES.headlightHighBeam, 'high');
  buildRoadPool(scene);
  buildLampCone(scene);
  buildSmokePuff(scene);
  buildExhaustFlash(scene);
  buildSpark(scene);
  buildVignette(scene);
}

function buildHeadlightBeam(
  scene: Phaser.Scene,
  textureKey: string,
  variant: 'low' | 'high',
): void {
  if (scene.textures.exists(textureKey)) return;
  const isHigh = variant === 'high';
  const width = isHigh ? 760 : 460;
  const height = isHigh ? 228 : 156;
  const canvasTex = scene.textures.createCanvas(textureKey, width, height);
  if (canvasTex === null) return;

  const contourPadPx = 16;
  const lensCenterY = height * (isHigh ? 0.42 : 0.24);
  const rgba = rasterizeSoftHeadlightBeam({
    width,
    height,
    contourPadPx,
    beamReachPx: width - contourPadPx,
    lensCenterY,
    lensHalfHeightPx: 6,
    farTopY: isHigh ? 6 : Math.max(6, lensCenterY - 14),
    farBottomY: height - 6,
    mountHeightPx: 48,
  });
  blitRgbaToCanvasTexture(canvasTex, rgba, width, height);
}

function buildRoadPool(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.roadPool)) return;
  const width = 256;
  const height = 64;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.roadPool, width, height);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();

  ctx.save();
  ctx.translate(width / 2, height / 2);
  ctx.scale(1, height / width);
  const radius = width / 2;
  const grad = ctx.createRadialGradient(0, 0, 1, 0, 0, radius);
  // Smooth Gaussian-like radial falloff: compact bright core with a long, gradual outer feather.
  grad.addColorStop(0, 'rgba(255,255,255,0.74)');
  grad.addColorStop(0.16, 'rgba(255,255,255,0.56)');
  grad.addColorStop(0.34, 'rgba(255,255,255,0.33)');
  grad.addColorStop(0.54, 'rgba(255,255,255,0.15)');
  grad.addColorStop(0.74, 'rgba(255,255,255,0.05)');
  grad.addColorStop(0.9, 'rgba(255,255,255,0.012)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  canvasTex.refresh();
}

function buildLampCone(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.lampCone)) return;
  const width = 240;
  const height = 224;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.lampCone, width, height);
  if (canvasTex === null) return;

  const rgba = rasterizeSoftLampCone({ width, height });
  blitRgbaToCanvasTexture(canvasTex, rgba, width, height);
}

function buildSmokePuff(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.smokePuff)) return;
  const size = 16;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.smokePuff, size, size);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();

  // Crisp stepped pixel-art puff (no blurry anti-aliased circle).
  const blocks: readonly [number, number, number, number, number][] = [
    [5, 2, 6, 12, 0.55],
    [2, 5, 12, 6, 0.55],
    [3, 3, 10, 10, 0.78],
    [5, 5, 6, 6, 0.95],
  ];
  for (const [x, y, w, h, a] of blocks) {
    ctx.fillStyle = `rgba(255,255,255,${a})`;
    ctx.fillRect(x, y, w, h);
  }
  canvasTex.setFilter(Phaser.Textures.FilterMode.NEAREST);
  canvasTex.refresh();
}

function buildExhaustFlash(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.exhaustFlash)) return;
  const width = 44;
  const height = 18;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.exhaustFlash, width, height);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();

  // Stepped pixel flame tongue pointing left (origin at right = tailpipe tip, flips with facing).
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.fillRect(4, 5, 36, 8);
  ctx.fillRect(0, 7, 10, 4);
  ctx.fillStyle = 'rgba(255,255,255,0.8)';
  ctx.fillRect(14, 4, 28, 10);
  ctx.fillStyle = 'rgba(255,255,255,1)';
  ctx.fillRect(28, 6, 16, 6);

  canvasTex.setFilter(Phaser.Textures.FilterMode.NEAREST);
  canvasTex.refresh();
}

function buildSpark(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.spark)) return;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.spark, 4, 2);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 4, 2);
  canvasTex.setFilter(Phaser.Textures.FilterMode.NEAREST);
  canvasTex.refresh();
}

function buildVignette(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.vignette)) return;
  const size = 256;
  const half = size / 2;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.vignette, size, size);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();

  // Radial falloff from clear centre to softly darkened edges/corners (tinted at runtime from palette).
  const outerRadius = Math.hypot(half, half);
  const radial = ctx.createRadialGradient(half, half, half * 0.56, half, half, outerRadius);
  radial.addColorStop(0, 'rgba(255,255,255,0)');
  radial.addColorStop(0.55, 'rgba(255,255,255,0.12)');
  radial.addColorStop(0.82, 'rgba(255,255,255,0.36)');
  radial.addColorStop(1, 'rgba(255,255,255,0.62)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, 0, size, size);

  // Subtle top & bottom horizontal edge bands so the upper sky and lower road edge frame cleanly.
  const vertical = ctx.createLinearGradient(0, 0, 0, size);
  vertical.addColorStop(0, 'rgba(255,255,255,0.58)');
  vertical.addColorStop(0.14, 'rgba(255,255,255,0.18)');
  vertical.addColorStop(0.24, 'rgba(255,255,255,0)');
  vertical.addColorStop(0.89, 'rgba(255,255,255,0)');
  vertical.addColorStop(0.95, 'rgba(255,255,255,0.14)');
  vertical.addColorStop(1, 'rgba(255,255,255,0.42)');
  ctx.fillStyle = vertical;
  ctx.fillRect(0, 0, size, size);
  canvasTex.refresh();
}
