/**
 * The sky, as a dithered vertical gradient over a palette ramp.
 *
 * The sky used to be one flat swatch — `getPaletteColour('sky_day_02')` painted across
 * the whole camera background — while `palette.json` had two full six-stop sky ramps
 * sitting unused, one of them (`sky_warm`) taken straight off the Los Angeles skyline
 * reference. A flat sky is the single largest area of the screen and it was carrying no
 * information at all; this is what turns those ramps into the thing they were authored
 * for.
 *
 * **Pure palette arithmetic, no renderer.** It returns palette colour *ids* laid out in
 * a small tile, and something else turns that into a texture: the client builds a
 * Phaser canvas texture from it, and the same call produces the sky in an offline
 * preview render. Keeping it here, beside the palette, is also what lets P4's lighting
 * drive it later — a time state picks a ramp and a horizon row, and nothing else has to
 * change (The architecture invariant no dawn/noon/dusk copies of a sky asset, ever).
 *
 * **The gradient is ordered-dithered, not interpolated.** Six stops across ~200 rows
 * would otherwise be six visible bands, and blending between them would invent
 * off-palette colours and soft edges — exactly what invariant 8 forbids. A 4x4 Bayer
 * threshold instead mixes the two neighbouring stops pixel by pixel, so every pixel is
 * still one palette colour, every edge is still hard, and the eye reads a smooth ramp.
 * That is how pixel artists have drawn skies since the technique was a hardware
 * limitation rather than a choice.
 *
 * Because the dither pattern repeats every `SKY_DITHER_PX` columns and the gradient is
 * purely vertical, the whole sky is a tile that narrow. A renderer repeats it across
 * the viewport rather than holding a full-width bitmap.
 */

import { getRamp, rampStepId } from './palette.js';
import { NATIVE_HEIGHT } from './constants.js';

/**
 * Width of the repeating dither tile, native pixels.
 *
 * The Bayer matrix's own period. A tile any narrower loses dither steps and bands
 * again; any wider is the same four columns written out twice.
 */
export const SKY_DITHER_PX = 4;

/**
 * Ordered-dither thresholds, 4x4 Bayer, in `0..15`.
 *
 * The classic recursive matrix. What matters about it is that the sixteen values are a
 * permutation of `0..15` arranged so that any threshold level scatters its pixels as
 * evenly as possible — which is why it reads as a tone rather than as a pattern.
 */
const BAYER_4X4: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([0, 8, 2, 10]),
  Object.freeze([12, 4, 14, 6]),
  Object.freeze([3, 11, 1, 9]),
  Object.freeze([15, 7, 13, 5]),
]);

/**
 * How the ramp's stops are distributed from the top of the frame down to the horizon.
 *
 * Below 1 pushes the stops toward the horizon, so the darkest step gets the largest
 * band of sky and the bright ones compress into a bright rim just above the skyline.
 * That is what a sunset actually looks like, and a linear distribution — six equal
 * bands — is the thing that makes a gradient read as a colour chart instead.
 */
const STOP_BIAS = 0.62;

export interface SkyGradientOptions {
  /** Palette ramp to draw the sky from, dark to light — `sky_warm` or `sky_day`. */
  ramp: string;
  /** Total tile height, native pixels. Defaults to the full viewport. */
  heightPx?: number;
  /**
   * Row the ramp's lightest step lands on — the horizon.
   *
   * Everything below it holds that step, because it is behind the skyline and the
   * street anyway; what matters is that the brightest sky meets the top of the
   * silhouette exactly rather than a few rows above or below it.
   */
  horizonPx: number;
}

/** Where each of the ramp's stops sits, top to bottom, in rows. */
export function skyGradientStopRows(stopCount: number, horizonPx: number): readonly number[] {
  if (stopCount < 2) return [0];
  const rows: number[] = [];
  for (let stop = 0; stop < stopCount; stop++) {
    const through = stop / (stopCount - 1);
    rows.push(Math.round(horizonPx * Math.pow(through, STOP_BIAS)));
  }
  return rows;
}

/**
 * The sky as palette colour ids, `[y][x]`, `SKY_DITHER_PX` columns wide.
 *
 * Deterministic and free of any random source: the dither is positional, so the same
 * options produce the same tile byte for byte, on the client and in a bake alike.
 */
export function skyGradientTile(options: SkyGradientOptions): readonly (readonly string[])[] {
  const { ramp, horizonPx } = options;
  const heightPx = options.heightPx ?? NATIVE_HEIGHT;
  const stopCount = getRamp(ramp).colours.length;
  const stopRows = skyGradientStopRows(stopCount, Math.max(1, horizonPx));

  /*
   * Ramp index 0 is the darkest step, and it goes at the *top*: the sky's own ramps
   * run dark to light, and a sky is darkest overhead and brightest at the horizon.
   * Reading the ramp the other way up produces a sunset with the sun in the wrong
   * half of the sky, which is the sort of thing that looks merely "off" for a long
   * time before anyone works out why.
   */
  const rows: string[][] = [];
  for (let y = 0; y < heightPx; y++) {
    const row: string[] = [];
    // Which pair of stops this row falls between.
    let upper = 0;
    while (upper < stopCount - 2 && y >= (stopRows[upper + 1] as number)) upper++;
    const fromRow = stopRows[upper] as number;
    const toRow = stopRows[upper + 1] as number;
    const span = Math.max(1, toRow - fromRow);
    const through = Math.min(1, Math.max(0, (y - fromRow) / span));

    for (let x = 0; x < SKY_DITHER_PX; x++) {
      // `+ 0.5` centres the threshold in its own step, so `through = 0` is purely the
      // upper stop and `through = 1` purely the lower one, with no stray pixel of the
      // wrong colour at either end of a band.
      const threshold = ((BAYER_4X4[y % SKY_DITHER_PX] as readonly number[])[x % SKY_DITHER_PX] as number + 0.5) / 16;
      const step = y >= horizonPx ? stopCount - 1 : through > threshold ? upper + 1 : upper;
      row.push(rampStepId(ramp, Math.min(stopCount - 1, step)));
    }
    rows.push(row);
  }
  return rows;
}
