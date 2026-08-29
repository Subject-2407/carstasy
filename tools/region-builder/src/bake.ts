/**
 * Baking a region into its runtime package (P2-T13).
 *
 * The source of a region is a `RegionDefinition` written by hand or emitted by the
 * geographic importer. What the client and server load is a *baked* package: the same
 * definition, validated, with a chunk index precomputed and an asset manifest attached,
 * serialized deterministically.
 *
 * Three things baking buys, and each is a thing that would otherwise be paid for at
 * runtime, per client, forever:
 *
 * - **Validation happens once, here.** A region that reaches a player is a region that
 *   passed, so nothing downstream has to handle a lane linked to a lane that is not
 *   there. That is what lets `region-schema`'s queries be as blunt as they are.
 * - **The chunk index is precomputed.** The streamer asks "what is in chunk seven"
 *   sixty times a second across every client; scanning every road and building to
 *   answer it is work that has the same answer every time.
 * - **The manifest lists every asset the region needs**, so a loader can fetch them
 *   before the player arrives rather than discovering a missing sprite mid-street.
 *
 * The output carries **no timestamp and no build id**. That is not an oversight: a
 * baked region that changes every time it is built is a file that shows up in every
 * commit, and with regions in Git LFS that grows the store for nothing. Two builds of
 * the same source produce identical bytes.
 */

import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import {
  chunkContents,
  chunkRange,
  formatRegionIssues,
  validateInterior,
  validateRegionDefinition,
  validateRegionInteriors,
} from '@carstasy/region-schema';
import type { InteriorDefinition, RegionDefinition, RegionIssue } from '@carstasy/region-schema';

/** What a chunk holds, as ids. The definition is already in the package. */
export interface BakedChunk {
  index: number;
  startM: number;
  endM: number;
  roadIds: readonly string[];
  pedestrianPathIds: readonly string[];
  buildingIds: readonly string[];
  zoneIds: readonly string[];
  spawnPointIds: readonly string[];
}

export interface RegionManifest {
  /**
   * Every asset id the region references, sorted and deduplicated.
   *
   * Ids, not paths. The atlas builder decides where an asset ends up, and a manifest
   * of paths would be stale the moment anything was repacked.
   */
  assetIds: readonly string[];
  /** Interiors that belong to this region, loaded separately when a door opens. */
  interiorIds: readonly string[];
  /** Chunks the region spans, so a loader can size its cache before it starts. */
  chunkCount: number;
}

export interface BakedRegion {
  schemaVersion: 1;
  /** The width of a chunk this package was indexed against. */
  chunkWidthM: number;
  definition: RegionDefinition;
  chunks: readonly BakedChunk[];
  manifest: RegionManifest;
}

export interface BakeResult {
  region: BakedRegion | null;
  interiors: readonly InteriorDefinition[];
  issues: readonly RegionIssue[];
  ok: boolean;
}

/** Collect every asset id the definition mentions. */
function collectAssetIds(
  definition: RegionDefinition,
  interiors: readonly InteriorDefinition[],
): readonly string[] {
  const ids = new Set<string>();

  for (const layer of definition.parallaxLayers) {
    if (layer.assetId !== undefined) ids.add(layer.assetId);
  }
  for (const building of definition.buildings) ids.add(building.assetId);
  for (const interior of interiors) ids.add(interior.assetId);
  for (const ambience of Object.values(definition.region.audioProfile.ambienceByTimeState)) {
    ids.add(ambience);
  }
  for (const track of definition.region.audioProfile.musicTrackIds) ids.add(track);

  return [...ids].sort();
}

/** Precompute what is in each chunk. */
function bakeChunks(definition: RegionDefinition): readonly BakedChunk[] {
  const { first, last } = chunkRange(definition);
  const chunks: BakedChunk[] = [];

  for (let index = first; index <= last; index++) {
    const contents = chunkContents(definition, index);
    chunks.push({
      index,
      startM: contents.startM,
      endM: contents.endM,
      roadIds: contents.roads.map((road) => road.id),
      pedestrianPathIds: contents.pedestrianPaths.map((path) => path.id),
      buildingIds: contents.buildings.map((building) => building.id),
      zoneIds: contents.zones.map((zone) => zone.id),
      spawnPointIds: contents.spawnPoints.map((spawn) => spawn.id),
    });
  }

  return chunks;
}

/**
 * Validate and bake.
 *
 * Returns every issue found rather than throwing on the first, so an author fixes a
 * region once. `ok` is false when anything is an error; warnings are reported and do
 * not stop the build, because a road that runs a metre past the region boundary is
 * worth knowing about and not worth blocking on.
 */
export function bakeRegion(
  definition: RegionDefinition,
  interiors: readonly InteriorDefinition[] = [],
): BakeResult {
  const issues: RegionIssue[] = [...validateRegionDefinition(definition).issues];

  for (const [index, interior] of interiors.entries()) {
    for (const issue of validateInterior(interior)) {
      issues.push({ ...issue, path: `interiors[${index}].${issue.path}` });
    }
  }
  issues.push(...validateRegionInteriors(definition, interiors));

  const errors = issues.filter((issue) => issue.severity === 'error');
  if (errors.length > 0) {
    return { region: null, interiors, issues, ok: false };
  }

  const chunks = bakeChunks(definition);

  return {
    region: {
      schemaVersion: 1,
      chunkWidthM: CHUNK_WIDTH_M,
      definition,
      chunks,
      manifest: {
        assetIds: collectAssetIds(definition, interiors),
        interiorIds: interiors.map((interior) => interior.id).sort(),
        chunkCount: chunks.length,
      },
    },
    interiors,
    issues,
    ok: true,
  };
}

/**
 * Serialize with sorted keys and a trailing newline.
 *
 * Sorted because `JSON.stringify` follows insertion order, and insertion order is a
 * property of the code that built the object rather than of the data — so reordering
 * two fields in a source file would otherwise rewrite the whole baked region. This is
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

/** Human-readable report of a bake, for the CLI. */
export function formatBakeReport(result: BakeResult): string {
  if (result.issues.length === 0) return '';
  return formatRegionIssues(result.issues);
}
