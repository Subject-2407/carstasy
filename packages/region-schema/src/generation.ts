/**
 * Procedural area fill (SRS §8A, P2A-T7/T8).
 *
 * Generation produces volume, never semantics (CLAUDE.md invariant 15): this file may
 * place a `decorative` building or a `Prop`, and it may never place a road, a lane, a
 * zone, or an entrance, because those carry gameplay meaning a generator cannot invent.
 *
 * **Authored anchors always win, by construction.** The generator never looks at an
 * empty area and decides where things go from nothing; it looks at the authored
 * `buildings` array, finds the gaps *between* them, and only ever fills those gaps. An
 * authored building at a given position is therefore never overwritten, never
 * shortened, never nudged — there is no code path that touches it. "Pinning" a
 * generated element into the skeleton is consequently not a schema feature: an author
 * who likes a generated facade copies its literal values into the area's authored
 * `buildings` array, at which point the gap-finder sees an authored span there and
 * generation naturally stops touching it.
 *
 * ## Generation is per chunk, on demand
 *
 * It used to run once per area at **bake** time, and the whole area's fill was merged
 * into the baked package. That works at a kilometre and stops working at sixty-four:
 * Hollywood at its current width would bake out around 1,200 generated buildings and
 * 20,000 props, roughly a megabyte and a half of JSON committed to the repository,
 * rewritten in full every time anyone changed the seed, and downloaded in full before
 * the player could move.
 *
 * So the bake now stores only the authored skeleton plus the seed and profile id, and
 * the fill is a **pure function of `(area, profile, chunkIndex)`** that the chunk
 * streamer calls as it loads and discards as it unloads. The baked package stays the
 * size it is today at any area width, and the same call on the client and on the server
 * returns the same street — which is the only property that actually matters, and it is
 * a stronger guarantee than "the bake was deterministic" was, because it holds per
 * chunk rather than per build.
 *
 * Three rules make a chunk's fill independent of which chunk asked for it:
 *
 * - **Props sit on a lattice anchored to the area's origin.** A scatter at 24 m spacing
 *   occupies slots at 12 m, 36 m, 60 m and so on, whatever chunk they fall in, and each
 *   slot's jitter and coin-flip come from a stream seeded with the slot's own index. No
 *   chunk ever has to know what the chunk before it decided.
 * - **Buildings march per district, and the march is memoised.** A cursor walking
 *   frontage-then-gap is the only formulation where the profile's frontage and gap
 *   ranges mean what they say, and restarting that cursor at every chunk boundary would
 *   put a visible rhythm into the street every 128 m. So the walk runs across a whole
 *   district and is cached; a chunk filters the result. It is a few hundred iterations
 *   per district, once.
 * - **A chunk straddling two districts generates each district's share of it**, rather
 *   than picking one district for the whole chunk, or the character would change in
 *   128 m steps instead of at the boundary the profile declares.
 *
 * Deterministic and free of wall-clock reads, same contract as `tools/asset-forge`
 * (SRS §40, §43.9, §8A.4).
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { CHUNK_WIDTH_M, LANE_SPACING_M, districtAt } from '@carstasy/game-data';
import type { District, GenerationProfile, PropScatter } from '@carstasy/game-data';
import type { PropLine } from '@carstasy/shared-types';
import { chunkBounds } from './definition.js';
import type { AreaDefinition } from './definition.js';
import type { Building } from './surfaces.js';
import type { Prop } from './props.js';
import { laneCentreY } from './road.js';

/** Surface artwork for one chunk, or `null` where the district names no override. */
export interface ChunkSurfaces {
  laneAssetIds: readonly string[] | null;
  pavingAssetId: string | null;
}

/** Everything generation contributes to one chunk. */
export interface ChunkFill {
  chunkIndex: number;
  buildings: readonly Building[];
  props: readonly Prop[];
  surfaces: ChunkSurfaces;
}

interface Span {
  startM: number;
  endM: number;
}

// ---------------------------------------------------------------------------
// Where things stand
// ---------------------------------------------------------------------------

