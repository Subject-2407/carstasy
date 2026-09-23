/**
 * Junction artwork: the kerb up the side of a cross street, the crossing over it, and
 * the countdown digits a signal head displays (SRS §7.3.8, §32).
 *
 * Lives under `roads/` rather than in a region's own set because none of it is
 * Hollywood's. A junction is road infrastructure the way a kerb is, and the digits are
 * a font — any area that authors an `Intersection`
 * (`packages/region-schema/src/intersection.ts`) draws them.
 *
 * ## What is *not* here, and why
 *
 * There used to be two baked panels: a far arm drawn as a street receding to a
 * vanishing point with a frontage capping it, and a near arm to match. Both are gone.
 *
 * They were wrong twice. The obvious way: a painted perspective view is a picture hung
 * in a hole in the frontage, and it reads as one — the camera is orthographic, nothing
 * else in the world converges, and a junction that did looked like a poster. The
 * subtler way: baking the road surface into the panel meant every junction in the
 * region was asphalt, while the boulevard around it changes from asphalt to 1930s
 * concrete slab to freeway chipseal along its length. A junction is part of the street
 * it is cut into, and the street's own material is data.
 *
 * So an arm is now assembled at draw time from the *district's* lane tiles, framed by
 * the two pieces below and marked with a crossing. Nothing about it is baked except the
 * kerb and the paint, which is the same rule the rest of the road follows.
 */

import { JUNCTION_ARM_PX, LANE_SPACING_PX, SIGNAL_HEAD_PX } from '@carstasy/game-data';
import { getRamp } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';

const JUNCTION_SEED = 'carstasy.roads.junction.v2';

function streamFor(label: string): Rng {
  return createRng(JUNCTION_SEED).fork(label);
}

/** Scatter a few off-tone pixels so a flat fill does not read as plastic. */
function speckle(canvas: PixelCanvas, rng: Rng, colours: readonly string[], density: number): void {
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (!rng.chance(density)) continue;
      canvas.plot(x, y, rng.pick(colours));
    }
  }
}

/**
 * The kerb running up the side of a cross street, tileable vertically.
 *
 * The boulevard's own kerbs are horizontal strips seen from above or below
 * (`roads/road-set.ts`); this is the same kerb turned ninety degrees, which is what the
 * side of an arm needs and what nothing else in the set provides. Its light and shadow
 * run along columns rather than rows for the same reason the far and near kerbs' swap:
 * a kerb catching the light on the wrong edge reads as wrong without anyone being able
 * to say why.
 *
 * One asset, mirrored for the other side of the arm.
 */
function forgeSideKerb(): PixelCanvas {
  const { sideKerbWidth } = JUNCTION_ARM_PX;
  // Tileable vertically, so the height is a tile rather than the arm's depth.
  const height = 16;
  const canvas = new PixelCanvas(sideKerbWidth, height);
  const rng = streamFor('side_kerb');

  /*
   * Left to right: the pavement side catches the light, the road side drops into shade.
   *
   * Sampled across whatever width the kerb is rather than a list of four tones. It was a
   * list, and when the arm's kerb doubled with the render scale the list still filled
   * four columns and left the other four transparent — a kerb with a hole down it. A
   * gradient that spans the width cannot go stale that way, and at eight columns it is a
   * genuinely finer fall of light rather than the same four steps twice as wide.
   */
  const steps = getRamp('concrete').colours.length;
  for (let x = 0; x < sideKerbWidth; x++) {
    const t = x / Math.max(1, sideKerbWidth - 1);
    const step = Math.round((steps - 1) * (1 - t));
    canvas.vLine(x, 0, height, `concrete_0${step}`);
  }
  speckle(canvas, rng, ['concrete_00', 'concrete_05'], 0.06);
  return canvas;
}

/**
 * The road surface inside a junction, one per material, tileable in both directions.
 *
 * The lane tiles cannot be used here and it took seeing it to notice why: a lane tile
 * carries the *crown* of a lane, a light-dark-light gradient down its twenty pixels, and
 * it is built to tile along the street rather than across it. Running one up an arm
 * repeats that gradient every twenty pixels, and a cross street came out looking like a
 * ladder.
 *
 * So an arm gets a flat version of the same material. Derived from the district's own
 * lane asset by name (`junctionSurfaceAssetId`), so the boulevard's 1930s concrete
 * stretch has a concrete junction and the freeway underpass a chipseal one, with
 * nothing to author per junction — which is the whole reason the baked mouth panels
 * went away.
 */
