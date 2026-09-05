/**
 * `i10` — the Santa Monica Freeway corridor (P2A-T14).
 *
 * Closes the ring between Venice and DTLA. Not in `docs/regions/losangeles.md`'s
 * original six — Venice–DTLA is a real ~15 mile trip with a lot in between, and a
 * direct link between them read as "the world wrapped" rather than "I drove across
 * the city." Promoted to its own thin area instead of stretching the transition
 * trigger, per the design doc's own fallback: "If it still reads as a cheat, promote
 * it to a thin seventh freeway-corridor area rather than shortening the fiction."
 *
 * Deliberately thin: no pedestrians, no doors, one roadside building only so the
 * generator's gap-filler has a facade line to anchor against. A freeway is not a
 * boulevard, and this area should never look like one.
 */

import type { Area } from '@carstasy/shared-types';
import type { AreaDefinition, InteriorDefinition } from '@carstasy/region-schema';
import { crossSectionFor } from '../cross-section.js';
import { symmetricCarriageway } from '../road-helpers.js';

/** Two chunks — thin on purpose (see file doc comment). */
const WIDTH_M = 256;
const LANES_PER_SIDE = 3;
const MIN_HANDLING_TO_CROSS = 60;

const cross = crossSectionFor(LANES_PER_SIDE * 2);

const AREA: Area = {
  id: 'i10',
  regionId: 'losangeles',
  displayName: 'I-10 Santa Monica Freeway',
  widthM: WIDTH_M,
  defaultSpawnM: 20,
  interiorIds: [],
  links: [
    { toAreaId: 'venice', kind: 'freeway', atM: 0, arrivalM: 492 },
    { toAreaId: 'dtla', kind: 'freeway', atM: WIDTH_M, arrivalM: 20 },
  ],
  weatherModifiers: { fogBias: 0, windShelter: 0.3 },
  generation: { seed: 20260306, profile: 'losangeles_downtown' },
};

export function i10Area(): AreaDefinition {
  const road = symmetricCarriageway('road_i10_main', LANES_PER_SIDE, MIN_HANDLING_TO_CROSS);

  return {
    schemaVersion: 1,
    area: AREA,
    parallaxLayers: [
      { id: 'sky', depth: 0, factor: 0 },
      {
        id: 'skyline_far',
        depth: 1,
        factor: 0.15,
        assetId: 'env_losangeles_skyline_far_01',
        tile: true,
        yOffsetPx: cross.facadeScreenY - 160,
      },
      { id: 'gameplay', depth: 2, factor: 1 },
    ],

    roads: [
      {
        id: 'road_i10_main',
        name: 'I-10 Santa Monica Freeway',
        kind: 'highway',
        startM: 0,
        endM: WIDTH_M,
        baselineY: 0,
        surface: 'asphalt',
        speedLimitKph: 105,
        lanes: road.lanes,
      },
    ],

    nodes: [],
    intersections: [],

    // No sidewalks: a freeway shoulder is not a pedestrian surface (SRS 9.4). Nobody
    // arrives here on foot, and no `travel_arrival`/`interior_exit` spawn needs one.
    pedestrianPaths: [],

    buildings: [
      {
        // The one authored anchor: without it the generator has no facade line to fill
        // against, and freeway-adjacent industrial buildings are realistic enough for
        // LA's I-10 that this earns its place rather than being a workaround.
        id: 'building_i10_roadside_001',
        kind: 'decorative',
        xM: 40,
        widthM: 24,
        heightM: 10,
        groundY: cross.facadeY,
        assetId: 'building_office_ground_01',
        parallaxLayerId: 'gameplay',
      },
    ],

    spawnPoints: [
      { id: 'spawn_i10_default', kind: 'player_default', xM: 20, yM: cross.facadeY, facing: 1 },
    ],

    zones: [],
    props: [],
  };
}

export function i10Interiors(): readonly InteriorDefinition[] {
  return [];
}
