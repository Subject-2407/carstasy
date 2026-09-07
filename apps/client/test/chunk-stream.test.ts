import { describe, expect, it, vi } from 'vitest';
import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import {
  ChunkStreamer,
  DEFAULT_PRELOAD_CHUNKS,
  chunkDiff,
  isChunkVisible,
  requiredChunks,
} from '../src/game/chunk-stream.js';
import type { ChunkSource } from '../src/game/chunk-stream.js';
import { ObjectPool } from '../src/game/object-pool.js';

/** A world position expressed as a fraction along a chunk, for readable tests. */
const inChunk = (index: number, fraction = 0.5): number => (index + fraction) * CHUNK_WIDTH_M;

/** A camera showing the canonical 40 m view, centred where it is asked to be. */
const view = (centreM: number): [number, number] => [centreM - 20, centreM + 20];

describe('requiredChunks', () => {
  it('keeps a margin of chunks beyond what is visible', () => {
    // A chunk built the frame it appears is a chunk built too late; one chunk of
    // margin is three or four seconds of warning at motorway speed.
    expect(requiredChunks(...view(inChunk(5)))).toEqual([4, 5, 6]);
    expect(DEFAULT_PRELOAD_CHUNKS).toBe(1);
  });

  it('covers both chunks when the view straddles a boundary', () => {
    const boundary = 3 * CHUNK_WIDTH_M;
    expect(requiredChunks(boundary - 5, boundary + 5)).toEqual([1, 2, 3, 4]);
  });

  it('never asks for a chunk outside the region', () => {
    expect(requiredChunks(...view(inChunk(0, 0.1)), { firstChunk: 0, lastChunk: 3 })).toEqual([0, 1]);
    expect(requiredChunks(...view(inChunk(3, 0.9)), { firstChunk: 0, lastChunk: 3 })).toEqual([2, 3]);
  });

  it('takes the view in either order', () => {
    expect(requiredChunks(inChunk(5), inChunk(4))).toEqual(requiredChunks(inChunk(4), inChunk(5)));
  });
});

describe('chunkDiff', () => {
  it('loads what is missing and drops what is no longer wanted', () => {
    expect(chunkDiff([1, 2, 3], [3, 4, 5])).toEqual({ load: [4, 5], unload: [1, 2] });
  });

  it('keeps a chunk the wider retention window still covers', () => {
    // The hysteresis: only 3 and 4 are wanted, but 2 and 5 are still held, so nothing
    // is dropped.
    expect(chunkDiff([2, 3, 4, 5], [3, 4], [2, 3, 4, 5])).toEqual({ load: [], unload: [] });
  });
});

describe('isChunkVisible', () => {
  it('separates being resident from being on screen', () => {
    expect(isChunkVisible(5, ...view(inChunk(5)))).toBe(true);
    // Chunk 4 is held by the preload margin but the camera is nowhere near it.
    expect(isChunkVisible(4, ...view(inChunk(5)))).toBe(false);
  });
});

