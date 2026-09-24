#!/usr/bin/env tsx
/**
 * Every face preset on one sheet, one feature varied per row, for review.
 *
 * Face customisation is presets only, and the promise that makes presets worth having is
 * that none of them looks wrong. That is a claim about each preset seen next to its
 * neighbours on the same person, so this holds everything else still and varies one thing
 * at a time:
 *
 *   1. face shapes, male     — oval, round, square, heart, long, diamond
 *   2. face shapes, female   — the same six
 *   3. eyes (female)         — almond, round, hooded, narrow, upturned
 *      then brows (male)     — straight, arched, thick, thin
 *   4. mouths (female)       — thin, medium, full, wide
 *      then mouths (male)    — the same four
 *   5. skin details          — freckles, mole, age lines, blush, then stubble, beard, moustache
 *
 *     pnpm --filter @carstasy/asset-forge exec tsx src/preview-faces.ts [out.png] [zoom]
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { IDLE_POSE, drawFigure } from '@carstasy/avatar-rig';
import type { AvatarLook, BrowStyle, EyeShape, FaceLook, FaceShape, MouthStyle, SkinDetail } from '@carstasy/avatar-rig';
import { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';

const CONTRACT = { canvasWidth: 128, canvasHeight: 160, originX: 64, originY: 152 };
const SKY = 'sky_day_04';
const CELL = 36;

const BASE_FACE: FaceLook = { shape: 'oval', eyes: 'almond', brows: 'straight', mouth: 'medium', details: [] };

const MALE: AvatarLook = {
  gender: 'male',
  heightM: 1.78,
  skin: 'skin_light',
  face: BASE_FACE,
  hair: { style: 'crop', colour: 'brown' },
  facialHair: 'none',
  iris: 0,
  lips: null,
  top: { style: 'tee', colour: 'grey' },
  outer: null,
  bottom: { style: 'jeans', colour: 'denim' },
  shoes: { style: 'sneaker', colour: 'white', sole: 'white' },
  headwear: null,
  eyewear: null,
  watch: false,
};

const FEMALE: AvatarLook = {
  ...MALE,
  gender: 'female',
  heightM: 1.66,
  skin: 'skin_medium',
  hair: { style: 'bun', colour: 'black' },
  iris: 1,
};

const withFace = (look: AvatarLook, face: Partial<FaceLook>, extra: Partial<AvatarLook> = {}): AvatarLook => ({
  ...look,
  ...extra,
  face: { ...look.face, ...face },
});

const SHAPES: FaceShape[] = ['oval', 'round', 'square', 'heart', 'long', 'diamond'];
const EYES: EyeShape[] = ['almond', 'round', 'hooded', 'narrow', 'upturned'];
const BROWS: BrowStyle[] = ['straight', 'arched', 'thick', 'thin'];
const MOUTHS: MouthStyle[] = ['thin', 'medium', 'full', 'wide'];
const DETAILS: SkinDetail[] = ['freckles', 'mole', 'age_lines', 'blush'];

const ROWS: AvatarLook[][] = [
  SHAPES.map((shape) => withFace(MALE, { shape })),
  SHAPES.map((shape) => withFace(FEMALE, { shape })),
  [...EYES.map((eyes) => withFace(FEMALE, { eyes })), ...BROWS.map((brows) => withFace(MALE, { brows }))],
  [...MOUTHS.map((mouth) => withFace(FEMALE, { mouth })), ...MOUTHS.map((mouth) => withFace(MALE, { mouth }))],
  [
    ...DETAILS.map((detail) => withFace(detail === 'age_lines' ? MALE : FEMALE, { details: [detail] })),
    withFace(MALE, {}, { facialHair: 'stubble' }),
    withFace(MALE, {}, { facialHair: 'beard' }),
    withFace(MALE, {}, { facialHair: 'moustache' }),
  ],
];

function head(look: AvatarLook): PixelCanvas {
  const image = drawFigure(look, IDLE_POSE, CONTRACT);
  let top = image.height;
  image.pixels.forEach((id, i) => {
    if (id !== null) top = Math.min(top, Math.floor(i / image.width));
  });
  const out = new PixelCanvas(CELL, CELL);
  out.fillRect(0, 0, CELL, CELL, SKY);
  for (let y = 0; y < CELL; y++) {
    for (let x = 0; x < CELL; x++) {
      const sx = CONTRACT.originX - 20 + x;
      const sy = top - 2 + y;
      const id = image.pixels[sy * image.width + sx];
      if (id !== null && id !== undefined) out.plot(x, y, id);
    }
  }
  return out;
}

async function main(): Promise<number> {
  const [, , outArg, zoomArg] = process.argv;
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const out = outArg === undefined ? resolve(repoRoot, 'source/generated/preview_avatar_faces.png') : resolve(outArg);
  const zoom = Math.max(1, Math.min(10, Number.parseInt(zoomArg ?? '6', 10) || 6));

  const columns = Math.max(...ROWS.map((row) => row.length));
  const gap = 2;
  const sheet = new PixelCanvas((columns * (CELL + gap) + gap) * zoom, (ROWS.length * (CELL + gap) + gap) * zoom);
  sheet.fillRect(0, 0, sheet.width, sheet.height, 'ink_03');
  ROWS.forEach((row, r) => {
    row.forEach((look, c) => {
      const cell = head(look);
      const ox = (gap + c * (CELL + gap)) * zoom;
      const oy = (gap + r * (CELL + gap)) * zoom;
      for (let y = 0; y < CELL; y++) {
        for (let x = 0; x < CELL; x++) {
          for (let dy = 0; dy < zoom; dy++) for (let dx = 0; dx < zoom; dx++) sheet.copyFrom(ox + x * zoom + dx, oy + y * zoom + dy, cell, x, y);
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
