/**
 * Chunk streaming (P2-T5).
 *
 * The world arrives in `CHUNK_WIDTH_M` slices, loaded and unloaded as the camera
 * moves. No Phaser here either: the streamer is generic over whatever a chunk's
 * contents turn out to be, and the scene supplies a source that builds display
 * objects. That keeps the load/unload logic — the part with the off-by-one errors in
 * it — testable without a browser.
 *
 * Two policies do most of the work and both are about *not* thrashing.
 *
 * A margin of chunks beyond the view is kept resident, so a chunk is built before it
 * is visible rather than in the frame it appears. And unloading uses a wider window
 * than loading: with one threshold, a camera oscillating on a boundary loads and
 * unloads the same chunk every other frame, which is the most expensive thing the
 * streamer can possibly do.
 */

import { CHUNK_WIDTH_M } from '@carstasy/game-data';
import { chunkBounds, chunkIndexAt } from '@carstasy/region-schema';

/**
 * Chunks kept resident beyond the visible range.
 *
 * One is enough at this scale. The camera shows 40 m of a 128 m chunk, so a full
 * chunk of margin is between three and four seconds of warning at motorway speed.
 */
export const DEFAULT_PRELOAD_CHUNKS = 1;

/**
 * Extra chunks kept before unloading, on top of the preload margin.
 *
 * The hysteresis. Loading at a distance of 1 and unloading at 2 means a camera
 * sitting exactly on a boundary settles instead of thrashing.
 */
export const DEFAULT_UNLOAD_MARGIN_CHUNKS = 1;

export interface ChunkWindowOptions {
  preloadChunks?: number;
  /** Clamp to the region's own extent, so the streamer never asks for chunk -1. */
  firstChunk?: number;
  lastChunk?: number;
}

/** The chunks that should be resident for a camera showing `fromM..toM`. */
export function requiredChunks(
  fromM: number,
  toM: number,
  options: ChunkWindowOptions = {},
): readonly number[] {
  const margin = options.preloadChunks ?? DEFAULT_PRELOAD_CHUNKS;
  const first = options.firstChunk ?? Number.NEGATIVE_INFINITY;
  const last = options.lastChunk ?? Number.POSITIVE_INFINITY;

  const low = Math.max(chunkIndexAt(Math.min(fromM, toM)) - margin, first);
  const high = Math.min(chunkIndexAt(Math.max(fromM, toM)) + margin, last);

  const indices: number[] = [];
  for (let index = low; index <= high; index++) indices.push(index);
  return indices;
}

export interface ChunkDiff {
  load: readonly number[];
  unload: readonly number[];
}

/**
 * What to load and what to drop.
 *
 * `keep` is the wider set that survives unloading. Passing the same set for both
 * gives a streamer with no hysteresis, which is worth being able to do in a test and
 * is never what you want at runtime.
 */
export function chunkDiff(
  resident: Iterable<number>,
  required: readonly number[],
  keep: readonly number[] = required,
): ChunkDiff {
  const current = new Set(resident);
  const wanted = new Set(required);
  const retained = new Set(keep);

  return {
    load: required.filter((index) => !current.has(index)),
    unload: [...current].filter((index) => !wanted.has(index) && !retained.has(index)).sort((a, b) => a - b),
  };
}

/** Monotonic milliseconds. Matches the clock the sources measure their deadlines on. */
const nowMs = (): number => (typeof performance === 'undefined' ? Date.now() : performance.now());

/** Whether a chunk overlaps the visible range at all, for per-frame culling. */
export function isChunkVisible(index: number, fromM: number, toM: number): boolean {
  const bounds = chunkBounds(index);
  return bounds.startM <= toM && fromM <= bounds.endM;
}

/**
 * Builds and tears down the contents of one chunk.
 *
 * The seam between the streamer and whatever is actually being drawn. A scene's
 * implementation borrows display objects from a pool in `load` and gives them back in
 * `unload`; a test's implementation counts calls.
 */
export interface ChunkSource<TContent> {
  load(index: number, bounds: { startM: number; endM: number }): TContent;
  unload(index: number, content: TContent): void;
  /** Called each frame for a resident chunk, so it can hide what is off screen. */
  setVisible?(index: number, content: TContent, visible: boolean): void;
  /**
   * Build a little more of a chunk, returning `true` when it is finished.
   *
   * Optional: a source without it builds everything in `load`, which is what this one
   * used to do and what a test fixture still does. A source *with* it is expected to
   * return quickly from `load` and do the real work here, a slice per frame, so that
   * crossing a chunk boundary is not a frame that builds a whole chunk.
   *
   * `deadline` is monotonic milliseconds, and `Infinity` means finish now.
   */
  advance?(index: number, content: TContent, deadline: number): boolean;
}