function forgeJunctionSurface(material: 'asphalt' | 'concrete' | 'chipseal'): PixelCanvas {
  const canvas = new PixelCanvas(32, 32);
  const rng = streamFor(`surface_${material}`);
  /*
   * Each recipe anchors to its lane's own *base* fill and reuses its grit palette —
   * `forgeAsphaltLane`'s dominant band is `asphalt_02`, `forgeConcreteLane`'s is
   * `concrete_01`, `forgeChipsealLane`'s is `asphalt_01` under aggregate flecks of
   * `asphalt_00/03/04` and `neutral_00`. An earlier version of the chipseal entry filled
   * with `asphalt_03` and specked `asphalt_05` — a shade neither of those the lane
   * itself ever uses — which read as a visible seam where an arm met the lane either
   * side of it, in the one district (the freeway underpass) with nothing but chipseal
   * lanes to blend against.
   */
  const base = {
    asphalt: { fill: 'asphalt_02', grit: ['asphalt_01', 'asphalt_03', 'asphalt_04'], density: 0.1 },
    concrete: { fill: 'concrete_01', grit: ['concrete_00', 'concrete_02'], density: 0.07 },
    chipseal: {
      fill: 'asphalt_01',
      grit: ['asphalt_00', 'asphalt_03', 'asphalt_04', 'neutral_00'],
      density: 0.2,
    },
  }[material];

  canvas.fillRect(0, 0, 32, 32, base.fill);
  speckle(canvas, rng, base.grit, base.density);
  return canvas;
}

/**
 * A crossing over a cross street: stripes running the other way, and squashed.
 *
 * The boulevard's own zebra (`crossing/zebra_01`) is stripes seen along their length —
 * vertical bars in a side view. This one lies over a street running *into* the screen,
 * so its stripes are seen end-on: horizontal bands, and compressed, because the whole
 * arm is a couple of metres of depth flattened into a band of pixels.
 *
 * Tileable horizontally — every row is uniform along x, so a run of these across a
 * mouth of any width has no seam.
 */
function forgeCrossCrossing(): PixelCanvas {
  const { crossingDepth } = JUNCTION_ARM_PX;
  const canvas = new PixelCanvas(16, crossingDepth);
  const rng = streamFor('cross_crossing');

  /*
   * Three bands across the depth, each a third of its own period.
   *
   * Derived from the depth rather than written as "two on, two off every four rows",
   * which is what it was — a rule that gave three fat rungs on a 24-row band and would
   * have given thirteen on the 56-row one the arm grew to. A crossing has a fixed
   * *number* of stripes across it, not a fixed pitch in pixels.
   *
   * Three of them rather than five. The arm is only as deep as the junction mouth, and
   * five rungs across that left so little bare tarmac between them that the side street
   * read as a painted apron rather than as a road a car comes out of. Three is still
   * unambiguously a crossing — the ladder shape is what carries that, not the count — and
   * it gives the carriageway back the room it needs to read as one.
   *
   * A third of the period rather than a half, for the usual reason: equal bars of paint
   * and tarmac read as a ladder standing on the road, and leaving more tarmac than paint
   * keeps it lying flat. The same ratio the boulevard's own zebra uses.
   */
  const bands = 3;
  const period = crossingDepth / bands;
  const stripe = Math.max(2, Math.round(period * 0.34));
  for (let band = 0; band < bands; band++) {
    const y = Math.round(band * period + (period - stripe) / 2);
    canvas.fillRect(0, y, canvas.width, stripe, 'white_00');
    // A lit leading edge, so a stripe has thickness rather than being a flat bar.
    canvas.hLine(0, y, canvas.width, 'white_01');
  }
  // Worn, because a crossing that has never been driven over looks painted on.
  speckle(canvas, rng, ['asphalt_04', 'asphalt_03'], 0.1);
  return canvas;
}

/**
 * A stop line: one lane deep, four pixels along the street.
 *
 * Separate from `marking/stop_01`, which is a 32 px *tile* with the bar somewhere
 * inside it — fine for tiling a lane, useless for putting a bar at 1194.5 m. This one
 * is only the bar, so the client can place it exactly where `stopLineM` says.
 */
