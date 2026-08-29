/**
 * The pedestrian navigation surface (P2-T3, SRS §9.4).
 *
 * Pedestrian paths are a *separate* surface from the road network, and that
 * separation is structural rather than a flag: a `PedestrianPath` is not a `Lane` and
 * never can be, so "is a car allowed here" is a question the data model refuses to
 * make askable in the first place. Nothing in the engine has to remember to check.
 *
 * The one place the two surfaces meet is a crossing, which is why a crossing is its
 * own kind and declares the lanes it spans. Everywhere else, a vehicle standing on a
 * pedestrian surface is trespassing — reported here, so the game can slow it, warn
 * the driver or charge for the lamp post, rather than silently prevented, because a
 * car that has spun off the road really is on the pavement and pretending otherwise
 * would be the lie.
 *
 * Same discipline as `occupancy.ts`: pure functions over region data, so the client
 * predicting a step onto a kerb and the server authorising it agree by construction.
 */

import { DEFAULT_PEDESTRIAN_PATH_WIDTH_M } from '@carstasy/game-data';
import type { BuildingId, PedestrianPathId } from '@carstasy/shared-types';
import type { RegionDefinition } from './definition.js';
import type { Building, BuildingEntrance, PedestrianPath } from './surfaces.js';
import { pathBand, zoneContains } from './surfaces.js';

/** The walkable band of a path, in world metres. */
export function bandOf(path: PedestrianPath): { topY: number; bottomY: number } {
  return pathBand(path, DEFAULT_PEDESTRIAN_PATH_WIDTH_M);
}

/** Whether a world point is on a path. */
export function pathContains(path: PedestrianPath, xM: number, yM: number): boolean {
  if (xM < path.startM || xM > path.endM) return false;
  const band = bandOf(path);
  return yM >= band.topY && yM <= band.bottomY;
}

/**
 * Every pedestrian surface a point falls on.
 *
 * More than one is normal and wanted: a crossing overlaps the sidewalks at each end,
 * and that overlap is how an avatar gets from one to the other without a special case
 * for stepping off a kerb.
 */
export function pathsAt(
  definition: RegionDefinition,
  xM: number,
  yM: number,
): readonly PedestrianPath[] {
  return definition.pedestrianPaths.filter((path) => pathContains(path, xM, yM));
}

/**
 * The single path an avatar at this point should be considered on.
 *
 * Where surfaces overlap, the narrower one wins. A crossing is the specific thing
 * happening at the corner of a sidewalk, and an avatar standing there is crossing.
 */
export function pathAt(
  definition: RegionDefinition,
  xM: number,
  yM: number,
): PedestrianPath | null {
  let best: PedestrianPath | null = null;
  let bestArea = Number.POSITIVE_INFINITY;
  for (const path of pathsAt(definition, xM, yM)) {
    const band = bandOf(path);
    const area = (path.endM - path.startM) * (band.bottomY - band.topY);
    if (area < bestArea) {
      best = path;
      bestArea = area;
    }
  }
  return best;
}

/** Whether two paths' rectangles overlap, which is what lets an avatar step across. */
export function pathsTouch(a: PedestrianPath, b: PedestrianPath): boolean {
  if (a.endM < b.startM || b.endM < a.startM) return false;
  const first = bandOf(a);
  const second = bandOf(b);
  return !(first.bottomY < second.topY || second.bottomY < first.topY);
}

/** Look a path up by id. */
export function findPath(
  definition: RegionDefinition,
  id: PedestrianPathId,
): PedestrianPath | null {
  return definition.pedestrianPaths.find((path) => path.id === id) ?? null;
}

/**
 * Paths an avatar on this one may move to.
 *
 * Connectivity is declared, exactly as lane adjacency is. Two sidewalks either side
 * of a six-lane boulevard are metres apart and must not be walkable between; the
 * crossing that joins them is a third path that declares both. Reachability is
 * symmetric even when only one side declares it, because a path an author connected
 * *to* is one they meant to be walkable *from*.
 */
export function connectedPaths(
  definition: RegionDefinition,
  path: PedestrianPath,
): readonly PedestrianPath[] {
  const reachable = new Set<PedestrianPathId>(path.connectsToPathIds ?? []);
  for (const other of definition.pedestrianPaths) {
    if (other.connectsToPathIds?.includes(path.id) === true) reachable.add(other.id);
  }
  reachable.delete(path.id);

  const found: PedestrianPath[] = [];
  for (const id of reachable) {
    const target = findPath(definition, id);
    if (target !== null) found.push(target);
  }
  return found;
}

