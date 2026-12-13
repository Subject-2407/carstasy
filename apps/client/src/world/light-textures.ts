/**
 * Procedural runtime textures for dynamic light illumination and driving VFX particles.
 *
 * Generated once per game session from pure canvas buffers (white + alpha, tinted at
 * runtime from `@carstasy/game-data`'s master palette), so every effect stays palette-
 * locked and needs zero extra asset slots on disk.
 */

import Phaser from 'phaser';
import { extractHeadlightAperture } from './headlight-aperture.js';
import { VIGNETTE_TEXTURE_KEY } from './screen-vignette.js';
export type { HeadlightAperture, HeadlightContourRow } from './headlight-aperture.js';
export { extractHeadlightAperture } from './headlight-aperture.js';

export interface HeadlightBeamProfile {
  textureKey: string;
  /** Local offset from vehicle ground-contact origin (right-facing, native px). */
  anchorOffsetPx: { x: number; y: number };
  /** Normalized Phaser sprite origin (0..1) for right-facing placement. */
  originX: number;
  originY: number;
  /** Horizontal distance ahead of the lens where the road pool centres, native px. */
  roadPoolAheadPx: number;
}

const HEADLIGHT_BEAM_CACHE = new WeakMap<
  Phaser.Textures.TextureManager,
  Map<string, HeadlightBeamProfile>
>();

/**
 * Build (or return cached) a procedural headlight beam texture tailored to a specific
 * headlight sprite texture's lens shape, mounting height, and front contour.
 */
