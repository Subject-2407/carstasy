import { describe, expect, it } from 'vitest';
import { LANE_SPACING_M } from '@carstasy/game-data';
import {
  bandOf,
  buildingsServedBy,
  canWalkBetween,
  clampToPath,
  connectedPaths,
  findPath,
  isVehicleBarred,
  isVehiclePermitted,
  nearestEntrance,
  pathAt,
  pathContains,
  pathsAt,
  pathsTouch,
  reachableEntrances,
  validateRegionDefinition,
  vehicleTrespass,
} from '../src/index.js';
import type { PedestrianPath, RegionDefinition } from '../src/index.js';
import { validRegion } from './fixture.js';

const definition = validRegion();
const sidewalk = definition.pedestrianPaths[0] as PedestrianPath;
const crossing = definition.pedestrianPaths[1] as PedestrianPath;

/**
 * The definition with its top-level collections made mutable.
 *
 * The real type keeps them `readonly` so no system can edit a region out from under
 * another; a test that needs to add a pavement says so here rather than casting at
 * every call site.
 */
type Editable = {
  -readonly [K in keyof RegionDefinition]: RegionDefinition[K] extends readonly (infer T)[]
    ? T[]
    : RegionDefinition[K];
};

function broken(mutate: (definition: Editable) => void): RegionDefinition {
  const copy = structuredClone(validRegion()) as Editable;
  mutate(copy);
  return copy as RegionDefinition;
}

describe('walkable surfaces', () => {
  it('contains a point inside its rectangle and nothing outside it', () => {
    expect(pathContains(sidewalk, 200, -3)).toBe(true);
    expect(pathContains(sidewalk, 200, 0)).toBe(false);
    expect(pathContains(sidewalk, 500, -3)).toBe(false);
  });

  it('takes its band from the default width when the path declares none', () => {
    // Sidewalk at -3 with the 1.5 m default: -3.75 to -2.25.
    expect(bandOf(sidewalk)).toEqual({ topY: -3.75, bottomY: -2.25 });
    // The crossing declares 6 m, because it has a road to span.
    expect(bandOf(crossing)).toEqual({ topY: -4, bottomY: 2 });
  });

  it('reports every surface a point is on, because overlaps are the point', () => {
    /*
     * A crossing overlapping the sidewalk at each end is how an avatar steps off a
     * kerb without a special case for kerbs.
     */
    const both = pathsAt(definition, 122, -3);
    expect(both.map((path) => path.id).sort()).toEqual(['path_crossing_a', 'path_main_north']);
  });

  it('resolves an overlap to the more specific surface', () => {
    // Standing on the corner where a crossing meets a pavement, you are crossing.
    expect(pathAt(definition, 122, -3)?.id).toBe('path_crossing_a');
    expect(pathAt(definition, 200, -3)?.id).toBe('path_main_north');
    expect(pathAt(definition, 200, 40)).toBeNull();
  });

  it('keeps an avatar inside the surface it is on', () => {
    expect(clampToPath(sidewalk, 900, 5)).toEqual({ xM: 400, yM: -2.25 });
    expect(clampToPath(sidewalk, -50, -50)).toEqual({ xM: 0, yM: -3.75 });
    expect(clampToPath(sidewalk, 100, -3)).toEqual({ xM: 100, yM: -3 });
  });
});

