/**
 * The Los Angeles prototype corridor — region *source* data.
 *
 * A kilometre of boulevard with pavements, crossings, a terrace of buildings, a garage
 * and a shop you can walk into, somewhere to park and somewhere to arrive. Enough to
 * walk down a street, go inside, get in a car and drive away, which is the Phase 2 exit
 * criterion; **not** the real Los Angeles, which P7 imports from OSM and lays out
 * properly. This is here so the pipeline has something true to bake and the engine has
 * a street to prove itself on.
 *
 * Source lives in the builder rather than in `@carstasy/game-data` for a concrete
 * reason: `region-schema` depends on `game-data` for the canonical constants, so a
 * region living in `game-data` would close a dependency cycle. It also belongs here in
 * spirit — the client and server load a *baked* region, never this file.
 *
 * Coordinates: x runs along the street in metres. y is depth, down-positive toward the
 * camera, so the far pavement is negative and the near side positive. Buildings stand on
 * the far side only, because a building in front of the road would hide the game. The
 * near pavement's far edge is also where the bottom vehicle HUD starts on screen (see
 * `world-scene.ts`'s `hudFloorScreenY`) — the two are meant to meet exactly, not overlap
 * and not leave a gap, so moving this pavement moves the HUD with it.
 */

import { LANE_SPACING_M, NATIVE_HEIGHT, PIXELS_PER_METER } from '@carstasy/game-data';
import type { LightingProfileEntry, Region, TimeState } from '@carstasy/shared-types';
import { TIME_STATES } from '@carstasy/shared-types';
import type { InteriorDefinition, RegionDefinition } from '@carstasy/region-schema';

/** How long the corridor runs, metres. Ten streaming chunks. */
const WIDTH_M = 1280;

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

/**
 * Lighting through the day, tuned to the sunset reference.
 *
 * Applied at runtime over neutral assets, never baked into them (invariant 7). The
 * warm end of the day is where Los Angeles is most itself, so dusk gets the strongest
 * colour and the shortest transition either side of it.
 */
const LIGHTING: Readonly<Record<TimeState, LightingProfileEntry>> = {
  dawn: {
    ambientColour: '#7a6a8a',
    ambientIntensity: 0.45,
    worldLightColour: '#d1704f',
    worldLightIntensity: 0.35,
    artificialLightsOn: true,
  },
  morning: {
    ambientColour: '#b8c4d6',
    ambientIntensity: 0.8,
    worldLightColour: '#ffe9c4',
    worldLightIntensity: 0.85,
    artificialLightsOn: false,
  },
  noon: {
    ambientColour: '#d6e2f0',
    ambientIntensity: 1,
    worldLightColour: '#fff6e2',
    worldLightIntensity: 1,
    artificialLightsOn: false,
  },
  afternoon: {
    ambientColour: '#ddd6c8',
    ambientIntensity: 0.92,
    worldLightColour: '#ffeec6',
    worldLightIntensity: 0.9,
    artificialLightsOn: false,
  },
  sunset: {
    ambientColour: '#c4906a',
    ambientIntensity: 0.7,
    worldLightColour: '#ec9a58',
    worldLightIntensity: 0.75,
    artificialLightsOn: true,
  },
  evening: {
    ambientColour: '#7a3a55',
    ambientIntensity: 0.4,
    worldLightColour: '#a85055',
    worldLightIntensity: 0.3,
    artificialLightsOn: true,
  },
  night: {
    ambientColour: '#2c3a52',
    ambientIntensity: 0.22,
    worldLightColour: '#4a5a7a',
    worldLightIntensity: 0.12,
    artificialLightsOn: true,
  },
  midnight: {
    ambientColour: '#1e2838',
    ambientIntensity: 0.16,
    worldLightColour: '#38455e',
    worldLightIntensity: 0.08,
    artificialLightsOn: true,
  },
};

const REGION: Region = {
  id: 'losangeles',
  name: 'Los Angeles',
  country: 'US',
  timezone: 'America/Los_Angeles',
  latitude: 34.0522,
  longitude: -118.2437,
  widthM: WIDTH_M,
  defaultSpawnM: 96,
  audioProfile: {
    ambienceByTimeState: Object.fromEntries(
      TIME_STATES.map((state) => [state, `sfx_env_losangeles_ambience_${state}`]),
    ) as Readonly<Record<TimeState, string>>,
    musicTrackIds: [],
    defaultAcousticZone: 'open_street',
  },
  lightingProfile: LIGHTING,
  weatherConfig: {
    latitude: 34.0522,
    longitude: -118.2437,
    // A quarter of an hour: weather does not change faster than that and a shorter
    // poll would just be load on the provider.
    pollIntervalSeconds: 900,
    transitionSeconds: 45,
  },
};

