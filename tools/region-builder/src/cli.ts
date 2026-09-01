#!/usr/bin/env tsx
/**
 * `pnpm regions:build`
 *
 * Bakes every region into `assets/regions/<id>/`: a small `region.json` (identity) plus
 * one `areas/<areaId>/area.json` per area, and that area's interiors alongside it. Fails
 * the build on a validation error and writes nothing, because a half-written region
 * package is worse than an out-of-date one: the second is obvious and the first is not.
 *
 * Writes only when the bytes differ, like the asset forge, so a rerun is not a diff.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bakeRegion, formatBakeReport, serializeBaked } from './bake.js';
import { losAngelesRegionSource } from './regions/losangeles/index.js';
import type { RegionSource } from './bake.js';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/region-builder/src` -> repository root. */
const ASSETS_ROOT = resolve(here, '..', '..', '..', 'assets');

const SOURCES: readonly (() => RegionSource)[] = [losAngelesRegionSource];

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

  for (const buildSource of SOURCES) {
    const source = buildSource();
    const result = bakeRegion(source);

    const report = formatBakeReport(result);
    if (report.length > 0) process.stdout.write(`${report}\n`);

    if (!result.ok || result.region === null) {
      process.stdout.write(`  FAIL  ${source.region.id} did not bake\n`);
      failed = true;
      continue;
    }

    const regionRoot = join(ASSETS_ROOT, 'regions', source.region.id);
    await writeIfChanged(join(regionRoot, 'region.json'), serializeBaked(result.region));

    for (const area of source.areas) {
      const areaResult = result.areas.get(area.definition.area.id);
      if (areaResult?.area === undefined || areaResult.area === null) continue;
      const areaRoot = join(regionRoot, 'areas', area.definition.area.id);
      await writeIfChanged(join(areaRoot, 'area.json'), serializeBaked(areaResult.area));
      for (const interior of area.interiors) {
        await writeIfChanged(
          join(areaRoot, 'interiors', `${interior.id}.json`),
          serializeBaked(interior),
        );
      }
    }
  }

  process.stdout.write(`region-builder: ${written} written, ${unchanged} unchanged\n`);
  return failed ? 1 : 0;
}

process.exitCode = await main();
