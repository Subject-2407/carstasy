#!/usr/bin/env tsx
/**
 * `pnpm regions:build`
 *
 * Bakes every region into `assets/regions/<id>/`. Fails the build on a validation
 * error and writes nothing, because a half-written region package is worse than an
 * out-of-date one: the second is obvious and the first is not.
 *
 * Writes only when the bytes differ, like the asset forge, so a rerun is not a diff.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeRegion, formatBakeReport, serializeBaked } from './bake.js';
import { losAngelesInteriors, losAngelesRegion } from './regions/losangeles.js';
import type { InteriorDefinition, RegionDefinition } from '@carstasy/region-schema';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/region-builder/src` -> repository root. */
const ASSETS_ROOT = resolve(here, '..', '..', '..', 'assets');

interface RegionSource {
  definition: () => RegionDefinition;
  interiors: () => readonly InteriorDefinition[];
}

const SOURCES: readonly RegionSource[] = [
  { definition: losAngelesRegion, interiors: losAngelesInteriors },
];

let written = 0;
let unchanged = 0;

async function writeIfChanged(path: string, text: string): Promise<void> {
  try {
    if ((await readFile(path, 'utf8')) === text) {
      unchanged++;
      return;
    }
  } catch {
    // Not there yet.
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text, 'utf8');
  written++;
  process.stdout.write(`  wrote ${relative(ASSETS_ROOT, path).split(sep).join('/')}
`);
}

async function main(): Promise<number> {
  let failed = false;

  for (const source of SOURCES) {
    const definition = source.definition();
    const interiors = source.interiors();
    const result = bakeRegion(definition, interiors);

    const report = formatBakeReport(result);
    if (report.length > 0) process.stdout.write(`${report}\n`);

    if (!result.ok || result.region === null) {
      process.stdout.write(`  FAIL  ${definition.region.id} did not bake\n`);
      failed = true;
      continue;
    }

    const root = join(ASSETS_ROOT, 'regions', definition.region.id);
    await writeIfChanged(join(root, 'region.json'), serializeBaked(result.region));
    for (const interior of interiors) {
      await writeIfChanged(
        join(root, 'interiors', `${interior.id}.json`),
        serializeBaked(interior),
      );
    }
  }

  process.stdout.write(`region-builder: ${written} written, ${unchanged} unchanged\n`);
  return failed ? 1 : 0;
}

process.exitCode = await main();
