/**
 * `venice` — Pacific Avenue and Ocean Front Walk.
 *
 * The one area in the ring that faces the sea. The camera looks west, so the far side
 * of the street is the beach, and the background is the Pacific rather than a skyline:
 * Santa Monica, to the north, is to the right, and the I-10 end is to the left.
 *
 * 1,536 m, twelve chunks, laid out in the real order of Ocean Front Walk from south to
 * north, compressed: the Muscle Beach block and the outdoor gym, the courts, the Art
 * Walls, the skatepark, the Windward corner with the VENICE sign hung across the street,
 * the vendors' stretch of the boardwalk, and the houses and café up at Rose Avenue.
 *
 * The far side alternates between open beach and built blocks. Every landmark is a
 * whole sprite (`isSpriteBuildingAsset`) authored here; the generation profile builds
 * nothing on the beach stretches (open frontage) and only fills the Rose Avenue end, so
 * between the landmarks the sea, the surf and the palms on the sand show through.
 */

import {
  DEFAULT_CROSSING_WIDTH_M,
  DEFAULT_INTERSECTION_MOUTH_M,
  LANE_SPACING_M,
} from '@carstasy/game-data';
import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, Building, InteriorDefinition, Intersection } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

const WIDTH_M = 1536;
const LANES_PER_SIDE = 2;
const MIN_HANDLING_TO_CROSS = 30;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

/*
 * The parallax panels' sizes, mirrored from `tools/asset-forge/src/environment/
 * venice-parallax.ts` (`VENICE_*`). The builder does not depend on the forge, so if a
 * panel's height changes there it changes here too, or the beach floats off the boardwalk.
 */
const HORIZON_HEIGHT_PX = 344;
const HORIZON_ROW_PX = 112;
const SURF_HEIGHT_PX = 160;
const BEACH_HEIGHT_PX = 400;

const AREA: Area = {
  id: 'venice',
  regionId: 'losangeles',
  displayName: 'Venice',
  widthM: WIDTH_M,
  defaultSpawnM: 770,
  interiorIds: ['interior_venice_stall_001'],
  links: [
    { toAreaId: 'i10', kind: 'freeway', atM: 0, arrivalM: 236 },
    { toAreaId: 'santa_monica', kind: 'promenade', atM: WIDTH_M, arrivalM: 20 },
  ],
  // The marine layer: Venice is the foggiest stretch of the ring.
  weatherModifiers: { fogBias: 0.1, windShelter: 0 },
  generation: { seed: 20260305, profile: 'losangeles_venice' },
};

// ---------------------------------------------------------------------------
// Landmarks
// ---------------------------------------------------------------------------

interface Landmark {
  readonly id: string;
  readonly asset: string;
  readonly xM: number;
  /** The sprite's width, which is its footprint. */
  readonly widthM: number;
  readonly heightM: number;
  readonly glows: boolean;
}

/** Where Windward Avenue meets Pacific: the VENICE sign hangs across its mouth. */
const WINDWARD_M = 790;

/** Where Rose Avenue meets Pacific, at the north end, where the beach gives way to houses. */
const ROSE_M = 1362;

/**
 * Every frontage, south to north. Repeated artwork is kept at least three hundred metres
 * from its twin, so nothing is seen twice in one screenful of driving — except the
 * courts, which really are two identical courts side by side, and the vendors' stalls.
 */