/** Terrace along the far pavement: style, x, width, height and what it is. */
interface Frontage {
  id: string;
  style: 'stucco' | 'brick' | 'office';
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
  { id: 'building_losangeles_shop_001', style: 'stucco', xM: 40, widthM: 16, heightM: 7 },
  {
    id: 'building_losangeles_garage_001',
    style: 'brick',
    xM: 74,
    widthM: 24,
    heightM: 8,
    service: 'garage',
    interiorId: 'interior_losangeles_garage_001',
  },
  { id: 'building_losangeles_block_001', style: 'stucco', xM: 108, widthM: 20, heightM: 10 },
  {
    id: 'building_losangeles_store_001',
    style: 'brick',
    xM: 140,
    widthM: 18,
    heightM: 9,
    interiorId: 'interior_losangeles_store_001',
  },
  { id: 'building_losangeles_tower_001', style: 'office', xM: 190, widthM: 32, heightM: 26 },
  { id: 'building_losangeles_block_002', style: 'stucco', xM: 240, widthM: 24, heightM: 7 },
  { id: 'building_losangeles_block_003', style: 'brick', xM: 300, widthM: 28, heightM: 13 },
  { id: 'building_losangeles_tower_002', style: 'office', xM: 360, widthM: 36, heightM: 32 },
  { id: 'building_losangeles_block_004', style: 'stucco', xM: 430, widthM: 22, heightM: 7 },
  { id: 'building_losangeles_block_005', style: 'brick', xM: 470, widthM: 26, heightM: 10 },
  { id: 'building_losangeles_tower_003', style: 'office', xM: 540, widthM: 30, heightM: 29 },
  { id: 'building_losangeles_block_006', style: 'stucco', xM: 620, widthM: 24, heightM: 7 },
  { id: 'building_losangeles_block_007', style: 'brick', xM: 700, widthM: 30, heightM: 16 },
  { id: 'building_losangeles_block_008', style: 'stucco', xM: 790, widthM: 26, heightM: 7 },
  { id: 'building_losangeles_tower_004', style: 'office', xM: 860, widthM: 34, heightM: 23 },
  { id: 'building_losangeles_block_009', style: 'stucco', xM: 940, widthM: 28, heightM: 10 },
];

