import { describe, expect, it } from 'vitest';
import {
  JUNCTION_MOUTH_PX,
  LANE_SPACING_PX,
  PALETTE_HEX_SET,
  PIXELS_PER_METER,
  DEFAULT_INTERSECTION_MOUTH_M,
  rgbToHex,
} from '@carstasy/game-data';
import { forgeJunctionSet } from '../src/roads/junction.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeJunctionSet();
const piece = (name: string): PixelCanvas => set.get(name) as PixelCanvas;

/** How many pixels in a row are painted at all. */
function opaqueInRow(canvas: PixelCanvas, y: number): number {
  let count = 0;
  for (let x = 0; x < canvas.width; x++) if (canvas.isOpaque(x, y)) count++;
  return count;
}

describe('the junction set', () => {
  it('produces the mouths, the stop line and the whole countdown font', () => {
    expect([...set.keys()].sort()).toEqual([
      'junction/mouth_far_01.png',
      'junction/mouth_far_glow_01.png',
      'junction/mouth_near_01.png',
      'marking/stopline_01.png',
      'signal/digit_00.png',
      'signal/digit_01.png',
      'signal/digit_02.png',
      'signal/digit_03.png',
      'signal/digit_04.png',
      'signal/digit_05.png',
      'signal/digit_06.png',
      'signal/digit_07.png',
      'signal/digit_08.png',
      'signal/digit_09.png',
    ]);
  });

  it('paints the mouth exactly as wide as the mouth the data declares', () => {
    /*
     * The one number that has to agree between the artwork and the schema. A panel a
     * few pixels narrower than the gap the renderer cut for it leaves a strip of the
     * pavement it replaced showing at one edge, which reads as a rendering bug.
     */
    expect(JUNCTION_MOUTH_PX.width).toBe(DEFAULT_INTERSECTION_MOUTH_M * PIXELS_PER_METER);
    expect(piece('junction/mouth_far_01.png').width).toBe(JUNCTION_MOUTH_PX.width);
    expect(piece('junction/mouth_near_01.png').width).toBe(JUNCTION_MOUTH_PX.width);
  });

  it('keeps the far mouth no taller than the shortest building it stands beside', () => {
    /*
     * The panel fills a *gap* in the frontage, so it is the one piece of street artwork
     * seen against the sky rather than against something else. Its flanking walls must
     * not stand over the buildings either side of them or a junction becomes a slab
     * sticking out of a row of bungalows — 3 m is the shortest any district generates.
     */
    const far = piece('junction/mouth_far_01.png');
    expect(far.height).toBe(JUNCTION_MOUTH_PX.farHeight);
    expect(JUNCTION_MOUTH_PX.farWallHeight).toBeLessThanOrEqual(3 * PIXELS_PER_METER);
    expect(far.height - JUNCTION_MOUTH_PX.pavementDepth).toBeLessThanOrEqual(
      JUNCTION_MOUTH_PX.farWallHeight + 4,
    );
  });

  it('leaves sky at the far mouth’s top corners and fills its bottom edge', () => {
    // The silhouette is what says "a street goes off there". A panel opaque corner to
    // corner is a wall, which is what the first version of this was.
    const far = piece('junction/mouth_far_01.png');
    expect(far.isOpaque(0, 0)).toBe(false);
    expect(far.isOpaque(far.width - 1, 0)).toBe(false);
    expect(opaqueInRow(far, far.height - 1)).toBe(far.width);
    /*
     * …and it narrows monotonically toward the vanishing point. The wall tops converge
     * on it, so the painted width of a row shrinks as it rises: full at the mouth,
     * two slivers and the capping frontage near the top, nothing above that.
     */
    expect(opaqueInRow(far, 40)).toBe(far.width);
    expect(opaqueInRow(far, 12)).toBeLessThan(far.width);
    expect(opaqueInRow(far, 12)).toBeGreaterThan(0);
    expect(opaqueInRow(far, 8)).toBeLessThan(opaqueInRow(far, 12));
  });

  it('gives the near mouth only the pavement it replaces', () => {
    /*
     * Twenty-eight pixels, and that is geometry rather than a choice: the near
     * pavement's far edge is the bottom of the world (`groundScreenYFor` puts it on the
     * HUD's top row), so there is no screen below it for a street to recede into.
     */
    const near = piece('junction/mouth_near_01.png');
    expect(near.height).toBe(JUNCTION_MOUTH_PX.nearHeight);
    expect(near.height).toBe(JUNCTION_MOUTH_PX.pavementDepth);
    expect(opaqueInRow(near, 0)).toBe(near.width);
  });

  it('draws a stop line one lane deep, so the renderer can put it anywhere', () => {
    // Distinct from `marking/stop_01`, which is a 32 px tile with the bar somewhere
    // inside it — fine for tiling a lane, useless for putting a bar at 1194.5 m.
    const bar = piece('marking/stopline_01.png');
    expect(bar.height).toBe(LANE_SPACING_PX);
    expect(bar.width).toBeLessThan(8);
    expect(opaqueInRow(bar, 0)).toBe(bar.width);
  });

  it('draws ten distinct digits at the cell the head reserves for them', () => {
    const seen = new Set<string>();
    for (let digit = 0; digit <= 9; digit++) {
      const glyph = piece(`signal/digit_0${digit}.png`);
      expect(glyph.width).toBe(6);
      expect(glyph.height).toBe(10);
      expect(glyph.opaqueCount()).toBeGreaterThan(0);
      // A shape per digit. Two that rendered identically would be a countdown that
      // counts wrong in a way nobody could read.
      const shape = Array.from({ length: glyph.height }, (_, y) =>
        Array.from({ length: glyph.width }, (_, x) => (glyph.isOpaque(x, y) ? '1' : '0')).join(''),
      ).join('/');
      expect(seen.has(shape), `digit ${digit} duplicates another`).toBe(false);
      seen.add(shape);
    }
  });

  it('draws only palette colours', () => {
    for (const [name, canvas] of set) {
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `${name} at ${x},${y}`).toBe(true);
        }
      }
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeJunctionSet();
    for (const [name, canvas] of set) {
      expect(again.get(name)?.toRgba(), name).toEqual(canvas.toRgba());
    }
  });
});