const LANDMARKS: readonly Landmark[] = [
  // Muscle Beach.
  { id: 'building_venice_mural_sunset_001', asset: 'env_venice_mural_sunset_01', xM: 118, widthM: 16, heightM: 6.6, glows: true },
  { id: 'building_venice_musclebeach_block_001', asset: 'env_venice_musclebeach_block_01', xM: 136, widthM: 18, heightM: 7.4, glows: true },
  { id: 'building_venice_musclebeach_gym_001', asset: 'env_venice_musclebeach_gym_01', xM: 158, widthM: 48, heightM: 6.2, glows: true },
  // The courts, the Art Walls, the skatepark: the recreation centre on the sand.
  { id: 'building_venice_courts_001', asset: 'env_venice_courts_01', xM: 240, widthM: 36, heightM: 4.8, glows: false },
  { id: 'building_venice_courts_002', asset: 'env_venice_courts_01', xM: 282, widthM: 36, heightM: 4.8, glows: false },
  { id: 'building_venice_artwalls_001', asset: 'env_venice_artwalls_01', xM: 380, widthM: 44, heightM: 12, glows: true },
  { id: 'building_venice_artwalls_002', asset: 'env_venice_artwalls_b_01', xM: 446, widthM: 44, heightM: 12, glows: true },
  { id: 'building_venice_skatepark_001', asset: 'env_venice_skatepark_01', xM: 520, widthM: 60, heightM: 11.5, glows: true },
  // The block south of Windward.
  { id: 'building_venice_shops_001', asset: 'env_venice_shops_pastel_01', xM: 640, widthM: 18, heightM: 6.4, glows: true },
  { id: 'building_venice_mural_seascape_001', asset: 'env_venice_mural_seascape_01', xM: 658, widthM: 18, heightM: 7, glows: true },
  { id: 'building_venice_mural_grisaille_001', asset: 'env_venice_mural_grisaille_01', xM: 676, widthM: 20, heightM: 7.2, glows: true },
  // Windward: the arcades either side of the street, clear of its junction.
  { id: 'building_venice_colonnade_001', asset: 'env_venice_colonnade_01', xM: WINDWARD_M - 27, widthM: 22, heightM: 7.4, glows: true },
  { id: 'building_venice_hostel_001', asset: 'env_venice_hostel_01', xM: WINDWARD_M + 5, widthM: 22, heightM: 7.9, glows: true },
  { id: 'building_venice_colonnade_002', asset: 'env_venice_colonnade_b_01', xM: WINDWARD_M + 27, widthM: 20, heightM: 7.4, glows: true },
  { id: 'building_venice_shops_002', asset: 'env_venice_shops_pastel_b_01', xM: WINDWARD_M + 47, widthM: 18, heightM: 6.4, glows: true },
  // The vendors' boardwalk.
  { id: 'building_venice_stall_101', asset: 'env_venice_stall_01', xM: 902, widthM: 10, heightM: 4.4, glows: true },
  { id: 'building_venice_stall_102', asset: 'env_venice_stall_01', xM: 944, widthM: 10, heightM: 4.4, glows: true },
  { id: 'building_venice_mural_sunset_002', asset: 'env_venice_mural_sunset_01', xM: 1000, widthM: 16, heightM: 6.6, glows: true },
  { id: 'building_venice_shops_003', asset: 'env_venice_shops_pastel_01', xM: 1016, widthM: 18, heightM: 6.4, glows: true },
  { id: 'building_venice_mural_grisaille_002', asset: 'env_venice_mural_grisaille_01', xM: 1082, widthM: 20, heightM: 7.2, glows: true },
  { id: 'building_venice_colonnade_003', asset: 'env_venice_colonnade_b_01', xM: 1206, widthM: 20, heightM: 7.4, glows: true },
  { id: 'building_venice_mural_seascape_002', asset: 'env_venice_mural_seascape_01', xM: 1226, widthM: 18, heightM: 7, glows: true },
  // Rose Avenue.
  { id: 'building_venice_cafe_001', asset: 'env_venice_cafe_01', xM: ROSE_M - 21, widthM: 16, heightM: 6.8, glows: true },
  { id: 'building_venice_beachhouse_001', asset: 'env_venice_beachhouse_01', xM: ROSE_M + 6, widthM: 14, heightM: 8, glows: true },
  { id: 'building_venice_bungalow_001', asset: 'env_venice_bungalow_01', xM: ROSE_M + 22, widthM: 12, heightM: 7.4, glows: true },
];

/** The one door on the boardwalk: a vendor's stall with a counter inside. */
const STALL_X_M = 1150;
const STALL_WIDTH_M = 10;

function landmarkBuilding(landmark: Landmark): Building {
  return {
    id: landmark.id,
    kind: 'decorative',
    xM: landmark.xM,
    widthM: landmark.widthM,
    heightM: landmark.heightM,
    groundY: cross.facadeY,
    assetId: landmark.asset,
    parallaxLayerId: 'gameplay',
    ...(landmark.glows ? { glows: true } : {}),
  };
}

// ---------------------------------------------------------------------------
// Junctions
// ---------------------------------------------------------------------------

interface VeniceJunction {
  readonly name: string;
  readonly xM: number;
  readonly arms: readonly ('far' | 'near')[];
  /** Pacific's green, seconds, when the junction is signalled. */
  readonly greenSeconds?: number;
}

/**
 * Four cross streets. Venice Boulevard comes in from inland at the south end; 17th Avenue
 * is a quiet one between the gym and the courts; Windward runs down to the beach under
 * the sign; Rose Avenue crosses at the north end. Signal cycles run 60 s, like the rest
 * of the city's.
 */