describe('ChunkStreamer', () => {
  /** A source that records what it was asked to do. */
  function recordingSource(): ChunkSource<{ index: number }> & {
    loads: number[];
    unloads: number[];
    hidden: Set<number>;
  } {
    const loads: number[] = [];
    const unloads: number[] = [];
    const hidden = new Set<number>();
    return {
      loads,
      unloads,
      hidden,
      load(index) {
        loads.push(index);
        return { index };
      },
      unload(index) {
        unloads.push(index);
      },
      setVisible(index, _content, visible) {
        if (visible) hidden.delete(index);
        else hidden.add(index);
      },
    };
  }

  it('builds a chunk exactly once however many frames sit on it', () => {
    const source = recordingSource();
    const streamer = new ChunkStreamer(source);
    for (let frame = 0; frame < 10; frame++) streamer.update(...view(inChunk(5)));
    expect(source.loads).toEqual([4, 5, 6]);
    expect(source.unloads).toEqual([]);
  });

  it('loads ahead and unloads behind as the camera drives on', () => {
    const source = recordingSource();
    const streamer = new ChunkStreamer(source);
    streamer.update(...view(inChunk(5)));
    expect(streamer.residentChunks).toEqual([4, 5, 6]);

    streamer.update(...view(inChunk(7)));
    expect(source.loads).toEqual([4, 5, 6, 7, 8]);
    // 4 falls outside the wider retention window of 5..9; 5 and 6 are still held.
    expect(streamer.residentChunks).toEqual([5, 6, 7, 8]);
    expect(source.unloads).toEqual([4]);
  });

  it('does not thrash when the camera oscillates on a boundary', () => {
    /*
     * The failure hysteresis exists for. With a single threshold a camera sitting on
     * a chunk edge loads and unloads the same chunk every other frame — the most
     * expensive thing the streamer can do, and it looks like a mysterious stutter in
     * one specific place on the map.
     */
    const source = recordingSource();
    const streamer = new ChunkStreamer(source);
    const boundary = 6 * CHUNK_WIDTH_M;
    for (let frame = 0; frame < 40; frame++) {
      const nudge = frame % 2 === 0 ? -1 : 1;
      streamer.update(boundary + nudge - 20, boundary + nudge + 20);
    }
    expect(source.unloads).toEqual([]);
    expect(new Set(source.loads).size).toBe(source.loads.length);
  });

  it('hides a resident chunk that is off screen', () => {
    // Residency and visibility are different questions. A chunk held by the preload
    // margin is built and not drawn — drawing it would waste the work the margin
    // exists to spread out.
    const source = recordingSource();
    const streamer = new ChunkStreamer(source);
    streamer.update(...view(inChunk(5)));
    expect([...source.hidden].sort((a, b) => a - b)).toEqual([4, 6]);
  });

  it('clamps to the region rather than streaming past its edges', () => {
    const source = recordingSource();
    const streamer = new ChunkStreamer(source, { firstChunk: 0, lastChunk: 2 });
    streamer.update(...view(inChunk(0, 0.05)));
    expect(streamer.residentChunks).toEqual([0, 1]);
  });

  it('gives everything back on clear', () => {
    const source = recordingSource();
    const streamer = new ChunkStreamer(source);
    streamer.update(...view(inChunk(5)));
    streamer.clear();
    expect(source.unloads.sort((a, b) => a - b)).toEqual([4, 5, 6]);
    expect(streamer.residentChunks).toEqual([]);
  });
});