describe('connectivity is declared, not inferred', () => {
  it('reaches a connected path from either side of the declaration', () => {
    /*
     * The sidewalk names the crossing; the crossing names the sidewalk. Only one of
     * the two would do — a path an author connected *to* is one they meant to be
     * walkable *from* — and treating it as symmetric spares every region author from
     * declaring the same join twice and getting one of them wrong.
     */
    expect(connectedPaths(definition, sidewalk).map((path) => path.id)).toEqual(['path_crossing_a']);
    expect(connectedPaths(definition, crossing).map((path) => path.id)).toEqual(['path_main_north']);
    expect(canWalkBetween(definition, sidewalk.id, crossing.id)).toBe(true);
  });

  it('will not walk between two surfaces that merely happen to be near each other', () => {
    // Two pavements either side of a boulevard are metres apart and must not be
    // walkable between. The crossing that joins them is a third path.
    const isolated = broken((region) => {
      region.pedestrianPaths.push({
        id: 'path_main_south',
        kind: 'sidewalk',
        startM: 0,
        endM: 400,
        centreY: 4,
      });
    });
    expect(canWalkBetween(isolated, 'path_main_north', 'path_main_south')).toBe(false);
  });

  it('warns when two connected surfaces do not actually meet', () => {
    /*
     * The failure this catches is a crossing drawn too shallow to reach the pavement
     * it serves: an avatar stepping between them jumps the gap, which reads as a
     * teleport and looks like a physics bug rather than a data one.
     */
    const gapped = broken((region) => {
      region.pedestrianPaths[1]!.widthM = 0.5;
    });
    const result = validateRegionDefinition(gapped);
    expect(result.warnings.map((issue) => issue.code)).toContain('path.connection_not_touching');
    expect(pathsTouch(gapped.pedestrianPaths[0]!, gapped.pedestrianPaths[1]!)).toBe(false);
  });

  it('finds a path by id and nothing by a wrong one', () => {
    expect(findPath(definition, 'path_crossing_a')?.kind).toBe('crossing');
    expect(findPath(definition, 'path_nowhere')).toBeNull();
  });
});

describe('building entrances', () => {
  it('offers a door only within its prompt radius', () => {
    // The garage declares 2 m; the shop takes the 1.5 m default.
    expect(nearestEntrance(definition, 52)?.building.id).toBe('building_garage');
    expect(nearestEntrance(definition, 53.9)?.building.id).toBe('building_garage');
    expect(nearestEntrance(definition, 56)).toBeNull();
    expect(nearestEntrance(definition, 109.4)?.building.id).toBe('building_shop');
    expect(nearestEntrance(definition, 110)).toBeNull();
  });

  it('never offers a decorative building, which has nowhere to go', () => {
    expect(reachableEntrances(definition, 224)).toEqual([]);
  });

  it('orders overlapping prompts by distance, so the nearest door wins', () => {
    const crowded = broken((region) => {
      region.buildings[1]!.xM = 44;
      region.buildings[1]!.entrance = {
        xM: 53,
        standY: -3,
        interiorId: 'interior_testville_shop',
        promptRadiusM: 4,
      };
    });
    const found = reachableEntrances(crowded, 52.5);
    expect(found.map((entry) => entry.building.id)).toEqual(['building_garage', 'building_shop']);
  });

  it('resolves the buildings a pavement serves', () => {
    expect(buildingsServedBy(definition, sidewalk).map((building) => building.id)).toEqual([
      'building_garage',
      'building_shop',
    ]);
    expect(buildingsServedBy(definition, crossing)).toEqual([]);
  });
});

describe('vehicles do not belong on a pedestrian surface', () => {
  it('reports a car on the pavement rather than pretending it is elsewhere', () => {
    /*
     * Reported, not prevented. A car that has spun off the road really is on the
     * pavement; the honest thing is to say so and let the game decide what it costs.
     */
    expect(vehicleTrespass(definition, 200, -3)?.id).toBe('path_main_north');
    expect(vehicleTrespass(definition, 200, 0)).toBeNull();
  });

  it('never counts a crossing as trespass', () => {
    // The one surface where vehicles and pedestrians legitimately share space. Calling
    // a car on a zebra crossing a trespasser would make the signal useless exactly
    // where it matters.
    expect(vehicleTrespass(definition, 122, LANE_SPACING_M)).toBeNull();
    expect(vehicleTrespass(definition, 122, 0)).toBeNull();
  });

  it('honours an authored no-vehicles zone', () => {
    const pedestrianised = broken((region) => {
      region.zones.push({ id: 'zone_plaza', kind: 'no_vehicles', startM: 150, endM: 190 });
    });
    expect(isVehicleBarred(pedestrianised, 170, 0)).toBe(true);
    expect(isVehicleBarred(pedestrianised, 200, 0)).toBe(false);
    expect(isVehiclePermitted(pedestrianised, 170, 0)).toBe(false);
  });

  it('permits a vehicle on the road and in a crossing', () => {
    expect(isVehiclePermitted(definition, 200, 0)).toBe(true);
    expect(isVehiclePermitted(definition, 122, 0)).toBe(true);
    expect(isVehiclePermitted(definition, 200, -3)).toBe(false);
  });
});
