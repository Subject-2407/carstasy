/**
 * `venice` — Ocean Front Walk (P2A-T13, `docs/regions/losangeles.md` §3.6).
 *
 * Bohemian, cluttered, colourful — the tonal opposite of Beverly Hills, and the
 * narrowest road in the ring: pedestrian-dominant, boardwalk adjacent. The highest
 * prop density of the six areas, which is exactly where the generator earns its keep.
 */

import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

const WIDTH_M = 512;
const LANES_PER_SIDE = 1;
const MIN_HANDLING_TO_CROSS = 15;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

const AREA: Area = {
  id: 'venice',
  regionId: 'losangeles',
  displayName: 'Venice',
  widthM: WIDTH_M,
  defaultSpawnM: 60,
  interiorIds: ['interior_venice_stall_001'],
  links: [
    { toAreaId: 'santa_monica', kind: 'promenade', atM: 0, arrivalM: 492 },
    { toAreaId: 'i10', kind: 'freeway', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0.05, windShelter: 0 },
  // Low-rise, saturated palette, dense murals and vendor stalls (§3.6).
  generation: { seed: 20260305, profile: 'losangeles_venice' },
};

export function veniceArea(): AreaDefinition {
  const road = symmetricCarriageway('road_venice_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);

  return {
    schemaVersion: 1,
    area: AREA,
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      {
        id: 'skyline_far',
        depth: 1,
        factor: 0.05,
        assetId: 'env_losangeles_horizon_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 160,
      },
      {
        id: 'buildings_mid',
        depth: 2,
        factor: 0.3,
        assetId: 'env_losangeles_mural_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 80,
      },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_venice_main',
        name: 'Windward Avenue',
        kind: 'street',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 25,
        lanes: road.lanes,
      },
    ],

    nodes: [],
    intersections: [],

    pedestrianPaths: [
      {
        id: 'path_venice_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.farWalkY,
        widthM: cross.farWalkWidthM,
        servesBuildingIds: ['building_venice_stall_001'],
        connectsToPathIds: ['path_venice_crossing_1'],
      },
      {
        id: 'path_venice_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.nearWalkY,
        widthM: cross.nearWalkWidthM,
        connectsToPathIds: ['path_venice_crossing_1'],
      },
      {
        id: 'path_venice_crossing_1',
        kind: 'crossing',
        startM: 254,
        endM: 258,
        centreY: (cross.facadeY + cross.nearWalkNearEdgeY) / 2,
        widthM: cross.nearWalkNearEdgeY - cross.facadeY,
        crossesLaneIds: road.laneIds,
        connectsToPathIds: ['path_venice_far', 'path_venice_near'],
      },
    ],

    buildings: [
      {
        // The "Venice" sign arch over Windward Ave [play] — the entrance to the area.
        id: 'building_venice_sign_001',
        kind: 'decorative',
        xM: 40,
        widthM: 10,
        heightM: 6,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'gameplay',
      },
      {
        // Muscle Beach outdoor gym [play] — a landmark to drive past.
        id: 'building_venice_musclebeach_001',
        kind: 'decorative',
        xM: 220,
        widthM: 20,
        heightM: 5,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'gameplay',
      },
      {
        // A vendor stall [enterable] — the one door on the boardwalk.
        id: 'building_venice_stall_001',
        kind: 'special',
        xM: 320,
        widthM: 10,
        heightM: 4,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        service: 'shop',
        parallaxLayerId: 'gameplay',
        entrance: {
          xM: 320 + 5,
          standY: cross.farWalkY,
          promptRadiusM: 2,
          interiorId: 'interior_venice_stall_001',
        },
      },
    ],

    spawnPoints: [
      { id: 'spawn_venice_default', kind: 'player_default', xM: 60, yM: cross.farWalkY, facing: 1 },
      { id: 'spawn_venice_arrival', kind: 'travel_arrival', xM: 66, yM: cross.farWalkY, facing: 1 },
      {
        id: 'spawn_venice_park_01',
        kind: 'vehicle_parking',
        xM: 150,
        laneId: road.laneIds[road.laneIds.length - 1] as string,
        facing: 1,
      },
      {
        id: 'spawn_venice_stall_exit',
        kind: 'interior_exit',
        xM: 320 + 5,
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
