import { describe, expect, it } from 'vitest';
import {
  approxEqual,
  clamp,
  clamp01,
  invLerp,
  kphToMetresPerSecond,
  lerp,
  metresPerSecondToKph,
  moveTowards,
  normalizeZero,
  radPerSecondToRpm,
  remapClamped,
  rpmToRadPerSecond,
  sign,
  signNonZero,
  smoothstep,
  snapToPixel,
  wrap,
} from '../src/math.js';

describe('clamping and interpolation', () => {
  it('clamps to the given range', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-5, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
    expect(clamp01(1.4)).toBe(1);
  });

  it('lerps without clamping and inverts exactly', () => {
    expect(lerp(0, 10, 0.25)).toBe(2.5);
    expect(lerp(0, 10, 2)).toBe(20);
    expect(invLerp(0, 10, 2.5)).toBe(0.25);
  });

  it('returns 0 from invLerp on a zero-width range instead of dividing by zero', () => {
    expect(invLerp(5, 5, 5)).toBe(0);
    expect(Number.isFinite(invLerp(5, 5, 9))).toBe(true);
  });

  it('remaps and clamps to the destination range', () => {
    expect(remapClamped(5, 0, 10, 100, 200)).toBe(150);
    expect(remapClamped(-5, 0, 10, 100, 200)).toBe(100);
    expect(remapClamped(50, 0, 10, 100, 200)).toBe(200);
  });

  it('smoothsteps with flat ends', () => {
    expect(smoothstep(0, 1, 0)).toBe(0);
    expect(smoothstep(0, 1, 1)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBe(0.5);
  });
});

describe('moveTowards', () => {
  it('steps by at most maxDelta', () => {
    expect(moveTowards(0, 10, 3)).toBe(3);
    expect(moveTowards(10, 0, 3)).toBe(7);
  });

  it('lands exactly on the target without overshooting', () => {
    expect(moveTowards(9, 10, 3)).toBe(10);
    expect(moveTowards(-9, -10, 3)).toBe(-10);
  });

  it('reaches the target in a predictable number of fixed steps', () => {
    // Determinism depends on this being rate-limited rather than exponential.
    let value = 0;
    let steps = 0;
    while (value !== 1 && steps < 100) {
      value = moveTowards(value, 1, 0.25);
      steps++;
    }
    expect(steps).toBe(4);
  });
});

describe('sign helpers', () => {
  it('distinguishes zero from a forced direction', () => {
    expect(sign(-3)).toBe(-1);
    expect(sign(0)).toBe(0);
    expect(sign(3)).toBe(1);
    expect(signNonZero(0)).toBe(1);
    expect(signNonZero(-0.0001)).toBe(-1);
  });
});

describe('wrap', () => {
  it('wraps negatives into the positive range', () => {
    expect(wrap(370, 360)).toBe(10);
    expect(wrap(-10, 360)).toBe(350);
    expect(wrap(0, 360)).toBe(0);
  });
});

describe('snapToPixel', () => {
  it('rounds to whole native pixels', () => {
    expect(snapToPixel(10.4)).toBe(10);
    expect(snapToPixel(10.5)).toBe(11);
    expect(snapToPixel(-10.4)).toBe(-10);
  });
});

describe('unit conversions', () => {
  it('round-trips speed', () => {
    expect(metresPerSecondToKph(10)).toBeCloseTo(36, 9);
    expect(kphToMetresPerSecond(36)).toBeCloseTo(10, 9);
  });

  it('round-trips angular speed', () => {
    expect(radPerSecondToRpm(rpmToRadPerSecond(3000))).toBeCloseTo(3000, 9);
  });

  it('maps 60 rpm to 2*pi rad/s', () => {
    expect(rpmToRadPerSecond(60)).toBeCloseTo(Math.PI * 2, 12);
  });
});

describe('approxEqual', () => {
  it('tolerates floating point noise', () => {
    expect(approxEqual(0.1 + 0.2, 0.3)).toBe(true);
    expect(approxEqual(0.1, 0.2)).toBe(false);
  });
});

describe('normalizeZero', () => {
  it('collapses negative zero', () => {
    expect(Object.is(normalizeZero(-0), 0)).toBe(true);
    expect(Object.is(normalizeZero(0), 0)).toBe(true);
  });

  it('leaves every other value alone', () => {
    for (const value of [-5, -0.001, 1e-12, 3, Number.POSITIVE_INFINITY]) {
      expect(normalizeZero(value)).toBe(value);
    }
  });

  it('passes NaN through rather than pretending it is zero', () => {
    expect(Number.isNaN(normalizeZero(Number.NaN))).toBe(true);
  });
});
