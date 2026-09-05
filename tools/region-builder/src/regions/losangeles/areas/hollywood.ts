/**
 * `hollywood` — migrated from the Phase 2 prototype corridor (P2A-T12), then given its
 * own identity in the P2A content pass.
 *
 * A kilometre of boulevard with pavements, crossings, a terrace of buildings, a garage
 * and a shop you can walk into, somewhere to park and somewhere to arrive. Enough to
 * walk down a street, go inside, get in a car and drive away, which is the Phase 2 exit
 * criterion; **not** the real Hollywood, which P7 imports from OSM and lays out
 * properly. This is here so the pipeline has something true to bake and the engine has
 * a street to prove itself on.
 *
 * P2A-T12 kept the corridor's geometry unchanged and moved only the *identity* it
 * authors under: every structural id (roads, buildings, spawns, zones, interiors) is
 * `..._hollywood_...` rather than `..._losangeles_...`, because this content belongs to
 * the Hollywood *area*, not to the Los Angeles *region* that contains it (SRS §7.1-7.2,
 * CLAUDE.md invariant 13). The content pass that followed (`docs/regions/losangeles.md`
 * §3.2 — "much beautiful background, lively environments, non generic buildings") did
 * touch the geometry: a Capitol Records tower and a Chinese Theatre forecourt replace
 * two of the generic frontages, two blocks became marquee-fronted theatres, and the
 * skyline layers point at Hollywood's own hillside/sign art (`env_hollywood_skyline_*`)
 * rather than the shared DTLA towers. The landmark styles themselves live in
 * `tools/asset-forge/src/buildings/building-kit.ts` and are authored-anchor-only —
 * never in a `GenerationProfile`'s `styleWeights` (CLAUDE.md invariant 15).
 *
 * Source lives in the builder rather than in `@carstasy/game-data` for a concrete
 * reason: `region-schema` depends on `game-data` for the canonical constants, so an
 * area living in `game-data` would close a dependency cycle. It also belongs here in
 * spirit — the client and server load a *baked* area, never this file.
 *
 * Coordinates: x runs along the street in metres, area-local — 0 is this area's own
 * start, not a region-wide offset (SRS §7.2, §44.1). y is depth, down-positive toward
 * the camera, so the far pavement is negative and the near side positive. Buildings
 * stand on the far side only, because a building in front of the road would hide the
 * game. The near pavement's far edge is also where the bottom vehicle HUD starts on
 * screen (see `world-scene.ts`'s `hudFloorScreenY`) — the two are meant to meet
 * exactly, not overlap and not leave a gap, so moving this pavement moves the HUD with
 * it.
 */

import {
  DEFAULT_INTERSECTION_MOUTH_M,
  LANE_SPACING_M,
  NATIVE_HEIGHT,
  PIXELS_PER_METER,
} from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition, Intersection } from '@carstasy/region-schema';

/**
 * How long the boulevard runs, metres — 512 streaming chunks, a little over 64 km.
 *
 * It was 1,280 m: ten chunks, the Phase 2 prototype corridor, and about ninety seconds
 * of driving end to end. 64 km is roughly what the real Hollywood covers once its
 * residential streets and the canyon roads above it are counted, and it is the width
 * this area is meant to be.
 *
 * The width costs nothing to change *because* fill is generated per chunk rather than
 * baked (`generateChunkFill` in `packages/region-schema/src/generation.ts`). Under the
 * old bake-time fill this number would have added around 1,200 generated buildings and
 * 20,000 props to `area.json` — a megabyte and a half of committed JSON, rewritten
 * whole on every seed change, downloaded in full before the player could move. Now the
 * baked package is the skeleton below plus a seed, and it is the same size at 1 km as
 * at 64.
 *
 * A power of two, so it divides `CHUNK_WIDTH_M` exactly and the last chunk is a whole
 * one rather than a 32 m sliver with a barrier at the end of it.
 */
const WIDTH_M = 65536;

/*
 * The cross-section of the street, derived rather than chosen.
 *
 * Every one of these edges has to meet the next exactly. A pavement that stops short of
 * its kerb leaves a strip of nothing between them, and in a side view "nothing" is the
 * sky — a band of blue running down the middle of the street. Writing the edges down
 * and computing the centres from them is the only version where that cannot happen; a
 * hand-picked centre and width is a subtraction waiting to be got wrong.
 */