/**
 * The lateral position of each named line along the street.
 *
 * Derived from the area's own road and pedestrian-path data rather than written into
 * the profile, so a profile saying "streetlights on the far kerb" keeps working when
 * somebody widens a pavement. Returns `null` for an area with no road, which is a
 * legitimate thing for an interior-only area to be and not an error.
 */
export function propLines(area: AreaDefinition): Readonly<Record<PropLine, number>> | null {
  const road = area.roads[0];
  if (road === undefined || road.lanes.length === 0) return null;

  const lanes = [...road.lanes].sort((a, b) => a.index - b.index);
  const farKerb = laneCentreY(road, lanes[0] as (typeof lanes)[number]) - LANE_SPACING_M;
  const nearKerb =
    laneCentreY(road, lanes[lanes.length - 1] as (typeof lanes)[number]) + LANE_SPACING_M;

  /*
   * The two pavements, told apart by depth rather than by array order: y is
   * down-positive toward the camera, so the far pavement is the one with the smaller
   * `centreY`. Reading them positionally would silently swap every prop on the street
   * the first time somebody reordered the array.
   */
  const walks = area.pedestrianPaths
    .filter((path) => path.kind === 'sidewalk')
    .sort((a, b) => a.centreY - b.centreY);
  const farWalk = walks[0]?.centreY ?? farKerb;
  const nearWalk = walks[walks.length - 1]?.centreY ?? nearKerb;

  return Object.freeze({
    far_walk: farWalk,
    far_kerb: farKerb,
    near_kerb: nearKerb,
    near_walk: nearWalk,
    carriageway: (farKerb + nearKerb) / 2,
  });
}

// ---------------------------------------------------------------------------
// Districts over a span
// ---------------------------------------------------------------------------

interface DistrictSlice {
  district: District;
  index: number;
  /** The part of the requested span this district covers. */
  fromM: number;
  toM: number;
}

/** Each district overlapping a span, with the sub-span it is responsible for. */
function districtSlices(
  profile: GenerationProfile,
  startM: number,
  endM: number,
): readonly DistrictSlice[] {
  const slices: DistrictSlice[] = [];
  let cursor = startM;
  while (cursor < endM) {
    const district = districtAt(profile, cursor);
    const index = profile.districts.indexOf(district);
    const boundary = Number.isFinite(district.untilM) ? district.untilM : endM;
    const toM = Math.min(endM, boundary);
    slices.push({ district, index, fromM: cursor, toM });
    // `districtAt` returns the last district past the end of the list, so a boundary
    // that does not advance would loop forever.
    if (toM <= cursor) break;
    cursor = toM;
  }
  return slices;
}

/** Where a district starts: the previous district's boundary, or the area's origin. */
function districtStartM(profile: GenerationProfile, index: number): number {
  if (index <= 0) return 0;
  return (profile.districts[index - 1] as District).untilM;
}

// ---------------------------------------------------------------------------
// Buildings
// ---------------------------------------------------------------------------

/** The gaps between authored buildings' footprints, across a span. */
function authoredGaps(area: AreaDefinition, span: Span): readonly Span[] {
  const occupied = area.buildings
    .map((building) => ({ startM: building.xM, endM: building.xM + building.widthM }))
    .filter((footprint) => footprint.endM > span.startM && footprint.startM < span.endM)
    .sort((a, b) => a.startM - b.startM);

  const gaps: Span[] = [];
  let cursor = span.startM;
  for (const footprint of occupied) {
    if (footprint.startM > cursor) gaps.push({ startM: cursor, endM: footprint.startM });
    cursor = Math.max(cursor, footprint.endM);
  }
  if (cursor < span.endM) gaps.push({ startM: cursor, endM: span.endM });
  return gaps;
}

/** A style drawn from the district's relative weights. */
function pickStyle(rng: Rng, weights: Readonly<Record<string, number>>): string {
  const entries = Object.entries(weights);
  const total = entries.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = rng.range(0, total);
  for (const [style, weight] of entries) {
    roll -= weight;
    if (roll <= 0) return style;
  }
  return (entries[entries.length - 1] as [string, number])[0];
}

