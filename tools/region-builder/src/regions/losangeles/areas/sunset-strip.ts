/**
 * `sunset_strip` — The Strip (P2A-T13, `docs/regions/losangeles.md` §3.3).
 *
 * Neon, clubs, oversized hand-painted billboards, tall skinny palms. Tighter than
 * Hollywood — two lanes each way instead of four — and hillside above and below,
 * though this pass keeps the road flat (SRS §7's grade support does not exist yet;
 * see `docs/regions/losangeles.md` §4's own note to leave elevation out of the schema
 * until it does).
 */

import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

const WIDTH_M = 640;
const LANES_PER_SIDE = 2;
const MIN_HANDLING_TO_CROSS = 35;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

const AREA: Area = {
  id: 'sunset_strip',
  regionId: 'losangeles',
  displayName: 'Sunset Strip',
  widthM: WIDTH_M,
  defaultSpawnM: 60,
  interiorIds: ['interior_sunset_strip_whisky_001'],
  links: [
    /*
     * 20 m short of Hollywood's far end. It was 1,260 — 20 m short of the corridor's old
     * 1,280 m width — and the number has to move with that width or crossing west out of
     * the Strip drops the player 64 km from the link they just came through.
     */
    { toAreaId: 'hollywood', kind: 'boulevard', atM: 0, arrivalM: 65516 },
    { toAreaId: 'beverly_hills', kind: 'boulevard', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0, windShelter: 0 },
  // Low-rise clubs, dense signage, tall skinny palms (§3.3).
  generation: { seed: 20260302, profile: 'losangeles_strip' },
};

export function sunsetStripArea(): AreaDefinition {
  const road = symmetricCarriageway('road_sunset_strip_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);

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
        assetId: 'env_losangeles_billboard_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 96,
      },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_sunset_strip_main',
        name: 'Sunset Boulevard',
        kind: 'boulevard',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 45,
        lanes: road.lanes,
      },
    ],

    nodes: [],
    intersections: [],

    pedestrianPaths: [
      {
        id: 'path_sunset_strip_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.farWalkY,
        widthM: cross.farWalkWidthM,
        servesBuildingIds: ['building_sunset_strip_whisky_001'],
        connectsToPathIds: ['path_sunset_strip_crossing_1'],
      },
      {
        id: 'path_sunset_strip_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.nearWalkY,
        widthM: cross.nearWalkWidthM,
        connectsToPathIds: ['path_sunset_strip_crossing_1'],
      },
      {
        id: 'path_sunset_strip_crossing_1',
        kind: 'crossing',
        startM: 258,
        endM: 262,
        centreY: (cross.facadeY + cross.nearWalkNearEdgeY) / 2,
        widthM: cross.nearWalkNearEdgeY - cross.facadeY,
        crossesLaneIds: road.laneIds,
        connectsToPathIds: ['path_sunset_strip_far', 'path_sunset_strip_near'],
      },
    ],

    buildings: [
      {
        // Whisky a Go Go [play, enterable] — a real club, a real door.
        id: 'building_sunset_strip_whisky_001',
        kind: 'special',
        xM: 120,
        widthM: 16,
        heightM: 7,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        service: 'event_venue',
        parallaxLayerId: 'gameplay',
        entrance: {
          xM: 120 + 8,
          standY: cross.farWalkY,
          promptRadiusM: 2,
          interiorId: 'interior_sunset_strip_whisky_001',
        },
      },
      {
        // The Roxy [play] — a landmark you walk past, not into.
        id: 'building_sunset_strip_roxy_001',
        kind: 'decorative',
        xM: 200,
        widthM: 14,
        heightM: 6,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'gameplay',
      },
      {
        // Chateau Marmont [mid] — a silhouette above the rooftops, not a door.
        id: 'building_sunset_strip_chateau_001',
        kind: 'decorative',
        xM: 420,
        widthM: 26,
        heightM: 18,
        groundY: cross.facadeY,
        assetId: 'building_stucco_ground_01',
        parallaxLayerId: 'buildings_main',
      },
    ],

    spawnPoints: [
      { id: 'spawn_sunset_strip_default', kind: 'player_default', xM: 60, yM: cross.farWalkY, facing: 1 },
      { id: 'spawn_sunset_strip_arrival', kind: 'travel_arrival', xM: 66, yM: cross.farWalkY, facing: 1 },
      {
        id: 'spawn_sunset_strip_park_01',
        kind: 'vehicle_parking',
        xM: 100,
        laneId: road.laneIds[road.laneIds.length - 1] as string,
        facing: 1,
      },
      {
        id: 'spawn_sunset_strip_whisky_exit',
        kind: 'interior_exit',
        xM: 120 + 8,
        yM: cross.farWalkY,
        facing: 1,
        fromInteriorId: 'interior_sunset_strip_whisky_001',
      },
    ],

    zones: [],
    props: [],
  };
}

export function sunsetStripInteriors(): readonly InteriorDefinition[] {
  return [
    {
      schemaVersion: 1,
      id: 'interior_sunset_strip_whisky_001',
      areaId: 'sunset_strip',
      buildingId: 'building_sunset_strip_whisky_001',
      displayName: 'Whisky a Go Go',
      startM: 0,
      endM: 18,
      floorY: 0,
      depthM: 6,
      heightM: 6,
      assetId: 'building_stucco_ground_01',
      acousticZone: 'interior',
      ambientScale: 0.5,
      doors: [
        {
          id: 'door_sunset_strip_whisky_street',
          xM: 3,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_sunset_strip_whisky_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_sunset_strip_whisky_bar', service: 'event_signup', xM: 9, standY: 0, promptRadiusM: 2 },
      ],
    },
  ];
}