describe('ChunkStreamer builds a chunk across frames', () => {
  /**
   * A source whose chunks take a fixed number of slices to build.
   *
   * `advance` does one unit of work per call and reports whether it finished, which is
   * the whole contract the streamer relies on — it never inspects the content.
   */
  function slicedSource(slices: number): ChunkSource<{ index: number; done: number }> & {
    loads: number[];
    unloads: number[];
    deadlines: number[];
  } {
    const loads: number[] = [];
    const unloads: number[] = [];
    const deadlines: number[] = [];
    return {
      loads,
      unloads,
      deadlines,
      load(index) {
        loads.push(index);
        return { index, done: 0 };
      },
      advance(_index, content, deadline) {
        deadlines.push(deadline);
        content.done++;
        return content.done >= slices;
      },
      unload(index) {
        unloads.push(index);
      },
    };
  }

  it('does no building in load, so crossing a boundary is not a frame that builds a chunk', () => {
    /*
     * The point of the whole arrangement. `load` used to generate the fill and create
     * every display object for the chunk, in one call, inside the frame that crossed the
     * boundary — five to fifteen milliseconds of a sixteen-millisecond budget.
     */
    const source = slicedSource(4);
    const streamer = new ChunkStreamer(source);
    streamer.update(0, 10, 0);
    expect(source.loads.length).toBeGreaterThan(0);
    // Budget of zero: nothing off screen was advanced at all.
    const offScreen = source.deadlines.filter((deadline) => deadline !== Infinity);
    expect(offScreen).toHaveLength(0);
  });

  it('finishes a part-built chunk over successive frames', () => {
    const source = slicedSource(3);
    const streamer = new ChunkStreamer(source);
    for (let frame = 0; frame < 8; frame++) streamer.update(0, 10, 5);
    const content = streamer.contentOf(0);
    expect(content?.done).toBeGreaterThanOrEqual(3);
  });

  it('finishes a chunk that is already on screen without waiting for a budget', () => {
    /*
     * The safety valve. A chunk the player can see must never be half-drawn, so it is
     * advanced with no deadline at all — the preload margin is what makes that rare, and
     * one long frame is better than a street with holes in it.
     */
    const source = slicedSource(2);
    const streamer = new ChunkStreamer(source);
    streamer.update(0, 10, 0);
    expect(source.deadlines).toContain(Infinity);
  });

  it('hands back a chunk that was still being built', () => {
    // Unloading mid-build must not leak: whatever was borrowed is on the content
    // already, so the source gets the same call it would for a finished chunk.
    const source = slicedSource(1000);
    const streamer = new ChunkStreamer(source, { preloadChunks: 0, unloadMarginChunks: 0 });
    streamer.update(0, 10, 1);
    streamer.update(100_000, 100_010, 1);
    expect(source.unloads).toContain(0);
  });
});

describe('ObjectPool', () => {
  interface Sprite {
    visible: boolean;
    x: number;
  }

  const options = () => ({
    create: (): Sprite => ({ visible: true, x: 0 }),
    reset: (sprite: Sprite) => {
      sprite.visible = true;
      sprite.x = 0;
    },
    dispose: vi.fn(),
  });

  it('reuses a returned object instead of making another', () => {
    const pool = new ObjectPool(options());
    const first = pool.acquire();
    pool.release(first);
    expect(pool.acquire()).toBe(first);
    expect(pool.created).toBe(1);
  });

  it('resets what it hands out', () => {
    /*
     * The single most common pooling bug: a recycled object still invisible, still
     * tinted, or still at the old position for one frame. Resetting on the way *out*
     * rather than on the way in means an object is correct even when it was returned
     * by a code path that forgot to tidy up.
     */
    const pool = new ObjectPool(options());
    const sprite = pool.acquire();
    sprite.visible = false;
    sprite.x = 900;
    pool.release(sprite);
    expect(pool.acquire()).toEqual({ visible: true, x: 0 });
  });

  it('builds its prewarm up front, before anything asks', () => {
    const pool = new ObjectPool({ ...options(), prewarm: 8 });
    expect(pool.created).toBe(8);
    expect(pool.available).toBe(8);
    expect(pool.live).toBe(0);
  });

  it('disposes past its idle cap rather than growing to the session high-water mark', () => {
    const config = { ...options(), maxIdle: 2 };
    const pool = new ObjectPool(config);
    const sprites = [pool.acquire(), pool.acquire(), pool.acquire(), pool.acquire()];
    pool.releaseAll(sprites);
    expect(pool.available).toBe(2);
    expect(config.dispose).toHaveBeenCalledTimes(2);
  });

  it('tracks live and available counts, so a leak is visible', () => {
    const pool = new ObjectPool(options());
    const first = pool.acquire();
    pool.acquire();
    expect(pool.live).toBe(2);
    pool.release(first);
    expect(pool.live).toBe(1);
    expect(pool.available).toBe(1);
  });

  it('drains its idle objects', () => {
    const config = options();
    const pool = new ObjectPool({ ...config, prewarm: 3 });
    pool.drain();
    expect(pool.available).toBe(0);
    expect(config.dispose).toHaveBeenCalledTimes(3);
  });
});
