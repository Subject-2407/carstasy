/**
 * Baking a region into its runtime packages (P2-T13, P2A-T9).
 *
 * The source of a region is a `Region` identity plus one `AreaDefinition` per area,
 * written by hand or emitted by the geographic importer. What the client and server
 * load is *baked* packages: the same data, validated, with a chunk index precomputed
 * per area and an asset manifest attached, serialized deterministically. A region bakes
 * to one small `BakedRegion` (identity, so a client learns `defaultAreaId` before
 * fetching anything else) plus one `BakedArea` per area — the thing that is actually
 * streamed, since a player only ever needs the area they are standing in (SRS §6.1).
 *
 * Three things baking buys, and each is a thing that would otherwise be paid for at
 * runtime, per client, forever:
 *
 * - **Validation happens once, here.** An area that reaches a player is an area that
 *   passed, so nothing downstream has to handle a lane linked to a lane that is not
 *   there. That is what lets `region-schema`'s queries be as blunt as they are.
 * - **The chunk index is precomputed.** The streamer asks "what is in chunk seven"
 *   sixty times a second across every client; scanning every road and building to
 *   answer it is work that has the same answer every time.
 * - **The manifest lists every asset an area needs**, so a loader can fetch them
 *   before the player arrives rather than discovering a missing sprite mid-street.
 *
 * The output carries **no timestamp and no build id**. That is not an oversight: a
 * baked package that changes every time it is built is a file that shows up in every
 * commit, and with regions in Git LFS that grows the store for nothing. Two builds of
 * the same source produce identical bytes.
 */

import { CHUNK_WIDTH_M, getGenerationProfile } from '@carstasy/game-data';
import {
  chunkContents,
  chunkRange,
  formatRegionIssues,
  generateFill,
  validateAreaDefinition,
  validateAreaInteriors,
  validateInterior,
  validateRegionSource,
} from '@carstasy/region-schema';
import type {
  AreaDefinition,
  BakedArea,
  BakedChunk,
  BakedRegion,
  InteriorDefinition,
  RegionDefinition,
  RegionIssue,
} from '@carstasy/region-schema';
import type { Region } from '@carstasy/shared-types';

export interface AreaBakeResult {
  area: BakedArea | null;
  interiors: readonly InteriorDefinition[];
  issues: readonly RegionIssue[];
  ok: boolean;
}

/** One area, paired with the interiors its buildings open onto. */
export interface AreaSource {
  definition: AreaDefinition;
  interiors: readonly InteriorDefinition[];
}

/** A region identity plus every area inside it, ready to bake (SRS §7.1). */
export interface RegionSource {
  region: Region;
  areas: readonly AreaSource[];
}

export interface RegionBakeResult {
  region: BakedRegion | null;
  areas: ReadonlyMap<string, AreaBakeResult>;
  issues: readonly RegionIssue[];
  ok: boolean;
}

/** Collect every asset id one area references. */
function collectAreaAssetIds(
  definition: AreaDefinition,
  interiors: readonly InteriorDefinition[],
): readonly string[] {
  const ids = new Set<string>();
  for (const layer of definition.parallaxLayers) {
    if (layer.assetId !== undefined) ids.add(layer.assetId);
  }
  for (const building of definition.buildings) ids.add(building.assetId);
  for (const prop of definition.props) ids.add(prop.assetId);
  for (const interior of interiors) ids.add(interior.assetId);
  return [...ids].sort();
}

/** Collect every asset id the region itself references (region-level audio). */
function collectRegionAssetIds(region: Region): readonly string[] {
  const ids = new Set<string>();
  for (const ambience of Object.values(region.audioProfile.ambienceByTimeState)) ids.add(ambience);
  for (const track of region.audioProfile.musicTrackIds) ids.add(track);
  return [...ids].sort();
}

/**
 * Merge an area's generated fill into its authored content (P2A-T9).
 *
 * Runs before validation and chunking, never after: the baked package — and
 * everything downstream that checks it, chunks it or ships it — sees one area, not an
 * authored skeleton plus a generated afterthought. Every area declares a
 * `generation` config (SRS §27.4), so this always runs; an area with nothing left to
 * fill just gets an empty `GeneratedFill` back.
 */
function withGeneratedFill(definition: AreaDefinition): AreaDefinition {
  const { generation } = definition.area;
  const profile = getGenerationProfile(generation.profile);
  const fill = generateFill(definition, profile, generation.seed);
  return {
    ...definition,
    buildings: [...definition.buildings, ...fill.buildings],
    props: [...definition.props, ...fill.props],
  };
}

/** Precompute what is in each chunk. */
function bakeChunks(area: AreaDefinition): readonly BakedChunk[] {
  const { first, last } = chunkRange(area);
  const chunks: BakedChunk[] = [];

  for (let index = first; index <= last; index++) {
    const contents = chunkContents(area, index);
    chunks.push({
      index,
      startM: contents.startM,
      endM: contents.endM,
      roadIds: contents.roads.map((road) => road.id),
      pedestrianPathIds: contents.pedestrianPaths.map((path) => path.id),
      buildingIds: contents.buildings.map((building) => building.id),
      zoneIds: contents.zones.map((zone) => zone.id),
      spawnPointIds: contents.spawnPoints.map((spawn) => spawn.id),
      propIds: contents.props.map((prop) => prop.id),
    });
  }

  return chunks;
}