/** Where the carriageway begins and ends: half a lane either side of the outer lanes. */
const FAR_ROAD_EDGE_Y = -LANE_SPACING_M / 2;
const NEAR_ROAD_EDGE_Y = LANE_SPACING_M * 3 + LANE_SPACING_M / 2;
/** The kerb face is four native pixels — a quarter of a metre at 16 px/m. */
const KERB_DEPTH_M = 0.25;

/**
 * The far pavement: from the building line to the kerb. Kept shallow — just enough to
 * walk along and reach a door — so the width is authored directly rather than derived
 * from a facade line picked to look right.
 */
const FAR_WALK_NEAR_EDGE_Y = FAR_ROAD_EDGE_Y - KERB_DEPTH_M;
const FAR_WALK_WIDTH_M = 1.5;
const FACADE_Y = FAR_WALK_NEAR_EDGE_Y - FAR_WALK_WIDTH_M;
const FAR_WALK_Y = (FACADE_Y + FAR_WALK_NEAR_EDGE_Y) / 2;

/** The near pavement: from the kerb, the same width as the far one. */
const NEAR_KERB_FAR_EDGE_Y = NEAR_ROAD_EDGE_Y + KERB_DEPTH_M;
const NEAR_WALK_WIDTH_M = FAR_WALK_WIDTH_M;
const NEAR_WALK_NEAR_EDGE_Y = NEAR_KERB_FAR_EDGE_Y + NEAR_WALK_WIDTH_M;
const NEAR_WALK_Y = (NEAR_KERB_FAR_EDGE_Y + NEAR_WALK_NEAR_EDGE_Y) / 2;

/**
 * Where the facade line falls on screen, mirroring the client's own ground-row math
 * (`GROUND_SCREEN_Y + lateralM * PIXELS_PER_METER`, from `world-geometry.ts`) so the
 * distance-panel offsets below can bottom out on it exactly. Derived from `FACADE_Y`
 * rather than a hand-picked pixel constant — that was the earlier version, and it left
 * a gap of sky between the skyline and the pavement the moment `FACADE_Y` moved.
 */
const FACADE_SCREEN_Y = Math.round(NATIVE_HEIGHT * 0.6) + Math.round(FACADE_Y * PIXELS_PER_METER);