export interface ChunkStreamerOptions extends ChunkWindowOptions {
  unloadMarginChunks?: number;
}

export interface StreamUpdate {
  loaded: readonly number[];
  unloaded: readonly number[];
  resident: readonly number[];
}

export class ChunkStreamer<TContent> {
  private readonly loaded = new Map<number, TContent>();
  private readonly preloadChunks: number;
  private readonly unloadMarginChunks: number;
  private readonly firstChunk: number | undefined;
  private readonly lastChunk: number | undefined;

  constructor(
    private readonly source: ChunkSource<TContent>,
    options: ChunkStreamerOptions = {},
  ) {
    this.preloadChunks = options.preloadChunks ?? DEFAULT_PRELOAD_CHUNKS;
    this.unloadMarginChunks = options.unloadMarginChunks ?? DEFAULT_UNLOAD_MARGIN_CHUNKS;
    this.firstChunk = options.firstChunk;
    this.lastChunk = options.lastChunk;
  }

  private windowOptions(margin: number): ChunkWindowOptions {
    const options: ChunkWindowOptions = { preloadChunks: margin };
    if (this.firstChunk !== undefined) options.firstChunk = this.firstChunk;
    if (this.lastChunk !== undefined) options.lastChunk = this.lastChunk;
    return options;
  }

  /**
   * Bring the resident set in line with what the camera can see.
   *
   * `buildBudgetMs` is how long this frame may spend continuing part-built chunks. It is
   * shared across all of them and is a *budget*, not a guarantee: a chunk that is on
   * screen and still unfinished ignores it entirely, because the margin exists so that
   * cannot happen and a half-drawn street is worse than one long frame.
   */
  update(fromM: number, toM: number, buildBudgetMs = 0): StreamUpdate {
    const required = requiredChunks(fromM, toM, this.windowOptions(this.preloadChunks));
    const keep = requiredChunks(
      fromM,
      toM,
      this.windowOptions(this.preloadChunks + this.unloadMarginChunks),
    );

    const diff = chunkDiff(this.loaded.keys(), required, keep);

    for (const index of diff.load) {
      this.loaded.set(index, this.source.load(index, chunkBounds(index)));
    }
    for (const index of diff.unload) {
      const content = this.loaded.get(index);
      if (content === undefined) continue;
      this.source.unload(index, content);
      this.loaded.delete(index);
    }

    /*
     * Continue whatever is still being built, before culling, so that anything finished
     * this frame gets its visibility set in the same frame rather than a frame later.
     *
     * The budget is spent in residency order, which is near enough to nearest-first: a
     * chunk the player is about to reach is adjacent to the one they are in. A chunk
     * already on screen jumps the queue with no deadline at all.
     */
    const advance = this.source.advance;
    if (advance !== undefined) {
      const deadline = nowMs() + buildBudgetMs;
      for (const [index, content] of this.loaded) {
        if (isChunkVisible(index, fromM, toM)) {
          advance.call(this.source, index, content, Infinity);
        } else if (nowMs() < deadline) {
          advance.call(this.source, index, content, deadline);
        }
      }
    }

    /*
     * Culling is separate from residency and runs every frame. A chunk held by the
     * preload margin is built but off screen, and drawing it would waste exactly the
     * work the margin exists to spread out.
     */
    if (this.source.setVisible !== undefined) {
      for (const [index, content] of this.loaded) {
        this.source.setVisible(index, content, isChunkVisible(index, fromM, toM));
      }
    }

    return { loaded: diff.load, unloaded: diff.unload, resident: [...this.loaded.keys()].sort((a, b) => a - b) };
  }

  /** Chunk indices currently built, ascending. */
  get residentChunks(): readonly number[] {
    return [...this.loaded.keys()].sort((a, b) => a - b);
  }

  /**
   * The content of every resident chunk.
   *
   * For a caller that has to touch all of it each frame — animating the street
   * furniture inside the loaded chunks, say. Returns the live values rather than
   * copies, so a consumer may read them and must not hold them past an unload.
   */
  get residentContents(): Iterable<TContent> {
    return this.loaded.values();
  }

  contentOf(index: number): TContent | null {
    return this.loaded.get(index) ?? null;
  }

  /** Tear everything down, giving every chunk back to the source. */
  clear(): void {
    for (const [index, content] of this.loaded) this.source.unload(index, content);
    this.loaded.clear();
  }
}

/** World metres per chunk. Re-exported so a streamer's caller needs one import. */
export { CHUNK_WIDTH_M };
