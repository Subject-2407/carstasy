#!/usr/bin/env tsx
/**
 * `pnpm assets:forge` (audio half)
 *
 * Renders the engine layers and their manifest into each vehicle's audio directory.
 *
 * Files are written as **WAV**. CLAUDE.md §5 wants OGG at runtime, and that needs a
 * Vorbis encoder this repository does not have — adding one, or shelling out to
 * ffmpeg, is a new external dependency and those need sign-off (CLAUDE.md §7). WAV
 * plays natively in every target browser, the validator accepts it, and transcoding is
 * a later mechanical step over files that will not change. The size cost is about a
 * megabyte per vehicle, carried by LFS.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VEHICLE_MODELS } from '@carstasy/game-data';
import { encodeWav } from './wav.js';
import {
  SAMPLE_RATE_HZ,
  buildEngineManifest,
  renderEngineLayers,
} from './engine.js';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/audio-forge/src` -> repository root. */
const ASSETS_ROOT = resolve(here, '..', '..', '..', 'assets');

let written = 0;
let unchanged = 0;

async function writeIfChanged(path: string, bytes: Uint8Array): Promise<void> {
  try {
    const existing = new Uint8Array(await readFile(path));
    if (existing.length === bytes.length && existing.every((byte, i) => byte === bytes[i])) {
      unchanged++;
      return;
    }
  } catch {
    // Not there yet.
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  written++;
  process.stdout.write(`  wrote ${path.slice(ASSETS_ROOT.length + 1).split('\\').join('/')}\n`);
}

async function main(): Promise<number> {
  for (const model of VEHICLE_MODELS) {
    // Brand-nested, matching tools/asset-forge: `vehicles/<brand>/<model_id>/...`.
    const vehicleRoot = join(ASSETS_ROOT, 'vehicles', model.manufacturer, model.id);
    const engineDir = join(vehicleRoot, 'audio', 'engine');
    const layers = renderEngineLayers(model);

    for (const layer of layers) {
      await writeIfChanged(
        // Named without an `engine_` prefix: the `audio/engine/` directory already
        // supplies that segment when the validator derives the asset id (SRS 39).
        join(engineDir, `${layer.spec.name}_01.wav`),
        encodeWav(layer.samples, { sampleRateHz: SAMPLE_RATE_HZ, channels: 1 }),
      );
    }

    const manifest = buildEngineManifest(model, layers);
    await writeIfChanged(
      join(vehicleRoot, 'metadata', 'audio.json'),
      new TextEncoder().encode(`${JSON.stringify(manifest, null, 2)}\n`),
    );

    process.stdout.write(
      `  ${model.id}: ${layers
        .map((layer) => `${layer.spec.name}@${layer.spec.rpm}rpm/${layer.fundamentalHz.toFixed(1)}Hz`)
        .join(' ')}\n`,
    );
  }

  process.stdout.write(`audio-forge: ${written} written, ${unchanged} unchanged\n`);
  return 0;
}

process.exitCode = await main();
