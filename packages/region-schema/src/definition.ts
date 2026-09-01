/**
 * The authored area: `AreaDefinition`. And the region it belongs to: `RegionDefinition`.
 *
 * This *composes* `Area`/`Region` from `@carstasy/shared-types` rather than restating
 * either. There is one Region and one Area per place (CLAUDE.md §7); the shared-types
 * versions are what the runtime needs to know about identity, clock and geometry
 * ownership, and this is the world laid out inside each.
 *
 * `RegionDefinition` names the areas that belong to it by reference (SRS §7.1) — it does
 * not embed them, and it does not embed interiors either. Pairing an `AreaDefinition`
 * with the interiors its buildings open onto is a builder-level concern (see
 * `tools/region-builder`), because an interior is loaded separately from everything
 * else, and a schema-level type that always carried one would defeat that.
 *
 * Adding an area should be adding one of these plus its assets, and nothing else
 * (SRS §27.4). If a new area needs engine code, the design is wrong.
 */

import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import type { Area, Region } from '@carstasy/shared-types';
import type { Road, RoadNode } from './road.js';
import type { Building, PedestrianPath, SpawnPoint, Zone } from './surfaces.js';
import type { ParallaxLayer } from './parallax.js';
import type { Prop } from './props.js';

/** The playable map: one area's roads, paths, buildings, spawns, zones and depth structure. */
export interface AreaDefinition {
  /** Schema version, so a stale baked area package fails loudly rather than oddly. */
  schemaVersion: 1;
  /** The runtime area descriptor, verbatim from `@carstasy/shared-types`. */
  area: Area;
  /** Depth structure for this area (SRS §30A.3). */
  parallaxLayers: readonly ParallaxLayer[];
  roads: readonly Road[];
  /** Junctions lanes meet at. Empty on an area that is one straight corridor. */
  nodes: readonly RoadNode[];
  pedestrianPaths: readonly PedestrianPath[];
  buildings: readonly Building[];
  spawnPoints: readonly SpawnPoint[];
  zones: readonly Zone[];
  /** Generated (or, once pinned, authored) visual dressing (SRS §8A.3). */
  props: readonly Prop[];
}

/** The whole authored region: identity plus the areas inside it (SRS §7.1). */
export interface RegionDefinition {
  schemaVersion: 1;
  region: Region;
  areas: readonly AreaDefinition[];
}

/** Number of streaming chunks an area spans (P2-T5), area-local. */
export function chunkCount(area: AreaDefinition): number {
  return Math.ceil(area.area.widthM / CHUNK_WIDTH_M);
}

/**
 * Index of the chunk an area-local x falls in.
 *
 * Takes only `xM` because coordinates are area-local (SRS §7.2, §44.1): the caller
 * already knows which area's grid it is asking about, and chunk 0 always starts at that
 * area's own x = 0, never at a region-wide offset.
 */
export function chunkIndexAt(xM: number): number {
  return Math.floor(xM / CHUNK_WIDTH_M);
}

/** Area-local x bounds of a chunk, metres. */
export function chunkBounds(index: number): { startM: number; endM: number } {
  return { startM: index * CHUNK_WIDTH_M, endM: (index + 1) * CHUNK_WIDTH_M };
}

/** Every lane in the area, paired with the road that owns it. */
export function* eachLane(
  area: AreaDefinition,
): Generator<{ road: Road; lane: Road['lanes'][number] }> {
  for (const road of area.roads) {
    for (const lane of road.lanes) yield { road, lane };
  }
}

/** Find a lane and its road by id, or `null`. */
export function findLane(
  area: AreaDefinition,
  laneId: string,
): { road: Road; lane: Road['lanes'][number] } | null {
  for (const found of eachLane(area)) {
    if (found.lane.id === laneId) return found;
  }
  return null;
}