/** Issues an area's own data and its interiors raise, ignoring anything region-wide. */
function areaOwnIssues(
  definition: AreaDefinition,
  interiors: readonly InteriorDefinition[],
): readonly RegionIssue[] {
  const issues: RegionIssue[] = [...validateAreaDefinition(definition).issues];
  for (const [index, interior] of interiors.entries()) {
    for (const issue of validateInterior(interior)) {
      issues.push({ ...issue, path: `interiors[${index}].${issue.path}` });
    }
  }
  issues.push(...validateAreaInteriors(definition, interiors));
  return issues;
}

/** Chunk and manifest an area that is already known to be valid. Never validates. */
function packageArea(definition: AreaDefinition, interiors: readonly InteriorDefinition[]): BakedArea {
  const chunks = bakeChunks(definition);
  return {
    schemaVersion: 1,
    chunkWidthM: CHUNK_WIDTH_M,
    definition,
    chunks,
    manifest: {
      assetIds: collectAreaAssetIds(definition, interiors),
      interiorIds: interiors.map((interior) => interior.id).sort(),
      chunkCount: chunks.length,
    },
  };
}

/**
 * Validate and bake one area on its own terms.
 *
 * Area-link resolution (an area's links pointing at real areas) is a region-wide
 * concern and lives in `validateRegionSource`/`bakeRegion`, not here — an area is still
 * fully bakeable without the rest of its region loaded.
 */
export function bakeArea(
  definition: AreaDefinition,
  interiors: readonly InteriorDefinition[] = [],
): AreaBakeResult {
  const filled = withGeneratedFill(definition);
  const issues = areaOwnIssues(filled, interiors);
  const errors = issues.filter((issue) => issue.severity === 'error');
  if (errors.length > 0) {
    return { area: null, interiors, issues, ok: false };
  }
  return { area: packageArea(filled, interiors), interiors, issues, ok: true };
}

/**
 * Validate and bake a whole region: its own identity, every area inside it, and the
 * links between them.
 *
 * Returns every issue found rather than throwing on the first, so an author fixes a
 * region once. `ok` is false when anything anywhere is an error; warnings are reported
 * and do not stop the build.
 */
export function bakeRegion(source: RegionSource): RegionBakeResult {
  // Filled once, up front, so validation, chunking and the manifest all agree on
  // exactly the same area — generated fill included — rather than validating an
  // authored skeleton and shipping something else.
  const filledAreas = source.areas.map((area) => ({
    ...area,
    definition: withGeneratedFill(area.definition),
  }));

  const definition: RegionDefinition = {
    schemaVersion: 1,
    region: source.region,
    areas: filledAreas.map((area) => area.definition),
  };
  // Region identity plus every area's own structural issues (lane/path/building/spawn/
  // zone rules) and area-link resolution, all already prefixed `areas[id].` for the
  // per-area ones.
  const issues: RegionIssue[] = [...validateRegionSource(definition).issues];

  // Interior cross-checks: `validateRegionSource` never sees interiors (they load
  // separately from everything else), so that pass runs once here per area.
  const areaInteriorIssues = new Map<string, readonly RegionIssue[]>();
  for (const area of filledAreas) {
    const own: RegionIssue[] = [];
    for (const [index, interior] of area.interiors.entries()) {
      for (const issue of validateInterior(interior)) {
        own.push({ ...issue, path: `interiors[${index}].${issue.path}` });
      }
    }
    own.push(...validateAreaInteriors(area.definition, area.interiors));
    areaInteriorIssues.set(area.definition.area.id, own);
    for (const issue of own) issues.push({ ...issue, path: `areas[${area.definition.area.id}].${issue.path}` });
  }

  const ok = issues.every((issue) => issue.severity !== 'error');
  const areas = new Map<string, AreaBakeResult>();
  for (const area of filledAreas) {
    // Recomputes the area's own structural issues (validateRegionSource already found
    // them too, for the region-wide report) and reuses the interior issues computed
    // above, so each area's own AreaBakeResult is self-contained and matches what
    // bakeArea would report for this area in isolation.
    const own = [...validateAreaDefinition(area.definition).issues, ...(areaInteriorIssues.get(area.definition.area.id) ?? [])];
    const areaOk = own.every((issue) => issue.severity !== 'error');
    areas.set(area.definition.area.id, {
      area: areaOk ? packageArea(area.definition, area.interiors) : null,
      interiors: area.interiors,
      issues: own,
      ok: areaOk,
    });
  }

  if (!ok) {
    return { region: null, areas, issues, ok: false };
  }

  return {
    region: {
      schemaVersion: 1,
      region: source.region,
      manifest: {
        assetIds: collectRegionAssetIds(source.region),
        areaIds: source.region.areaIds,
      },
    },
    areas,
    issues,
    ok: true,
  };
}

/**
 * Serialize with sorted keys and a trailing newline.
 *
 * Sorted because `JSON.stringify` follows insertion order, and insertion order is a
 * property of the code that built the object rather than of the data — so reordering
 * two fields in a source file would otherwise rewrite the whole baked package. This is
 * what makes two builds of the same source produce identical bytes.
 */
export function serializeBaked(value: unknown): string {
  const sortKeys = (input: unknown): unknown => {
    if (Array.isArray(input)) return input.map(sortKeys);
    if (input === null || typeof input !== 'object') return input;
    const entries = Object.entries(input as Record<string, unknown>).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0,
    );
    return Object.fromEntries(entries.map(([key, nested]) => [key, sortKeys(nested)]));
  };
  return `${JSON.stringify(sortKeys(value), null, 2)}\n`;
}

/** Human-readable report of a region bake, for the CLI. */
export function formatBakeReport(result: RegionBakeResult): string {
  if (result.issues.length === 0) return '';
  return formatRegionIssues(result.issues);
}