const JUNCTIONS: readonly VeniceJunction[] = [
  { name: 'venice_blvd', xM: 60, arms: ['near'], greenSeconds: 30 },
  { name: '17th_ave', xM: 222, arms: ['near'] },
  { name: 'windward', xM: WINDWARD_M, arms: ['far'], greenSeconds: 28 },
  { name: 'rose', xM: ROSE_M, arms: ['far', 'near'], greenSeconds: 32 },
];

const SIGNAL_CYCLE_SECONDS = 60;
const SIGNAL_AMBER_SECONDS = 4;
/** A crossing sits between the mouth and the stop line, as on the boulevard. */
const CROSSING_OFFSET_M = 2;

function crossingsOf(junction: VeniceJunction): readonly { id: string; xM: number }[] {
  const half = DEFAULT_INTERSECTION_MOUTH_M / 2;
  return [
    { id: `path_venice_crossing_${junction.name}_a`, xM: junction.xM - half - CROSSING_OFFSET_M },
    { id: `path_venice_crossing_${junction.name}_b`, xM: junction.xM + half + CROSSING_OFFSET_M },
  ];
}

// ---------------------------------------------------------------------------
// The area
// ---------------------------------------------------------------------------

export function veniceArea(): AreaDefinition {
  const road = symmetricCarriageway('road_venice_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);
  const farRoadEdgeY = -LANE_SPACING_M / 2;
  const nearRoadEdgeY = LANE_SPACING_M * (LANES_PER_SIDE * 2 - 1) + LANE_SPACING_M / 2;
  const crossings = JUNCTIONS.flatMap(crossingsOf);

  const buildings: Building[] = LANDMARKS.map(landmarkBuilding);
  buildings.push({
    id: 'building_venice_stall_001',
    kind: 'special',
    xM: STALL_X_M,
    widthM: STALL_WIDTH_M,
    heightM: 4.4,
    groundY: cross.facadeY,
    assetId: 'env_venice_stall_01',
    glows: true,
    service: 'shop',
    parallaxLayerId: 'gameplay',
    entrance: {
      xM: STALL_X_M + STALL_WIDTH_M / 2,
      standY: cross.farWalkY,
      promptRadiusM: 2,
      interiorId: 'interior_venice_stall_001',
    },
  });
  /*
   * The sign last, and a hair nearer the camera than the arcades it is strung between,
   * so it always sorts in front of them: it hangs across the mouth of the street and five
   * metres over each corner building.
   */
  buildings.push({
    id: 'building_venice_windward_sign_001',
    kind: 'decorative',
    xM: WINDWARD_M - 10,
    widthM: 20,
    heightM: 7.4,
    groundY: cross.facadeY + 0.02,
    assetId: 'env_venice_sign_01',
    glows: true,
    parallaxLayerId: 'gameplay',
  });

  return {
    schemaVersion: 1,
    area: AREA,
    /*
     * Four planes of distance, all bottomed out on the facade line so the beach meets the
     * boardwalk: the drifting cloud bank, the horizon (sea, mountains, the two piers), the
     * surf, and the near beach with its palms and lifeguard towers. Factors rise front to
     * back, and the horizon's is small enough that the Ferris wheel slides into view over
     * the drive rather than scrolling past.
     */
    parallaxLayers: [
      {
        id: 'sky',
        depth: 0,
        factor: 0,
        // The sky ends at the sea's horizon, not at the street.
        gradientHorizonPx: cross.facadeScreenY - HORIZON_HEIGHT_PX + HORIZON_ROW_PX,
      },
      {
        id: 'clouds',
        depth: 1,
        factor: 0.003,
        assetId: 'env_hollywood_cloud_01',
        tile: true,
        yOffsetPx: 70,
        driftPxPerSecond: -3,
      },
      {
        id: 'horizon',
        depth: 2,
        factor: 0.008,
        assetId: 'env_venice_horizon_01',
        emissiveAssetId: 'env_venice_horizon_glow_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - HORIZON_HEIGHT_PX,
      },
      {
        id: 'surf',
        depth: 3,
        factor: 0.1,
        assetId: 'env_venice_surf_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - SURF_HEIGHT_PX,
      },
      {
        id: 'beach',
        depth: 4,
        factor: 0.3,
        assetId: 'env_venice_beach_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - BEACH_HEIGHT_PX,
      },
      { id: 'buildings_main', depth: 5, factor: 0.7 },
      { id: 'gameplay', depth: 6, factor: 1 },
      { id: 'foreground', depth: 7, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_venice_main',
        name: 'Pacific Avenue',
        kind: 'street',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 50,
        lanes: road.lanes,
      },
    ],

    nodes: JUNCTIONS.map((junction) => ({
      id: `node_venice_${junction.name}`,
      xM: junction.xM,
      yM: (farRoadEdgeY + nearRoadEdgeY) / 2,
      laneIds: road.laneIds,
    })),

    intersections: JUNCTIONS.map((junction): Intersection => {
      const signal =
        junction.greenSeconds === undefined
          ? undefined
          : {
              id: `signal_venice_${junction.name}`,
              assetId: 'env_hollywood_traffic_signal_01',
              phases: [
                { aspect: 'green' as const, seconds: junction.greenSeconds },
                { aspect: 'amber' as const, seconds: SIGNAL_AMBER_SECONDS },
                { aspect: 'red' as const, seconds: SIGNAL_CYCLE_SECONDS - junction.greenSeconds - SIGNAL_AMBER_SECONDS },
              ],
              offsetSeconds: Math.round(junction.xM / 13.4) % SIGNAL_CYCLE_SECONDS,
            };
      return {
        id: `junction_venice_${junction.name}`,
        roadId: 'road_venice_main',
        xM: junction.xM,
        widthM: DEFAULT_INTERSECTION_MOUTH_M,
        arms: junction.arms,
        nodeId: `node_venice_${junction.name}`,
        ...(signal === undefined ? {} : { signal }),
        crossingPathIds: crossingsOf(junction).map((crossing) => crossing.id),
      };
    }),

    pedestrianPaths: [
      {
        // Ocean Front Walk.
        id: 'path_venice_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.farWalkY,
        widthM: cross.farWalkWidthM,
        servesBuildingIds: ['building_venice_stall_001'],
      },
      {
        id: 'path_venice_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.nearWalkY,
        widthM: cross.nearWalkWidthM,
      },
      ...crossings.map((crossing) => ({
        id: crossing.id,
        kind: 'crossing' as const,
        startM: crossing.xM - DEFAULT_CROSSING_WIDTH_M / 2,
        endM: crossing.xM + DEFAULT_CROSSING_WIDTH_M / 2,
        centreY: (cross.facadeY + cross.nearWalkNearEdgeY) / 2,
        widthM: cross.nearWalkNearEdgeY - cross.facadeY,
        crossesLaneIds: road.laneIds,
        connectsToPathIds: ['path_venice_far', 'path_venice_near'],
      })),
    ],

    buildings,

    spawnPoints: [
      // On the walk in front of the Windward arcades, looking at the sign.
      { id: 'spawn_venice_default', kind: 'player_default', xM: 770, yM: cross.farWalkY, facing: 1 },
      { id: 'spawn_venice_arrival', kind: 'travel_arrival', xM: 776, yM: cross.farWalkY, facing: 1 },
      ...[300, 700, 1100].map((xM, index) => ({
        id: `spawn_venice_park_0${index + 1}`,
        kind: 'vehicle_parking' as const,
        xM,
        laneId: road.laneIds[road.laneIds.length - 1] as string,
        facing: 1 as const,
      })),
      {
        id: 'spawn_venice_stall_exit',
        kind: 'interior_exit',
        xM: STALL_X_M + STALL_WIDTH_M / 2,
        yM: cross.farWalkY,
        facing: 1,
        fromInteriorId: 'interior_venice_stall_001',
      },
    ],

    zones: [],
    props: [],
  };
}

export function veniceInteriors(): readonly InteriorDefinition[] {
  return [
    {
      schemaVersion: 1,
      id: 'interior_venice_stall_001',
      areaId: 'venice',
      buildingId: 'building_venice_stall_001',
      displayName: 'Boardwalk Stall',
      startM: 0,
      endM: 10,
      floorY: 0,
      depthM: 4,
      heightM: 4,
      assetId: 'building_stucco_ground_01',
      acousticZone: 'interior',
      ambientScale: 0.8,
      doors: [
        {
          id: 'door_venice_stall_street',
          xM: 2,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_venice_stall_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_venice_stall_counter', service: 'shop_counter', xM: 6, standY: 0, promptRadiusM: 2 },
      ],
    },
  ];
}
