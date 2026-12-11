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
 * never re-deriving the frond geometry.
 *
 * The trunk is drawn tall and bare with the crown near the *top* of the canvas, so on a
 * foreground layer the palm runs off the top of the screen the way a real one does — a
 * palm whose whole height fits on screen reads as a pot plant.
 *
 * ## A frond is a leaf, not a line
 *
 * This generator used to draw at `AUTHORED_ART_SCALE`: its shapes were authored against
 * 32 px/m and rasterised at twice the resolution, which got the *sizes* right and left
 * the detail density where it was. For most street furniture that is a fair trade. For a
 * palm it is not, because a palm has almost no bulk — it is a stick and a dozen leaves,
 * and at 32 px/m a leaf is a two-pixel line. Doubling that gives a four-pixel line, which
 * is a six-centimetre leaf: a green stroke, which is exactly what it looked like.
 *
 * So the palm is drawn at `PIXELS_PER_METER` now, and a frond is built the way a frond is
 * built — a rachis with leaflets combed off both sides of it, narrow at the base, widest
 * two thirds along, tapering to a point. That is the detail there was never room for, and
 * it is the difference between a palm and a firework.
 */

import { PIXELS_PER_METER } from '@carstasy/game-data';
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
   * (The architecture invariant — no sub-pixel motion, and nothing interpolated).
   */
  swayPx?: number;
  /**
   * How finely the trunk, the leaflets and the crown boot are drawn, as a fraction of
   * life size. `1` (the default) is a palm standing on the street; below it is the same
   * palm further away — Venice's beach layers plant rows of them behind the boardwalk,
   * and a distant palm with a street palm's 45 cm trunk is a telegraph pole.
   */
  detailScale?: number;
}

/**
 * Draw a palm.
 *
 * Takes the `Rng` rather than making one, so the caller owns the seed stream. Two random
 * draws happen per frond, in a fixed order — a frond's length and its droop — and nothing
 * else consumes the stream, so adding a parameter cannot shift the noise on an existing
 * variant.
 */
