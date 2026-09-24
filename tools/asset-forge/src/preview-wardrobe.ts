#!/usr/bin/env tsx
/**
 * Every entry in the avatar catalogue, worn, for review.
 *
 * One row per slot — tops, outer layers, bottoms, shoes, headwear, hairstyles — each entry
 * on the same plain person, so a new catalogue entry shows up here on the next run with no
 * change to this file. That is the check that adding a garment really is a data edit.
 *
 *     pnpm --filter @carstasy/asset-forge exec tsx src/preview-wardrobe.ts [out.png] [zoom]
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDLE_POSE, drawFigure } from '@carstasy/avatar-rig';
import type { AvatarLook } from '@carstasy/avatar-rig';
import {
  BOTTOM_STYLES,
  DEFAULT_APPEARANCES,
  HAIR_STYLES,
  HEADWEAR_STYLES,
  OUTER_STYLES,
  SHOE_STYLES,
  TOP_STYLES,
  isOfferedTo,
} from '@carstasy/game-data';
import { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';

const CONTRACT = { canvasWidth: 128, canvasHeight: 160, originX: 64, originY: 152 };
const SKY = 'sky_day_04';
const CELL = 64;

const base = (gender: 'male' | 'female'): AvatarLook => ({
  ...DEFAULT_APPEARANCES[gender],
  top: { style: 'tee', colour: 'grey' },
  bottom: { style: 'chinos', colour: 'charcoal' },
  shoes: { style: 'sneaker', colour: 'white', sole: 'white' },
});
const bodyFor = (genders: readonly ('male' | 'female')[] | undefined): 'male' | 'female' =>
  genders === undefined || genders.includes('male') ? 'male' : 'female';

type Cell = { look: AvatarLook; crop: 'body' | 'head' | 'feet' };

const ROWS: Cell[][] = [
  TOP_STYLES.map((top) => ({ look: { ...base(bodyFor(top.genders)), top: { style: top.id, colour: 'royal' } }, crop: 'body' })),
  OUTER_STYLES.map((outer) => ({ look: { ...base('male'), outer: { style: outer.id, colour: 'olive' } }, crop: 'body' })),
  BOTTOM_STYLES.map((bottom) => ({
    look: { ...base(bodyFor(bottom.genders)), bottom: { style: bottom.id, colour: 'khaki' } },
    crop: 'body',
  })),
  SHOE_STYLES.map((shoes) => ({ look: { ...base('male'), shoes: { style: shoes.id, colour: 'red', sole: 'white' } }, crop: 'feet' })),
  [
    ...HEADWEAR_STYLES.map((hat) => ({ look: { ...base('male'), headwear: { style: hat.id, colour: 'navy' } }, crop: 'head' as const })),
    ...HAIR_STYLES.map((hair) => ({
      look: { ...base(isOfferedTo(hair, 'female') ? 'female' : 'male'), hair: { style: hair.id, colour: 'auburn' } },
      crop: 'head' as const,
    })),
  ],
];

function cell({ look, crop }: Cell): PixelCanvas {
  const image = drawFigure(look, IDLE_POSE, CONTRACT);
  let top = image.height;
  image.pixels.forEach((id, i) => {
    if (id !== null) top = Math.min(top, Math.floor(i / image.width));
  });
  const out = new PixelCanvas(CELL, CELL);
  out.fillRect(0, 0, CELL, CELL, SKY);
  // Bodies are shown whole at half scale by sampling every other pixel; heads and feet at full.
  const step = crop === 'body' ? 2 : 1;
  const y0 = crop === 'head' ? top - 4 : crop === 'feet' ? CONTRACT.originY - CELL + 4 : CONTRACT.originY - CELL * 2 + 4;
  const x0 = CONTRACT.originX - (CELL * step) / 2;
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const sx = x0 + x * step;
      const sy = y0 + y * step;
      if (sx < 0 || sy < 0 || sx >= image.width || sy >= image.height) continue;
      const id = image.pixels[sy * image.width + sx];
      if (id !== null && id !== undefined) out.plot(x, y, id);
    }
  }
  return out;
}

async function main(): Promise<number> {
  const [, , outArg, zoomArg] = process.argv;
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const out = outArg === undefined ? resolve(repoRoot, 'source/generated/preview_avatar_wardrobe.png') : resolve(outArg);
  const zoom = Math.max(1, Math.min(8, Number.parseInt(zoomArg ?? '3', 10) || 3));
  const columns = Math.max(...ROWS.map((row) => row.length));
  const gap = 2;
  const sheet = new PixelCanvas((columns * (CELL + gap) + gap) * zoom, (ROWS.length * (CELL + gap) + gap) * zoom);
  sheet.fillRect(0, 0, sheet.width, sheet.height, 'ink_03');
  ROWS.forEach((row, r) => {
    row.forEach((entry, c) => {
      const canvas = cell(entry);
      const ox = (gap + c * (CELL + gap)) * zoom;
      const oy = (gap + r * (CELL + gap)) * zoom;
      for (let y = 0; y < CELL; y++) {
        for (let x = 0; x < CELL; x++) {
          for (let dy = 0; dy < zoom; dy++) for (let dx = 0; dx < zoom; dx++) sheet.copyFrom(ox + x * zoom + dx, oy + y * zoom + dy, canvas, x, y);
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
