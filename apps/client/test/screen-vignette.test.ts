import { describe, expect, it } from 'vitest';
import {
  VIGNETTE_BASE_ALPHA,
  VIGNETTE_WIND_BOOST_ALPHA,
  vignetteAlphaFor,
  vignetteRectFor,
} from '../src/world/screen-vignette.js';

describe('screen-vignette', () => {
  it('maps the visible game viewport above the HUD at 1x zoom', () => {
    const rect = vignetteRectFor({ zoom: 1, viewX: 0, viewY: 0 }, 1920, 960);
    expect(rect.x).toBe(-1);
    expect(rect.y).toBe(-1);
    expect(rect.width).toBe(1922);
    expect(rect.height).toBe(962);
  });

  it('adapts to zoomed Free Look pan windows and hidden-HUD full height', () => {
    const zoomed = vignetteRectFor({ zoom: 1.6, viewX: 360, viewY: 180 }, 1920, 1080);
    expect(zoomed.x).toBeCloseTo(360 - 1 / 1.6, 5);
    expect(zoomed.y).toBeCloseTo(180 - 1 / 1.6, 5);
    expect(zoomed.width).toBeCloseTo(1920 / 1.6 + 2 / 1.6, 5);
    expect(zoomed.height).toBeCloseTo(1080 / 1.6 + 2 / 1.6, 5);

    const zoomedOut = vignetteRectFor({ zoom: 0.7, viewX: -411, viewY: -320 }, 1920, 960);
    expect(zoomedOut.width).toBeCloseTo(1920 / 0.7 + 2 / 0.7, 5);
    expect(zoomedOut.height).toBeCloseTo(960 / 0.7 + 2 / 0.7, 5);
  });

  it('scales opacity subtly with speed wind and clamps out-of-range inputs', () => {
    expect(vignetteAlphaFor(0)).toBeCloseTo(VIGNETTE_BASE_ALPHA, 5);
    expect(vignetteAlphaFor(-0.5)).toBeCloseTo(VIGNETTE_BASE_ALPHA, 5);
    expect(vignetteAlphaFor(1)).toBeCloseTo(VIGNETTE_BASE_ALPHA + VIGNETTE_WIND_BOOST_ALPHA, 5);
    expect(vignetteAlphaFor(2)).toBeCloseTo(VIGNETTE_BASE_ALPHA + VIGNETTE_WIND_BOOST_ALPHA, 5);
  });
});
