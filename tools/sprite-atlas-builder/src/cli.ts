#!/usr/bin/env tsx
/**
 * `pnpm assets:atlas`
 *
 * Walks `assets/`, groups every sprite by its top-level category, and writes one atlas
 * page and manifest per group into `assets/atlases/`.
 *
 * **One page per category, not one page for everything.** A region loads roads,
 * buildings and the vehicles in it; it does not load the UI, and a player on foot in a
 * garage does not need the parallax set. Grouping by category is the coarsest split
 * that still lets a scene skip whole pages, and a finer one — per region, per vehicle —
 * would trade a texture bind for a lot of half-empty pages.
 *
 * **A tileable texture must not go in an atlas.** Tiling wraps the sampler across the
 * whole texture, so a frame packed inside a page tiles the entire page — the skyline
 * repeats with the road furniture and half an avatar in it. Which assets tile is not
 * something this tool should guess: the region that tiles one says so, in its parallax
 * layer's `tile` flag, and that is where this reads it from. A region that has not been
 * baked yet simply contributes no exclusions, and the packer's own width check is the
 * backstop.
 *
 * Output is a build artifact: gitignored, and excluded from the validator by
 * `assets/asset-rules.json`. Validating a packed page would be checking the same pixels
 * a second time, against a naming convention that a packed layout does not have.
 */

import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng } from '@carstasy/asset-validator';
import { deriveAssetIdentity } from '@carstasy/asset-validator';
import { encodePng } from '@carstasy/asset-forge';
import { buildAtlas, serializeManifest } from './atlas.js';
import type { AtlasSource } from './atlas.js';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/sprite-atlas-builder/src` -> repository root. */
const ASSETS_ROOT = resolve(here, '..', '..', '..', 'assets');
const OUTPUT_DIR = join(ASSETS_ROOT, 'atlases');

/** Directories that hold no sprites worth packing. */
const SKIP_ROOTS = new Set(['atlases', 'audio', 'music', 'regions', 'fonts']);

/**
 * Page width, native pixels.
 *
 * A thousand and twenty-four, which is wide enough for the widest sprite the project
 * has and small enough that a category with a dozen frames does not round up to a
 * mostly-empty page.
 */
const PAGE_WIDTH = 1024;

/**
 * Asset ids that must stay standalone, read from every baked region.
 *
 * Missing or unreadable region packages are not an error here: the atlas builder runs
 * happily before the region builder has ever been run, and the packer refuses an
 * oversized sprite either way.
 */
async function collectTiledAssetIds(): Promise<Set<string>> {
  const tiled = new Set<string>();
  let regions;
  try {
    regions = await readdir(join(ASSETS_ROOT, 'regions'), { withFileTypes: true });
  } catch {
    return tiled;
  }

  for (const entry of regions) {
    if (!entry.isDirectory()) continue;
    try {
      const text = await readFile(join(ASSETS_ROOT, 'regions', entry.name, 'region.json'), 'utf8');
      const parsed = JSON.parse(text) as {
        definition?: { parallaxLayers?: { assetId?: string; tile?: boolean }[] };
      };
      for (const layer of parsed.definition?.parallaxLayers ?? []) {
        if (layer.tile === true && layer.assetId !== undefined) tiled.add(layer.assetId);
      }
    } catch {
      // A region that will not parse is the region builder's problem to report.
    }
  }
  return tiled;
}

let written = 0;
let unchanged = 0;

async function collectPngs(directory: string, found: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) await collectPngs(path, found);
    else if (entry.name.endsWith('.png') && !entry.name.endsWith('.atlas.png')) found.push(path);
  }
}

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
  process.stdout.write(`  wrote ${relative(ASSETS_ROOT, path).split(sep).join('/')}\n`);
}

async function main(): Promise<number> {
  const paths: string[] = [];
  await collectPngs(ASSETS_ROOT, paths);
  // Sorted, so grouping and packing see the same order on every machine.
  paths.sort();

  const tiled = await collectTiledAssetIds();
  const groups = new Map<string, AtlasSource[]>();

  for (const path of paths) {
    const relativePath = relative(ASSETS_ROOT, path).split(sep).join('/');
    const root = relativePath.split('/')[0] as string;
    if (SKIP_ROOTS.has(root.toLowerCase())) continue;

    const identity = deriveAssetIdentity(relativePath);
    if (identity === null) {
      process.stdout.write(`  skip  ${relativePath} (not a recognised asset path)\n`);
      continue;
    }

    if (tiled.has(identity.id)) {
      process.stdout.write(`  keep  ${identity.id} standalone (a region tiles it)
`);
      continue;
    }

    const decoded = decodePng(new Uint8Array(await readFile(path)));
    const group = groups.get(root) ?? [];
    group.push({
      id: identity.id,
      width: decoded.width,
      height: decoded.height,
      pixels: decoded.pixels,
    });
    groups.set(root, group);
  }

  for (const name of [...groups.keys()].sort()) {
    const sources = groups.get(name) as AtlasSource[];
    const imageName = `${name.toLowerCase()}.atlas.png`;
    const page = buildAtlas(name, sources, { imageName, pageWidth: PAGE_WIDTH });

    await writeIfChanged(join(OUTPUT_DIR, imageName), encodePng(page.width, page.height, page.pixels));
    await writeIfChanged(
      join(OUTPUT_DIR, `${name.toLowerCase()}.atlas.json`),
      new TextEncoder().encode(serializeManifest(page.manifest)),
    );

    process.stdout.write(
      `  ${name}: ${sources.length} frames, ${page.width}x${page.height}, ${Math.round(page.occupancy * 100)}% full\n`,
    );
  }

  process.stdout.write(`atlas: ${written} written, ${unchanged} unchanged\n`);
  return 0;
}

process.exitCode = await main();
