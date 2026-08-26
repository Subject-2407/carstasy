import { describe, expect, it } from 'vitest';
import { curvePeak, findCurveProblem, samplePiecewiseLinear, sampleCurve } from '../src/curve.js';

const curve = [
  { x: 0, y: 10 },
  { x: 10, y: 30 },
  { x: 20, y: 20 },
];

describe('sampleCurve', () => {
  it('returns exact values at the defined points', () => {
    expect(sampleCurve(curve, 0)).toBe(10);
    expect(sampleCurve(curve, 10)).toBe(30);
    expect(sampleCurve(curve, 20)).toBe(20);
  });

  it('interpolates linearly between points', () => {
    expect(sampleCurve(curve, 5)).toBe(20);
    expect(sampleCurve(curve, 15)).toBe(25);
  });

  it('holds the endpoints rather than extrapolating', () => {
    // A torque curve must not invent power below idle or past the redline.
    expect(sampleCurve(curve, -100)).toBe(10);
    expect(sampleCurve(curve, 1000)).toBe(20);
  });

  it('handles degenerate curves', () => {
    expect(sampleCurve([], 5)).toBe(0);
    expect(sampleCurve([{ x: 3, y: 7 }], 5)).toBe(7);
  });

  it('finds the right segment in a long curve', () => {
    const long = Array.from({ length: 200 }, (_, i) => ({ x: i, y: i * 2 }));
    expect(sampleCurve(long, 137.5)).toBeCloseTo(275, 9);
  });
});

describe('samplePiecewiseLinear', () => {
  it('samples records that are not {x, y} pairs', () => {
    const torque = [
      { rpm: 800, torqueNm: 120 },
      { rpm: 4000, torqueNm: 220 },
    ];
    const value = samplePiecewiseLinear(
      torque,
      2400,
      (p) => p.rpm,
      (p) => p.torqueNm,
    );
    expect(value).toBeCloseTo(170, 9);
  });
});

describe('findCurveProblem', () => {
  const x = (p: { x: number; y: number }) => p.x;
  const y = (p: { x: number; y: number }) => p.y;

  it('accepts a well-formed curve', () => {
    expect(findCurveProblem(curve, x, y)).toBeNull();
  });

  it('rejects an empty curve', () => {
    expect(findCurveProblem([], x, y)).toMatch(/no points/);
  });

  it('rejects non-ascending x, which would break the binary search', () => {
    const bad = [
      { x: 0, y: 1 },
      { x: 5, y: 2 },
      { x: 5, y: 3 },
    ];
    expect(findCurveProblem(bad, x, y)).toMatch(/ascend/);
  });

  it('rejects non-finite values', () => {
    expect(findCurveProblem([{ x: 0, y: Number.NaN }], x, y)).toMatch(/finite/);
  });
});

describe('curvePeak', () => {
  it('finds the highest authored point', () => {
    expect(
      curvePeak(
        curve,
        (p) => p.x,
        (p) => p.y,
      ),
    ).toEqual({ x: 10, y: 30 });
  });

  it('returns zero for an empty curve', () => {
    expect(
      curvePeak(
        [],
        (p: { x: number; y: number }) => p.x,
        (p) => p.y,
      ),
    ).toEqual({ x: 0, y: 0 });
  });
});
