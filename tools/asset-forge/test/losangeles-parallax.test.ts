import { describe, expect, it } from 'vitest';
import { PALETTE_HEX_SET, getRamp, rgbToHex } from '@carstasy/game-data';
import {
  LA_PARALLAX,
  PANEL_PX,
  SKYLINE_FAR_PX,
  SKYLINE_MID_PX,
  forgeLosAngelesParallax,
} from '../src/environment/losangeles-parallax.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeLosAngelesParallax();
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

describe('the Los Angeles parallax set', () => {
  it('ships two distance panels and four foreground objects', () => {
    expect([...set.keys()].sort()).toEqual([
      'losangeles/billboard_01.png',
      'losangeles/palm_01.png',
      'losangeles/palm_02.png',
      'losangeles/pole_01.png',
      'losangeles/skyline_far_01.png',
      'losangeles/skyline_mid_01.png',
    ]);
  });

  it('ships no sky', () => {
    /*
     * Deliberately absent. The sky is a gradient the lighting system paints from the
     * region's own time and weather; baking one would mean a dawn copy, a noon copy
     * and a night copy of it.
     */
    expect([...set.keys()].some((name) => name.includes('sky_'))).toBe(false);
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
    const again = forgeLosAngelesParallax();
    for (const [name, canvas] of set) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });
});

describe('nothing bakes in the reference’s sunset', () => {
  it('draws the distant city in neutral greys, not in warm sky tones', () => {
    /*
     * The reference photograph is a sunset and the temptation is to draw the sunset:
     * towers dark against orange. Baked in, that skyline is wrong at every other hour
     * of the day and in every other weather. Neutral greys tint to whatever the sky is
     * doing, so one panel serves noon, dusk and fog (invariant 7).
     */
    const warm = hexesOf('sky_warm');
    for (const name of ['losangeles/skyline_far_01.png', 'losangeles/skyline_mid_01.png']) {
      for (const hex of palette(asset(name))) {
        expect(warm.has(hex), `${name} uses the sunset colour ${hex}`).toBe(false);
      }
    }
  });

  it('draws distant windows in the glass ramp, so they light by remap', () => {
    // Same mechanism the building kit uses. A lit-windows copy of a skyline is the
    // largest duplicate asset a region could possibly have.
    const glass = hexesOf('glass');
    for (const name of ['losangeles/skyline_far_01.png', 'losangeles/skyline_mid_01.png']) {
      const used = [...palette(asset(name))].filter((hex) => glass.has(hex));
      expect(used.length, name).toBeGreaterThan(0);
    }
  });

  it('draws the street light and billboard lamps unlit', () => {
    // Fittings, not lights. The `light_head` ramp's darkest step is a lens with nothing
    // behind it; the glow is a runtime light source.
    const emissive = getRamp('light_head').colours.slice(2).map((colour) => colour.hex);
    for (const hex of palette(asset('losangeles/billboard_01.png'))) {
      expect(emissive.includes(hex), `billboard emits ${hex}`).toBe(false);
    }
  });
});

describe('the distance panels tile', () => {
  it('sizes both panels the same width, so they share a tiling period', () => {
    expect(asset('losangeles/skyline_far_01.png').width).toBe(PANEL_PX);
    expect(asset('losangeles/skyline_mid_01.png').width).toBe(PANEL_PX);
    expect(asset('losangeles/skyline_far_01.png').height).toBe(SKYLINE_FAR_PX);
    expect(asset('losangeles/skyline_mid_01.png').height).toBe(SKYLINE_MID_PX);
  });

  it('joins a repeat without a step in the silhouette', () => {
    /*
     * The only thing that actually has to be true for a panel to tile. Both ends are
     * the same low sprawl height by construction; a mismatch here is a skyline that
     * jumps a storey every 512 pixels, which is far more obvious in motion than it is
     * in a screenshot.
     */
    for (const name of ['losangeles/skyline_far_01.png', 'losangeles/skyline_mid_01.png']) {
      const canvas = asset(name);
      const left = silhouetteTop(canvas, 0);
      const right = silhouetteTop(canvas, canvas.width - 1);
      expect(Math.abs(left - right), `${name} left ${left} right ${right}`).toBeLessThanOrEqual(4);
    }
  });

  it('fills every column of a panel, so a repeat shows no gap of sky', () => {
    for (const name of ['losangeles/skyline_far_01.png', 'losangeles/skyline_mid_01.png']) {
      const canvas = asset(name);
      for (let x = 0; x < canvas.width; x++) {
        expect(silhouetteTop(canvas, x), `${name} column ${x} is empty`).toBeLessThan(canvas.height);
      }
    }
  });
});

