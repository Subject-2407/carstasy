/**
 * Seeded pseudo-random number generation.
 *
 * `Math.random()` is forbidden anywhere a result must be reproducible — the physics
 * sim, procedural asset generation, and anything the server must be able to
 * re-derive (CLAUDE.md invariant 2). Use a `Rng` instead: same seed, same sequence,
 * on every machine and in every engine.
 *
 * The generator is Marsaglia's xorshift128. It is fast, has a 2^128-1 period, and
 * uses only 32-bit integer operations, so it is bit-identical everywhere.
 */

/** The four 32-bit state words. Serializable, so a stream can be saved and resumed. */
export interface RngState {
  x: number;
  y: number;
  z: number;
  w: number;
}

export interface Rng {
  /** Next raw 32-bit unsigned integer. */
  nextUint32(): number;
  /** Next float in `[0, 1)`, with 32 bits of entropy. */
  nextFloat(): number;
  /** Next float in `[min, max)`. */
  range(min: number, max: number): number;
  /** Next integer in `[min, max]`, inclusive on both ends. */
  int(min: number, max: number): number;
  /** `true` with probability `probability`. */
  chance(probability: number): boolean;
  /** Uniformly pick one element. Throws on an empty array. */
  pick<T>(items: readonly T[]): T;
  /** In-place Fisher-Yates shuffle, returning the same array. */
  shuffle<T>(items: T[]): T[];
  /**
   * Derive an independent stream from the current state.
   *
   * Use this to give each generator, entity or chunk its own sub-stream, so adding a
   * consumer somewhere else cannot shift everyone's sequence.
   */
  fork(label?: string): Rng;
  /** Snapshot the state. */
  getState(): RngState;
  /** Restore a snapshot. */
  setState(state: RngState): void;
}

/**
 * SplitMix32 — used to expand a single seed into well-distributed state words.
 * A poor seed (say `1`) otherwise leaves xorshift correlated for many outputs.
 */
function splitMix32(seed: number): () => number {
  let state = seed | 0;
  return () => {
    state = (state + 0x9e3779b9) | 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 16), 0x21f0aaad);
    z = Math.imul(z ^ (z >>> 15), 0x735a2d97);
    return (z ^ (z >>> 15)) >>> 0;
  };
}

/** FNV-1a over a string, used to turn a text seed into a numeric one. */
export function hashStringToSeed(text: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function stateFromSeed(seed: number | string): RngState {
  const numeric = typeof seed === 'string' ? hashStringToSeed(seed) : seed | 0;
  const next = splitMix32(numeric);
  const state: RngState = { x: next(), y: next(), z: next(), w: next() };
  // xorshift is stuck at zero if every word is zero.
  if ((state.x | state.y | state.z | state.w) === 0) state.x = 0x9e3779b9;
  return state;
}

/** Create a generator from a numeric or string seed. */
export function createRng(seed: number | string): Rng {
  return createRngFromState(stateFromSeed(seed));
}

/** Create a generator from an explicit state snapshot. */
export function createRngFromState(initial: RngState): Rng {
  let { x, y, z, w } = initial;

  function nextUint32(): number {
    const t = x ^ (x << 11);
    x = y;
    y = z;
    z = w;
    w = (w ^ (w >>> 19) ^ t ^ (t >>> 8)) >>> 0;
    return w;
  }

  const rng: Rng = {
    nextUint32,
    // 2^-32 keeps the result strictly below 1.
    nextFloat: () => nextUint32() * 2.3283064365386963e-10,
    range: (min, max) => min + rng.nextFloat() * (max - min),
    int: (min, max) => min + Math.floor(rng.nextFloat() * (max - min + 1)),
    chance: (probability) => rng.nextFloat() < probability,
    pick: <T,>(items: readonly T[]): T => {
      if (items.length === 0) throw new Error('Rng.pick: cannot pick from an empty array');
      return items[Math.floor(rng.nextFloat() * items.length)] as T;
    },
    shuffle: <T,>(items: T[]): T[] => {
      for (let i = items.length - 1; i > 0; i--) {
        const j = Math.floor(rng.nextFloat() * (i + 1));
        const swap = items[i] as T;
        items[i] = items[j] as T;
        items[j] = swap;
      }
      return items;
    },
    fork: (label?: string): Rng => {
      const salt = label === undefined ? 0 : hashStringToSeed(label);
      return createRngFromState({
        x: (nextUint32() ^ salt) >>> 0,
        y: nextUint32(),
        z: (nextUint32() ^ Math.imul(salt, 0x85ebca6b)) >>> 0,
        w: nextUint32(),
      });
    },
    getState: () => ({ x, y, z, w }),
    setState: (state: RngState) => {
      x = state.x;
      y = state.y;
      z = state.z;
      w = state.w;
    },
  };

  return rng;
}
