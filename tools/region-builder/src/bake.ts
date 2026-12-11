/**
 * Baking a region into its runtime packages (P2-T13, P2A-T9).
 *
 * The source of a region is a `Region` identity plus one `AreaDefinition` per area,
 * written by hand or emitted by the geographic importer. What the client and server
 * load is *baked* packages: the same data, validated, with a chunk index precomputed
 * per area and an asset manifest attached, serialized deterministically. A region bakes
 * to one small `BakedRegion` (identity, so a client learns `defaultAreaId` before
 * fetching anything else) plus one `BakedArea` per area — the thing that is actually
 * streamed, since a player only ever needs the area they are standing in.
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

import {
  CHUNK_WIDTH_M,
  buildingPieceIds,
  buildingStyleFromAssetId,
  getGenerationProfile,
  glowAssetId,
  isSpriteBuildingAsset,
  profileAssetIds,
  profileBuildingStyles,
} from '@carstasy/game-data';
import {
  chunkContents,
  chunkCountOf,
  chunkRange,
  formatRegionIssues,
  generateChunkFill,
  intersectionAssetIds,
  junctionSurfaceAssetId,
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

/** A region identity plus every area inside it, ready to bake. */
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

/**
 * Collect every asset id one area can reference.
 *
 * *Can*, not *does*, and that distinction is the whole point of the manifest now that
 * fill is generated per chunk (`generateChunkFill`). The authored skeleton no longer
 * lists the generated facades and props, so walking `definition.buildings` and
 * `definition.props` would produce a manifest that omits almost everything the street
 * actually draws — and a client preloading from it would discover a missing sprite
 * mid-boulevard.
 *
 * Instead the area's own *profile* is asked what it could ever emit: every prop and
 * surface asset id its districts name, and the full five-piece kit for every building
 * style they can weight. That set is small (a few dozen ids) and fixed however wide the
 * area is, which is exactly the property a preload list wants.
 */
function collectAreaAssetIds(
  definition: AreaDefinition,
  interiors: readonly InteriorDefinition[],
): readonly string[] {
  const ids = new Set<string>();
  for (const layer of definition.parallaxLayers) {
    if (layer.assetId !== undefined) ids.add(layer.assetId);
    if (layer.emissiveAssetId !== undefined) ids.add(layer.emissiveAssetId);
  }
  for (const building of definition.buildings) ids.add(building.assetId);
  for (const prop of definition.props) ids.add(prop.assetId);
  for (const interior of interiors) ids.add(interior.assetId);

  /*
   * A junction's artwork comes from the junctions themselves rather than from the
   * profile, because a junction is authored (invariant 15) and the profile never sees
   * one. This used to be covered by accident: the traffic signal was a `PropScatter`, so
   * the profile listed it — which was also the bug, because it meant a signal could be
   * scattered anywhere with no junction under it.
   */
  for (const id of intersectionAssetIds(definition.intersections)) ids.add(id);

  const profile = getGenerationProfile(definition.area.generation.profile);
  for (const id of profileAssetIds(profile)) {
    ids.add(id);
    /*
     * A junction's arms are surfaced in whatever material the district around them is,
     * so every lane tile the profile can name brings its flat junction variant with it.
     * Only for an area that has junctions — the five with none must not preload a kit
     * they will never draw.
     */
    if (definition.intersections.length === 0) continue;
    const surface = junctionSurfaceAssetId(id);
    if (surface !== null) ids.add(surface);
  }
  for (const style of profileBuildingStyles(profile)) {
    for (const id of buildingPieceIds(style)) ids.add(id);
  }

  /*
   * Authored buildings name only their ground-floor piece, and `StreetView` composes
   * the other four from the same style. Expanding them here means the manifest covers a
   * landmark's roof cap and door too, which the old `definition.buildings` walk missed
   * and the client papered over with its own style-to-piece loop.
   */
  for (const building of definition.buildings) {
    if (isSpriteBuildingAsset(building.assetId)) {
      // One picture, plus the overlay it declares it has.
      const glow = building.glows === true ? glowAssetId(building.assetId) : null;
      if (glow !== null) ids.add(glow);
      continue;
    }
    const style = buildingStyleFromAssetId(building.assetId);
    if (style === null) continue;
    for (const id of buildingPieceIds(style)) ids.add(id);
  }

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
 * How many chunks of generated fill the bake actually runs, as a check.
 *
 * The bake no longer merges fill into the package — the client and server generate it
 * per chunk — but it must still fail loudly on a profile that cannot generate. A
 * profile naming a style that does not exist, or a scatter with a zero spacing, used to
 * blow up at bake time and would now blow up in a player's browser four hundred chunks
 * into a boulevard. So a spread of chunks is generated here and thrown away, purely to
 * make the failure happen in CI.
 *
 * A spread rather than all of them: 64 km is five hundred chunks, and the point is to
 * exercise every *district*, which a sample across the width does.
 */
const FILL_PROBE_CHUNKS = 24;

/** Generate a spread of chunks and report anything the generator produced that is unusable. */
function probeGeneratedFill(definition: AreaDefinition): readonly RegionIssue[] {
  const issues: RegionIssue[] = [];
  let profile;
  try {
    profile = getGenerationProfile(definition.area.generation.profile);
  } catch (cause) {
    return [
      {
        severity: 'error',
        code: 'generation.unknown_profile',
        path: 'area.generation.profile',
        message: cause instanceof Error ? cause.message : String(cause),
      },
    ];
  }

  const chunkCount = chunkCountOf(definition);
  const step = Math.max(1, Math.floor(chunkCount / FILL_PROBE_CHUNKS));
  const seen = new Set<string>();

  for (let index = 0; index < chunkCount; index += step) {
    const fill = generateChunkFill(definition, profile, index);
    for (const building of fill.buildings) {
      if (building.widthM > 0 && building.heightM > 0) continue;
      issues.push({
        severity: 'error',
        code: 'generation.degenerate_building',
        path: `generated.chunk[${index}].${building.id}`,
        message: `generated building "${building.id}" is ${building.widthM}m x ${building.heightM}m`,
      });
    }
    for (const prop of fill.props) {
      if (!seen.has(prop.id)) {
        seen.add(prop.id);
        continue;
      }
      issues.push({
        severity: 'error',
        code: 'generation.duplicate_prop_id',
        path: `generated.chunk[${index}]`,
        message: `two generated props share the id "${prop.id}"`,
        hint: 'Prop ids are derived from district, scatter index and slot; a collision means two scatters in one district are indistinguishable.',
      });
    }
  }

  return issues;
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
      intersectionIds: contents.intersections.map((intersection) => intersection.id),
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
  const issues = [...areaOwnIssues(definition, interiors), ...probeGeneratedFill(definition)];
  const errors = issues.filter((issue) => issue.severity === 'error');
  if (errors.length > 0) {
    return { area: null, interiors, issues, ok: false };
  }
  return { area: packageArea(definition, interiors), interiors, issues, ok: true };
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
  /*
   * The areas as authored. Nothing is merged in: generated fill is produced per chunk at
   * runtime from the seed and profile the area carries, so what gets validated, chunked,
   * manifested and shipped is one and the same thing — the skeleton.
   */
  const filledAreas = source.areas;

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
    const own = [
      ...validateAreaDefinition(area.definition).issues,
      ...(areaInteriorIssues.get(area.definition.area.id) ?? []),
      ...probeGeneratedFill(area.definition),
    ];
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
