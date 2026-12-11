#!/usr/bin/env tsx
/**
 * `pnpm assets:forge`
 *
 * Writes every generated asset into `assets/`. Deterministic: running it twice in a row
 * changes nothing on disk, which is asserted rather than assumed — a generator that
 * quietly rewrites identical files makes every commit look like an art change and grows
 * the LFS store for nothing.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { VEHICLE_MODELS } from '@carstasy/game-data';
import { encodePng } from './png.js';
import { buildVehicleMetadata, serializeMetadata } from './metadata.js';
import { forgeSedanSprites } from './vehicles/sedan-001.js';
import { forgeRoadSet } from './roads/road-set.js';
import { forgeJunctionSet } from './roads/junction.js';
import { forgeBuildingKit } from './buildings/building-kit.js';
import { forgeHollywoodParallax } from './environment/hollywood-parallax.js';
import { forgeHollywoodProps } from './environment/hollywood-props.js';
import { forgeLosAngelesParallax } from './environment/losangeles-parallax.js';
import { forgeVeniceLandmarks } from './environment/venice-landmarks.js';
import { forgeVeniceParallax } from './environment/venice-parallax.js';
import { forgePartIcons } from './ui/part-icons.js';
import { forgePickupSet } from './props/pickup.js';
import { forgeAvatarSet } from './avatars/avatar-shadow.js';
import type { PixelCanvas } from './canvas.js';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/asset-forge/src` -> repository root. */
const ASSETS_ROOT = resolve(here, '..', '..', '..', 'assets');

/** Generators, keyed by the vehicle they produce art for. */
const VEHICLE_GENERATORS: Record<string, () => Map<string, PixelCanvas>> = {
  vehicle_sedan_001: forgeSedanSprites,
};

/** Generators for asset sets that belong to no single entity, keyed by their root. */
const SHARED_GENERATORS: readonly [string, () => Map<string, PixelCanvas>][] = [
  ['roads', forgeRoadSet],
  ['roads', forgeJunctionSet],
  ['buildings', forgeBuildingKit],
  ['environment', forgeLosAngelesParallax],
  ['environment', forgeHollywoodParallax],
  ['environment', forgeHollywoodProps],
  ['environment', forgeVeniceParallax],
  ['environment', forgeVeniceLandmarks],
  // Inventory and shop icons: one per catalogue entry, so a part authored today has a
  // picture in the bag today.
  ['UI', forgePartIcons],
  // Markers for parts and items lying in the street.
  ['props', forgePickupSet],
  // The avatar's ground shadow. The figure itself is drawn at runtime by the rig.
  ['avatars', forgeAvatarSet],
];

interface WriteReport {
  written: number;
  unchanged: number;
}

/**
 * Write only when the bytes differ.
 *
 * Skipping identical writes is what makes the run idempotent from Git's point of view,
 * and it keeps file timestamps meaningful.
 */
async function writeIfChanged(path: string, bytes: Uint8Array, report: WriteReport): Promise<void> {
  try {
    const existing = new Uint8Array(await readFile(path));
    if (existing.length === bytes.length && existing.every((byte, i) => byte === bytes[i])) {
      report.unchanged++;
      return;
    }
  } catch {
    // Not there yet.
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, bytes);
  report.written++;
  process.stdout.write(`  wrote ${path.slice(ASSETS_ROOT.length + 1).split('\\').join('/')}\n`);
}

async function main(): Promise<number> {
  const report: WriteReport = { written: 0, unchanged: 0 };

  for (const model of VEHICLE_MODELS) {
    const generator = VEHICLE_GENERATORS[model.id];
    if (generator === undefined) {
      process.stdout.write(`  (no sprite generator for ${model.id} yet)\n`);
      continue;
    }

    // Brand-nested: `vehicles/<brand>/<model_id>/...`. The brand folder groups a
    // manufacturer's lineup for humans browsing the tree; it carries no naming
    // information of its own; the model id is already globally unique.
    const vehicleRoot = join(ASSETS_ROOT, 'vehicles', model.manufacturer, model.id);

    // Metadata first: the validator checks every sprite against it, so a run that
    // failed halfway should still leave the contract on disk.
    await writeIfChanged(
      join(vehicleRoot, 'metadata', 'vehicle.json'),
      new TextEncoder().encode(serializeMetadata(buildVehicleMetadata(model))),
      report,
    );

    for (const [relativePath, canvas] of generator()) {
      await writeIfChanged(
        join(vehicleRoot, relativePath),
        encodePng(canvas.pixelWidth, canvas.pixelHeight, canvas.toRgba()),
        report,
      );
    }
  }

  /*
   * Shared sets — roads, and the building and parallax kits after them — are
   * not owned by any one entity, so they are written straight into their category
   * directory. The validator derives their ids from that path, which is why the
   * directory layout *is* the naming convention.
   */
  for (const [root, generator] of SHARED_GENERATORS) {
    for (const [relativePath, canvas] of generator()) {
      await writeIfChanged(
        join(ASSETS_ROOT, root, relativePath),
        encodePng(canvas.pixelWidth, canvas.pixelHeight, canvas.toRgba()),
        report,
      );
    }
  }

  process.stdout.write(
    `forge: ${report.written} written, ${report.unchanged} unchanged\n`,
  );
  return 0;
}

process.exitCode = await main();
