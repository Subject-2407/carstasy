#!/usr/bin/env tsx
/**
 * Compose a vehicle's sprites into one reviewable sheet and write it as a PNG.
 *
 * A reviewing instrument, not part of the build — the sibling of `preview-frame.ts`,
 * and for the same reason. A car is never seen as the files it is made of: it is a
 * shadow, a body and two wheels drawn on top of one another at positions declared in
 * three different places, and the only other way to see whether those agree is to boot
 * the client. This composes them exactly as `apps/client/src/world/vehicle-view.ts`
 * does, from the same attachment points, so a misalignment shows up here rather than
 * in the game.
 *
 * It also renders the **wheel rotation strip**, which is the one thing that cannot be
 * judged from a static sprite at all. The wheel is a single image the runtime turns
 * (`wheel-view.ts`), so the question is not "is the wheel nice" but "does it survive
 * being resampled at forty different angles" — and that is a question you have to look
 * at. The strip rotates the real forged sprite with the same nearest-neighbour
 * sampling the GPU uses, so what is drawn here is what the game draws.
 *
 *     pnpm vehicle:preview                      # writes source/generated/preview_vehicle_sedan_001.png
 *     pnpm vehicle:preview out.png 4            # explicit path and zoom
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VEHICLE_SEDAN_001, getVehicleSpriteContract } from '@carstasy/game-data';
import { PixelCanvas } from './canvas.js';
import { encodePng } from './png.js';
import { forgeSedanPanels, forgeSedanShadow, forgeSedanWheel } from './vehicles/sedan-001.js';

/** Angles the rotation strip samples, in degrees. */
const STRIP_ANGLES = [0, 9, 18, 27, 36, 45, 54, 63, 72, 81];

/** Backdrop, so a dark sprite on transparency is still judgeable. */
const BACKDROP = 'asphalt_01';

/**
 * Copy one canvas onto another at an offset, skipping transparent pixels.
 *
 * The compositing rule the client uses too: sprites are layered, never blended.
 */
function stamp(target: PixelCanvas, source: PixelCanvas, offsetX: number, offsetY: number): void {
  for (let y = 0; y < source.height; y++) {
    for (let x = 0; x < source.width; x++) {
      target.copyFrom(offsetX + x, offsetY + y, source, x, y);
    }
  }
}

/** Scale a canvas by an integer factor, nearest-neighbour. */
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

/**
 * The car as the client assembles it: shadow underneath, body, then a wheel at each
 * declared centre.
 *
 * The wheel is stamped so that its own centre lands on the attachment point, which is
 * the same arithmetic `WheelView` does with a Phaser origin — and the reason the wheel
 * canvas is square and centred in the first place.
 */
function composeVehicle(): PixelCanvas {
  const contract = getVehicleSpriteContract('sedan');
  const frame = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);
  frame.fillRect(0, 0, frame.width, frame.height, BACKDROP);

  stamp(frame, forgeSedanShadow(), 0, 0);

  /*
   * Assembled from the panels, not from the source drawing — which is the whole reason
   * this preview is worth looking at. The drawing is guaranteed to look right; the
   * question is whether the nine sprites the game actually loads still add up to it.
   */
  for (const panel of forgeSedanPanels().values()) stamp(frame, panel, 0, 0);

  const wheel = forgeSedanWheel();
  const half = Math.floor(wheel.width / 2);
  for (const centre of VEHICLE_SEDAN_001.sprite.wheelCentres) {
    stamp(frame, wheel, centre.x - half, centre.y - half);
  }
  return frame;
}

/** The same wheel at a spread of angles, to judge how it survives being turned. */
function composeWheelStrip(): PixelCanvas {
  const wheel = forgeSedanWheel();
  const gap = 2;
  const strip = new PixelCanvas(
    STRIP_ANGLES.length * (wheel.width + gap) + gap,
    wheel.height + gap * 2,
  );
  strip.fillRect(0, 0, strip.width, strip.height, BACKDROP);
  STRIP_ANGLES.forEach((angle, index) => {
    stamp(strip, wheel.rotated(angle), gap + index * (wheel.width + gap), gap);
  });
  return strip;
}

async function main(): Promise<number> {
  const [, , outArg, scaleArg] = process.argv;
  /*
   * The default lands in the repo's own the internal docs, resolved from this file rather
   * than from the working directory — the script is normally run through a pnpm filter,
   * which puts the cwd inside tools/asset-forge and would otherwise create a second
   * docs tree there.
   */
  const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
  const out =
    outArg === undefined
      ? resolve(repoRoot, 'source/generated/preview_vehicle_sedan_001.png')
      : resolve(outArg);
  const scale = Math.max(1, Math.min(8, Number.parseInt(scaleArg ?? '3', 10) || 3));

  const vehicle = zoomed(composeVehicle(), scale);
  const strip = zoomed(composeWheelStrip(), scale);

  const sheet = new PixelCanvas(
    Math.max(vehicle.width, strip.width),
    vehicle.height + strip.height,
  );
  sheet.fillRect(0, 0, sheet.width, sheet.height, BACKDROP);
  stamp(sheet, vehicle, 0, 0);
  stamp(sheet, strip, 0, vehicle.height);

  await mkdir(dirname(out), { recursive: true });
  await writeFile(out, encodePng(sheet.pixelWidth, sheet.pixelHeight, sheet.toRgba()));
  process.stdout.write(`${out} (${sheet.width}x${sheet.height}, ${scale}x)\n`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    process.stderr.write(`${String(error)}\n`);
    process.exit(1);
  },
);