function forgeStopLine(): PixelCanvas {
  const canvas = new PixelCanvas(4, LANE_SPACING_PX);
  canvas.fillRect(0, 0, 3, LANE_SPACING_PX, 'white_00');
  canvas.fillRect(3, 0, 1, LANE_SPACING_PX, 'asphalt_01');
  return canvas;
}

/**
 * The ten countdown digits, as emissive seven-segment glyphs.
 *
 * ## Why segments rather than a glyph table
 *
 * This was a hand-encoded 6 x 10 bitmap, which was the right answer twice: at 3 x 5 when
 * the world was 32 px/m, and again at 6 x 10 when it doubled. It stops being the right
 * answer at 12 x 22, for two reasons that point the same way.
 *
 * The first is that a pedestrian countdown *is* a seven-segment display. It is not a
 * font rendered on a screen, it is ten LED bars in a fixed arrangement, and drawing it
 * as bars is drawing the thing rather than a picture of it — the chamfered ends, the
 * gaps at the corners and the characteristic `1` hard against the right edge all come
 * out for free because they are what segments do.
 *
 * The second is that a table of hand-encoded rows has to be re-encoded every time the
 * cell changes size, and the last two times it changed size the check that it still
 * matched `SIGNAL_HEAD_PX` was a `throw` at generation time. A renderer derived from the
 * cell cannot go stale: the recess says how big a digit is and the digit is that big.
 *
 * Emissive, so they composite additively over the box's dark panel and are lit at noon
 * as well as at midnight — a signal that only counts down after dark is a signal nobody
 * can read in the day.
 */

/** Which of the seven segments each digit lights, in `a b c d e f g` order. */
const SEGMENTS: readonly string[] = Object.freeze([
  'abcdef',
  'bc',
  'abged',
  'abgcd',
  'fgbc',
  'afgcd',
  'afgedc',
  'abc',
  'abcdefg',
  'abcdfg',
]);

function forgeDigit(digit: number): PixelCanvas {
  const { digitWidth: width, digitHeight: height } = SIGNAL_HEAD_PX;
  const canvas = new PixelCanvas(width, height);
  const lit = SEGMENTS[digit] as string;

  /*
   * Bar thickness: a ninth of the height. Much thinner and the display reads as a
   * wireframe; at a seventh — which is where this started — the counters in `8` and `0`
   * shrink to four pixels and the digit closes up into a solid block. Real countdown
   * displays sit right about here.
   */
  const bar = Math.max(2, Math.round(height / 9));
  const half = Math.round((height - bar) / 2);

  /** A horizontal bar, tapered a pixel at each end so the corners mitre. */
  const horizontal = (y: number): void => {
    for (let i = 0; i < bar; i++) {
      const inset = Math.min(i, bar - 1 - i);
      canvas.fillRect(1 + inset, y + i, width - 2 - inset * 2, 1, 'light_amber_03');
    }
  };

  /** A vertical bar, tapered the same way. */
  const vertical = (x: number, top: number, run: number): void => {
    for (let i = 0; i < bar; i++) {
      const inset = Math.min(i, bar - 1 - i);
      canvas.fillRect(x + i, top + inset, 1, run - inset * 2, 'light_amber_03');
    }
  };

  if (lit.includes('a')) horizontal(0);
  if (lit.includes('g')) horizontal(half);
  if (lit.includes('d')) horizontal(height - bar);
  if (lit.includes('f')) vertical(0, 1, half - 1);
  if (lit.includes('b')) vertical(width - bar, 1, half - 1);
  if (lit.includes('e')) vertical(0, half + bar, half - 1);
  if (lit.includes('c')) vertical(width - bar, half + bar, half - 1);

  return canvas;
}

/** Everything this generator produces, keyed by path under `assets/roads/`. */
export function forgeJunctionSet(): Map<string, PixelCanvas> {
  const set = new Map<string, PixelCanvas>([
    ['asphalt/junction_01.png', forgeJunctionSurface('asphalt')],
    ['concrete/junction_01.png', forgeJunctionSurface('concrete')],
    ['chipseal/junction_01.png', forgeJunctionSurface('chipseal')],
    ['junction/side_kerb_01.png', forgeSideKerb()],
    ['crossing/zebra_cross_01.png', forgeCrossCrossing()],
    ['marking/stopline_01.png', forgeStopLine()],
  ]);
  for (let digit = 0; digit <= 9; digit++) {
    set.set(`signal/digit_0${digit}.png`, forgeDigit(digit));
  }
  return set;
}