export function ensureHeadlightBeamForTexture(
  scene: Phaser.Scene,
  headlightTextureKey: string | null,
  vehicleOrigin: { x: number; y: number },
  fallbackOffsetPx: { x: number; y: number },
): HeadlightBeamProfile {
  const fallback: HeadlightBeamProfile = {
    textureKey: VFX_TEXTURES.headlightBeam,
    anchorOffsetPx: fallbackOffsetPx,
    originX: 0,
    originY: 0.36,
    roadPoolAheadPx: 155,
  };

  if (headlightTextureKey === null || !scene.textures.exists(headlightTextureKey)) {
    return fallback;
  }

  let cache = HEADLIGHT_BEAM_CACHE.get(scene.textures);
  if (cache === undefined) {
    cache = new Map();
    HEADLIGHT_BEAM_CACHE.set(scene.textures, cache);
  }
  const cacheKey = `${headlightTextureKey}@${vehicleOrigin.x},${vehicleOrigin.y}`;
  const cached = cache.get(cacheKey);
  if (cached !== undefined) return cached;

  const source = scene.textures.get(headlightTextureKey).getSourceImage() as
    | HTMLImageElement
    | HTMLCanvasElement
    | ImageBitmap
    | undefined;
  const srcW = source && 'width' in source ? source.width : 0;
  const srcH = source && 'height' in source ? source.height : 0;
  if (source === undefined || srcW <= 0 || srcH <= 0 || typeof document === 'undefined') {
    return fallback;
  }

  const probe = document.createElement('canvas');
  probe.width = srcW;
  probe.height = srcH;
  const probeCtx = probe.getContext('2d');
  if (probeCtx === null) return fallback;
  probeCtx.drawImage(source, 0, 0);
  const rgba = probeCtx.getImageData(0, 0, srcW, srcH).data;

  const aperture = extractHeadlightAperture(rgba, srcW, srcH);
  if (aperture === null) {
    cache.set(cacheKey, fallback);
    return fallback;
  }

  const beamKey = `${VFX_TEXTURES.headlightBeam}_${headlightTextureKey}`;
  const mountHeightPx = Math.max(16, vehicleOrigin.y - aperture.centerY);
  const contourPadPx = Math.min(28, Math.max(2, Math.ceil(aperture.frontX - aperture.minFrontX) + 2));
  const beamReachPx = Math.round(Math.min(440, Math.max(320, 290 + mountHeightPx * 1.8)));
  const topScatterPx = Math.round(14 + aperture.heightPx * 0.45);
  const bottomDropPx = Math.round(mountHeightPx + 12);

  const canvasW = contourPadPx + beamReachPx;
  const canvasH = topScatterPx + Math.ceil(aperture.heightPx / 2) + bottomDropPx;
  const lensCenterY = topScatterPx + aperture.heightPx / 2;
  const farTopY = Math.max(2, lensCenterY - aperture.heightPx * 0.65 - 12);
  const farBottomY = canvasH - 2;

  if (!scene.textures.exists(beamKey)) {
    const canvasTex = scene.textures.createCanvas(beamKey, canvasW, canvasH);
    if (canvasTex !== null) {
      const ctx = canvasTex.getContext();
      ctx.save();
      ctx.beginPath();

      // Trace down the exact front contour of the car's headlight lens.
      const firstRow = aperture.contour[0]!;
      const startX = Math.max(0, contourPadPx + (firstRow.frontX - aperture.frontX));
      const startY = lensCenterY + (firstRow.y - aperture.centerY);
      ctx.moveTo(startX, startY);
      for (let i = 1; i < aperture.contour.length; i++) {
        const row = aperture.contour[i]!;
        const rx = Math.max(0, contourPadPx + (row.frontX - aperture.frontX));
        const ry = lensCenterY + (row.y - aperture.centerY);
        ctx.lineTo(rx, ry);
      }

      // Fan outward to the road surface (bottom) and low-beam cutoff (top).
      ctx.lineTo(canvasW, farBottomY);
      ctx.lineTo(canvasW, farTopY);
      ctx.closePath();
      ctx.clip();

      // Primary smooth low-beam cone radiating from the lens aperture.
      const grad = ctx.createRadialGradient(
        contourPadPx + 4,
        lensCenterY,
        Math.max(2, aperture.heightPx * 0.25),
        contourPadPx + 18,
        lensCenterY + mountHeightPx * 0.22,
        beamReachPx,
      );
      grad.addColorStop(0, 'rgba(255,255,255,0.92)');
      grad.addColorStop(0.18, 'rgba(255,255,255,0.52)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0.18)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, canvasW, canvasH);

      // Near-field aperture shaping: subtle rays emitted from each lit row of the lens
      // so narrow, tall, swept, or split-stack headlights visibly carry their own shape.
      const nearReach = Math.round(beamReachPx * 0.42);
      for (const row of aperture.contour) {
        const rx = Math.max(0, contourPadPx + (row.frontX - aperture.frontX));
        const ry = lensCenterY + (row.y - aperture.centerY);
        const rayGrad = ctx.createLinearGradient(rx, ry, rx + nearReach, ry + mountHeightPx * 0.12);
        const alpha = 0.22 * Math.max(0.35, row.intensity);
        rayGrad.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
        rayGrad.addColorStop(0.55, `rgba(255,255,255,${(alpha * 0.3).toFixed(3)})`);
        rayGrad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = rayGrad;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(rx, ry);
        ctx.lineTo(rx + nearReach, ry + mountHeightPx * 0.14);
        ctx.stroke();
      }

      ctx.restore();
      canvasTex.refresh();
    }
  }

  const profile: HeadlightBeamProfile = {
    textureKey: beamKey,
    anchorOffsetPx: {
      x: aperture.frontX - vehicleOrigin.x,
      y: aperture.centerY - vehicleOrigin.y,
    },
    originX: contourPadPx / canvasW,
    originY: lensCenterY / canvasH,
    roadPoolAheadPx: Math.round(beamReachPx * 0.42),
  };
  cache.set(cacheKey, profile);
  return profile;
}

export const VFX_TEXTURES = Object.freeze({
  headlightBeam: 'vfx_headlight_beam',
  roadPool: 'vfx_road_pool',
  lampCone: 'vfx_lamp_cone',
  smokePuff: 'vfx_smoke_puff',
  exhaustFlash: 'vfx_exhaust_flash',
  spark: 'vfx_spark',
  vignette: VIGNETTE_TEXTURE_KEY,
});

/** Idempotently build all procedural VFX and light textures on the scene's TextureManager. */
export function ensureLightTextures(scene: Phaser.Scene): void {
  buildHeadlightBeam(scene);
  buildRoadPool(scene);
  buildLampCone(scene);
  buildSmokePuff(scene);
  buildExhaustFlash(scene);
  buildSpark(scene);
  buildVignette(scene);
}

function buildHeadlightBeam(scene: Phaser.Scene): void {
  if (scene.textures.exists(VFX_TEXTURES.headlightBeam)) return;
  const width = 384;
  const height = 112;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.headlightBeam, width, height);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();

  // Right-facing headlamp beam: narrow at lens (left-mid), widens downward onto the road.
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(0, height * 0.28);
  ctx.lineTo(width, height * 0.04);
  ctx.lineTo(width, height * 0.96);
  ctx.lineTo(0, height * 0.44);
  ctx.closePath();
  ctx.clip();

  const grad = ctx.createRadialGradient(8, height * 0.36, 4, 18, height * 0.46, width);
  grad.addColorStop(0, 'rgba(255,255,255,0.92)');
  grad.addColorStop(0.18, 'rgba(255,255,255,0.52)');
  grad.addColorStop(0.55, 'rgba(255,255,255,0.18)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  canvasTex.refresh();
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
  const grad = ctx.createRadialGradient(0, 0, 2, 0, 0, radius);
  grad.addColorStop(0, 'rgba(255,255,255,0.82)');
  grad.addColorStop(0.38, 'rgba(255,255,255,0.38)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.1)');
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
  const width = 180;
  const height = 224;
  const canvasTex = scene.textures.createCanvas(VFX_TEXTURES.lampCone, width, height);
  if (canvasTex === null) return;
  const ctx = canvasTex.getContext();

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(width * 0.44, 0);
  ctx.lineTo(width * 0.56, 0);
  ctx.lineTo(width * 0.98, height);
  ctx.lineTo(width * 0.02, height);
  ctx.closePath();
  ctx.clip();

  const grad = ctx.createLinearGradient(0, 0, 0, height);
  grad.addColorStop(0, 'rgba(255,255,255,0.68)');
  grad.addColorStop(0.25, 'rgba(255,255,255,0.28)');
  grad.addColorStop(0.75, 'rgba(255,255,255,0.1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  canvasTex.refresh();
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
