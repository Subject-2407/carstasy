/**
 * A small but *valid* area (and the region it belongs to), and the helper that bends
 * them.
 *
 * Every test here works by taking an area that passes and breaking exactly one thing,
 * which is the only way to be sure a rule fires for the reason it claims to: a fixture
 * assembled per-test drifts, and eventually a test passes because of a second fault it
 * was never about.
 */

import { TIME_STATES } from '@carstasy/shared-types';
import type { Area, LightingProfileEntry, Region, TimeState } from '@carstasy/shared-types';
import type { AreaDefinition, RegionDefinition } from '../src/index.js';

const LIGHTING: LightingProfileEntry = {
  ambientColour: '#8899aa',
  ambientIntensity: 0.8,
  worldLightColour: '#ffeecc',
  worldLightIntensity: 0.9,
  artificialLightsOn: false,
};

const REGION: Region = {
  id: 'testville',
  name: 'Testville',
  country: 'US',
  // Los Angeles is a right-hand-traffic region; it decides which kerb a
  // junction's signal heads stand on (`signalKerbFor`).
  driveSide: 'right',
  timezone: 'America/Los_Angeles',
  latitude: 34.05,
  longitude: -118.24,
  areaIds: ['testville_main'],
  defaultAreaId: 'testville_main',
  audioProfile: {
    ambienceByTimeState: Object.fromEntries(
      TIME_STATES.map((state) => [state, `sfx_ambience_testville_${state}`]),
    ) as Readonly<Record<TimeState, string>>,
    musicTrackIds: [],
    defaultAcousticZone: 'open_street',
  },
  lightingProfile: Object.fromEntries(TIME_STATES.map((state) => [state, LIGHTING])) as Readonly<
    Record<TimeState, LightingProfileEntry>
  >,
  weatherConfig: {
    latitude: 34.05,
    longitude: -118.24,
    pollIntervalSeconds: 900,
    transitionSeconds: 30,
  },
};

const AREA: Area = {
  id: 'testville_main',
  regionId: 'testville',
  displayName: 'Testville Main',
  widthM: 512,
  defaultSpawnM: 64,
  interiorIds: ['interior_testville_garage', 'interior_testville_shop'],
  links: [],
  weatherModifiers: { fogBias: 0, windShelter: 0 },
  generation: { seed: 1, profile: 'testville_default' },
};

/**
 * Two roads meeting at a junction, a sidewalk, a crossing, three buildings, three
 * spawns and two zones — enough shape for every relational rule to have something
 * real to check against.
 */
export function validArea(): AreaDefinition {
  return {
    schemaVersion: 1,
    area: AREA,
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      { id: 'skyline_far', depth: 1, factor: 0.1, assetId: 'bg_testville_skyline', tile: true },
      { id: 'buildings_mid', depth: 2, factor: 0.3 },
      { id: 'buildings_main', depth: 3, factor: 0.7 },
      { id: 'gameplay', depth: 4, factor: 1 },
      { id: 'foreground', depth: 5, factor: 1.15 },
    ],
    roads: [
      {
        id: 'road_main',
        name: 'Main Street',
        kind: 'boulevard',
        startM: 0,
        endM: 400,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 50,
        lanes: [
          {
            id: 'road_main_0',
            index: 0,
            direction: -1,
            links: [{ to: 'road_main_1', kind: 'adjacent' }],
            exitNodes: ['node_cross'],
          },
          {
            id: 'road_main_1',
            index: 1,
            direction: 1,
            links: [
              { to: 'road_main_0', kind: 'adjacent', minHandling: 30 },
              { to: 'road_side_0', kind: 'junction', viaNode: 'node_cross' },
            ],
            entryNodes: ['node_cross'],
          },
        ],
      },
      {
        id: 'road_side',
        kind: 'service',
        startM: 380,
        endM: 500,
        baselineY: 6,
        surface: 'asphalt',
        speedLimitKph: 20,
        lanes: [
          {
            id: 'road_side_0',
            index: 0,
            direction: 1,
            entryNodes: ['node_cross'],
            links: [{ to: 'road_main_1', kind: 'junction', viaNode: 'node_cross' }],
          },
        ],
      },
    ],
    nodes: [{ id: 'node_cross', xM: 390, yM: 3, laneIds: ['road_main_1', 'road_side_0'] }],
    /*
     * None by default. A junction suppresses generated frontages and street furniture
     * across its clearance, so putting one in the shared fixture would quietly change
     * what every generation test is counting. The tests that want one build it.
     */
    intersections: [],
    pedestrianPaths: [
      {
        id: 'path_main_north',
        kind: 'sidewalk',
        startM: 0,
        endM: 400,
        centreY: -3,
        servesBuildingIds: ['building_garage', 'building_shop'],
        connectsToPathIds: ['path_crossing_a'],
      },
      {
        /*
         * A crossing uses the same rectangle as a sidewalk, turned ninety degrees:
         * narrow along the street, deep enough to reach from the pavement to the far
         * kerb. Its band has to actually overlap the sidewalk it connects to, or an
         * avatar would teleport onto it.
         */
        id: 'path_crossing_a',
        kind: 'crossing',
        startM: 120,
        endM: 124,
        centreY: -1,
        widthM: 6,
        crossesLaneIds: ['road_main_0', 'road_main_1'],
        connectsToPathIds: ['path_main_north'],
      },
    ],
    buildings: [
      {
        id: 'building_garage',
        kind: 'special',
        xM: 40,
        widthM: 24,
        heightM: 8,
        groundY: -4,
        assetId: 'building_testville_garage_001',
        service: 'garage',
        entrance: { xM: 52, standY: -3, interiorId: 'interior_testville_garage', promptRadiusM: 2 },
      },
      {
        id: 'building_shop',
        kind: 'enterable',
        xM: 100,
        widthM: 16,
        heightM: 10,
        groundY: -4,
        assetId: 'building_testville_shop_001',
        entrance: { xM: 108, standY: -3, interiorId: 'interior_testville_shop' },
      },
      {
        id: 'building_block',
        kind: 'decorative',
        xM: 200,
        widthM: 48,
        heightM: 26,
        groundY: -4,
        assetId: 'building_testville_office_001',
        parallaxLayerId: 'buildings_main',
      },
    ],
    spawnPoints: [
      { id: 'spawn_default', kind: 'player_default', xM: 64, yM: -3, facing: 1 },
      { id: 'spawn_arrival', kind: 'travel_arrival', xM: 70, yM: -3, facing: 1 },
      { id: 'spawn_park', kind: 'vehicle_parking', xM: 90, laneId: 'road_main_1', facing: 1 },
    ],
    zones: [
      {
        id: 'zone_underpass',
        kind: 'acoustic',
        startM: 260,
        endM: 300,
        acousticZone: 'underpass',
        reverbMix: 0.4,
      },
      { id: 'zone_lot', kind: 'surface', startM: 430, endM: 470, surface: 'dirt' },
    ],
    props: [
      { id: 'prop_streetlight_a', kind: 'streetlight', assetId: 'road_light_street_01', xM: 30, yM: -1.9, parallaxLayerId: 'gameplay' },
    ],
  };
}

/** The valid area with one part replaced. */
export function areaWith(patch: Partial<AreaDefinition>): AreaDefinition {
  return { ...validArea(), ...patch };
}

/** The valid area's region, wrapping it, for whole-region validation tests. */
export function validRegionSource(): RegionDefinition {
  return { schemaVersion: 1, region: REGION, areas: [validArea()] };
}
