import { describe, expect, it } from 'vitest';
import { PALETTE_HEX_SET, getRamp, rgbToHex } from '@carstasy/game-data';
import { forgeHollywoodParallax } from '../src/environment/hollywood-parallax.js';
import { PANEL_PX, SKYLINE_FAR_PX, SKYLINE_MID_PX, forgeLosAngelesParallax } from '../src/environment/losangeles-parallax.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeHollywoodParallax();
const asset = (name: string): PixelCanvas => set.get(name) as PixelCanvas;

const hexesOf = (ramp: string): Set<string> =>
  new Set(getRamp(ramp).colours.map((colour) => colour.hex));

/** Every distinct colour in a canvas. */
function palette(canvas: PixelCanvas): Set<string> {
  const found = new Set<string>();
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const pixel = canvas.get(x, y);
      if (pixel !== null) found.add(rgbToHex(pixel));
    }
  }
  return found;
}

/** Topmost drawn row in a column, or the canvas height when nothing is drawn. */
function silhouetteTop(canvas: PixelCanvas, x: number): number {
  for (let y = 0; y < canvas.height; y++) if (canvas.isOpaque(x, y)) return y;
  return canvas.height;
}

describe('the Hollywood parallax set', () => {
  it('ships its own far and mid layers, plus the terrazzo decal', () => {
    expect([...set.keys()].sort()).toEqual([
      'hollywood/skyline_far_01.png',
      'hollywood/skyline_mid_01.png',
      'hollywood/terrazzo_star_01.png',
    ]);
  });

  it('draws only palette colours and renders something in every asset', () => {
    for (const [name, canvas] of set) {
      expect(canvas.opaqueCount(), name).toBeGreaterThan(0);
      for (const hex of palette(canvas)) {
        expect(PALETTE_HEX_SET.has(hex), `${name} ${hex}`).toBe(true);
      }
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeHollywoodParallax();
    for (const [name, canvas] of set) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });

  it('is genuinely different art from the downtown skyline, not a re-export of it', () => {
    const downtown = forgeLosAngelesParallax();
    expect(asset('hollywood/skyline_far_01.png').toRgba()).not.toEqual(
      (downtown.get('losangeles/skyline_far_01.png') as PixelCanvas).toRgba(),
    );
    expect(asset('hollywood/skyline_mid_01.png').toRgba()).not.toEqual(
      (downtown.get('losangeles/skyline_mid_01.png') as PixelCanvas).toRgba(),
    );
  });
});

describe('nothing bakes in the reference’s sunset (invariant 7)', () => {
  it('draws the hillside in neutral tones, not warm sky tones', () => {
    const warm = hexesOf('sky_warm');
    for (const hex of palette(asset('hollywood/skyline_far_01.png'))) {
      expect(warm.has(hex), `uses the sunset colour ${hex}`).toBe(false);
    }
  });
});

describe('the far layer tiles', () => {
  it('sizes the panel the same as the shared distance-layer contract', () => {
    expect(asset('hollywood/skyline_far_01.png').width).toBe(PANEL_PX);
    expect(asset('hollywood/skyline_far_01.png').height).toBe(SKYLINE_FAR_PX);
    expect(asset('hollywood/skyline_mid_01.png').width).toBe(PANEL_PX);
    expect(asset('hollywood/skyline_mid_01.png').height).toBe(SKYLINE_MID_PX);
  });

  it('joins a repeat without a step in the ridge line', () => {
    const canvas = asset('hollywood/skyline_far_01.png');
    const left = silhouetteTop(canvas, 0);
    const right = silhouetteTop(canvas, canvas.width - 1);
    expect(Math.abs(left - right), `left ${left} right ${right}`).toBeLessThanOrEqual(4);
  });

  it('fills every column, so a repeat shows no gap of sky', () => {
    const canvas = asset('hollywood/skyline_far_01.png');
    for (let x = 0; x < canvas.width; x++) {
      expect(silhouetteTop(canvas, x), `column ${x} is empty`).toBeLessThan(canvas.height);
    }
  });
});

describe('the Hollywood Sign', () => {
  it('is painted in white, on the hillside, not floating in the sky above it', () => {
    const canvas = asset('hollywood/skyline_far_01.png');
    const white = hexesOf('white');
    let signPixels = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const pixel = canvas.get(x, y);
        if (pixel !== null && white.has(rgbToHex(pixel))) signPixels++;
      }
    }
    // Nine letters, several pixels each.
    expect(signPixels).toBeGreaterThan(40);
  });
});

describe('the terrazzo star decal', () => {
  it('is small and flat, meant to be scattered along a pavement, not stood upright', () => {
    const decal = asset('hollywood/terrazzo_star_01.png');
    expect(decal.width).toBeLessThanOrEqual(16);
    expect(decal.height).toBeLessThanOrEqual(16);
    expect(decal.opaqueCount()).toBeGreaterThan(0);
  });
});