/** Whether an avatar may step directly from one path to another. */
export function canWalkBetween(
  definition: RegionDefinition,
  from: PedestrianPathId,
  to: PedestrianPathId,
): boolean {
  const start = findPath(definition, from);
  if (start === null) return false;
  return connectedPaths(definition, start).some((path) => path.id === to);
}

/**
 * Keep an avatar inside a path's walkable rectangle.
 *
 * The pedestrian counterpart of a lane band, and the reason walking needs no collision
 * geometry along a street: the surface itself is the constraint.
 */
export function clampToPath(
  path: PedestrianPath,
  xM: number,
  yM: number,
): { xM: number; yM: number } {
  const band = bandOf(path);
  return {
    xM: Math.min(Math.max(xM, path.startM), path.endM),
    yM: Math.min(Math.max(yM, band.topY), band.bottomY),
  };
}

// ---------------------------------------------------------------------------
// Building entrances
// ---------------------------------------------------------------------------

export interface ReachableEntrance {
  building: Building;
  entrance: BuildingEntrance;
  /** Horizontal distance from the avatar to the door, metres. */
  distanceM: number;
}

/** Default prompt radius when a door does not declare its own, metres. */
export const DEFAULT_ENTRANCE_PROMPT_RADIUS_M = 1.5;

/**
 * Doors an avatar at this point could use, nearest first.
 *
 * Distance is measured along x only. A door is on a facade the avatar walks past, so
 * how far *along the street* they are from it is the whole question; their depth on
 * the pavement is not something a player is asked to line up.
 */
export function reachableEntrances(
  definition: RegionDefinition,
  xM: number,
): readonly ReachableEntrance[] {
  const found: ReachableEntrance[] = [];
  for (const building of definition.buildings) {
    const { entrance } = building;
    if (entrance === undefined || entrance.interiorId === undefined) continue;
    const distanceM = Math.abs(xM - entrance.xM);
    const radius = entrance.promptRadiusM ?? DEFAULT_ENTRANCE_PROMPT_RADIUS_M;
    if (distanceM <= radius) found.push({ building, entrance, distanceM });
  }
  return found.sort((a, b) => a.distanceM - b.distanceM);
}

/** The nearest usable door, or `null`. What drives the interaction prompt (P2-T8). */
export function nearestEntrance(
  definition: RegionDefinition,
  xM: number,
): ReachableEntrance | null {
  return reachableEntrances(definition, xM)[0] ?? null;
}

/** Buildings a given path serves, resolved from ids. */
export function buildingsServedBy(
  definition: RegionDefinition,
  path: PedestrianPath,
): readonly Building[] {
  const wanted = new Set<BuildingId>(path.servesBuildingIds ?? []);
  return definition.buildings.filter((building) => wanted.has(building.id));
}

// ---------------------------------------------------------------------------
// Vehicles do not belong here
// ---------------------------------------------------------------------------

/**
 * The pedestrian surface a vehicle is trespassing on, or `null`.
 *
 * A crossing never counts. It is the one surface where vehicles and pedestrians
 * legitimately share space, and reporting a car on a zebra crossing as trespassing
 * would make the signal useless exactly where it matters most.
 *
 * Reported rather than prevented: a car that has spun off the road *is* on the
 * pavement, and the honest thing is to say so and let the game decide what that
 * costs.
 */
export function vehicleTrespass(
  definition: RegionDefinition,
  xM: number,
  yM: number,
): PedestrianPath | null {
  for (const path of pathsAt(definition, xM, yM)) {
    if (path.kind !== 'crossing') return path;
  }
  return null;
}

/** Whether an authored `no_vehicles` zone covers this point. */
export function isVehicleBarred(definition: RegionDefinition, xM: number, yM: number): boolean {
  return definition.zones.some((zone) => zone.kind === 'no_vehicles' && zoneContains(zone, xM, yM));
}

/**
 * Whether a vehicle has any business being at this position.
 *
 * The two ways it can be wrong, in one call: standing on a pedestrian surface, or
 * inside an area the region has closed to traffic.
 */
export function isVehiclePermitted(
  definition: RegionDefinition,
  xM: number,
  yM: number,
): boolean {
  return vehicleTrespass(definition, xM, yM) === null && !isVehicleBarred(definition, xM, yM);
}
