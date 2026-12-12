import { describe, expect, it } from 'vitest';
import { extractHeadlightAperture } from '../src/world/headlight-aperture.js';

function makeBuffer(width: number, height: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4);
}

function setPixel(
  buf: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): void {
  const idx = (y * width + x) * 4;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
  buf[idx + 3] = a;
}

describe('extractHeadlightAperture', () => {
  it('returns null for an empty transparent canvas', () => {
    expect(extractHeadlightAperture(makeBuffer(32, 32), 32, 32)).toBeNull();
  });

  it('tracks a swept, slim sedan headlight contour and ignores dark ink borders', () => {
    const w = 64;
    const h = 32;
    const buf = makeBuffer(w, h);

    // Dark housing outline surrounding the lens (should be excluded by luminance threshold).
    for (let x = 40; x <= 55; x++) {
      setPixel(buf, w, x, 11, 20, 20, 25);
      setPixel(buf, w, x, 17, 20, 20, 25);
    }
    // Swept bright lens: upper rows recede left, bottom tip reaches x = 54.
    for (let dy = 0; dy < 5; dy++) {
      const y = 12 + dy;
      const frontX = 50 + dy;
      for (let x = 42; x <= frontX; x++) {
        setPixel(buf, w, x, y, 235, 240, 250);
      }
    }

    const aperture = extractHeadlightAperture(buf, w, h);
    expect(aperture).not.toBeNull();
    expect(aperture!.topY).toBe(12);
    expect(aperture!.bottomY).toBe(16);
    expect(aperture!.heightPx).toBe(5);
    expect(aperture!.frontX).toBe(54);
    expect(aperture!.minFrontX).toBe(50);
    expect(aperture!.contour).toHaveLength(5);
    expect(aperture!.contour[0]!.frontX).toBe(50);
    expect(aperture!.contour[4]!.frontX).toBe(54);
  });

  it('captures a tall vertical truck/SUV lens height accurately', () => {
    const w = 64;
    const h = 48;
    const buf = makeBuffer(w, h);

    for (let y = 10; y <= 29; y++) {
      for (let x = 52; x <= 58; x++) {
        setPixel(buf, w, x, y, 250, 245, 220);
      }
    }

    const aperture = extractHeadlightAperture(buf, w, h);
    expect(aperture).not.toBeNull();
    expect(aperture!.heightPx).toBe(20);
    expect(aperture!.frontX).toBe(58);
    expect(aperture!.minFrontX).toBe(58);
    expect(aperture!.centerY).toBeCloseTo(19.5, 5);
  });

  it('falls back to opaque pixels for heavily smoked/dark headlights', () => {
    const w = 32;
    const h = 32;
    const buf = makeBuffer(w, h);
    setPixel(buf, w, 20, 14, 30, 30, 35, 255);
    setPixel(buf, w, 21, 15, 30, 30, 35, 255);

    const aperture = extractHeadlightAperture(buf, w, h);
    expect(aperture).not.toBeNull();
    expect(aperture!.frontX).toBe(21);
    expect(aperture!.heightPx).toBe(2);
  });
});
