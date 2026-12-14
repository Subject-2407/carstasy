import { describe, expect, it } from 'vitest';
import {
  EDGE_SMOOTH_FULL_ZOOM,
  EDGE_SMOOTH_ZOOM_THRESHOLD,
  FRACTIONAL_PRESENTATION_AA_STRENGTH,
  MOTION_BLUR_CARSTASY_BOOST,
  MOTION_BLUR_FULL_SPEED_MS,
  MOTION_BLUR_MAX_PX,
  MOTION_BLUR_MASK_MIN_PX,
  MOTION_BLUR_MIN_SPEED_MS,
  computeCarMaskRectUv,
  computeEdgeSmoothingStrength,
  computeFocusUv,
  computeMotionBlurPx,
  computePresentationScale,
  isFractionalPresentationScale,
  layoutYToGlV,
  shouldUpdateCarMask,
  shouldUseSmoothMinification,
} from '../src/world/camera-postfx-math.js';

describe('camera-postfx-math', () => {
  it('keeps motion blur at 0 when off, indoors, or below minimum speed', () => {
    expect(computeMotionBlurPx(40, 'off', false, false)).toBe(0);
    expect(computeMotionBlurPx(40, 'high', true, true)).toBe(0);
    expect(computeMotionBlurPx(MOTION_BLUR_MIN_SPEED_MS, 'high', false, false)).toBe(0);
    expect(computeMotionBlurPx(-10, 'low', false, false)).toBe(0);
  });

  it('ramps signed directional motion blur smoothly with speed, quality, and Carstasy', () => {
    const lowMid = computeMotionBlurPx(45, 'low', false, false);
    const highMid = computeMotionBlurPx(45, 'high', false, false);
    expect(lowMid).toBeGreaterThan(0);
    expect(highMid).toBeGreaterThan(lowMid);

    const neg = computeMotionBlurPx(-45, 'low', false, false);
    expect(neg).toBeCloseTo(-lowMid, 5);

    const fullLow = computeMotionBlurPx(MOTION_BLUR_FULL_SPEED_MS, 'low', false, false);
    expect(fullLow).toBeCloseTo(MOTION_BLUR_MAX_PX.low, 5);

    const carstasyFull = computeMotionBlurPx(MOTION_BLUR_FULL_SPEED_MS, 'low', true, false);
    expect(carstasyFull).toBeCloseTo(MOTION_BLUR_MAX_PX.low * MOTION_BLUR_CARSTASY_BOOST, 5);
  });

  it('activates edge smoothing only when zoomed out below 0.99x and enabled outdoors', () => {
    expect(shouldUseSmoothMinification(1.0, true, false)).toBe(false);
    expect(shouldUseSmoothMinification(1.5, true, false)).toBe(false);
    expect(shouldUseSmoothMinification(0.8, false, false)).toBe(false);
    expect(shouldUseSmoothMinification(0.8, true, true)).toBe(false);
    expect(shouldUseSmoothMinification(0.8, true, false)).toBe(true);

    expect(computeEdgeSmoothingStrength(EDGE_SMOOTH_ZOOM_THRESHOLD, true, false)).toBe(0);
    expect(computeEdgeSmoothingStrength(0.9, true, false)).toBeGreaterThan(0);
    expect(computeEdgeSmoothingStrength(0.9, true, false)).toBeLessThan(1);
    expect(computeEdgeSmoothingStrength(EDGE_SMOOTH_FULL_ZOOM, true, false)).toBe(1);
    expect(computeEdgeSmoothingStrength(0.6, true, false)).toBe(1);
  });

  it('activates anti-aliasing for fractional browser zoom / DPI and stays off on exact integer scales', () => {
    expect(isFractionalPresentationScale(computePresentationScale(1920, 1920, 1))).toBe(false);
    expect(isFractionalPresentationScale(computePresentationScale(1920, 1920, 2))).toBe(false);
    expect(isFractionalPresentationScale(computePresentationScale(1920, 1920, 1.25))).toBe(true);
    expect(isFractionalPresentationScale(computePresentationScale(1920, 1920, 0.9))).toBe(true);
    expect(isFractionalPresentationScale(computePresentationScale(1600, 1920, 1))).toBe(true);

    // At 1x in-game zoom with 125% browser zoom: AA turns on at the fractional baseline.
    expect(computeEdgeSmoothingStrength(1, true, false, 1.25)).toBeCloseTo(
      FRACTIONAL_PRESENTATION_AA_STRENGTH,
      5,
    );
    // At 1x in-game zoom with 100% or 200% integer scale: stays 0 (crisp 1:1 pixel art).
    expect(computeEdgeSmoothingStrength(1, true, false, 1)).toBe(0);
    expect(computeEdgeSmoothingStrength(1, true, false, 2)).toBe(0);
    // Respects the setting when disabled.
    expect(computeEdgeSmoothingStrength(1, false, false, 1.25)).toBe(0);
  });

  it('projects world car anchor into WebGL bottom-up UV coordinates across zoom and pan', () => {
    const uv1x = computeFocusUv(960, 540, { zoom: 1, viewX: 0, viewY: 0 }, 1920, 1080);
    expect(uv1x.u).toBeCloseTo(0.5, 5);
    expect(uv1x.v).toBeCloseTo(0.5, 5);

    // Zoomed in 2x with camera window starting at (480, 270): (960, 540) still maps to centre.
    const uv2x = computeFocusUv(960, 540, { zoom: 2, viewX: 480, viewY: 270 }, 1920, 1080);
    expect(uv2x.u).toBeCloseTo(0.5, 5);
    expect(uv2x.v).toBeCloseTo(0.5, 5);

    // Top-left of screen maps to u = 0, v = 1 in WebGL UV space.
    const topLeft = computeFocusUv(100, 50, { zoom: 1.5, viewX: 100, viewY: 50 }, 1920, 1080);
    expect(topLeft.u).toBeCloseTo(0, 5);
    expect(topLeft.v).toBeCloseTo(1, 5);

    // Horizon sits higher in WebGL UV (larger v) than ground row.
    const horizonV = layoutYToGlV(240, { zoom: 1, viewX: 0, viewY: 0 }, 1080);
    const groundV = layoutYToGlV(700, { zoom: 1, viewX: 0, viewY: 0 }, 1080);
    expect(horizonV).toBeGreaterThan(groundV);
  });

  it('updates the pixel-exact car mask only outdoors, in a car, and above the blur threshold', () => {
    expect(shouldUpdateCarMask(0, false, true)).toBe(false);
    expect(shouldUpdateCarMask(MOTION_BLUR_MASK_MIN_PX, false, true)).toBe(false);
    expect(shouldUpdateCarMask(5, true, true)).toBe(false);
    expect(shouldUpdateCarMask(5, false, false)).toBe(false);
    expect(shouldUpdateCarMask(MOTION_BLUR_MASK_MIN_PX + 0.1, false, true)).toBe(true);
    expect(shouldUpdateCarMask(-8, false, true)).toBe(true);
  });

  it('maps the car sprite canvas rect into WebGL bottom-up UVs across zoom and pan', () => {
    // 512x256 sedan canvas with origin (256, 224) placed at layout (960, 724) at 1x zoom.
    const rect1x = computeCarMaskRectUv(
      960,
      724,
      512,
      256,
      256,
      224,
      { zoom: 1, viewX: 0, viewY: 0 },
      1920,
      1080,
    );
    // left = 704, right = 1216; top = 500, bottom = 756.
    expect(rect1x.uMin).toBeCloseTo(704 / 1920, 5);
    expect(rect1x.uMax).toBeCloseTo(1216 / 1920, 5);
    expect(rect1x.vTop).toBeCloseTo(1 - 500 / 1080, 5);
    expect(rect1x.vBottom).toBeCloseTo(1 - 756 / 1080, 5);
    expect(rect1x.vTop).toBeGreaterThan(rect1x.vBottom);

    // At 2x zoom, the rect covers twice the UV span.
    const rect2x = computeCarMaskRectUv(
      960,
      724,
      512,
      256,
      256,
      224,
      { zoom: 2, viewX: 480, viewY: 270 },
      1920,
      1080,
    );
    expect(rect2x.uMax - rect2x.uMin).toBeCloseTo((rect1x.uMax - rect1x.uMin) * 2, 5);
    expect(rect2x.vTop - rect2x.vBottom).toBeCloseTo((rect1x.vTop - rect1x.vBottom) * 2, 5);
  });
});
