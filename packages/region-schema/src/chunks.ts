/**
 * What lives in a chunk (P2-T5).
 *
 * An area is streamed in `CHUNK_WIDTH_M` slices, so something has to answer "what is
 * in slice 7". Answering it here rather than in the renderer keeps the query pure and
 * shared: the server needs the same answer to decide what a joining player should be
 * told about, and two implementations of "overlaps chunk 7" would eventually disagree
 * at a boundary.
 *
 * Everything that spans a boundary appears in **every** chunk it touches. A 48 m
 * building straddling 128 m is in both, and both must draw it or it would vanish for
 * the width of a seam. De-duplicating on load is the streamer's job, not the query's.
 */

import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import { chunkBounds, chunkIndexAt } from './definition.js';
import type { AreaDefinition } from './definition.js';
import { intersectionsInSpan } from './intersection.js';
import type { Intersection } from './intersection.js';
import type { Prop } from './props.js';
import type { Road } from './road.js';
import type { Building, PedestrianPath, SpawnPoint, Zone } from './surfaces.js';

/** Everything a chunk has to draw and simulate. */
export interface ChunkContents {
  index: number;
  startM: number;
  endM: number;
  roads: readonly Road[];
  pedestrianPaths: readonly PedestrianPath[];
  buildings: readonly Building[];
  zones: readonly Zone[];
  spawnPoints: readonly SpawnPoint[];
  props: readonly Prop[];
  intersections: readonly Intersection[];
}

/** Whether two world-x spans overlap at all. Touching at a point counts. */
function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
  return aStart <= bEnd && bStart <= aEnd;
}

/** Every chunk index a world-x span touches, ascending. */
export function chunkSpan(startM: number, endM: number): readonly number[] {
  const first = chunkIndexAt(Math.min(startM, endM));
  const last = chunkIndexAt(Math.max(startM, endM));
  const indices: number[] = [];
  for (let index = first; index <= last; index++) indices.push(index);
  return indices;
}

/** The chunks a camera showing `fromM..toM` is looking at. */
export function visibleChunks(fromM: number, toM: number): readonly number[] {
  return chunkSpan(fromM, toM);
}

/** Everything overlapping one chunk. */
export function chunkContents(area: AreaDefinition, index: number): ChunkContents {
  const { startM, endM } = chunkBounds(index);

  return {
    index,
    startM,
    endM,
    roads: area.roads.filter((road) => overlaps(road.startM, road.endM, startM, endM)),
    pedestrianPaths: area.pedestrianPaths.filter((path) =>
      overlaps(path.startM, path.endM, startM, endM),
    ),
    buildings: area.buildings.filter((building) =>
      overlaps(building.xM, building.xM + building.widthM, startM, endM),
    ),
    zones: area.zones.filter((zone) => overlaps(zone.startM, zone.endM, startM, endM)),
    /*
     * By clearance rather than by centre: a junction whose kerb return reaches into
     * this chunk has to be drawn by it, or the pavement either side of a mouth on a
     * seam comes back and the mouth does not.
     */
    intersections: intersectionsInSpan(area.intersections, startM, endM),
    // A spawn point is a position, so it belongs to exactly the chunk it falls in.
    spawnPoints: area.spawnPoints.filter((spawn) => chunkIndexAt(spawn.xM) === index),
    // Same for a prop: it has a position, not an extent.
    props: area.props.filter((prop) => chunkIndexAt(prop.xM) === index),
  };
}

/** Whether a chunk has anything in it at all. */
export function isChunkEmpty(contents: ChunkContents): boolean {
  return (
    contents.roads.length === 0 &&
    contents.pedestrianPaths.length === 0 &&
    contents.buildings.length === 0 &&
    contents.zones.length === 0 &&
    contents.spawnPoints.length === 0 &&
    contents.props.length === 0 &&
    contents.intersections.length === 0
  );
}

/**
 * How many chunks an area occupies, and the last valid index.
 *
 * An area 512 m wide has chunks 0 through 3; asking for chunk 4 is not an error, it
 * is simply empty, but a streamer should not bother.
 */
export function chunkRange(area: AreaDefinition): { first: number; last: number } {
  return { first: 0, last: Math.max(0, Math.ceil(area.area.widthM / CHUNK_WIDTH_M) - 1) };
}