/**
 * Every generated building in one district, in order.
 *
 * The march: from the district's start, place a frontage, leave a gap, repeat, skipping
 * any span an authored building already occupies. Costs one iteration per building —
 * a few hundred for the longest district in Hollywood — and is memoised, so a chunk
 * load is a filter over an array rather than a walk.
 */
function marchDistrictBuildings(
  area: AreaDefinition,
  profile: GenerationProfile,
  index: number,
): readonly Building[] {
  const district = profile.districts[index] as District;
  const anchor = area.buildings[0];
  const groundY = anchor?.groundY ?? 0;
  const parallaxLayerId = anchor?.parallaxLayerId ?? 'gameplay';
  const { styleWeights, heightM, frontageM, gapM } = district.building;

  const rng = createRng(area.area.generation.seed).fork(`district_${district.id}_buildings`);
  const startM = districtStartM(profile, index);
  const endM = Math.min(
    area.area.widthM,
    Number.isFinite(district.untilM) ? district.untilM : area.area.widthM,
  );

  const generated: Building[] = [];
  for (const gap of authoredGaps(area, { startM, endM })) {
    let cursor = gap.startM + rng.range(gapM.min, gapM.max);
    while (cursor < gap.endM) {
      const widthM = rng.range(frontageM.min, frontageM.max);
      if (cursor + widthM > gap.endM) break;

      generated.push({
        id: `building_${area.area.id}_${district.id}_${generated.length + 1}`,
        // Always decorative: a generator cannot invent a door (invariant 15) — an
        // enterable or special building is authored or it does not exist.
        kind: 'decorative',
        xM: cursor,
        widthM,
        heightM: rng.range(heightM.min, heightM.max),
        groundY,
        assetId: `building_${pickStyle(rng, styleWeights)}_ground_01`,
        parallaxLayerId,
      });

      cursor += widthM + rng.range(gapM.min, gapM.max);
    }
  }
  return generated;
}

/**
 * Memo for the district marches.
 *
 * Keyed by area, seed and district, so changing a seed invalidates it and two areas
 * never share an entry. Capped and evicted oldest-first: a server holding many areas
 * should not accumulate every district it has ever streamed, and the cost of a miss is
 * a few hundred iterations.
 */
const MARCH_CACHE = new Map<string, readonly Building[]>();
const MARCH_CACHE_LIMIT = 64;

function districtBuildings(
  area: AreaDefinition,
  profile: GenerationProfile,
  index: number,
): readonly Building[] {
  const key = `${area.area.id}|${area.area.generation.seed}|${profile.id}|${index}`;
  const cached = MARCH_CACHE.get(key);
  if (cached !== undefined) return cached;

  const built = marchDistrictBuildings(area, profile, index);
  if (MARCH_CACHE.size >= MARCH_CACHE_LIMIT) {
    const oldest = MARCH_CACHE.keys().next();
    if (!oldest.done) MARCH_CACHE.delete(oldest.value);
  }
  MARCH_CACHE.set(key, built);
  return built;
}

