import { describe, expect, it } from 'vitest';
import { adler32, crc32, createStateHasher, fnv1a32 } from '../src/hash.js';

describe('crc32', () => {
  it('matches the reference vector for "123456789"', () => {
    const bytes = new TextEncoder().encode('123456789');
    expect(crc32(bytes)).toBe(0xcbf43926);
  });

  it('returns zero for empty input', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
  });
});

describe('adler32', () => {
  it('matches the reference vector for "Wikipedia"', () => {
    expect(adler32(new TextEncoder().encode('Wikipedia'))).toBe(0x11e60398);
  });
});

describe('fnv1a32', () => {
  it('is stable and distinguishes similar strings', () => {
    expect(fnv1a32('a')).toBe(fnv1a32('a'));
    expect(fnv1a32('a')).not.toBe(fnv1a32('b'));
    expect(fnv1a32('ab')).not.toBe(fnv1a32('ba'));
  });
});

describe('createStateHasher', () => {
  it('produces the same hash for the same sequence', () => {
    const build = () => {
      const hasher = createStateHasher();
      hasher.float(12.5);
      hasher.int(3);
      hasher.bool(true);
      hasher.text('asphalt');
      return hasher.hex();
    };
    expect(build()).toBe(build());
  });

  it('detects a one-ulp float difference', () => {
    // This is the whole point: a replay that drifts in the last bit has diverged,
    // and the determinism gate must fail before that error grows.
    const a = createStateHasher();
    const b = createStateHasher();
    const value = 42.123456789;
    a.float(value);
    b.float(value + Number.EPSILON * 32);
    expect(a.hex()).not.toBe(b.hex());
  });

  it('treats -0 and +0 as equal', () => {
    const a = createStateHasher();
    const b = createStateHasher();
    a.float(0);
    b.float(-0);
    expect(a.hex()).toBe(b.hex());
  });

  it('is order sensitive', () => {
    const a = createStateHasher();
    a.float(1);
    a.float(2);
    const b = createStateHasher();
    b.float(2);
    b.float(1);
    expect(a.hex()).not.toBe(b.hex());
  });

  it('emits eight hex characters', () => {
    const hasher = createStateHasher();
    hasher.int(0);
    expect(hasher.hex()).toMatch(/^[0-9a-f]{8}$/);
  });

  it('resets back to the seed value', () => {
    const hasher = createStateHasher();
    const initial = hasher.hex();
    hasher.float(1234);
    expect(hasher.hex()).not.toBe(initial);
    hasher.reset();
    expect(hasher.hex()).toBe(initial);
  });
});
