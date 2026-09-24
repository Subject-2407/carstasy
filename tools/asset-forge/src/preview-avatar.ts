#!/usr/bin/env tsx
/**
 * Stand a set of avatars beside the Seiran, at true scale, and write the sheet as a PNG.
 *
 * A reviewing instrument like `preview-vehicle.ts`. An avatar is only ever judged next to
 * a car — "proportional to the vehicles" is a claim about two sprites on one ground line —
 * so this draws both on one: the car composed from its panels exactly as the client does,
 * and each figure with its feet on the same contact row.
 *
 *     pnpm --filter @carstasy/asset-forge exec tsx src/preview-avatar.ts [out.png] [zoom]
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VEHICLE_SEDAN_001, getVehicleSpriteContract } from '@carstasy/game-data';
import { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';
import { forgeSedanPanels, forgeSedanShadow, forgeSedanWheel } from './vehicles/sedan-001.js';
import { IDLE_POSE, drawFigure } from '@carstasy/avatar-rig';
import type { AvatarLook, Pose } from '@carstasy/avatar-rig';
import { PREVIEW_LOOKS } from './preview-looks.js';
import { forgeAvatarShadow } from './avatars/avatar-shadow.js';
import { AVATAR_SHADOW_CONTRACT } from '@carstasy/game-data';

const CONTRACT = { canvasWidth: 128, canvasHeight: 160, originX: 64, originY: 152 };


const SKY = 'sky_day_04';
const ROAD = 'asphalt_02';

function stamp(target: PixelCanvas, source: PixelCanvas, offsetX: number, offsetY: number): void {
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) target.copyFrom(offsetX + x, offsetY + y, source, x, y);
  }
}

function zoomed(source: PixelCanvas, factor: number): PixelCanvas {
  if (factor <= 1) return source;
  const out = new PixelCanvas(source.width * factor, source.height * factor);
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      if (source.get(x, y) === null) continue;
      for (let dy = 0; dy < factor; dy++) {
        for (let dx = 0; dx < factor; dx++) out.copyFrom(x * factor + dx, y * factor + dy, source, x, y);
      }
    }
  }
  return out;
}

export function composeFigure(look: AvatarLook, pose: Pose = IDLE_POSE): PixelCanvas {
  const image = drawFigure(look, pose, CONTRACT);
  const out = new PixelCanvas(image.width, image.height);
  image.pixels.forEach((id, i) => {
    if (id !== null) out.plot(i % image.width, Math.floor(i / image.width), id);
  });
  return out;
}

async function main(): Promise<number> {
  const [, , outArg, zoomArg] = process.argv;
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const out = outArg === undefined ? resolve(repoRoot, 'source/generated/preview_avatar.png') : resolve(outArg);
  const zoom = Math.max(1, Math.min(8, Number.parseInt(zoomArg ?? '3', 10) || 3));

  const vehicle = getVehicleSpriteContract('sedan');
  const spacing = 76;
  const groundY = 176;
  const width = vehicle.canvasWidth + PREVIEW_LOOKS.length * spacing + 40;
  const scene = new PixelCanvas(width, groundY + 16);
  scene.fillRect(0, 0, scene.width, groundY, SKY);
  scene.fillRect(0, groundY, scene.width, 16, ROAD);

  // The car, from its panels.
  const carX = 0;
  const carY = groundY - vehicle.originY;
  stamp(scene, forgeSedanShadow(), carX, carY);
  for (const panel of forgeSedanPanels().values()) stamp(scene, panel, carX, carY);
  const wheel = forgeSedanWheel();
  const half = Math.floor(wheel.width / 2);
  for (const c of VEHICLE_SEDAN_001.sprite.wheelCentres) stamp(scene, wheel, carX + c.x - half, carY + c.y - half);

  PREVIEW_LOOKS.forEach((look, i) => {
    const figure = composeFigure(look);
    const feetX = vehicle.canvasWidth - 30 + i * spacing;
    stamp(scene, forgeAvatarShadow(), feetX - AVATAR_SHADOW_CONTRACT.originX, groundY - AVATAR_SHADOW_CONTRACT.originY);
    stamp(scene, figure, feetX - CONTRACT.originX, groundY - CONTRACT.originY);
  });

  // True scale on top, the zoomed figures underneath.
  const figuresOnly = new PixelCanvas(PREVIEW_LOOKS.length * spacing + 16, CONTRACT.canvasHeight - 8);
  figuresOnly.fillRect(0, 0, figuresOnly.width, figuresOnly.height, SKY);
  PREVIEW_LOOKS.forEach((look, i) => stamp(figuresOnly, composeFigure(look), i * spacing - 20, -8));
  const big = zoomed(figuresOnly, zoom);

  // Heads and shoulders at 8x: the face is a dozen pixels and has to be judged as pixels.
  const cropW = 44;
  const cropH = 44;
  const heads = new PixelCanvas(PREVIEW_LOOKS.length * (cropW + 2), cropH);
  heads.fillRect(0, 0, heads.width, heads.height, SKY);
  PREVIEW_LOOKS.forEach((look, i) => {
    const figure = composeFigure(look);
    const top = figure.contentBounds()?.y ?? 0;
    for (let y = 0; y < cropH; y++) {
      for (let x = 0; x < cropW; x++) heads.copyFrom(i * (cropW + 2) + x, y, figure, CONTRACT.originX - 26 + x, top - 2 + y);
    }
  });
  const headsBig = zoomed(heads, 7);

  // Feet at 7x, on a strip of road: shoe silhouettes are a handful of rows each.
  const feetH = 24;
  const feet = new PixelCanvas(PREVIEW_LOOKS.length * (cropW + 2), feetH + 3);
  feet.fillRect(0, 0, feet.width, feetH, SKY);
  feet.fillRect(0, feetH, feet.width, 3, ROAD);
  PREVIEW_LOOKS.forEach((look, i) => {
    const figure = composeFigure(look);
    for (let y = 0; y < feetH; y++) {
      for (let x = 0; x < cropW; x++) feet.copyFrom(i * (cropW + 2) + x, y, figure, CONTRACT.originX - 18 + x, CONTRACT.originY - feetH + y);
    }
  });
  const feetBig = zoomed(feet, 7);

  const sheet = new PixelCanvas(
    Math.max(scene.width * 2, big.width, headsBig.width, feetBig.width),
    scene.height * 2 + big.height + headsBig.height + feetBig.height,
  );
  sheet.fillRect(0, 0, sheet.width, sheet.height, SKY);
  stamp(sheet, zoomed(scene, 2), 0, 0);
  stamp(sheet, big, 0, scene.height * 2);
  stamp(sheet, headsBig, 0, scene.height * 2 + big.height);
  stamp(sheet, feetBig, 0, scene.height * 2 + big.height + headsBig.height);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, encodePng(sheet.pixelWidth, sheet.pixelHeight, sheet.toRgba()));
  process.stdout.write(`${out} (${sheet.width}x${sheet.height})\n`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
    process.exit(1);
  },
);
