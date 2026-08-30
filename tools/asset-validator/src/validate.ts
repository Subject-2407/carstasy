/**
 * Walking the asset tree and running the rules.
 */

import { readFile, readdir, stat } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { deriveAssetIdentity } from './asset-id.js';
import { matchesAnyGlob } from './glob.js';
import { RULES, decodeSprite } from './rules.js';
import type { RuleContext } from './rules.js';
import type {
  AssetFile,
  AssetRulesConfig,
  ValidationIssue,
  ValidationOptions,
  ValidationReport,
} from './types.js';
import { parseVehicleMetadata } from './vehicle-metadata.js';
import type { VehicleMetadata } from './vehicle-metadata.js';

/** Files that are never assets. */
const IGNORED_NAMES: ReadonlySet<string> = new Set([
  '.gitkeep',
  '.gitattributes',
  '.ds_store',
  'thumbs.db',
  'asset-rules.json',
  'readme.md',
]);

const toPosix = (path: string): string => path.split(sep).join('/');

async function collectFiles(root: string, current: string, out: string[]): Promise<void> {
  const entries = await readdir(current, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = join(current, entry.name);
    if (entry.isDirectory()) {
      await collectFiles(root, absolute, out);
    } else if (entry.isFile() && !IGNORED_NAMES.has(entry.name.toLowerCase())) {
      out.push(absolute);
    }
  }
}

/** Read `assets/asset-rules.json` if present. A missing file means no exemptions. */
export async function loadConfig(assetsRoot: string): Promise<AssetRulesConfig> {
  const path = join(assetsRoot, 'asset-rules.json');
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(await readFile(path, 'utf8')) as AssetRulesConfig;
  } catch (cause) {
    throw new Error(`Could not read ${path}: ${String(cause)}`);
  }
}

/**
 * Validate every asset under `assetsRoot`.
 *
 * An empty or missing tree is a pass, not an error: the validator exists before the
 * first asset does, and CI must be green on an empty repository.
 */
export async function validateAssets(options: ValidationOptions): Promise<ValidationReport> {
  const { assetsRoot } = options;

  if (!existsSync(assetsRoot)) {
    return { checked: 0, issues: [], errorCount: 0, warningCount: 0, ok: true };
  }
  const rootStat = await stat(assetsRoot);
  if (!rootStat.isDirectory()) {
    throw new Error(`Assets root is not a directory: ${assetsRoot}`);
  }

  const config = options.config ?? (await loadConfig(assetsRoot));

  const absolutePaths: string[] = [];
  await collectFiles(assetsRoot, assetsRoot, absolutePaths);
  // Sort so output ordering is stable run to run, which keeps CI diffs readable.
  absolutePaths.sort();

  const issues: ValidationIssue[] = [];
  const assets: AssetFile[] = [];

  for (const absolutePath of absolutePaths) {
    const relativePath = toPosix(relative(assetsRoot, absolutePath));
    if (matchesAnyGlob(relativePath, config.ignore)) continue;

    const identity = deriveAssetIdentity(relativePath);
    if (identity === null) {
      issues.push({
        level: 'error',
        code: 'naming.unrecognised_path',
        file: relativePath,
        message: 'file is not inside a recognised asset category directory',
        hint: 'Every asset lives under one of the SRS §28 category directories.',
      });
      continue;
    }

    assets.push({
      absolutePath,
      relativePath,
      id: identity.id,
      category: identity.category,
      kind: identity.kind,
      extension: identity.extension,
      ownerId: identity.ownerId,
      bytes: new Uint8Array(await readFile(absolutePath)),
    });
  }

  // Vehicle metadata is read first: sprite rules validate against it, so it has to
  // exist before any sprite in the same vehicle directory is checked.
  const vehicles = new Map<string, VehicleMetadata>();
  for (const asset of assets) {
    if (asset.kind !== 'metadata' || asset.category !== 'vehicle') continue;
    if (!asset.relativePath.endsWith('/metadata/vehicle.json')) continue;

    let raw: unknown;
    try {
      raw = JSON.parse(new TextDecoder().decode(asset.bytes));
    } catch (cause) {
      issues.push({
        level: 'error',
        code: 'metadata.invalid_json',
        file: asset.relativePath,
        message: `could not parse JSON: ${String(cause)}`,
      });
      continue;
    }

    const { metadata, problems } = parseVehicleMetadata(raw);
    for (const problem of problems) {
      issues.push({
        level: 'error',
        code: problem.code,
        file: asset.relativePath,
        message: problem.message,
        ...(problem.hint === undefined ? {} : { hint: problem.hint }),
      });
    }

    if (metadata !== null) {
      // Not a fixed path-split index: a brand grouping folder can sit between the
      // category root and the model directory (`vehicles/<brand>/vehicle_sedan_001/`),
      // so the owner is whichever segment the id derivation already found.
      const directoryId = asset.ownerId ?? '';
      if (metadata.id !== directoryId) {
        issues.push({
          level: 'error',
          code: 'metadata.id_mismatch',
          file: asset.relativePath,
          message: `metadata id "${metadata.id}" does not match its directory "${directoryId}"`,
          hint: 'Asset ids are derived from the path, so the two must agree.',
        });
      }
      vehicles.set(directoryId, metadata);
    }
  }

  for (const asset of assets) {
    const { image, issues: decodeIssues } = decodeSprite(asset);
    issues.push(...decodeIssues);

    const context: RuleContext = { config, vehicles, image };
    for (const rule of RULES) {
      issues.push(...rule(asset, context));
    }
  }

  const errorCount = issues.filter((issue) => issue.level === 'error').length;
  const warningCount = issues.length - errorCount;

  return {
    checked: assets.length,
    issues,
    errorCount,
    warningCount,
    ok: errorCount === 0,
  };
}
