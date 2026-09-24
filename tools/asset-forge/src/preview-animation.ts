#!/usr/bin/env tsx
/**
 * Every animation frame of one look, a row per animation, for review.
 *
 *   1. idle breathing (4)       2. walk (8)          3. run (8)
 *   4. interact (3), turnaround (2), getting in (3)  5. seated: driver, passenger
 *
 * The walk and run are laid out on a ground line with the same origin in every cell, so a
 * foot that slides or a body that jumps between frames shows as a shape that does not line
 * up with its neighbours.
 *
 *     pnpm --filter @carstasy/asset-forge exec tsx src/preview-animation.ts [out.png] [zoom] [female]
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ENTER_FRAMES,
  IDLE_FRAMES,
  INTERACT_FRAMES,
  RUN_FRAMES,
  SEATED_FRAMES,
  TURN_FRAMES,
  WALK_FRAMES,
  drawFigure,
  poseForFrame,
} from '@carstasy/avatar-rig';
import type { AvatarFrame, AvatarLook } from '@carstasy/avatar-rig';
import { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';
import { PREVIEW_LOOKS } from './preview-looks.js';

const CONTRACT = { canvasWidth: 128, canvasHeight: 160, originX: 64, originY: 152 };
const CELL_W = 96;
const SKY = 'sky_day_04';
const ROAD = 'asphalt_02';

const ROWS: readonly (readonly AvatarFrame[])[] = [
  IDLE_FRAMES,
  WALK_FRAMES,
  RUN_FRAMES,
  [...INTERACT_FRAMES, ...TURN_FRAMES, ...ENTER_FRAMES],
  SEATED_FRAMES,
];

function frame(look: AvatarLook, name: AvatarFrame): PixelCanvas {
  const image = drawFigure(look, poseForFrame(name), CONTRACT);
  const out = new PixelCanvas(CELL_W, CONTRACT.canvasHeight);
  const ox = CONTRACT.originX - CELL_W / 2;
  image.pixels.forEach((id, i) => {
    if (id === null) return;
    const x = (i % image.width) - ox;
    const y = Math.floor(i / image.width);
    if (x >= 0 && x < CELL_W) out.plot(x, y, id);
  });
  return out;
}

async function main(): Promise<number> {
  const [, , outArg, zoomArg, which] = process.argv;
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const out = outArg === undefined ? resolve(repoRoot, 'source/generated/preview_avatar_animation.png') : resolve(outArg);
  const zoom = Math.max(1, Math.min(8, Number.parseInt(zoomArg ?? '3', 10) || 3));
  const look = (which === 'female' ? PREVIEW_LOOKS[3] : PREVIEW_LOOKS[0]) as AvatarLook;

  const columns = Math.max(...ROWS.map((row) => row.length));
  const rowH = CONTRACT.canvasHeight - 20;
  const sheet = new PixelCanvas(columns * CELL_W * zoom, ROWS.length * rowH * zoom);
  sheet.fillRect(0, 0, sheet.width, sheet.height, 'ink_03');
  ROWS.forEach((row, r) => {
    row.forEach((name, c) => {
      const cell = frame(look, name);
      const ox = c * CELL_W * zoom;
      const oy = r * rowH * zoom;
      for (let y = 0; y < rowH; y++) {
        for (let x = 0; x < CELL_W; x++) {
          const sy = y + 20;
          const ground = sy >= CONTRACT.originY;
          for (let dy = 0; dy < zoom; dy++) {
            for (let dx = 0; dx < zoom; dx++) {
              const tx = ox + x * zoom + dx;
              const ty = oy + y * zoom + dy;
              sheet.plot(tx, ty, ground ? ROAD : x === 0 ? 'ink_03' : SKY);
              sheet.copyFrom(tx, ty, cell, x, sy);
            }
          }
        }
      }
    });
  });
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
