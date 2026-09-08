/**
 * Loading a baked region, and knowing where its art lives.
 *
 * The client never sees region *source*. It fetches the package the region builder
 * produced — validated, chunk-indexed, manifest attached — so nothing here has to
 * handle a lane linked to a lane that is not there.
 *
 * Asset ids are mapped to file paths here, and the mapping is derived from the id
 * rather than tabulated. That is the same rule the validator derives ids by, run
 * backwards: `road_asphalt_lane_01` is `roads/asphalt/lane_01.png` because the
 * directory structure *is* the name (SRS §39). A hand-written table would be a second
 * copy of that convention, and the two would drift the first time anyone added a
 * directory.
 *
 * Atlases are deliberately not used yet. They are built and tested, but they are
 * gitignored build artifacts, and a client that needs `pnpm assets:atlas` before
 * `pnpm dev` will run is a client that fails on a fresh checkout. Consuming them is a
 * texture-bind optimisation and belongs with the rest of the performance pass (P9-T6).
 */

import { splitBuildingAssetId } from '@carstasy/game-data';
import { PART_SLOTS } from '@carstasy/shared-types';
import type { BakedArea, BakedRegion, InteriorDefinition } from '@carstasy/region-schema';

/** Where the asset tree is served from. Vite serves the repository's `assets/` at root. */
export const ASSET_BASE = '';

/** Top-level directory for each asset-id prefix (SRS §28). */
const ROOT_BY_TOKEN: Readonly<Record<string, string>> = {
  vehicle: 'vehicles',
  avatar: 'avatars',
  env: 'environment',
  building: 'buildings',
  prop: 'props',
  road: 'roads',
  ui: 'UI',
  vfx: 'VFX',
  region: 'regions',
  event: 'events',
  shared: 'shared',
};

/**
 * The file path for a sprite asset id.
 *
 * `road_asphalt_lane_01` becomes `roads/asphalt/lane_01.png`: the first token picks
 * the directory, and the rest are path segments in order. Vehicles are the one shape
 * that needs more than that, because their id carries an owning entity folder and a
 * structural one the id dropped — and because the file tree also groups vehicles by
 * brand (`vehicles/<brand>/<model_id>/...`), a folder the asset id itself does not
 * carry (a model id is already globally unique; see `deriveAssetIdentity` in
 * `tools/asset-validator`). The brand has to come from the caller, which is why
 * vehicle ids are the one case `spritePathFor` cannot resolve from the string alone.
 */
export function spritePathFor(assetId: string, vehicleBrandId?: string): string | null {
  const [token, ...rest] = assetId.split('_');
  if (token === undefined || rest.length === 0) return null;
  const root = ROOT_BY_TOKEN[token];
  if (root === undefined) return null;

  if (token === 'vehicle') {
    if (vehicleBrandId === undefined) {
      throw new Error(`spritePathFor: vehicle asset "${assetId}" requires a brand id`);
    }
    // `vehicle_sedan_001_body_right` -> `vehicles/<brand>/vehicle_sedan_001/sprites/base/body_right.png`
    const owner = `vehicle_${rest.slice(0, 2).join('_')}`;
    const leaf = rest.slice(2).join('_');
    /*
     * Two shapes, and which one it is comes from the *slot vocabulary* rather than from
     * a guess about where the underscores fall. `front_bumper` and `side_skirt` are one
     * token each in `PartSlot` and two in the id, so a "first segment is the group"
     * split would have produced `components/front/bumper_aggressive.png` — the exact
     * multi-word failure that has already bitten this file once, on building styles.
     *
     * Matching the longest declared slot prefix is what makes it safe: the vocabulary is
     * the same one the catalogue, the artwork and the validator use, so the three cannot
     * disagree about where a bumper lives.
     */
    const slot = PART_SLOTS.find(
      (candidate) => leaf === candidate || leaf.startsWith(`${candidate}_`),
    );
    if (slot !== undefined) {
      const variant = leaf.slice(slot.length + 1);
      const file = variant === '' ? slot : variant;
      return `${ASSET_BASE}/${root}/${vehicleBrandId}/${owner}/sprites/components/${slot}/${file}.png`;
    }
    return `${ASSET_BASE}/${root}/${vehicleBrandId}/${owner}/sprites/base/${leaf}.png`;
  }

  if (token === 'avatar') {
    // `avatar_body_base_idle_01` -> `avatars/body/base_idle_01.png`
    const [slot, ...leaf] = rest;
    return `${ASSET_BASE}/${root}/${slot as string}/${leaf.join('_')}.png`;
  }

  if (token === 'building') {
    /*
     * `building_<style>_<piece>` -> `buildings/<style>/<piece>.png`. Needs its own
     * branch rather than the generic one below because a building's grouping directory
     * is its *style*, and a style can contain underscores of its own
     * (`capitol_records`, `chinese_theatre`) — the generic branch's "first segment is
     * the group" assumption would split those into `capitol/records_ground_01.png`.
     *
     * Both halves come from `@carstasy/game-data`'s canonical parser rather than from a
     * local slice. This branch used to do its own, and it and the client renderer's copy
     * had already drifted apart once on the multi-word case above; a local
     * "piece is the last two segments" would now also mis-split `floor_glow_01`.
     */
    const split = splitBuildingAssetId(assetId);
    if (split === null) return null;
    return `${ASSET_BASE}/${root}/${split.style}/${split.piece}.png`;
  }

  // Everything else is one grouping directory and a file: `roads/asphalt/lane_01.png`.
  const [group, ...leaf] = rest;
  if (leaf.length === 0) return `${ASSET_BASE}/${root}/${group as string}.png`;
  return `${ASSET_BASE}/${root}/${group as string}/${leaf.join('_')}.png`;
}

export class RegionLoadError extends Error {}

/**
 * Fetch the small region package: identity, `defaultAreaId`, and which areas exist.
 * The first thing a client loads — everything else (the area itself, its interiors)
 * is fetched separately once it is known which area is wanted (SRS §6.1).
 */
export async function loadBakedRegion(regionId: string): Promise<BakedRegion> {
  const url = `${ASSET_BASE}/regions/${regionId}/region.json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new RegionLoadError(
      `region "${regionId}" is not built (${response.status} from ${url}) — run pnpm regions:build`,
    );
  }
  const baked = (await response.json()) as BakedRegion;
  if (baked.region?.id !== regionId) {
    throw new RegionLoadError(`region package at ${url} declares a different region`);
  }
  return baked;
}

/** Fetch one area's baked package — roads, buildings, chunks, manifest. */
export async function loadBakedArea(regionId: string, areaId: string): Promise<BakedArea> {
  const url = `${ASSET_BASE}/regions/${regionId}/areas/${areaId}/area.json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new RegionLoadError(
      `area "${areaId}" is not built (${response.status} from ${url}) — run pnpm regions:build`,
    );
  }
  const baked = (await response.json()) as BakedArea;
  if (baked.definition?.area?.id !== areaId) {
    throw new RegionLoadError(`area package at ${url} declares a different area`);
  }
  return baked;
}

/** Fetch one of an area's interiors. Used as the `InteriorLoader`'s fetcher. */
export async function loadInterior(
  regionId: string,
  areaId: string,
  interiorId: string,
): Promise<InteriorDefinition> {
  const url = `${ASSET_BASE}/regions/${regionId}/areas/${areaId}/interiors/${interiorId}.json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new RegionLoadError(`interior "${interiorId}" is not built (${response.status})`);
  }
  return (await response.json()) as InteriorDefinition;
}
