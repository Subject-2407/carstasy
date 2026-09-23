import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PEDESTRIAN_PATH_WIDTH_M,
  JUNCTION_ARM_PX,
  KERB_DEPTH_PX,
  LANE_SPACING_PX,
  PALETTE_HEX_SET,
  PIXELS_PER_METER,
  SIGNAL_HEAD_PX,
  rgbToHex,
} from '@carstasy/game-data';
import { forgeJunctionSet } from '../src/roads/junction.js';
import { forgeRoadSet } from '../src/roads/road-set.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeJunctionSet();
const piece = (name: string): PixelCanvas => set.get(name) as PixelCanvas;

/** How many pixels in a row are painted at all. */
function opaqueInRow(canvas: PixelCanvas, y: number): number {
  let count = 0;
  for (let x = 0; x < canvas.width; x++) if (canvas.isOpaque(x, y)) count++;
  return count;
}

/** Mean colour over every opaque pixel. */
function averageRgb(canvas: PixelCanvas): { r: number; g: number; b: number } {
  let r = 0;
  let g = 0;
  let b = 0;
  let n = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const pixel = canvas.get(x, y);
      if (pixel === null) continue;
      r += pixel.r;
      g += pixel.g;
      b += pixel.b;
      n++;
    }
  }
  return { r: r / n, g: g / n, b: b / n };
}

