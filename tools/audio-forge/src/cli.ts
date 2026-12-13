#!/usr/bin/env tsx
/**
 * `pnpm assets:forge` (audio half)
 *
 * Renders:
 *   1. Modular powertrain stem banks (`engine`, `exhaust`, `intake`) under
 *      `assets/audio/powertrains/<bankId>/<stem>/<layer>_01.wav` plus
 *      `assets/audio/powertrains/manifest.json` — automatically discovered from every
 *      vehicle model and every engine-swap part in `@carstasy/game-data`.
 *   2. Per-vehicle `engine` layers and `metadata/audio.json` under
 *      `assets/vehicles/<brand>/<vehicleId>/audio/engine/` so individual vehicles remain
 *      independently file-swappable without engine changes.
 *
 * Files are written as mono 48 kHz PCM **WAV**. The validator accepts WAV natively and
 * transcoding to OGG is a lossless pipeline swap once a Vorbis encoder is approved.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PART_CATALOGUE, VEHICLE_MODELS, powertrainAudioToken } from '@carstasy/game-data';
import type { EngineSpec, PowertrainSpec } from '@carstasy/shared-types';
import { encodeWav } from './wav.js';
import {
  POWERTRAIN_STEM_FAMILIES,
  SAMPLE_RATE_HZ,
  buildEngineManifest,
  buildPowertrainBankManifest,
  renderPowertrainStems,
} from './engine.js';
import type { PowertrainAudioCatalog, PowertrainBankManifest } from './engine.js';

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

interface DiscoveredPowertrain {
  bankId: string;
  powertrain: PowertrainSpec;
  engine: Pick<EngineSpec, 'idleRpm' | 'redlineRpm'>;
}

/**
 * Collect every distinct powertrain bank declared by vehicles or engine-swap parts.
 * Adding a new vehicle or engine swap part in `@carstasy/game-data` automatically
 * produces its modular stems on the next `pnpm assets:forge`.
 */
function discoverPowertrains(): DiscoveredPowertrain[] {
  const byId = new Map<string, DiscoveredPowertrain>();

  for (const model of VEHICLE_MODELS) {
    const bankId = powertrainAudioToken(model.powertrain);
    if (!byId.has(bankId)) {
      byId.set(bankId, { bankId, powertrain: model.powertrain, engine: model.engine });
    }
  }

  for (const part of PART_CATALOGUE) {
    const rep = part.effects.replace;
    if (rep?.powertrain === undefined || rep.engine === undefined) continue;
    const bankId = powertrainAudioToken(rep.powertrain);
    if (!byId.has(bankId)) {
      byId.set(bankId, { bankId, powertrain: rep.powertrain, engine: rep.engine });
    }
  }

  return [...byId.values()].sort((a, b) => a.bankId.localeCompare(b.bankId));
}

async function main(): Promise<number> {
  // 1. Modular powertrain banks (`assets/audio/powertrains/<bankId>/<stem>/<layer>_01.wav`).
  const powertrainsRoot = join(ASSETS_ROOT, 'audio', 'powertrains');
  const banks: Record<string, PowertrainBankManifest> = {};

  for (const entry of discoverPowertrains()) {
    const stems = renderPowertrainStems(entry.powertrain, entry.engine, entry.bankId, SAMPLE_RATE_HZ);
    const bankRoot = join(powertrainsRoot, entry.bankId);

    for (const family of POWERTRAIN_STEM_FAMILIES) {
      const stemDir = join(bankRoot, family);
      for (const layer of stems[family]) {
        await writeIfChanged(
          join(stemDir, `${layer.spec.name}_01.wav`),
          encodeWav(layer.samples, { sampleRateHz: SAMPLE_RATE_HZ, channels: 1 }),
        );
      }
    }

    banks[entry.bankId] = buildPowertrainBankManifest(
      entry.powertrain,
      entry.engine,
      stems,
      SAMPLE_RATE_HZ,
    );

    process.stdout.write(
      `  bank ${entry.bankId} (${entry.powertrain.displacementLitres.toFixed(1)}L ${entry.powertrain.layout}${entry.powertrain.cylinderCount}): ${stems.engine
        .map((layer) => `${layer.spec.name}@${layer.spec.rpm}rpm/${layer.fundamentalHz.toFixed(1)}Hz`)
        .join(' ')}\n`,
    );
  }

  const catalog: PowertrainAudioCatalog = {
    generatedBy: 'tools/audio-forge — regenerate with pnpm assets:forge',
    sampleRateHz: SAMPLE_RATE_HZ,
    banks,
  };
  await writeIfChanged(
    join(powertrainsRoot, 'manifest.json'),
    new TextEncoder().encode(`${JSON.stringify(catalog, null, 2)}\n`),
  );

  // 2. Per-vehicle `engine` slot + manifest (keeps per-vehicle overrides & contract intact).
  for (const model of VEHICLE_MODELS) {
    const vehicleRoot = join(ASSETS_ROOT, 'vehicles', model.manufacturer, model.id);
    const engineDir = join(vehicleRoot, 'audio', 'engine');
    const stems = renderPowertrainStems(
      model.powertrain,
      model.engine,
      `engine_${model.id}`,
      SAMPLE_RATE_HZ,
    );
    const layers = stems.engine;

    for (const layer of layers) {
      await writeIfChanged(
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
