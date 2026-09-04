/**
 * The palm generator, shared between the region set and an area's own variants.
 *
 * A palm is the one object that says Los Angeles on its own, and this is the drawing
 * that took the most iterations to get right — so it is parametrised rather than
 * copied. The first version drew seven thin arcs that drooped hard and the result was
 * a weeping willow: a palm's fronds are *stiff*, they radiate outward first and only
 * fall away at the tip, and there are a dozen of them, not seven. Both fixes matter; a
 * dense crown that still droops is a fern.
 *
 * `losangeles-parallax.ts` calls this with the region set's own numbers and
 * `hollywood-props.ts` with a taller, more swept boulevard variant. That is the whole
 * reason it lives here: an area wanting its own palm should be re-tuning parameters,
 * never re-deriving the frond geometry, and the shared LA palms must keep producing
 * byte-identical output while it does (SRS §43.9).
 *
 * The trunk is drawn tall and bare with the crown near the *top* of the canvas, so on a
 * foreground layer the palm runs off the top of the screen the way a real one does — a
 * palm whose whole height fits on screen reads as a pot plant.
 */

import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';

export interface PalmOptions {
  widthPx: number;
  heightPx: number;
  /** Row the crown sits on. Everything above it is fronds. */
  crownYPx: number;
  /**
   * How far the trunk's top swings from its base, native pixels.
   *
   * `0` is a ramrod-straight palm; a boulevard palm leans. The curve is a single sine
   * over the trunk's length, so the base stays vertical where it meets the pavement and
   * the bend accumulates toward the crown, which is how a palm actually grows.
   */
  leanPx: number;
  frondCount: number;
  /** Base frond length before the per-frond jitter, native pixels. */
  reachPx: number;
  /**
   * Extra horizontal offset applied to frond *tips*, native pixels — the sway frame.
   *
   * Scales with the square of the distance along the frond, so the crown's centre does
   * not move and only the tips travel. Whole pixels, and applied after every random
   * draw, so a sway frame is the same drawing displaced rather than a different roll of
   * the generator: three frames of it read as one palm moving, not as three palms
   * (CLAUDE.md invariant 8 — no sub-pixel motion, and nothing interpolated).
   */
  swayPx?: number;
}

/**
 * Draw a palm.
 *
 * Takes the `Rng` rather than making one, so the caller owns the seed stream. Two
 * random draws happen per frond, in a fixed order — a frond's length and its droop —
 * and nothing else in here consumes the stream. Adding a parameter therefore cannot
 * shift the noise on an existing variant, which is what keeps the region set's palms
 * stable across this file's future edits.
 */
export function forgePalmCanvas(rng: Rng, options: PalmOptions): PixelCanvas {
  const { widthPx, heightPx, crownYPx, leanPx, frondCount, reachPx } = options;
  const swayPx = options.swayPx ?? 0;
  const canvas = new PixelCanvas(widthPx, heightPx);

  const baseX = Math.floor(widthPx / 2);

  // Trunk: five pixels at the base tapering to three, with the ring texture palms have.
  for (let y = heightPx - 1; y >= crownYPx; y--) {
    const through = (heightPx - 1 - y) / (heightPx - 1 - crownYPx);
    const x = baseX + Math.round(Math.sin(through * 2.2) * leanPx);
    const thickness = through < 0.15 ? 5 : through < 0.6 ? 4 : 3;
    const left = x - Math.floor(thickness / 2);
    canvas.fillRect(left, y, thickness, 1, 'wood_02');
    canvas.plot(left, y, 'wood_03');
    canvas.plot(left + thickness - 1, y, 'wood_01');
    if ((heightPx - 1 - y) % 5 === 0) canvas.fillRect(left, y, thickness, 1, 'wood_01');
  }

  const topX = baseX + Math.round(Math.sin(2.2) * leanPx);

  for (let index = 0; index < frondCount; index++) {
    const spread = (index / (frondCount - 1)) * 2 - 1;
    const reach = reachPx + rng.int(-2, 4);
    // Fronds pointing sideways stay up; only the outermost ones fall.
    const droop = 4 + Math.round(Math.abs(spread) * 12) + rng.int(-1, 2);
    const rise = 7 - Math.round(Math.abs(spread) * 5);

    for (let step = 0; step <= reach; step++) {
      const through = step / reach;
      const sway = Math.round(swayPx * through * through);
      const x = topX + Math.round(spread * reach * through) + sway;
      const y =
        crownYPx -
        Math.round(Math.sin(through * Math.PI * 0.7) * rise) +
        Math.round(droop * through * through);
      // Two rows thick along most of its length, tapering to one at the tip.
      canvas.plot(x, y, through < 0.75 ? 'foliage_04' : 'foliage_03');
      if (through < 0.8) canvas.plot(x, y + 1, 'foliage_02');
      if (through < 0.35) canvas.plot(x, y - 1, 'dry_grass_02');
    }
  }

  // The crown itself, where the fronds meet, and the dead skirt under it.
  canvas.fillRect(topX - 3, crownYPx - 1, 7, 5, 'wood_01');
  canvas.fillRect(topX - 2, crownYPx + 4, 5, 3, 'dry_grass_00');
  canvas.outline('ink');
  return canvas;
}