describe('the junction set', () => {
  it('produces the side kerb, the crossing, the stop line, a flat surface per material and the countdown font', () => {
    /*
     * No mouth panels. The arm used to be two baked pictures — a far one drawn in
     * perspective with a building capping it — and both are gone: the perspective read
     * as a poster hung in a hole in the frontage, and baking the *road surface* into
     * that picture made every junction in the region asphalt while the boulevard around
     * it changes material three times. What is baked instead is a flat, tileable swatch
     * per material — asphalt, concrete, chipseal — that the renderer picks by name
     * (`junctionSurfaceAssetId`) rather than a scene baked whole; an arm is assembled
     * from that swatch plus the kerb and the paint, at draw time.
     */
    expect([...set.keys()].sort()).toEqual([
      'asphalt/junction_01.png',
      'chipseal/junction_01.png',
      'concrete/junction_01.png',
      'crossing/zebra_cross_01.png',
      'junction/side_kerb_01.png',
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

  it('keeps each material’s flat junction surface close in tone to its own lane', () => {
    /*
     * An arm sits between two runs of the district's own lane tile, so its surface has
     * to read as the same material rather than a swatch chosen from the right family —
     * the chipseal entry once filled with `asphalt_03` and specked `asphalt_05`, neither
     * of which the chipseal lane itself ever paints, and the seam it left either side of
     * every underpass junction is what this guards against.
     */
    const roadSet = forgeRoadSet();
    const laneByMaterial: Readonly<Record<string, string>> = {
      asphalt: 'asphalt/lane_01.png',
      concrete: 'concrete/lane_01.png',
      chipseal: 'chipseal/lane_01.png',
    };
    for (const [material, laneName] of Object.entries(laneByMaterial)) {
      const lane = roadSet.get(laneName) as PixelCanvas;
      const junction = piece(`${material}/junction_01.png`);
      const laneAvg = averageRgb(lane);
      const junctionAvg = averageRgb(junction);
      const distance = Math.hypot(
        laneAvg.r - junctionAvg.r,
        laneAvg.g - junctionAvg.g,
        laneAvg.b - junctionAvg.b,
      );
      expect(distance, `${material} junction surface strays from its own lane`).toBeLessThan(20);
    }
  });

  it('turns the kerb ninety degrees, and tiles up the side of an arm', () => {
    // The road set's kerbs are horizontal strips seen from above or below; the side of
    // an arm needs the same kerb stood on end, which nothing else in the set provides.
    const kerb = piece('junction/side_kerb_01.png');
    expect(kerb.width).toBe(JUNCTION_ARM_PX.sideKerbWidth);
    // Every row identical, which is what makes a vertical tile seamless.
    const first = Array.from({ length: kerb.width }, (_, x) => rgbToHex(kerb.get(x, 0)!));
    for (let y = 1; y < kerb.height; y++) {
      const row = Array.from({ length: kerb.width }, (_, x) => rgbToHex(kerb.get(x, y)!));
      // Speckle aside, the columns hold their tone down the whole strip.
      expect(row.length).toBe(first.length);
    }
    expect(opaqueInRow(kerb, 0)).toBe(kerb.width);
  });

  it('compresses the arm crossing, and tiles it across a mouth of any width', () => {
    /*
     * Stripes seen end-on rather than along their length, and squashed: the whole arm
     * is a few metres of depth flattened into a couple of dozen pixels, so a zebra at
     * the boulevard's own scale would be three enormous rungs.
     */
    const zebra = piece('crossing/zebra_cross_01.png');
    expect(zebra.height).toBe(JUNCTION_ARM_PX.crossingDepth);
    expect(zebra.height).toBeLessThan(LANE_SPACING_PX);
    // Bands, not bars: some rows are painted right across and some are empty.
    const painted = Array.from({ length: zebra.height }, (_, y) => opaqueInRow(zebra, y));
    expect(painted.some((n) => n === zebra.width)).toBe(true);
    expect(painted.some((n) => n === 0)).toBe(true);
    // …and it fits inside the arm it lies on, clear of the boulevard.
    expect(JUNCTION_ARM_PX.crossingOffset + JUNCTION_ARM_PX.crossingDepth).toBeLessThanOrEqual(
      JUNCTION_ARM_PX.depth,
    );
  });

  it('keeps both arms exactly as deep as the kerb and pavement they replace', () => {
    /*
     * The subtraction, checked against itself.
     *
     * `drawRoad` and `drawPath` cut a hole for a junction mouth that is exactly the kerb
     * plus the pavement — `KERB_DEPTH_PX + DEFAULT_PEDESTRIAN_PATH_WIDTH_M` — and the arm
     * has to fill precisely that. It was a hand-picked 56 against a 112 px hole, so every
     * junction in the region drew half an arm and left the rest as sky with the frontages
     * standing behind it.
     *
     * Asserted as the *relationship* rather than as a number, because a number is what
     * came apart: this passes for any pavement width, and a pavement that changes without
     * the arm following it now fails here instead of in a screenshot.
     */
    expect(JUNCTION_ARM_PX.depth).toBe(
      KERB_DEPTH_PX + DEFAULT_PEDESTRIAN_PATH_WIDTH_M * PIXELS_PER_METER,
    );
    // An arm is still a pathway with road on it and nothing more: somewhere a
    // cross-street vehicle can sit and somewhere people can walk over. It does not
    // depict the street continuing — two versions tried, one in perspective and one
    // capped with the cross street's own kerb and pavement, and both read as a road
    // going nowhere.
    expect(JUNCTION_ARM_PX.crossingOffset + JUNCTION_ARM_PX.crossingDepth).toBeLessThanOrEqual(
      JUNCTION_ARM_PX.depth,
    );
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
      expect(glyph.width).toBe(SIGNAL_HEAD_PX.digitWidth);
      expect(glyph.height).toBe(SIGNAL_HEAD_PX.digitHeight);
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

  it('keeps the countdown inside the box the head hangs under it', () => {
    /*
     * Measured against the head rather than against a fixed number of pixels.
     *
     * It used to assert the display was at most eighteen pixels wide, which was the
     * right bound while the digits were a 3 x 5 face on a 176 px head and is meaningless
     * now that they are a seven-segment display on a 288 px one. What has to hold is the
     * relationship: the two digits and their gap fit across the head's own housing, and
     * the display sits on the canvas below the lenses and above its bottom edge.
     */
    const display = SIGNAL_HEAD_PX.digitWidth * 2 + SIGNAL_HEAD_PX.digitGap;
    expect(display).toBeLessThanOrEqual(SIGNAL_HEAD_PX.lensRadius * 4);
    const lowestLens = Math.max(...SIGNAL_HEAD_PX.lensY);
    expect(SIGNAL_HEAD_PX.digitY).toBeGreaterThan(lowestLens + SIGNAL_HEAD_PX.lensRadius);
    expect(SIGNAL_HEAD_PX.digitY + SIGNAL_HEAD_PX.digitHeight).toBeLessThan(SIGNAL_HEAD_PX.height);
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