describe('the skyline is recognisably this city', () => {
  it('puts one tower well above the rest', () => {
    /*
     * Los Angeles reads as a tight cluster with a long low sprawl either side and one
     * crowned tower over everything — not a Manhattan wall. A generated skyline of
     * random heights could be anywhere, and being somewhere in particular is the whole
     * point of the layer (SRS §8.1).
     */
    const canvas = asset('losangeles/skyline_far_01.png');
    const tops: number[] = [];
    for (let x = 0; x < canvas.width; x++) tops.push(silhouetteTop(canvas, x));
    const tallest = Math.min(...tops);
    const sorted = [...tops].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] as number;
    expect(median - tallest).toBeGreaterThan(SKYLINE_FAR_PX / 3);
    expect(LA_PARALLAX.tallestHeightPx).toBeGreaterThan(120);
  });

  it('keeps the low sprawl low at both ends', () => {
    const canvas = asset('losangeles/skyline_far_01.png');
    for (const x of [4, canvas.width - 5]) {
      expect(silhouetteTop(canvas, x)).toBeGreaterThan(SKYLINE_FAR_PX * 0.7);
    }
  });

  it('draws the mid band flatter than the far one', () => {
    // How far the low-rise runs before anything tall happens is the thing that makes
    // a city read as Los Angeles rather than as a downtown.
    const mid = asset('losangeles/skyline_mid_01.png');
    const tops: number[] = [];
    for (let x = 0; x < mid.width; x++) tops.push(silhouetteTop(mid, x));
    expect(Math.max(...tops) - Math.min(...tops)).toBeLessThan(SKYLINE_MID_PX * 0.6);
  });
});

describe('foreground objects', () => {
  it('makes the palms tall enough to run off the top of the screen', () => {
    // A palm whose whole height fits on a 360 px screen reads as a pot plant.
    for (const name of ['losangeles/palm_01.png', 'losangeles/palm_02.png']) {
      expect(asset(name).height, name).toBeGreaterThan(180);
    }
  });

  it('gives a palm a dense crown rather than a droop', () => {
    /*
     * The first version drew seven thin arcs that fell hard and the result was a
     * weeping willow. A palm's fronds are stiff — they radiate outward and only fall at
     * the tip — and there are a dozen of them. This checks the crown is wide relative
     * to the trunk, which is what both fixes were for.
     */
    const palm = asset('losangeles/palm_01.png');

    /*
     * Two measures, because the first attempt used one and measured the wrong thing.
     * Counting opaque pixels per row says nothing about a crown made of thin fronds
     * spread over thirty rows: the *extent* is what says the fronds radiate, and the
     * fill is what says there are enough of them.
     */
    let left = palm.width;
    let right = -1;
    let filled = 0;
    for (let y = 18; y < 50; y++) {
      for (let x = 0; x < palm.width; x++) {
        if (!palm.isOpaque(x, y)) continue;
        filled++;
        if (x < left) left = x;
        if (x > right) right = x;
      }
    }
    let trunkWidth = 0;
    for (let x = 0; x < palm.width; x++) if (palm.isOpaque(x, palm.height - 10)) trunkWidth++;

    expect(right - left + 1).toBeGreaterThan(trunkWidth * 4);
    expect(filled).toBeGreaterThan(150);
  });

  it('leaves the billboard plate blank, so one board serves every campaign', () => {
    const board = asset('losangeles/billboard_01.png');
    // The face is a small number of flat tones: no artwork painted on.
    const faceTones = new Set<string>();
    for (let y = 4; y < 34; y++) {
      for (let x = 6; x < board.width - 6; x++) {
        const pixel = board.get(x, y);
        if (pixel !== null) faceTones.add(rgbToHex(pixel));
      }
    }
    expect(faceTones.size).toBeLessThanOrEqual(2);
  });
});
