import { describe, expect, it } from 'vitest';
import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import {
  chunkBounds,
  chunkContents,
  chunkIndexAt,
  chunkRange,
  chunkSpan,
  isChunkEmpty,
  visibleChunks,
} from '../src/index.js';
import type { Building, RegionDefinition } from '../src/index.js';
import { validRegion } from './fixture.js';

/** The fixture with its collections mutable, so a test can move one building. */
type Editable = Omit<RegionDefinition, 'buildings'> & { buildings: Building[] };

const definition = validRegion() as Editable;

describe('chunk arithmetic', () => {
  it('lists every chunk a span touches', () => {
    expect(chunkSpan(0, 10)).toEqual([0]);
    expect(chunkSpan(0, CHUNK_WIDTH_M)).toEqual([0, 1]);
    expect(chunkSpan(CHUNK_WIDTH_M * 2.5, CHUNK_WIDTH_M * 0.5)).toEqual([0, 1, 2]);
  });

  it('reports the chunks a camera is looking at', () => {
    expect(visibleChunks(300, 340)).toEqual([2]);
  });

  it('knows how many chunks the region occupies', () => {
    // 512 m at 128 m per chunk is exactly four: indices 0 through 3.
    expect(chunkRange(definition)).toEqual({ first: 0, last: 3 });
    expect(chunkBounds(3)).toEqual({ startM: 384, endM: 512 });
  });
});

describe('chunk contents', () => {
  it('includes everything that overlaps, not only what starts inside', () => {
    /*
     * A road spanning 0..400 m belongs to chunks 0 through 3, not only chunk 0. The
     * alternative — assigning by start position — makes a long road vanish the moment
     * the camera leaves the chunk it began in.
     */
    for (const index of [0, 1, 2, 3]) {
      expect(chunkContents(definition, index).roads.map((road) => road.id)).toContain('road_main');
    }
  });

  it('puts an object that straddles a boundary in both chunks', () => {
    /*
     * Deliberate duplication. A 48 m block starting at 240 m crosses the 256 m
     * boundary, and both chunks have to carry it or it would disappear for the width
     * of a seam. De-duplicating is the streamer's job, not the query's.
     */
    const straddling = structuredClone(definition) as typeof definition;
    straddling.buildings[2]!.xM = 240;

    expect(chunkContents(straddling, 1).buildings.map((b) => b.id)).toContain('building_block');
    expect(chunkContents(straddling, 2).buildings.map((b) => b.id)).toContain('building_block');
    // And a block that fits inside one chunk appears in only that one.
    expect(chunkContents(definition, 1).buildings.map((b) => b.id)).toContain('building_block');
    expect(chunkContents(definition, 2).buildings.map((b) => b.id)).not.toContain('building_block');
  });

  it('puts a spawn point in exactly the chunk it falls in', () => {
    // A position has no extent, so it belongs to one chunk and no other.
    expect(chunkContents(definition, 0).spawnPoints.map((spawn) => spawn.id)).toEqual([
      'spawn_default',
      'spawn_arrival',
      'spawn_park',
    ]);
    expect(chunkContents(definition, 1).spawnPoints).toEqual([]);
    expect(chunkIndexAt(64)).toBe(0);
  });

  it('carries the zones that overlap it', () => {
    // The underpass runs 260..300 m, which is chunk 2.
    expect(chunkContents(definition, 2).zones.map((zone) => zone.id)).toEqual(['zone_underpass']);
    expect(chunkContents(definition, 0).zones).toEqual([]);
  });

  it('reports an empty chunk beyond the region', () => {
    const beyond = chunkContents(definition, 9);
    expect(isChunkEmpty(beyond)).toBe(true);
    expect(isChunkEmpty(chunkContents(definition, 0))).toBe(false);
  });

  it('carries a crossing only in the chunk it occupies', () => {
    expect(chunkContents(definition, 0).pedestrianPaths.map((path) => path.id)).toEqual([
      'path_main_north',
      'path_crossing_a',
    ]);
    expect(chunkContents(definition, 2).pedestrianPaths.map((path) => path.id)).toEqual([
      'path_main_north',
    ]);
  });
});
