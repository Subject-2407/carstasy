import { describe, expect, it } from 'vitest';
import { NATIVE_HEIGHT, NATIVE_WIDTH } from '@carstasy/game-data';
import { computeIntegerScale } from '../src/game/pixel-scale.js';

describe('computeIntegerScale', () => {
  it('picks the largest whole-number scale that fits', () => {
    expect(computeIntegerScale(1280, 720)).toBe(2);
    expect(computeIntegerScale(1920, 1080)).toBe(3);
    expect(computeIntegerScale(2560, 1440)).toBe(4);
    expect(computeIntegerScale(640, 360)).toBe(1);
  });

  it('never returns a fractional scale, whatever the viewport', () => {
    // A 1-pixel line landing on 1.4 device pixels is what the design specification forbids;
    // letterboxing is the correct trade.
    for (let width = 640; width <= 3840; width += 7) {
      const scale = computeIntegerScale(width, 2160);
      expect(Number.isInteger(scale), `width ${width}`).toBe(true);
    }
  });

  it('is limited by the tighter axis', () => {
    // Wide but short: height decides.
    expect(computeIntegerScale(3840, 400)).toBe(1);
    // Tall but narrow: width decides.
    expect(computeIntegerScale(700, 2160)).toBe(1);
  });

  it('never drops below 1 on a viewport smaller than native', () => {
    // Overflowing is better than a downscaled, blurred pixel grid.
    expect(computeIntegerScale(320, 180)).toBe(1);
    expect(computeIntegerScale(0, 0)).toBe(1);
  });

  it('survives non-finite viewport values', () => {
    expect(computeIntegerScale(Number.NaN, 720)).toBe(1);
    expect(computeIntegerScale(1280, Number.POSITIVE_INFINITY)).toBe(1);
  });

  it('always yields a canvas that fits when the viewport is at least native size', () => {
    for (const [width, height] of [
      [640, 360],
      [1366, 768],
      [1440, 900],
      [1920, 1080],
      [2560, 1080],
      [3840, 2160],
    ] as const) {
      const scale = computeIntegerScale(width, height);
      expect(NATIVE_WIDTH * scale, `${width}x${height}`).toBeLessThanOrEqual(width);
      expect(NATIVE_HEIGHT * scale, `${width}x${height}`).toBeLessThanOrEqual(height);
    }
  });
});
