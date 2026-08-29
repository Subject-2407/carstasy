/**
 * The whole authored region: `RegionDefinition`.
 *
 * This *composes* the `Region` from `@carstasy/shared-types` rather than restating
 * any of it. There is one Region (CLAUDE.md §7); `Region` is what the runtime needs
 * to know about a place — its clock, its weather query, its lighting profile — and
 * this is the world laid out inside it.
 *
 * Adding a region should be adding one of these plus its assets, and nothing else
 * (SRS §27.3). If a new region needs engine code, the design is wrong.
 */

import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import type { Region } from '@carstasy/shared-types';
import type { Road, RoadNode } from './road.js';
import type { Building, PedestrianPath, SpawnPoint, Zone } from './surfaces.js';
import type { ParallaxLayer } from './parallax.js';

export interface RegionDefinition {
  /** Schema version, so a stale baked region package fails loudly rather than oddly. */
  schemaVersion: 1;
  /** The runtime region descriptor, verbatim from `@carstasy/shared-types`. */
  region: Region;
  /** Depth structure for this region (SRS §30A.3). */
  parallaxLayers: readonly ParallaxLayer[];
  roads: readonly Road[];
  /** Junctions lanes meet at. Empty on a region that is one straight corridor. */
  nodes: readonly RoadNode[];
  pedestrianPaths: readonly PedestrianPath[];
  buildings: readonly Building[];
  spawnPoints: readonly SpawnPoint[];
  zones: readonly Zone[];
}

/** Number of streaming chunks a region spans (P2-T5). */
export function chunkCount(definition: RegionDefinition): number {
  return Math.ceil(definition.region.widthM / CHUNK_WIDTH_M);
}

/** Index of the chunk a world x falls in. */
export function chunkIndexAt(xM: number): number {
  return Math.floor(xM / CHUNK_WIDTH_M);
}

/** World x bounds of a chunk, metres. */
export function chunkBounds(index: number): { startM: number; endM: number } {
  return { startM: index * CHUNK_WIDTH_M, endM: (index + 1) * CHUNK_WIDTH_M };
}

/** Every lane in the region, paired with the road that owns it. */
export function* eachLane(
  definition: RegionDefinition,
): Generator<{ road: Road; lane: Road['lanes'][number] }> {
  for (const road of definition.roads) {
    for (const lane of road.lanes) yield { road, lane };
  }
}

/** Find a lane and its road by id, or `null`. */
export function findLane(
  definition: RegionDefinition,
  laneId: string,
): { road: Road; lane: Road['lanes'][number] } | null {
  for (const found of eachLane(definition)) {
    if (found.lane.id === laneId) return found;
  }
  return null;
}
