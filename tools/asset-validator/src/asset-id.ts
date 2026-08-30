/**
 * Deriving the canonical asset id from a file's path.
 *
 * The asset naming convention lays out a nested directory structure (`vehicles/<id>/sprites/base/…`)
 * while the asset naming convention specifies a flat, machine-readable name
 * (`vehicle_sedan_001_body_right`). Those are not in conflict: the directory
 * structure *is* the name, once the structural folders are dropped and the segments
 * are joined. Deriving the id rather than storing it twice means a file cannot drift
 * out of sync with its own name.
 */

import type { AssetCategory, AssetKind } from './types.js';

/** Top-level asset directory to category. */
const CATEGORY_BY_ROOT: Readonly<Record<string, AssetCategory>> = {
  vehicles: 'vehicle',
  avatars: 'avatar',
  environment: 'environment',
  buildings: 'building',
  props: 'prop',
  roads: 'road',
  ui: 'ui',
  vfx: 'vfx',
  audio: 'sfx',
  music: 'music',
  regions: 'region',
  events: 'event',
  shared: 'shared',
  fonts: 'font',
};

/** The token an id of each category must start with. */
const TOKEN_BY_CATEGORY: Readonly<Record<AssetCategory, string>> = {
  vehicle: 'vehicle',
  avatar: 'avatar',
  environment: 'env',
  building: 'building',
  prop: 'prop',
  road: 'road',
  ui: 'ui',
  vfx: 'vfx',
  sfx: 'sfx',
  music: 'music',
  region: 'region',
  event: 'event',
  shared: 'shared',
  font: 'font',
};

export const ASSET_CATEGORY_TOKENS: readonly string[] = Object.freeze([
  ...new Set(Object.values(TOKEN_BY_CATEGORY)),
]);

/**
 * Folders that organise files without naming them.
 *
 * `sprites/base/body_right.png` is a body, not a "sprites base body". Structural
 * folders are dropped so the id matches the asset naming convention examples exactly.
 */
const STRUCTURAL_SEGMENTS: ReadonlySet<string> = new Set([
  'sprites',
  'metadata',
  'audio',
  'previews',
  'base',
  'components',
  'animation',
  'source',
  'src',
]);

const SPRITE_EXTENSIONS: ReadonlySet<string> = new Set(['png']);
const AUDIO_EXTENSIONS: ReadonlySet<string> = new Set(['ogg', 'wav', 'mp3']);
const FONT_EXTENSIONS: ReadonlySet<string> = new Set(['ttf', 'woff2', 'woff', 'otf']);

export function classifyKind(extension: string): AssetKind {
  if (SPRITE_EXTENSIONS.has(extension)) return 'sprite';
  if (AUDIO_EXTENSIONS.has(extension)) return 'audio';
  if (FONT_EXTENSIONS.has(extension)) return 'font';
  if (extension === 'json') return 'metadata';
  return 'other';
}

export interface DerivedAssetIdentity {
  id: string;
  category: AssetCategory;
  kind: AssetKind;
  extension: string;
  /** Entity directory that owns the asset, e.g. `vehicle_sedan_001`. */
  ownerId: string | null;
}

/** `null` when the path is not under a recognised asset root. */
export function categoryForRoot(rootSegment: string): AssetCategory | null {
  return CATEGORY_BY_ROOT[rootSegment.toLowerCase()] ?? null;
}

/**
 * Derive identity from a path relative to the assets root.
 *
 * Returns `null` for a path outside any known asset root, which the caller reports
 * as a naming error rather than guessing.
 */
export function deriveAssetIdentity(relativePath: string): DerivedAssetIdentity | null {
  const segments = relativePath.split('/').filter((segment) => segment.length > 0);
  if (segments.length < 2) return null;

  const category = categoryForRoot(segments[0] as string);
  if (category === null) return null;

  const filename = segments[segments.length - 1] as string;
  const dotIndex = filename.lastIndexOf('.');
  const stem = dotIndex === -1 ? filename : filename.slice(0, dotIndex);
  const extension = dotIndex === -1 ? '' : filename.slice(dotIndex + 1).toLowerCase();
  const kind = classifyKind(extension);

  const middle = segments.slice(1, -1).filter((segment) => !STRUCTURAL_SEGMENTS.has(segment));

  // An entity folder is one that already carries a category prefix, e.g.
  // `vehicles/vehicle_sedan_001/`. That folder names the thing the asset belongs to.
  // It is searched for rather than assumed to be first, because an entity may sit
  // inside a purely organisational grouping folder — `vehicles/<brand>/vehicle_sedan_001/`
  // — that groups files for humans browsing the tree without being part of the name.
  // The model id is already globally unique, so the grouping folder contributes
  // nothing to the id and is dropped exactly like a structural folder would be.
  const ownerIndex = middle.findIndex((segment) =>
    ASSET_CATEGORY_TOKENS.some((token) => segment.startsWith(`${token}_`)),
  );
  const ownerId = ownerIndex === -1 ? null : (middle[ownerIndex] as string);

  const token = TOKEN_BY_CATEGORY[category];
  const parts = [...(ownerIndex === -1 ? middle : middle.slice(ownerIndex)), stem];

  // Do not prefix a category token that the path already supplies.
  if (parts[0] !== token && !(parts[0] as string).startsWith(`${token}_`)) {
    parts.unshift(token);
  }

  let id = parts.join('_');

  // Audio is namespaced by sfx_/music_ regardless of which entity owns it, so that
  // `vehicles/vehicle_sedan_001/audio/engine/idle_01.ogg` becomes
  // `sfx_vehicle_sedan_001_engine_idle_01` as the asset naming convention specifies.
  if (kind === 'audio' && !id.startsWith('sfx_') && !id.startsWith('music_')) {
    id = `${category === 'music' ? 'music' : 'sfx'}_${id}`;
  }

  return { id, category, kind, extension, ownerId };
}

/** The asset naming convention: lowercase alphanumerics joined by single underscores. */
export const ASSET_ID_PATTERN = /^[a-z0-9]+(_[a-z0-9]+)*$/;

/** Path segments must be lowercase snake too, so ids derive cleanly on any OS. */
export const PATH_SEGMENT_PATTERN = /^[a-z0-9]+([_.-][a-z0-9]+)*$/;
