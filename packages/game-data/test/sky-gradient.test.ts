import { describe, expect, it } from 'vitest';
import { PALETTE_HEX_SET, getRamp, rgbToHex } from '../src/palette.js';
import { NATIVE_HEIGHT } from '../src/constants.js';
import { SKY_DITHER_PX, skyGradientStopRows, skyGradientTile } from '../src/sky-gradient.js';

const HORIZON = 84;
const tile = skyGradientTile({ ramp: 'sky_warm', heightPx: NATIVE_HEIGHT, horizonPx: HORIZON });

/** The ramp index of a colour id, e.g. `sky_warm_03` -> 3. */
const stepOf = (colourId: string): number => Number(colourId.slice(colourId.lastIndexOf('_') + 1));

describe('skyGradientTile', () => {
  it('is exactly one dither period wide and the height it was asked for', () => {
    // The gradient is purely vertical and the dither repeats every four columns, so
    // four columns hold every distinct pixel the sky contains. A full-width bitmap
    // would be the same four written out a hundred and sixty times.
    expect(tile.length).toBe(NATIVE_HEIGHT);
    for (const row of tile) expect(row.length).toBe(SKY_DITHER_PX);
  });

  it('draws only colours from the ramp it was given', () => {
    const ids = new Set(getRamp('sky_warm').colours.map((colour) => colour.id));
    for (const row of tile) {
      for (const id of row) expect(ids.has(id), id).toBe(true);
    }
  });

  it('is on-palette by construction, whichever ramp it draws from', () => {
    for (const ramp of ['sky_day', 'sky_warm', 'ink']) {
      const other = skyGradientTile({ ramp, heightPx: 64, horizonPx: 48 });
      for (const row of other) {
        for (const id of row) {
          expect(PALETTE_HEX_SET.has(getRamp(ramp).colours[stepOf(id)]!.hex), id).toBe(true);
        }
      }
    }
  });

  it('runs dark at the top to light at the horizon', () => {
    /*
     * The ramps run dark to light and a sky is darkest overhead. Reading the ramp the
     * other way up produces a sunset with the sun in the wrong half of the sky, which
     * looks merely "off" for a long time before anyone works out why.
     */
    const meanStep = (y: number): number =>
      (tile[y] as readonly string[]).reduce((sum, id) => sum + stepOf(id), 0) / SKY_DITHER_PX;
    expect(meanStep(0)).toBe(0);
    expect(meanStep(HORIZON - 1)).toBeGreaterThan(meanStep(Math.floor(HORIZON / 2)));
    expect(meanStep(Math.floor(HORIZON / 2))).toBeGreaterThan(meanStep(4));
  });

  it('never steps backwards down the frame', () => {
    /*
     * Monotonic on average: a band that got lighter and then darker again would read as
     * a second horizon.
     *
     * Measured over whole 4x4 dither *blocks* rather than single rows, and that is a
     * property of ordered dithering rather than a weakened assertion. The Bayer
     * matrix's four rows carry different threshold sets, so within any one period a row
     * with low thresholds dithers more of the next stop in than the row below it with
     * high ones — a per-row mean oscillates by design. The block mean is the tone the
     * eye actually integrates, and it is the thing that has to rise.
     */
    const blockMean = (block: number): number => {
      let sum = 0;
      for (let y = block * SKY_DITHER_PX; y < (block + 1) * SKY_DITHER_PX; y++) {
        for (const id of tile[y] as readonly string[]) sum += stepOf(id);
      }
      return sum / (SKY_DITHER_PX * SKY_DITHER_PX);
    };
    const blocks = Math.floor(HORIZON / SKY_DITHER_PX);
    for (let block = 1; block < blocks; block++) {
      expect(blockMean(block), `block ${block}`).toBeGreaterThanOrEqual(blockMean(block - 1));
    }
  });

  it('holds the brightest step from the horizon down', () => {
    // Everything below the horizon is behind the skyline and the street anyway; what
    // matters is that the bright rim meets the silhouette rather than stopping short.
    const last = getRamp('sky_warm').colours.length - 1;
    for (let y = HORIZON; y < NATIVE_HEIGHT; y++) {
      for (const id of tile[y] as readonly string[]) expect(stepOf(id)).toBe(last);
    }
  });

  it('dithers between neighbouring stops rather than blending them', () => {
    /*
     * The whole technique. Any row must contain at most two *adjacent* ramp steps —
     * that is an ordered dither. A row containing a third colour would mean something
     * had interpolated, which on pixel art invents off-palette values and soft edges
     * (CLAUDE.md invariant 8).
     */
    let dithered = 0;
    for (const row of tile) {
      const steps = [...new Set(row.map(stepOf))].sort((a, b) => a - b);
      expect(steps.length).toBeLessThanOrEqual(2);
      if (steps.length === 2) {
        expect((steps[1] as number) - (steps[0] as number)).toBe(1);
        dithered++;
      }
    }
    // And it actually dithers: a gradient of six hard bands is the thing this replaced.
    expect(dithered).toBeGreaterThan(HORIZON / 3);
  });

  it('is deterministic, with no random source at all', () => {
    const again = skyGradientTile({ ramp: 'sky_warm', heightPx: NATIVE_HEIGHT, horizonPx: HORIZON });
    expect(again).toEqual(tile);
  });

  it('compresses the bright stops toward the horizon, the way a sunset does', () => {
    /*
     * Stops are biased rather than evenly spaced: the darkest step gets the largest band
     * of sky and the bright ones compress into a rim above the skyline. Six equal bands
     * is what makes a gradient read as a colour chart.
     */
    const rows = skyGradientStopRows(6, 100);
    expect(rows[0]).toBe(0);
    expect(rows[rows.length - 1]).toBe(100);
    const gaps = rows.slice(1).map((row, index) => row - (rows[index] as number));
    for (let i = 1; i < gaps.length; i++) {
      expect(gaps[i] as number, `gap ${i}`).toBeLessThanOrEqual(gaps[i - 1] as number);
    }
  });

  it('survives a degenerate horizon without dividing by zero', () => {
    for (const horizonPx of [0, 1]) {
      const small = skyGradientTile({ ramp: 'sky_day', heightPx: 8, horizonPx });
      expect(small.length).toBe(8);
      for (const row of small) expect(row.length).toBe(SKY_DITHER_PX);
    }
  });

  it('never yields a colour id the palette cannot resolve', () => {
    for (const row of tile) {
      for (const id of row) {
        const colour = getRamp('sky_warm').colours[stepOf(id)];
        expect(colour, id).toBeDefined();
        expect(PALETTE_HEX_SET.has(rgbToHex(colour!))).toBe(true);
      }
    }
  });
});
