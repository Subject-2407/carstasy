/**
 * `beverly_hills` — Rodeo Drive (P2A-T13, `docs/regions/losangeles.md` §3.4).
 *
 * Immaculate and restrained: no litter, no overhead wires, nothing out of place. The
 * generator's gap ranges are wider here than anywhere else in the ring — the emptiness
 * is the point, not a gap to be filled in.
 */

import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

const WIDTH_M = 768;
const LANES_PER_SIDE = 2;
const MIN_HANDLING_TO_CROSS = 20;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

const AREA: Area = {
  id: 'beverly_hills',
  regionId: 'losangeles',
  displayName: 'Beverly Hills',
  widthM: WIDTH_M,
  defaultSpawnM: 60,
  interiorIds: ['interior_beverly_hills_boutique_001'],
  links: [
    { toAreaId: 'sunset_strip', kind: 'boulevard', atM: 0, arrivalM: 620 },
    { toAreaId: 'santa_monica', kind: 'boulevard', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0, windShelter: 0 },
  // Low-rise, wide frontages, large gaps: hedges and rowed palms (§3.4).
  generation: { seed: 20260303, profile: 'losangeles_luxury' },
};

export function beverlyHillsArea(): AreaDefinition {
  const road = symmetricCarriageway('road_beverly_hills_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);

  return {
    schemaVersion: 1,
    area: AREA,
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      {
        id: 'skyline_far',
        depth: 1,
        factor: 0.1,
        assetId: 'env_losangeles_hillside_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 160,
      },
      {
        id: 'buildings_mid',
        depth: 2,
        factor: 0.3,
        assetId: 'env_losangeles_hedge_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 64,
      },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_beverly_hills_main',
        name: 'Santa Monica Boulevard',
        kind: 'boulevard',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 40,
        lanes: road.lanes,
      },
    ],

    nodes: [],
    intersections: [],

    pedestrianPaths: [
      {
        id: 'path_beverly_hills_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.farWalkY,
        widthM: cross.farWalkWidthM,
        servesBuildingIds: ['building_beverly_hills_boutique_001'],
        connectsToPathIds: ['path_beverly_hills_crossing_1'],
      },
      {
        id: 'path_beverly_hills_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.nearWalkY,
        widthM: cross.nearWalkWidthM,
        connectsToPathIds: ['path_beverly_hills_crossing_1'],
      },
      {
        id: 'path_beverly_hills_crossing_1',
        kind: 'crossing',
        startM: 318,
        endM: 322,
        centreY: (cross.facadeY + cross.nearWalkNearEdgeY) / 2,
        widthM: cross.nearWalkNearEdgeY - cross.facadeY,
        crossesLaneIds: road.laneIds,
        connectsToPathIds: ['path_beverly_hills_far', 'path_beverly_hills_near'],
      },
    ],

    buildings: [
      {
        // Beverly Wilshire [mid] — a silhouette above the storefronts.
        id: 'building_beverly_hills_wilshire_001',
        kind: 'decorative',
        xM: 480,
        widthM: 36,
        heightM: 22,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'buildings_main',
      },
      {
        // A Rodeo Drive frontage [play, enterable] — restrained, one door.
        id: 'building_beverly_hills_boutique_001',
        kind: 'special',
        xM: 150,
        widthM: 20,
        heightM: 7,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        service: 'shop',
        parallaxLayerId: 'gameplay',
        entrance: {
          xM: 150 + 10,
          standY: cross.farWalkY,
          promptRadiusM: 2,
          interiorId: 'interior_beverly_hills_boutique_001',
        },
      },
    ],

    spawnPoints: [
      { id: 'spawn_beverly_hills_default', kind: 'player_default', xM: 60, yM: cross.farWalkY, facing: 1 },
      { id: 'spawn_beverly_hills_arrival', kind: 'travel_arrival', xM: 66, yM: cross.farWalkY, facing: 1 },
      {
        id: 'spawn_beverly_hills_park_01',
        kind: 'vehicle_parking',
        xM: 130,
        laneId: road.laneIds[road.laneIds.length - 1] as string,
        facing: 1,
      },
      {
        id: 'spawn_beverly_hills_boutique_exit',
        kind: 'interior_exit',
        xM: 150 + 10,
        yM: cross.farWalkY,
        facing: 1,
        fromInteriorId: 'interior_beverly_hills_boutique_001',
      },
    ],

    zones: [],
    props: [],
  };
}

export function beverlyHillsInteriors(): readonly InteriorDefinition[] {
  return [
    {
      schemaVersion: 1,
      id: 'interior_beverly_hills_boutique_001',
      areaId: 'beverly_hills',
      buildingId: 'building_beverly_hills_boutique_001',
      displayName: 'Rodeo Drive Boutique',
      startM: 0,
      endM: 18,
      floorY: 0,
      depthM: 6,
      heightM: 6,
      assetId: 'building_stucco_ground_01',
      acousticZone: 'interior',
      ambientScale: 0.85,
      doors: [
        {
          id: 'door_beverly_hills_boutique_street',
          xM: 3,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_beverly_hills_boutique_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_beverly_hills_counter', service: 'shop_counter', xM: 9, standY: 0, promptRadiusM: 2 },
      ],
    },
  ];
}
