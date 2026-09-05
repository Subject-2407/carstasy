/**
 * `santa_monica` — The Pier (P2A-T13, `docs/regions/losangeles.md` §3.5).
 *
 * Where the Sunset Boulevard chain meets the sea, and the coastal hop to Venice
 * begins. The only area in the ring whose far parallax layer is horizon and water
 * rather than a skyline — worth its own depth structure, per the design doc.
 */

import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

const WIDTH_M = 512;
const LANES_PER_SIDE = 2;
const MIN_HANDLING_TO_CROSS = 25;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

const AREA: Area = {
  id: 'santa_monica',
  regionId: 'losangeles',
  displayName: 'Santa Monica',
  widthM: WIDTH_M,
  defaultSpawnM: 60,
  interiorIds: [],
  links: [
    { toAreaId: 'beverly_hills', kind: 'boulevard', atM: 0, arrivalM: 748 },
    { toAreaId: 'venice', kind: 'promenade', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0.1, windShelter: 0 },
  // Low-rise, pastel, wide gaps, beach frontage (§3.5).
  generation: { seed: 20260304, profile: 'losangeles_coastal' },
};

export function santaMonicaArea(): AreaDefinition {
  const road = symmetricCarriageway('road_santa_monica_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);

  return {
    schemaVersion: 1,
    area: AREA,
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      {
        // Open ocean horizon [bg] — never reachable, the whole point of this being a
        // background layer rather than a building on the gameplay one.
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
        assetId: 'env_losangeles_pier_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 96,
      },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_santa_monica_main',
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
        id: 'path_santa_monica_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.farWalkY,
        widthM: cross.farWalkWidthM,
        connectsToPathIds: ['path_santa_monica_crossing_1'],
      },
      {
        id: 'path_santa_monica_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.nearWalkY,
        widthM: cross.nearWalkWidthM,
        connectsToPathIds: ['path_santa_monica_crossing_1'],
      },
      {
        id: 'path_santa_monica_crossing_1',
        kind: 'crossing',
        startM: 254,
        endM: 258,
        centreY: (cross.facadeY + cross.nearWalkNearEdgeY) / 2,
        widthM: cross.nearWalkNearEdgeY - cross.facadeY,
        crossesLaneIds: road.laneIds,
        connectsToPathIds: ['path_santa_monica_far', 'path_santa_monica_near'],
      },
    ],

    buildings: [
      {
        // Pacific Park Ferris wheel [mid] — the pier's own skyline.
        id: 'building_santa_monica_ferriswheel_001',
        kind: 'decorative',
        xM: 260,
        widthM: 24,
        heightM: 20,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'buildings_main',
      },
      {
        // The pier structure [play] — you drive past it, not into it.
        id: 'building_santa_monica_pier_001',
        kind: 'decorative',
        xM: 160,
        widthM: 30,
        heightM: 6,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'gameplay',
      },
      {
        // Route 66 "End of the Trail" sign [play] — small, iconic.
        id: 'building_santa_monica_route66_001',
        kind: 'decorative',
        xM: 90,
        widthM: 8,
        heightM: 5,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'gameplay',
      },
    ],

    spawnPoints: [
      { id: 'spawn_santa_monica_default', kind: 'player_default', xM: 60, yM: cross.farWalkY, facing: 1 },
      { id: 'spawn_santa_monica_arrival', kind: 'travel_arrival', xM: 66, yM: cross.farWalkY, facing: 1 },
      {
        id: 'spawn_santa_monica_park_01',
        kind: 'vehicle_parking',
        xM: 200,
        laneId: road.laneIds[road.laneIds.length - 1] as string,
        facing: 1,
      },
    ],

    zones: [],
    props: [],
  };
}

/** No enterable buildings here yet, so no interiors — same pattern as every other area. */
export function santaMonicaInteriors(): readonly InteriorDefinition[] {
  return [];
}