function buildingFrom(frontage: Frontage): RegionDefinition['buildings'][number] {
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

/** Where the two zebra crossings are, metres. */
const CROSSINGS: readonly number[] = [128, 512];

/** The prototype corridor. */
export function losAngelesRegion(): RegionDefinition {
  const laneIds = ['road_losangeles_main_0', 'road_losangeles_main_1', 'road_losangeles_main_2', 'road_losangeles_main_3'];

  return {
    schemaVersion: 1,
    region: REGION,
    /*
     * The six-layer structure from the design specification. The gameplay layer at exactly 1.0 is the
     * anchor every other factor is defined against; `buildings_mid` and `buildings_main`
     * carry placed objects rather than tiled artwork, which is why they declare no asset.
     */
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      /*
       * Both distance panels bottom out on the facade line (`FACADE_SCREEN_Y`), so the
       * city stands behind the street rather than through it. The offsets are the panel
       * heights (160 and 96, from the forged asset canvases) subtracted from that row.
       */
      {
        id: 'skyline_far',
        depth: 1,
        factor: 0.1,
        assetId: 'env_losangeles_skyline_far_01',
        tile: true,
        yOffsetPx: FACADE_SCREEN_Y - 160,
      },
      {
        id: 'buildings_mid',
        depth: 2,
        factor: 0.3,
        assetId: 'env_losangeles_skyline_mid_01',
        tile: true,
        yOffsetPx: FACADE_SCREEN_Y - 96,
      },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_losangeles_main',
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

    nodes: [],

    pedestrianPaths: [
      {
        id: 'path_losangeles_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: FAR_WALK_Y,
        widthM: FAR_WALK_WIDTH_M,
        servesBuildingIds: FRONTAGES.filter((f) => f.interiorId !== undefined).map((f) => f.id),
        connectsToPathIds: CROSSINGS.map((_, index) => `path_losangeles_crossing_${index + 1}`),
      },
      {
        id: 'path_losangeles_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: NEAR_WALK_Y,
        widthM: NEAR_WALK_WIDTH_M,
        connectsToPathIds: CROSSINGS.map((_, index) => `path_losangeles_crossing_${index + 1}`),
      },
      ...CROSSINGS.map((xM, index) => ({
        id: `path_losangeles_crossing_${index + 1}`,
        kind: 'crossing' as const,
        startM: xM - 2,
        endM: xM + 2,
        // Deep enough to reach both pavements, or an avatar would jump the gap.
        centreY: (FACADE_Y + NEAR_WALK_NEAR_EDGE_Y) / 2,
        widthM: NEAR_WALK_NEAR_EDGE_Y - FACADE_Y,
        crossesLaneIds: laneIds,
        connectsToPathIds: ['path_losangeles_far', 'path_losangeles_near'],
      })),
    ],

    buildings: FRONTAGES.map(buildingFrom),

    spawnPoints: [
      { id: 'spawn_losangeles_default', kind: 'player_default', xM: 96, yM: FAR_WALK_Y, facing: 1 },
      { id: 'spawn_losangeles_arrival', kind: 'travel_arrival', xM: 100, yM: FAR_WALK_Y, facing: 1 },
      {
        id: 'spawn_losangeles_park_01',
        kind: 'vehicle_parking',
        xM: 112,
        laneId: laneIds[3] as string,
        facing: 1,
      },
      {
        id: 'spawn_losangeles_park_02',
        kind: 'vehicle_parking',
        xM: 480,
        laneId: laneIds[3] as string,
        facing: 1,
      },
      {
        id: 'spawn_losangeles_garage_exit',
        kind: 'interior_exit',
        xM: 86,
        yM: FAR_WALK_Y,
        facing: 1,
        fromInteriorId: 'interior_losangeles_garage_001',
      },
      {
        id: 'spawn_losangeles_store_exit',
        kind: 'interior_exit',
        xM: 149,
        yM: FAR_WALK_Y,
        facing: 1,
        fromInteriorId: 'interior_losangeles_store_001',
      },
    ],

    zones: [
      {
        id: 'zone_losangeles_underpass',
        kind: 'acoustic',
        startM: 640,
        endM: 700,
        acousticZone: 'underpass',
        reverbMix: 0.45,
      },
      {
        // A pedestrianised plaza. Vehicles are barred by data, not by a wall.
        id: 'zone_losangeles_plaza',
        kind: 'no_vehicles',
        startM: 264,
        endM: 300,
        topY: FACADE_Y,
        bottomY: FAR_WALK_Y + 1,
      },
      {
        id: 'zone_losangeles_lot',
        kind: 'surface',
        startM: 900,
        endM: 940,
        surface: 'dirt',
        topY: FAR_WALK_Y - 2,
        bottomY: FAR_WALK_Y + 1,
      },
    ],
  };
}

/** The two rooms the corridor's doors open onto. */
export function losAngelesInteriors(): readonly InteriorDefinition[] {
  return [
    {
      schemaVersion: 1,
      id: 'interior_losangeles_garage_001',
      regionId: 'losangeles',
      buildingId: 'building_losangeles_garage_001',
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
          exitsToSpawnPointId: 'spawn_losangeles_garage_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_garage_storage', service: 'garage_storage', xM: 9, standY: 0, promptRadiusM: 2 },
        { id: 'fixture_garage_bench', service: 'garage_upgrade', xM: 16, standY: 0, promptRadiusM: 2 },
      ],
    },
    {
      schemaVersion: 1,
      id: 'interior_losangeles_store_001',
      regionId: 'losangeles',
      buildingId: 'building_losangeles_store_001',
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
          exitsToSpawnPointId: 'spawn_losangeles_store_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_store_counter', service: 'shop_counter', xM: 11, standY: 0, promptRadiusM: 2 },
      ],
    },
  ];
}

/** Lane spacing this corridor was laid out against, for the tests to check. */
export const LOSANGELES_LAYOUT = Object.freeze({
  widthM: WIDTH_M,
  laneCount: 4,
  laneSpacingM: LANE_SPACING_M,
  farWalkY: FAR_WALK_Y,
  nearWalkY: NEAR_WALK_Y,
  crossings: CROSSINGS,
  frontageCount: FRONTAGES.length,
});
