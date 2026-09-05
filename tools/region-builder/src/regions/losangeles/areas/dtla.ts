/**
 * `dtla` — Downtown Los Angeles (P2A-T13, `docs/regions/losangeles.md` §3.1).
 *
 * The urban canyon: the densest, tallest, most trafficked area in the ring, and the
 * east end of the Sunset Boulevard chain that runs DTLA → Hollywood → Sunset Strip →
 * Beverly Hills. Deliberately small as authored data — six lanes, one landmark you can
 * walk into, one you can only look at — because procedural fill (P2A-T7) is what turns
 * this into a skyline, not more hand-placed buildings.
 *
 * Ambience (not yet a schema field — SRS §27.4 gives an area no ambience field of its
 * own, and region audio stays region-level per invariant 13): traffic wash, distant
 * sirens, rail rumble. The strongest reverb of the six areas.
 */

import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

/** Six chunks — the widest of the six areas, matching "widest of the six" (§3.1). */
const WIDTH_M = 768;
const LANES_PER_SIDE = 3;
const MIN_HANDLING_TO_CROSS = 45;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

const AREA: Area = {
  id: 'dtla',
  regionId: 'losangeles',
  displayName: 'Downtown',
  widthM: WIDTH_M,
  defaultSpawnM: 60,
  interiorIds: ['interior_dtla_theatre_001'],
  // The east end of the Sunset Boulevard chain, and the DTLA end of the I-10 wrap.
  links: [
    { toAreaId: 'i10', kind: 'freeway', atM: 0, arrivalM: 236 },
    { toAreaId: 'hollywood', kind: 'boulevard', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0, windShelter: 0 },
  // office/highrise weights, tall heights, narrow frontages (§3.1).
  generation: { seed: 20260301, profile: 'losangeles_downtown' },
};

export function dtlaArea(): AreaDefinition {
  const road = symmetricCarriageway('road_dtla_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);

  return {
    schemaVersion: 1,
    area: AREA,
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      {
        id: 'skyline_far',
        depth: 1,
        factor: 0.1,
        assetId: 'env_losangeles_skyline_far_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 160,
      },
      {
        id: 'buildings_mid',
        depth: 2,
        factor: 0.3,
        assetId: 'env_losangeles_skyline_mid_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 96,
      },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],

    roads: [
      {
        id: 'road_dtla_main',
        name: 'Sunset Boulevard',
        kind: 'boulevard',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 60,
        lanes: road.lanes,
      },
    ],

    nodes: [],
    intersections: [],

    pedestrianPaths: [
      {
        id: 'path_dtla_far',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.farWalkY,
        widthM: cross.farWalkWidthM,
        servesBuildingIds: ['building_dtla_theatre_001'],
        connectsToPathIds: ['path_dtla_crossing_1', 'path_dtla_crossing_2'],
      },
      {
        id: 'path_dtla_near',
        kind: 'sidewalk',
        startM: 0,
        endM: WIDTH_M,
        centreY: cross.nearWalkY,
        widthM: cross.nearWalkWidthM,
        connectsToPathIds: ['path_dtla_crossing_1', 'path_dtla_crossing_2'],
      },
      ...[192, 560].map((xM, index) => ({
        id: `path_dtla_crossing_${index + 1}`,
        kind: 'crossing' as const,
        startM: xM - 2,
        endM: xM + 2,
        centreY: (cross.facadeY + cross.nearWalkNearEdgeY) / 2,
        widthM: cross.nearWalkNearEdgeY - cross.facadeY,
        crossesLaneIds: road.laneIds,
        connectsToPathIds: ['path_dtla_far', 'path_dtla_near'],
      })),
    ],

    buildings: [
      {
        // Art Deco City Hall [mid] — a landmark you drive past, not into.
        id: 'building_dtla_cityhall_001',
        kind: 'decorative',
        xM: 260,
        widthM: 34,
        heightM: 38,
        groundY: cross.facadeY,
        assetId: 'building_office_ground_01',
        parallaxLayerId: 'buildings_main',
      },
      {
        // Broadway theatre marquee [play, enterable] — the one door in this area.
        id: 'building_dtla_theatre_001',
        kind: 'special',
        xM: 380,
        widthM: 22,
        heightM: 16,
        groundY: cross.facadeY,
        assetId: 'building_office_ground_01',
        service: 'event_venue',
        parallaxLayerId: 'gameplay',
        entrance: {
          xM: 380 + 11,
          standY: cross.farWalkY,
          promptRadiusM: 2,
          interiorId: 'interior_dtla_theatre_001',
        },
      },
    ],

    spawnPoints: [
      { id: 'spawn_dtla_default', kind: 'player_default', xM: 60, yM: cross.farWalkY, facing: 1 },
      { id: 'spawn_dtla_arrival', kind: 'travel_arrival', xM: 66, yM: cross.farWalkY, facing: 1 },
      {
        id: 'spawn_dtla_park_01',
        kind: 'vehicle_parking',
        xM: 90,
        laneId: road.laneIds[road.laneIds.length - 1] as string,
        facing: 1,
      },
      {
        id: 'spawn_dtla_theatre_exit',
        kind: 'interior_exit',
        xM: 380 + 11,
        yM: cross.farWalkY,
        facing: 1,
        fromInteriorId: 'interior_dtla_theatre_001',
      },
    ],

    zones: [],
    props: [],
  };
}

export function dtlaInteriors(): readonly InteriorDefinition[] {
  return [
    {
      schemaVersion: 1,
      id: 'interior_dtla_theatre_001',
      areaId: 'dtla',
      buildingId: 'building_dtla_theatre_001',
      displayName: 'Broadway Theatre',
      startM: 0,
      endM: 26,
      floorY: 0,
      depthM: 8,
      heightM: 9,
      assetId: 'building_office_ground_01',
      acousticZone: 'interior',
      ambientScale: 0.7,
      doors: [
        {
          id: 'door_dtla_theatre_street',
          xM: 3,
          standY: 0,
          facing: -1,
          exitsToSpawnPointId: 'spawn_dtla_theatre_exit',
        },
      ],
      fixtures: [
        { id: 'fixture_dtla_theatre_desk', service: 'event_signup', xM: 13, standY: 0, promptRadiusM: 2 },
      ],
    },
  ];
}