export function forgePalmCanvas(rng: Rng, options: PalmOptions): PixelCanvas {
  const { widthPx, heightPx, crownYPx, leanPx, frondCount, reachPx } = options;
  const swayPx = options.swayPx ?? 0;
  const detail = options.detailScale ?? 1;
  // Life-size metres to pixels at this palm's own distance; never below one pixel.
  const m = (metres: number): number => Math.max(1, Math.round(metres * PIXELS_PER_METER * detail));
  const canvas = new PixelCanvas(widthPx, heightPx);

  const baseX = Math.floor(widthPx / 2);

  /*
   * The trunk: 45 cm at the base tapering to 28 at the crown, with the diamond leaf-scar
   * pattern a Washingtonia carries all the way up. Shaded across its width in four steps
   * rather than the old lit-edge-and-dark-edge pair, because at 28 px through it is a
   * cylinder and not a line.
   */
  const trunkBase = m(0.45);
  const trunkTop = m(0.28);
  for (let y = heightPx - 1; y >= crownYPx; y--) {
    const through = (heightPx - 1 - y) / (heightPx - 1 - crownYPx);
    const x = baseX + Math.round(Math.sin(through * 2.2) * leanPx);
    const thickness = Math.round(trunkBase + (trunkTop - trunkBase) * through);
    const left = x - Math.floor(thickness / 2);
    for (let i = 0; i < thickness; i++) {
      const across = i / (thickness - 1);
      canvas.plot(
        left + i,
        y,
        across < 0.18 ? 'wood_01' : across < 0.45 ? 'wood_03' : across < 0.8 ? 'wood_02' : 'wood_00',
      );
    }
    /*
     * Leaf scars: a ring every 12 cm, drawn as a dark groove with a lit lip under it.
     * The old version repainted the whole row in one flat tone every five pixels, which
     * at this size is a barcode.
     */
    /*
     * Leaf scars, staggered. A full-width dark row every 12 cm is a ladder; a real
     * Washingtonia's scars are diamonds that alternate left and right up the trunk, so
     * each groove covers about two thirds of the width and shifts with the course.
     */
    const course = Math.floor((heightPx - 1 - y) / m(0.12));
    const ring = (heightPx - 1 - y) % m(0.12);
    const inset = course % 2 === 0 ? 1 : Math.max(1, thickness - Math.round(thickness * 0.66) - 1);
    const span = Math.max(2, Math.round(thickness * 0.66));
    if (ring === 0) {
      canvas.fillRect(left + inset, y, span, 1, 'wood_00');
    } else if (ring === 1) {
      canvas.fillRect(left + inset, y, span, 1, 'wood_03');
    }
  }

  const topX = baseX + Math.round(Math.sin(2.2) * leanPx);

  /*
   * Fronds, back row first, radiating over a half-circle.
   *
   * **The direction is an angle, not a horizontal spread.** The previous version mapped
   * a frond's index straight onto a left-to-right offset and gave it a few pixels of
   * `rise`, which meant every frond in the crown left the trunk travelling sideways: the
   * result was a flat green fan balanced on a stick, like a parasol. A palm's fronds
   * leave the crown in *every* direction of the upper half-circle — some straight up,
   * some horizontal, most between — and only then fall away under their own weight.
   *
   * So each frond gets an angle from `π` (due left) through `1.5π` (straight up) to `2π`
   * (due right), walks outward along it, and is pulled down by `droop * t²`. The ones
   * that left horizontally have the whole length of themselves for that pull to act on,
   * so they end up hanging; the ones that left vertically barely bend. That is the
   * silhouette, and it comes out of the physics rather than out of a table.
   */
  for (const pass of [0, 1] as const) {
    // The back row is thinner as well as shorter, so the two do not simply overprint.
    const count = pass === 0 ? Math.max(3, frondCount - 4) : frondCount;
    for (let index = 0; index < count; index++) {
      const spread = (index / (count - 1)) * 2 - 1;
      // Offset the back row by half a step so its fronds sit in the front row's gaps.
      const angle = Math.PI * (1 + (index + (pass === 0 ? 0.5 : 0)) / (count - 1));
      const reach = Math.round((reachPx + rng.int(-m(0.08), m(0.14))) * (pass === 0 ? 0.84 : 1));
      /*
       * How far the tip falls. Scaled by how *horizontal* the frond started — a frond
       * leaving straight up has nothing to hang from and barely moves, and one leaving
       * sideways ends up pointing at the ground.
       */
      const horizontal = Math.abs(Math.cos(angle));
      const droop = Math.round(reach * (0.18 + horizontal * 0.85)) + rng.int(-2, 3);
      const rachis = pass === 0 ? 'foliage_01' : 'foliage_03';
      const leaflet = pass === 0 ? 'foliage_02' : 'foliage_04';

      let previousX = topX;
      let previousY = crownYPx;
      for (let step = 0; step <= reach; step++) {
        const through = step / reach;
        const sway = Math.round(swayPx * through * through);
        const x = topX + Math.round(Math.cos(angle) * reach * through) + sway;
        const y =
          crownYPx +
          Math.round(Math.sin(angle) * reach * through) +
          Math.round(droop * through * through);

        // The rachis: the rib the leaflets hang off. Two pixels through most of its
        // length, one at the tip.
        canvas.plot(x, y, rachis);
        if (through < 0.85) canvas.plot(x, y + 1, pass === 0 ? 'foliage_00' : 'foliage_02');

        /*
         * The leaflets, swept back toward the tip rather than combed perpendicular. A
         * true perpendicular comb is what turned the crown into one solid mound: every
         * leaflet overlapped its neighbours and the gaps that make a palm read as a palm
         * closed up. Angled along the frond — which is what they do — those gaps reopen,
         * and drawing them every 6 cm rather than every other pixel keeps them separate
         * blades. This is the detail the 32 px/m drawing had no room for at all.
         */
        if (step % m(0.06) === 0 && through > 0.08) {
          const fan = Math.sin(Math.min(1, through / 0.6) * Math.PI * 0.5);
          const taper = through > 0.6 ? 1 - (through - 0.6) / 0.4 : 1;
          const span = Math.round(m(0.19) * fan * Math.max(0.12, taper));
          if (span < 2) continue;

          const dirX = x - previousX;
          const dirY = y - previousY;
          const length = Math.max(0.5, Math.hypot(dirX, dirY));
          const alongX = dirX / length;
          const alongY = dirY / length;
          const normalX = -alongY;
          const normalY = alongX;
          const sweep = 0.6;

          for (const side of [-1, 1] as const) {
            for (let i = 1; i <= span; i++) {
              canvas.plot(
                x + normalX * i * side + alongX * i * sweep,
                y + normalY * i * side + alongY * i * sweep,
                i > span - 2 ? rachis : leaflet,
              );
            }
          }
        }
        previousX = x;
        previousY = y;
      }
      void spread;
    }
  }

  /*
   * The crown boot and the dead skirt under it: the collar of spent fronds a Washingtonia
   * keeps below its green ones. Drawn last so it sits over the frond bases, which is
   * where it is.
   */
  canvas.fillRect(topX - m(0.24), crownYPx - m(0.06), m(0.48), m(0.28), 'wood_01');
  canvas.fillRect(topX - m(0.2), crownYPx - m(0.06), m(0.4), m(0.06), 'wood_03');
  for (let i = 0; i < 9; i++) {
    const x = topX - m(0.22) + Math.round((i / 8) * m(0.44));
    const drop = m(0.22) + rng.int(0, m(0.14));
    canvas.fillRect(x, crownYPx + m(0.2), 2, drop, i % 2 === 0 ? 'dry_grass_00' : 'dry_grass_01');
  }

  canvas.outline('ink');
  return canvas;
}