const AREA: Area = {
  id: 'hollywood',
  regionId: 'losangeles',
  displayName: 'Hollywood',
  widthM: WIDTH_M,
  defaultSpawnM: 96,
  interiorIds: [
    'interior_hollywood_garage_001',
    'interior_hollywood_store_001',
    'interior_hollywood_chinese_theatre_001',
  ],
  // The Sunset Boulevard chain: DTLA behind, Sunset Strip ahead (P2A-T14).
  links: [
    { toAreaId: 'dtla', kind: 'boulevard', atM: 0, arrivalM: 748 },
    { toAreaId: 'sunset_strip', kind: 'boulevard', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0, windShelter: 0 },
  // docs/regions/losangeles.md §3.2: Hollywood's profile is `losangeles_boulevard`.
  // Not yet consumed — P2A-T9 wires generation into the bake; the seed is fixed now so
  // it does not shift under a later author.
  generation: { seed: 20260212, profile: 'losangeles_boulevard' },
};

/** Terrace along the far pavement: style, x, width, height and what it is. */
interface Frontage {
  id: string;
  style: 'stucco' | 'brick' | 'office' | 'moderne' | 'capitol_records' | 'chinese_theatre' | 'marquee';
  xM: number;
  widthM: number;
  heightM: number;
  service?: string;
  interiorId?: string;
}

/**
 * The frontages, laid out so the street has rhythm rather than a uniform wall.
 *
 * Gaps between some of them are deliberate: a continuous terrace for a kilometre reads
 * as a corridor, and Los Angeles is not a corridor.
 *
 * The garage's door is ten metres from where a player spawns and the parked car is
 * sixteen the other way — near enough that the first minute of the game is the whole
 * loop rather than half a minute of walking to reach it.
 */
const FRONTAGES: readonly Frontage[] = [
  { id: 'building_hollywood_shop_001', style: 'stucco', xM: 40, widthM: 16, heightM: 7 },
  {
    id: 'building_hollywood_garage_001',
    style: 'brick',
    xM: 74,
    widthM: 24,
    heightM: 8,
    service: 'garage',
    interiorId: 'interior_hollywood_garage_001',
  },
  { id: 'building_hollywood_block_001', style: 'stucco', xM: 108, widthM: 20, heightM: 10 },
  {
    id: 'building_hollywood_store_001',
    style: 'brick',
    xM: 140,
    widthM: 18,
    heightM: 9,
    interiorId: 'interior_hollywood_store_001',
  },
  // Capitol Records: narrow on purpose. `wall()`'s cylinder shading reads as a single
  // round tower only within one tiled module's width — a wide frontage in this style
  // would repeat the shading into vertical flutes instead (see building-kit.ts's file
  // doc comment on landmark styles).
  { id: 'building_hollywood_capitol_records_001', style: 'capitol_records', xM: 190, widthM: 8, heightM: 30 },
  {
    id: 'building_hollywood_chinese_theatre_001',
    style: 'chinese_theatre',
    xM: 205,
    widthM: 20,
    heightM: 9,
    interiorId: 'interior_hollywood_chinese_theatre_001',
  },
  { id: 'building_hollywood_marquee_001', style: 'marquee', xM: 240, widthM: 24, heightM: 7 },
  { id: 'building_hollywood_marquee_002', style: 'marquee', xM: 300, widthM: 28, heightM: 13 },
  { id: 'building_hollywood_tower_002', style: 'office', xM: 360, widthM: 36, heightM: 32 },
  { id: 'building_hollywood_block_004', style: 'stucco', xM: 430, widthM: 22, heightM: 7 },
  { id: 'building_hollywood_block_005', style: 'brick', xM: 470, widthM: 26, heightM: 10 },
  { id: 'building_hollywood_tower_003', style: 'office', xM: 540, widthM: 30, heightM: 29 },
  { id: 'building_hollywood_block_006', style: 'stucco', xM: 620, widthM: 24, heightM: 7 },
  { id: 'building_hollywood_block_007', style: 'brick', xM: 700, widthM: 30, heightM: 16 },
  { id: 'building_hollywood_block_008', style: 'stucco', xM: 790, widthM: 26, heightM: 7 },
  { id: 'building_hollywood_tower_004', style: 'office', xM: 860, widthM: 34, heightM: 23 },
  { id: 'building_hollywood_block_009', style: 'stucco', xM: 940, widthM: 28, heightM: 10 },

  /*
   * Punctuation further along the boulevard: one hand-placed anchor per district past
   * the signature stretch, so each of the eight has something the generator did not
   * decide. Generation only ever fills the gaps *between* authored buildings, so each
   * of these also splits its district's march in two, which quietly varies the rhythm
   * either side of it.
   */
  { id: 'building_hollywood_marquee_003', style: 'marquee', xM: 1840, widthM: 26, heightM: 11 },
  { id: 'building_hollywood_theatre_001', style: 'moderne', xM: 5200, widthM: 30, heightM: 18 },
  { id: 'building_hollywood_tower_005', style: 'office', xM: 17200, widthM: 32, heightM: 58 },
  { id: 'building_hollywood_depot_001', style: 'brick', xM: 23400, widthM: 44, heightM: 12 },
  { id: 'building_hollywood_bungalow_001', style: 'stucco', xM: 33000, widthM: 18, heightM: 5 },
  { id: 'building_hollywood_lodge_001', style: 'moderne', xM: 45600, widthM: 22, heightM: 9 },
  { id: 'building_hollywood_marquee_004', style: 'marquee', xM: 60200, widthM: 28, heightM: 12 },
];

function buildingFrom(frontage: Frontage): AreaDefinition['buildings'][number] {
  const kind =
    frontage.service !== undefined
      ? ('special' as const)
      : frontage.interiorId !== undefined
        ? ('enterable' as const)
        : ('decorative' as const);

  const base = {
    id: frontage.id,
    kind,
    xM: frontage.xM,
    widthM: frontage.widthM,
    heightM: frontage.heightM,
    groundY: FACADE_Y,
    assetId: `building_${frontage.style}_ground_01`,
    /*
     * The gameplay layer, not `buildings_main`. A street frontage is *at* the street:
     * a player walks up to its door, so it has to be drawn where it is. Parallax is
     * visual only, and a building whose drawn position slides relative to its own
     * entrance would put the door somewhere the prompt is not.
     */
    parallaxLayerId: 'gameplay',
  };

  if (frontage.interiorId === undefined) return base;

  return {
    ...base,
    ...(frontage.service === undefined ? {} : { service: frontage.service }),
    entrance: {
      // The door sits at the middle of the frontage, on the far pavement.
      xM: frontage.xM + frontage.widthM / 2,
      standY: FAR_WALK_Y,
      promptRadiusM: 2,
      interiorId: frontage.interiorId,
    },
  };
}

/**
 * Where the cross streets are, what shape each one is, and which are signalled.
 *
 * Computed rather than listed, and still **authored** for it: this runs once in the
 * area source and its output is authored data in the baked skeleton, which is a
 * different thing from the runtime generator. The distinction is load-bearing here — a
 * junction carries gameplay meaning (a node lanes turn through, crossings pedestrians
 * are entitled to, a rule about who may proceed), so a generator may never place one
 * (CLAUDE.md invariant 15). Writing a hundred and eighty of them out by hand for 64 km
 * would be a hundred and eighty chances to fat-finger a lane id.
 *
 * This replaces the bare `crossingPositions()` that came before it. Crossings are no
 * longer placed on their own: a zebra in the middle of an unbroken block is a crossing
 * to nowhere, and every crossing on the boulevard now belongs to a junction. The count
 * is comparable — 56 crossings became a junction every few hundred metres, each with
 * one either side of its mouth.
 *
 * Spacing and signalling follow the districts in
 * `packages/game-data/src/generation-profiles.ts`, because that is what decides what
 * the stretch *is*: cross streets every couple of hundred metres and a light on every
 * one through the theatre district, one every twelve hundred metres and almost never a
 * light up the canyon.
 */
interface JunctionStretch {
  /** Metres this stretch runs up to, matching the generation profile's districts. */
  readonly untilM: number;
  readonly spacingM: number;
  /** Chance a junction here is signalled, `0..1`. */
  readonly signalled: number;
  /**
   * The boulevard's green and red, seconds. Amber is fixed at 4 and the three always
   * sum to `SIGNAL_CYCLE_SECONDS` — see the green wave below.
   */
  readonly greenSeconds: number;
}

const JUNCTION_STRETCHES: readonly JunctionStretch[] = [
  { untilM: 2560, spacingM: 240, signalled: 1, greenSeconds: 28 },
  { untilM: 7168, spacingM: 280, signalled: 0.9, greenSeconds: 30 },
  { untilM: 16384, spacingM: 400, signalled: 0.35, greenSeconds: 38 },
  { untilM: 21504, spacingM: 220, signalled: 1, greenSeconds: 28 },
  { untilM: 27648, spacingM: 600, signalled: 0.3, greenSeconds: 40 },
  { untilM: 39936, spacingM: 320, signalled: 0.25, greenSeconds: 36 },
  { untilM: 52224, spacingM: 1200, signalled: 0.15, greenSeconds: 42 },
  { untilM: WIDTH_M, spacingM: 260, signalled: 0.85, greenSeconds: 30 },
];

/**
 * One cycle, the same at every junction on the boulevard, seconds.
 *
 * Fixed rather than varied per junction because of the offset below: a green wave only
 * exists if every signal on the corridor runs the same cycle length. What varies is the
 * *split* — how much of the sixty seconds the boulevard gets — which is the number that
 * actually says whether a stretch belongs to the traffic or to the people crossing it.
 */
const SIGNAL_CYCLE_SECONDS = 60;
const SIGNAL_AMBER_SECONDS = 4;

/**
 * The speed the green wave is tuned to, metres per second (about 48 km/h).
 *
 * Each junction is offset by how long it takes to drive to it, so a car holding that
 * speed arrives as its light turns. Real corridors are timed this way, and it is the
 * cheapest possible version of it: one modulo, no coordination, no state. It also
 * solves the thing that would otherwise make a hundred and eighty signals look absurd —
 * every light on the boulevard changing at the same instant.
 */
const GREEN_WAVE_MPS = 13.4;

interface AuthoredJunction {
  xM: number;
  arms: readonly ('far' | 'near')[];
  greenSeconds: number;
  signalled: boolean;
}

/** Every junction on the boulevard, in order. */
function junctionPlan(): readonly AuthoredJunction[] {
  const junctions: AuthoredJunction[] = [];
  let fromM = 0;

  for (const stretch of JUNCTION_STRETCHES) {
    const untilM = Math.min(stretch.untilM, WIDTH_M);
    for (let xM = fromM + stretch.spacingM; xM < untilM; xM += stretch.spacingM) {
      /*
       * A stream per junction, seeded from its own position. Same reasoning as the
       * prop lattice: the shape of the junction at 33,280 m must not depend on how many
       * junctions were laid out before it, so that inserting one early in the boulevard
       * does not reshuffle every junction after it.
       */
      const rng = createRng(`carstasy.hollywood.junction.${Math.round(xM)}`);
      /*
       * Four-way, or a T off one side. Weighted toward the T because most cross streets
       * in a real grid only run one way from a boulevard — the hills are on one side of
       * Hollywood and the flats on the other, so a street that continues in both
       * directions is the exception rather than the rule.
       */
      const roll = rng.nextFloat();
      const arms: readonly ('far' | 'near')[] =
        roll < 0.4 ? ['far', 'near'] : roll < 0.72 ? ['far'] : ['near'];

      junctions.push({
        xM,
        arms,
        greenSeconds: stretch.greenSeconds,
        signalled: rng.chance(stretch.signalled),
      });
    }
    fromM = untilM;
  }

  return junctions;
}

const JUNCTIONS: readonly AuthoredJunction[] = junctionPlan();

/** A junction's two crossings: one just outside each side of its mouth. */
function crossingsOf(junction: AuthoredJunction, index: number): readonly { id: string; xM: number }[] {
  const half = DEFAULT_INTERSECTION_MOUTH_M / 2;
  return [
    { id: `path_hollywood_crossing_${index + 1}a`, xM: junction.xM - half - CROSSING_OFFSET_M },
    { id: `path_hollywood_crossing_${index + 1}b`, xM: junction.xM + half + CROSSING_OFFSET_M },
  ];
}

/**
 * How far outside the mouth a crossing's centre sits, metres.
 *
 * Between the mouth and the stop line, which is where a crossing goes: traffic waits
 * behind the zebra, and the zebra is clear of the turning path out of the side street.
 * `STOP_LINE_SETBACK_M` is 4 m and the crossing is 3 m wide, so at 2 m out it sits in
 * the gap with half a metre either side.
 */
const CROSSING_OFFSET_M = 2;
const CROSSING_WIDTH_M = 3;

/** Every crossing on the boulevard, flattened, in road order. */
const ALL_CROSSINGS: readonly { id: string; xM: number }[] = JUNCTIONS.flatMap(crossingsOf);

/** The prototype corridor, now the `hollywood` area. */
export function hollywoodArea(): AreaDefinition {
  const laneIds = [
    'road_hollywood_main_0',
    'road_hollywood_main_1',
    'road_hollywood_main_2',
    'road_hollywood_main_3',
  ];

  return {
    schemaVersion: 1,
    area: AREA,
    /*
     * The layer structure from SRS §30A.3, extended for the environment pass.
     *
     * The gameplay layer at exactly 1.0 is the anchor every other factor is defined
     * against; `buildings_main` carries placed objects rather than tiled artwork, which
     * is why it declares no asset. Depth must ascend with factor (the schema validates
     * it), so inserting a layer means renumbering the ones in front of it.
     *
     * Two are new. `clouds` is the first thing in the renderer that moves on its own —
     * a tile sprite whose texture drifts three pixels a second, independent of the
     * camera, so the sky is alive while the car is parked. `skyline_canyon` is a third
     * hillside distance between the sign's ridge and the boulevard's roofs; the
     * background had one hill layer and read as a painted flat.
     *
     * Every background panel bottoms out on the facade line (`FACADE_SCREEN_Y`), so the
     * city stands behind the street rather than through it: each `yOffsetPx` is that
     * row minus the panel's own height. The heights are the forged canvases'
     * (`HOLLYWOOD_PARALLAX` in `tools/asset-forge/src/environment/hollywood-parallax.ts`)
     * and are written out here because the builder does not depend on the forge — if a
     * panel's height changes there, these four numbers change with it or the skyline
     * floats above the pavement.
     *
     * The factors are chosen so no two layers' repeat periods are multiples of one
     * another: 1,024 px at 0.04, 1,536 at 0.1, 1,280 at 0.18 and 2,048 at 0.3 come
     * round after 1,600 m, 960 m, 444 m and 427 m of driving respectively. Layers whose
     * periods are close but unequal only realign after their least common multiple, so
     * the composite background effectively never repeats.
     */
    parallaxLayers: [
      {
        id: 'sky',
        depth: 0,
        factor: 0,
        /*
         * The row the sky gradient's brightest step lands on — the crest of the hills,
         * a little under a quarter of the way down the frame. Emphatically not the
         * ground row: the sky ends where the most distant silhouette begins, and
         * running the ramp all the way to the facade line buries five of its six steps
         * behind the hillside (see `gradientHorizonPx` in `region-schema`'s parallax
         * module). There is no `assetId` — the sky is built at runtime from
         * `palette.json`'s own sky ramps, because a baked sky would be a dawn copy, a
         * noon copy and a dusk copy of one asset.
         */
        gradientHorizonPx: 60,
      },
      {
        id: 'clouds',
        depth: 1,
        factor: 0.04,
        assetId: 'env_hollywood_cloud_01',
        tile: true,
        yOffsetPx: 4,
        // Negative: the bank slides left, the way wind reads in a side view. The
        // renderer snaps the accumulated offset to whole pixels, so this steps rather
        // than smears (CLAUDE.md invariant 8).
        driftPxPerSecond: -3,
      },
      {
        id: 'skyline_far',
        depth: 2,
        factor: 0.1,
        assetId: 'env_hollywood_skyline_far_01',
        // The sign, floodlit, and the warning lamp on the mast above it.
        emissiveAssetId: 'env_hollywood_skyline_far_glow_01',
        tile: true,
        yOffsetPx: FACADE_SCREEN_Y - 128,
      },
      {
        id: 'skyline_canyon',
        depth: 3,
        factor: 0.18,
        assetId: 'env_hollywood_skyline_canyon_01',
        // Windows in the hillside houses, scattered up a dark canyon.
        emissiveAssetId: 'env_hollywood_skyline_canyon_glow_01',
        tile: true,
        yOffsetPx: FACADE_SCREEN_Y - 96,
      },
      {
        id: 'buildings_mid',
        depth: 4,
        factor: 0.3,
        assetId: 'env_hollywood_skyline_mid_01',
        // Lit windows along the boulevard, and the lamps on its rooftop signage.
        emissiveAssetId: 'env_hollywood_skyline_mid_glow_01',
        tile: true,
        yOffsetPx: FACADE_SCREEN_Y - 88,
      },
      { id: 'buildings_main', depth: 5, factor: 0.7 },
      { id: 'gameplay', depth: 6, factor: 1 },
      { id: 'foreground', depth: 7, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_hollywood_main',
        name: 'Sunset Boulevard',
        kind: 'boulevard',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 55,
        /*
         * Four lanes: the two far ones run left, the two near ones run right. Lane
         * changes within a carriageway are free; crossing the centre line into
         * oncoming traffic asks for a handling rating, because threading it is a real
         * decision rather than a drift.
         */
        lanes: [
          {
            id: laneIds[0] as string,
            index: 0,
            direction: -1,
            links: [{ to: laneIds[1] as string, kind: 'adjacent' }],
          },
          {
            id: laneIds[1] as string,
            index: 1,
            direction: -1,
            links: [
              { to: laneIds[0] as string, kind: 'adjacent' },
              { to: laneIds[2] as string, kind: 'adjacent', minHandling: 35 },
            ],
          },
          {
            id: laneIds[2] as string,
            index: 2,
            direction: 1,
            links: [
              { to: laneIds[1] as string, kind: 'adjacent', minHandling: 35 },
              { to: laneIds[3] as string, kind: 'adjacent' },
            ],
          },
          {
            id: laneIds[3] as string,
            index: 3,
            direction: 1,
            links: [{ to: laneIds[2] as string, kind: 'adjacent' }],
          },
        ],
      },
    ],

    /*
     * A node per junction, at the centre of the carriageway. Turning out of a cross
     * street is a lane link through this node rather than proximity to it (SRS §9.3) —
     * nothing traverses it yet, and P10-T7's traffic will.
     */
    nodes: JUNCTIONS.map((junction, index) => ({
      id: `node_hollywood_junction_${index + 1}`,
      xM: junction.xM,
      yM: (FAR_ROAD_EDGE_Y + NEAR_ROAD_EDGE_Y) / 2,
      laneIds,
    })),

    intersections: JUNCTIONS.map((junction, index): Intersection => {
      const crossings = crossingsOf(junction, index);
      const signal = junction.signalled
        ? {
            id: `signal_hollywood_${index + 1}`,
            assetId: 'env_hollywood_traffic_signal_01',
            phases: [
              { aspect: 'green' as const, seconds: junction.greenSeconds },
              { aspect: 'amber' as const, seconds: SIGNAL_AMBER_SECONDS },
              {
                aspect: 'red' as const,
                seconds: SIGNAL_CYCLE_SECONDS - junction.greenSeconds - SIGNAL_AMBER_SECONDS,
              },
            ],
            // The green wave: how long it takes to drive here at the tuned speed.
            offsetSeconds:
              SIGNAL_CYCLE_SECONDS -
              ((junction.xM / GREEN_WAVE_MPS) % SIGNAL_CYCLE_SECONDS),
          }
        : undefined;

      return {
        id: `junction_hollywood_${index + 1}`,
        roadId: 'road_hollywood_main',
        xM: junction.xM,
        widthM: DEFAULT_INTERSECTION_MOUTH_M,
        arms: junction.arms,
        nodeId: `node_hollywood_junction_${index + 1}`,
        ...(signal === undefined ? {} : { signal }),
        crossingPathIds: crossings.map((crossing) => crossing.id),
      };
    }),

    pedestrianPaths: [
      {
        id: 'path_hollywood_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: FAR_WALK_Y,
        widthM: FAR_WALK_WIDTH_M,
        servesBuildingIds: FRONTAGES.filter((f) => f.interiorId !== undefined).map((f) => f.id),
        /*
         * No `connectsToPathIds` here, and that is not an omission. Every crossing
         * below names both pavements, and `connectedPaths` resolves the relation in
         * *both* directions — so listing all three hundred and sixty crossings on each
         * sidewalk as well stated the same fact twice, in the place where it had to be
         * kept in sync by hand, and cost thirty kilobytes of the baked package for it.
         */
      },
      {
        id: 'path_hollywood_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: NEAR_WALK_Y,
        widthM: NEAR_WALK_WIDTH_M,
      },
      ...ALL_CROSSINGS.map((crossing) => ({
        id: crossing.id,
        kind: 'crossing' as const,
        startM: crossing.xM - CROSSING_WIDTH_M / 2,
        endM: crossing.xM + CROSSING_WIDTH_M / 2,
        // Deep enough to reach both pavements, or an avatar would jump the gap.
        centreY: (FACADE_Y + NEAR_WALK_NEAR_EDGE_Y) / 2,
        widthM: NEAR_WALK_NEAR_EDGE_Y - FACADE_Y,
        crossesLaneIds: laneIds,
        connectsToPathIds: ['path_hollywood_far', 'path_hollywood_near'],
      })),
    ],

    buildings: FRONTAGES.map(buildingFrom),

    spawnPoints: [
      { id: 'spawn_hollywood_default', kind: 'player_default', xM: 96, yM: FAR_WALK_Y, facing: 1 },
      { id: 'spawn_hollywood_arrival', kind: 'travel_arrival', xM: 100, yM: FAR_WALK_Y, facing: 1 },
      {
        id: 'spawn_hollywood_park_01',
        kind: 'vehicle_parking',
        xM: 112,
        laneId: laneIds[3] as string,
        facing: 1,
      },
      /*
       * Somewhere to find a car along the first few kilometres. Deliberately only a
       * handful and deliberately near the start: every parking spawn becomes a live
       * vehicle simulation at scene create and is stepped every tick whether or not it
       * is on screen, so this list is a running cost rather than scenery. Populating
       * 64 km with parked cars needs the spawner to be streamed like everything else,
       * which belongs with the traffic work in P10-T7.
       */
      ...[480, 1120, 2240, 3600, 5200, 7400].map((xM, index) => ({
        id: `spawn_hollywood_park_${String(index + 2).padStart(2, '0')}`,
        kind: 'vehicle_parking' as const,
        xM,
        laneId: laneIds[3] as string,
        facing: 1 as const,
      })),
      {
        id: 'spawn_hollywood_garage_exit',
        kind: 'interior_exit',
        xM: 86,
        yM: FAR_WALK_Y,
        facing: 1,
        fromInteriorId: 'interior_hollywood_garage_001',
      },
      {
        id: 'spawn_hollywood_store_exit',
        kind: 'interior_exit',
        xM: 149,
        yM: FAR_WALK_Y,
        facing: 1,
        fromInteriorId: 'interior_hollywood_store_001',
      },
      {
        id: 'spawn_hollywood_chinese_theatre_exit',
        kind: 'interior_exit',
        xM: 215,
        yM: FAR_WALK_Y,
        facing: 1,
        fromInteriorId: 'interior_hollywood_chinese_theatre_001',
      },
    ],

    /*
     * Zones are authored, always — each one carries meaning a generator may not invent
     * (invariant 15). Placed to land inside the district whose character they belong to
     * (`losangeles_boulevard` in `packages/game-data/src/generation-profiles.ts`): the
     * plaza and the theatre district, the underpass reverb and the industrial stretch
     * under the freeway, the unmade ground and the canyon.
     */
    zones: [
      {
        // A pedestrianised plaza outside the theatres. Vehicles are barred by data,
        // not by a wall.
        id: 'zone_hollywood_plaza',
        kind: 'no_vehicles',
        startM: 264,
        endM: 300,
        topY: FACADE_Y,
        bottomY: FAR_WALK_Y + 1,
      },
      {
        // Under the 101, in the `underpass_industrial` district.
        id: 'zone_hollywood_underpass',
        kind: 'acoustic',
        startM: 23040,
        endM: 24320,
        acousticZone: 'underpass',
        reverbMix: 0.45,
      },
      {
        // A second, longer tunnel where the boulevard cuts into the hillside.
        id: 'zone_hollywood_canyon_tunnel',
        kind: 'acoustic',
        startM: 47100,
        endM: 47900,
        acousticZone: 'tunnel',
        reverbMix: 0.6,
      },
      {
        id: 'zone_hollywood_lot',
        kind: 'surface',
        startM: 900,
        endM: 940,
        surface: 'dirt',
        topY: FAR_WALK_Y - 2,
        bottomY: FAR_WALK_Y + 1,
      },
      {
        // Unmade shoulder up the canyon: the surface change is what the grip model
        // reads, so it is data and not the dirt paving the district happens to draw.
        id: 'zone_hollywood_canyon_shoulder',
        kind: 'surface',
        startM: 43000,
        endM: 44600,
        surface: 'dirt',
        topY: FAR_WALK_Y - 2,
        bottomY: FAR_WALK_Y + 1,
      },
    ],

    // No authored props — the whole point of generation (P2A-T9) is that Hollywood's
    // streetlights and palms are filled in at bake time from `AREA.generation`, not
    // hand-placed here. An author who likes a generated one pins it by copying its
    // literal values into this array.
    props: [],
  };
}

/** The rooms the corridor's doors open onto. */
export function hollywoodInteriors(): readonly InteriorDefinition[] {
  return [
    {
      schemaVersion: 1,
      id: 'interior_hollywood_garage_001',
      areaId: 'hollywood',
      buildingId: 'building_hollywood_garage_001',
      displayName: 'Meridian Garage',
      startM: 0,
      endM: 22,
      floorY: 0,
      depthM: 5,
      heightM: 6,
      assetId: 'building_brick_ground_01',
      acousticZone: 'garage',
      // Dim: a garage is lit by strip lights, not by the sky outside.
      ambientScale: 0.55,
      doors: [
        {
          id: 'door_garage_street',
          xM: 3,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_hollywood_garage_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_garage_storage', service: 'garage_storage', xM: 9, standY: 0, promptRadiusM: 2 },
        { id: 'fixture_garage_bench', service: 'garage_upgrade', xM: 16, standY: 0, promptRadiusM: 2 },
      ],
    },
    {
      schemaVersion: 1,
      id: 'interior_hollywood_store_001',
      areaId: 'hollywood',
      buildingId: 'building_hollywood_store_001',
      displayName: 'Boulevard Store',
      startM: 0,
      endM: 16,
      floorY: 0,
      depthM: 4,
      heightM: 5,
      assetId: 'building_brick_ground_01',
      acousticZone: 'interior',
      ambientScale: 0.75,
      doors: [
        {
          id: 'door_store_street',
          xM: 2,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_hollywood_store_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_store_counter', service: 'shop_counter', xM: 11, standY: 0, promptRadiusM: 2 },
      ],
    },
    {
      schemaVersion: 1,
      id: 'interior_hollywood_chinese_theatre_001',
      areaId: 'hollywood',
      buildingId: 'building_hollywood_chinese_theatre_001',
      displayName: 'Chinese Theatre Forecourt',
      startM: 0,
      endM: 20,
      floorY: 0,
      depthM: 6,
      heightM: 6,
      assetId: 'building_chinese_theatre_ground_01',
      acousticZone: 'interior',
      ambientScale: 0.75,
      doors: [
        {
          id: 'door_chinese_theatre_street',
          xM: 3,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_hollywood_chinese_theatre_exit',
        },
      ],
      fixtures: [
        {
          id: 'fixture_chinese_theatre_counter',
          service: 'shop_counter',
          xM: 14,
          standY: 0,
          promptRadiusM: 2,
        },
      ],
    },
  ];
}

/** Lane spacing this area was laid out against, for the tests to check. */
export const HOLLYWOOD_LAYOUT = Object.freeze({
  widthM: WIDTH_M,
  laneCount: 4,
  laneSpacingM: LANE_SPACING_M,
  farWalkY: FAR_WALK_Y,
  nearWalkY: NEAR_WALK_Y,
  crossings: ALL_CROSSINGS.map((crossing) => crossing.xM),
  junctions: JUNCTIONS,
  frontageCount: FRONTAGES.length,
  /** The facade row the background panels' offsets are derived from. */
  facadeScreenY: FACADE_SCREEN_Y,
});
