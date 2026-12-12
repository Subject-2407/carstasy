/**
 * Procedural runtime textures for dynamic light illumination and driving VFX particles.
 *
 * Generated once per game session from pure canvas buffers (white + alpha, tinted at
 * runtime from `@carstasy/game-data`'s master palette), so every effect stays palette-
 * locked and needs zero extra asset slots on disk.
 */

import Phaser from 'phaser';

export const VFX_TEXTURES = Object.freeze({
  headlightBeam: 'vfx_headlight_beam',
  roadPool: 'vfx_road_pool',
  lampCone: 'vfx_lamp_cone',
  smokePuff: 'vfx_smoke_puff',
  exhaustFlash: 'vfx_exhaust_flash',
  spark: 'vfx_spark',
});

/** Idempotently build all procedural VFX and light textures on the scene's TextureManager. */
export function ensureLightTextures(scene: Phaser.Scene): void {
  buildHeadlightBeam(scene);
  buildRoadPool(scene);
  buildLampCone(scene);
  buildSmokePuff(scene);
  buildExhaustFlash(scene);
  buildSpark(scene);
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
