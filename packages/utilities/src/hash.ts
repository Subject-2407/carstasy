/**
 * Non-cryptographic hashing.
 *
 * Two jobs:
 *
 * 1. **Determinism testing.** `createStateHasher` reduces a simulation state to one
 *    32-bit value using the *exact bits* of each float, so the P1-T7 replay test can
 *    assert bit-for-bit equality rather than "close enough".
 * 2. **Asset tooling.** `crc32` is the checksum PNG chunks require, and `fnv1a32`
 *    gives stable ids for cache keys and seeds.
 */

/** FNV-1a, 32-bit. Stable across engines and runs. */
export function fnv1a32(text: string, seed = 0x811c9dc5): number {
  let hash = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (IEEE 802.3), as used by PNG chunks and zip. */
export function crc32(bytes: Uint8Array, seed = 0): number {
  let crc = (seed ^ 0xffffffff) >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = (CRC_TABLE[(crc ^ (bytes[i] as number)) & 0xff] as number) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Adler-32, as used by the zlib stream inside a PNG `IDAT`. */
export function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (let i = 0; i < bytes.length; i++) {
    a = (a + (bytes[i] as number)) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

/**
 * Accumulates a 32-bit hash of a simulation state.
 *
 * Floats are hashed by their raw 64-bit representation rather than by value, so a
 * difference of one unit in the last place is caught. That is the point: a replay
 * that drifts by 1e-16 on tick 1 has diverged, and the test must say so before the
 * error grows into a visible desync.
 */
export interface StateHasher {
  float(value: number): void;
  int(value: number): void;
  bool(value: boolean): void;
  text(value: string): void;
  /** Current accumulated hash as an unsigned 32-bit integer. */
  value(): number;
  /** Current accumulated hash as 8 lowercase hex characters. */
  hex(): string;
  reset(): void;
}

export function createStateHasher(seed = 0x811c9dc5): StateHasher {
  const scratch = new DataView(new ArrayBuffer(8));
  let hash = seed >>> 0;

  const mixUint32 = (value: number): void => {
    hash ^= value >>> 0;
    hash = Math.imul(hash, 0x01000193);
    hash = (hash ^ (hash >>> 16)) >>> 0;
  };

  return {
    float(value: number): void {
      // Normalize the two zeros so -0 and +0 hash alike; they are equal in the sim.
      scratch.setFloat64(0, value === 0 ? 0 : value, true);
      mixUint32(scratch.getUint32(0, true));
      mixUint32(scratch.getUint32(4, true));
    },
    int(value: number): void {
      mixUint32(value | 0);
    },
    bool(value: boolean): void {
      mixUint32(value ? 0x9e3779b9 : 0x85ebca6b);
    },
    text(value: string): void {
      mixUint32(fnv1a32(value));
    },
    value: () => hash >>> 0,
    hex: () => (hash >>> 0).toString(16).padStart(8, '0'),
    reset(): void {
      hash = seed >>> 0;
    },
  };
}