/** Drop every memoised march. For tests, and for a tool that reloads area sources. */
export function clearGenerationCache(): void {
  MARCH_CACHE.clear();
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/**
 * The slots of one scatter that fall in a span.
 *
 * Slot `k` sits at `(k + 0.5) * spacingM`, so a scatter's first prop is half a spacing
 * in rather than exactly on the area's origin — which is where an `AreaLink` is and the
 * last place a streetlight should be standing.
 */
function scatterProps(
  area: AreaDefinition,
  lines: Readonly<Record<PropLine, number>>,
  districtId: string,
  scatterIndex: number,
  scatter: PropScatter,
  span: Span,
): readonly Prop[] {
  const { spacingM } = scatter;
  if (spacingM <= 0) return [];

  const seed = area.area.generation.seed;
  const first = Math.max(0, Math.ceil(span.startM / spacingM - 0.5));
  const last = Math.floor(span.endM / spacingM - 0.5);
  const props: Prop[] = [];

  for (let slot = first; slot <= last; slot++) {
    const baseM = (slot + 0.5) * spacingM;
    if (baseM < span.startM || baseM >= span.endM) continue;

    /*
     * A stream per slot, seeded with the slot's own index. That is what makes a prop's
     * jitter and coin-flip independent of which chunk generated it: no running stream
     * to be in the wrong position, so chunk 400 loaded on its own is identical to
     * chunk 400 loaded after driving there.
     */
    const rng = createRng(seed).fork(`prop_${districtId}_${scatterIndex}_${slot}`);
    if (scatter.chance !== undefined && !rng.chance(scatter.chance)) continue;

    const jitterM = scatter.jitterM ?? 0;
    const xM = jitterM === 0 ? baseM : baseM + rng.range(-jitterM, jitterM);
    const assetId = scatter.assetIds[slot % scatter.assetIds.length] as string;

    props.push({
      id: `prop_${area.area.id}_${districtId}_${scatterIndex}_${slot}`,
      kind: scatter.kind,
      assetId,
      xM,
      yM: lines[scatter.line],
      parallaxLayerId: 'gameplay',
    });
  }

  return props;
}

// ---------------------------------------------------------------------------
// The whole thing
// ---------------------------------------------------------------------------

/** The surfaces a district names, normalised to the `ChunkSurfaces` shape. */
function surfacesOf(district: District): ChunkSurfaces {
  return {
    laneAssetIds: district.surfaces?.laneAssetIds ?? null,
    pavingAssetId: district.surfaces?.pavingAssetId ?? null,
  };
}

/**
 * Generate one chunk's fill.
 *
 * Pure: call it twice with the same arguments and get equal arrays back, element for
 * element, on the client and on the server alike. The only state involved is the
 * build-order memo above, which changes how long the call takes and never what it
 * returns.
 */
export function generateChunkFill(
  area: AreaDefinition,
  profile: GenerationProfile,
  chunkIndex: number,
): ChunkFill {
  const bounds = chunkBounds(chunkIndex);
  const startM = Math.max(0, bounds.startM);
  const endM = Math.min(area.area.widthM, bounds.endM);
  const empty: ChunkFill = {
    chunkIndex,
    buildings: [],
    props: [],
    surfaces: surfacesOf(districtAt(profile, Math.max(0, startM))),
  };
  if (endM <= startM) return empty;

  const lines = propLines(area);
  const slices = districtSlices(profile, startM, endM);

  const buildings: Building[] = [];
  const props: Prop[] = [];

  for (const slice of slices) {
    /*
     * Buildings are filtered by *overlap*, not by which chunk their left edge falls in:
     * a 34 m frontage straddling a boundary has to be drawn by both chunks or it
     * vanishes for the width of a seam. De-duplicating is the streamer's problem, and
     * since both chunks produce the identical object (same district march, same id) it
     * is not much of one.
     */
    for (const building of districtBuildings(area, profile, slice.index)) {
      if (building.xM + building.widthM <= startM || building.xM >= endM) continue;
      buildings.push(building);
    }

    if (lines === null) continue;
    for (const [scatterIndex, scatter] of slice.district.props.entries()) {
      props.push(
        ...scatterProps(area, lines, slice.district.id, scatterIndex, scatter, {
          startM: slice.fromM,
          endM: slice.toM,
        }),
      );
    }
  }

  /*
   * A chunk straddling a district boundary takes its surfaces from whichever district
   * owns the *most* of it, because a chunk is drawn with one set of surface tiles and
   * something has to break the tie. The visible result is that the material changes at
   * the nearest chunk edge to the boundary rather than exactly on it — 64 m at worst,
   * on a boundary the player has no way to see.
   */
  const dominant = slices.reduce(
    (best, slice) => (slice.toM - slice.fromM > best.toM - best.fromM ? slice : best),
    slices[0] as DistrictSlice,
  );

  return {
    chunkIndex,
    buildings,
    props,
    surfaces: surfacesOf(dominant.district),
  };
}

/**
 * How many chunks an area spans, for a caller that wants to sweep all of them.
 *
 * Used by the bake to sample chunks for validation and by the determinism tests. Not
 * used at runtime — sweeping every chunk of a 64 km area is exactly the work the
 * per-chunk formulation exists to avoid.
 */
export function chunkCountOf(area: AreaDefinition): number {
  return Math.max(1, Math.ceil(area.area.widthM / CHUNK_WIDTH_M));
}
