import { describe, expect, it } from 'vitest';
import { NATIVE_HEIGHT, NATIVE_WIDTH, RENDER_SURFACE_LIMITS } from '@carstasy/game-data';
import {
  computeCanvasFit,
  computeIntegerScale,
  computeRenderSurface,
} from '../src/game/pixel-scale.js';

describe('computeIntegerScale', () => {
  it('picks the largest whole-number zoom that still shows the reference frame', () => {
    // The reference frame is 1920 x 1080, so 1x needs a full 1080p window and 2x needs 4K.
    expect(computeIntegerScale(1920, 1080)).toBe(1);
    expect(computeIntegerScale(2560, 1440)).toBe(1);
    expect(computeIntegerScale(3840, 2160)).toBe(2);
    expect(computeIntegerScale(7680, 4320)).toBe(4);
  });

  it('never returns a fractional zoom, whatever the viewport', () => {
    // A 1-pixel line landing on 1.4 device pixels is what the design specification forbids.
    for (let width = 640; width <= 3840; width += 7) {
      const scale = computeIntegerScale(width, 2160);
      expect(Number.isInteger(scale), `width ${width}`).toBe(true);
    }
  });

  it('is limited by the tighter axis', () => {
    expect(computeIntegerScale(3840, 400)).toBe(1);
    expect(computeIntegerScale(700, 2160)).toBe(1);
  });

  it('never drops below 1 on a viewport smaller than the reference frame', () => {
    expect(computeIntegerScale(320, 180)).toBe(1);
    expect(computeIntegerScale(0, 0)).toBe(1);
  });

  it('survives non-finite viewport values', () => {
    expect(computeIntegerScale(Number.NaN, 720)).toBe(1);
    expect(computeIntegerScale(1280, Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('computeRenderSurface', () => {
  it('fills an ordinary maximised browser window exactly', () => {
    /*
     * The case this whole mechanism exists for. A maximised browser on a 1080p display
     * is about 1920 x 950. The old fixed 1920 x 1080 frame was scaled *down* by 0.88 to
     * fit the height and pillarboxed, so a fifth of the screen was black and the pixel
     * grid was fractional on top of it. Now the frame is simply 1920 x 950.
     */
    const surface = computeRenderSurface(1920, 950);
    expect(surface).toEqual({
      width: 1920,
      height: 950,
      zoom: 1,
      displayWidth: 1920,
      displayHeight: 950,
    });
  });

  it('shows more world on a wider window, without changing the world', () => {
    /*
     * The trade this makes, stated as a test so it cannot be made accidentally. A wider
     * window is a wider view of the street — the shape-locked version that briefly
     * replaced this one is what refused that, and it cost two bars down the sides of
     * every ordinary window to buy it.
     *
     * What does *not* change is the scale: both are at 1x, so a metre is 64 pixels on
     * either, and nothing in the world is drawn differently.
     */
    const narrow = computeRenderSurface(1600, 900);
    const wide = computeRenderSurface(2400, 900);
    expect(wide.width).toBeGreaterThan(narrow.width);
    expect(wide.height).toBe(narrow.height);
    expect(wide.zoom).toBe(1);
    expect(narrow.zoom).toBe(1);
  });

  it('covers the window with no bars across the ordinary range of windows', () => {
    for (let width = 1200; width <= 2560; width += 13) {
      for (const height of [720, 900, 950, 1080, 1200]) {
        const surface = computeRenderSurface(width, height);
        expect(surface.displayWidth, `${width}x${height}`).toBeGreaterThanOrEqual(width);
        expect(surface.displayHeight, `${width}x${height}`).toBeGreaterThanOrEqual(height);
      }
    }
  });

  it('always draws whole native pixels at a whole-number zoom', () => {
    for (let width = 800; width <= 4000; width += 29) {
      const surface = computeRenderSurface(width, 1000);
      expect(Number.isInteger(surface.zoom), `width ${width}`).toBe(true);
      expect(surface.zoom).toBeGreaterThanOrEqual(1);
      expect(Number.isInteger(surface.width), `width ${width}`).toBe(true);
      expect(surface.width % 2, `width ${width}`).toBe(0);
      expect(surface.height % 2, `width ${width}`).toBe(0);
    }
  });

  it('caps how much world a very large display may reveal', () => {
    // An ultrawide is held to the cap and letterboxed for the rest, which is what
    // stops a wider monitor being a wider view of the game.
    const ultrawide = computeRenderSurface(3440, 1440);
    expect(ultrawide.width).toBe(RENDER_SURFACE_LIMITS.maxWidth);
    expect(ultrawide.height).toBe(RENDER_SURFACE_LIMITS.maxHeight);
    expect(ultrawide.displayWidth).toBeLessThan(3440);
  });

  it('raises the zoom instead of letterboxing when that still leaves a usable frame', () => {
    /*
     * A near-4K window is over the cap at 1x. Halving it gives 1920 x 1000 — a whole
     * pixel grid that fills the window exactly — which is plainly better than drawing
     * 2560 x 1440 inside it with bars all round.
     */
    const surface = computeRenderSurface(3840, 2000);
    expect(surface.zoom).toBe(2);
    expect(surface.width).toBe(1920);
    expect(surface.height).toBe(1000);
    expect(surface.displayWidth).toBe(3840);
    expect(surface.displayHeight).toBe(2000);
  });

  it('holds the floor on a small window and shrinks the presentation instead', () => {
    // The one remaining fractional case, and the honest one: there is no smaller frame
    // the HUD and the street fit in.
    const surface = computeRenderSurface(800, 600);
    expect(surface.width).toBe(RENDER_SURFACE_LIMITS.minWidth);
    expect(surface.displayWidth).toBeLessThanOrEqual(800);
    expect(surface.displayHeight).toBeLessThanOrEqual(600);
  });

  it('falls back to the reference frame when there is no window to measure', () => {
    expect(computeRenderSurface(Number.NaN, 720).width).toBe(NATIVE_WIDTH);
    expect(computeRenderSurface(0, 0)).toEqual({
      width: NATIVE_WIDTH,
      height: NATIVE_HEIGHT,
      zoom: 1,
      displayWidth: NATIVE_WIDTH,
      displayHeight: NATIVE_HEIGHT,
    });
  });
});

describe('computeCanvasFit', () => {
  it('shows the canvas at the whole-number zoom', () => {
    expect(computeCanvasFit(1920, 1080)).toEqual({ width: 1920, height: 1080, scale: 1 });
    expect(computeCanvasFit(3840, 2160)).toEqual({ width: 3840, height: 2160, scale: 2 });
  });

  it('never returns a zero-sized canvas, whatever the viewport', () => {
    expect(computeCanvasFit(0, 0).width).toBeGreaterThan(0);
    expect(computeCanvasFit(Number.NaN, 720).width).toBe(NATIVE_WIDTH);
  });
});
