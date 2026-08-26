import { describe, expect, it } from 'vitest';
import { createRng, createRngFromState, hashStringToSeed } from '../src/rng.js';

describe('createRng', () => {
  it('produces an identical sequence for an identical seed', () => {
    const a = createRng(12345);
    const b = createRng(12345);
    const drawA = Array.from({ length: 512 }, () => a.nextUint32());
    const drawB = Array.from({ length: 512 }, () => b.nextUint32());
    expect(drawA).toEqual(drawB);
  });

  it('produces different sequences for different seeds', () => {
    const a = Array.from({ length: 64 }, ((rng) => () => rng.nextUint32())(createRng(1)));
    const b = Array.from({ length: 64 }, ((rng) => () => rng.nextUint32())(createRng(2)));
    expect(a).not.toEqual(b);
  });

  it('decorrelates poor seeds, so seed 1 and seed 2 do not start alike', () => {
    // Raw xorshift seeded with small integers stays correlated for many outputs.
    // The SplitMix32 expansion is what prevents that; this guards against its removal.
    const a = createRng(1);
    const b = createRng(2);
    const firstA = a.nextUint32();
    const firstB = b.nextUint32();
    expect(firstA).not.toBe(firstB);
    // Differ in more than a couple of bits.
    const differingBits = ((firstA ^ firstB) >>> 0).toString(2).replace(/0/g, '').length;
    expect(differingBits).toBeGreaterThan(8);
  });

  it('never returns a float outside [0, 1)', () => {
    const rng = createRng('carstasy');
    for (let i = 0; i < 10000; i++) {
      const value = rng.nextFloat();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });

  it('keeps int() inclusive on both bounds', () => {
    const rng = createRng('bounds');
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) seen.add(rng.int(3, 6));
    expect([...seen].sort()).toEqual([3, 4, 5, 6]);
  });

  it('resumes an identical sequence from a saved state', () => {
    const rng = createRng('resume');
    for (let i = 0; i < 17; i++) rng.nextUint32();

    const snapshot = rng.getState();
    const expected = Array.from({ length: 32 }, () => rng.nextUint32());

    const resumed = createRngFromState(snapshot);
    expect(Array.from({ length: 32 }, () => resumed.nextUint32())).toEqual(expected);
  });

  it('forks independent but reproducible sub-streams', () => {
    const makeForks = () => {
      const parent = createRng('world');
      return {
        chunk: parent.fork('chunk:0').nextUint32(),
        weather: parent.fork('weather').nextUint32(),
      };
    };
    const first = makeForks();
    const second = makeForks();
    expect(first).toEqual(second);
    expect(first.chunk).not.toBe(first.weather);
  });

  it('shuffles reproducibly and preserves every element', () => {
    const source = Array.from({ length: 50 }, (_, i) => i);
    const a = createRng(99).shuffle([...source]);
    const b = createRng(99).shuffle([...source]);
    expect(a).toEqual(b);
    expect([...a].sort((x, y) => x - y)).toEqual(source);
  });

  it('rejects picking from an empty array rather than returning undefined', () => {
    expect(() => createRng(1).pick([])).toThrow(/empty/);
  });

  it('hashes strings to stable seeds', () => {
    expect(hashStringToSeed('losangeles')).toBe(hashStringToSeed('losangeles'));
    expect(hashStringToSeed('losangeles')).not.toBe(hashStringToSeed('tokyo'));
  });
});
