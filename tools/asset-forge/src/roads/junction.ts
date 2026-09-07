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

import { JUNCTION_ARM_PX, LANE_SPACING_PX } from '@carstasy/game-data';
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
  const height = 16;
  const canvas = new PixelCanvas(sideKerbWidth, height);
  const rng = streamFor('side_kerb');

  // Left to right: the pavement side catches the light, the road side drops into shade.
  const columns = ['concrete_05', 'concrete_03', 'concrete_01', 'concrete_00'];
  columns.forEach((colour, x) => canvas.vLine(x, 0, height, colour));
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
 * arm is a few metres of depth flattened into a couple of dozen pixels. Painted at the
 * boulevard's scale it would give every junction three enormous rungs across it.
 *
 * Tileable horizontally — every row is uniform along x, so a run of these across a
 * mouth of any width has no seam.
 */
function forgeCrossCrossing(): PixelCanvas {
  const { crossingDepth } = JUNCTION_ARM_PX;
  const canvas = new PixelCanvas(16, crossingDepth);
  const rng = streamFor('cross_crossing');

  /*
   * Bands two pixels on and two off, inset from both edges. Equal bars of paint and
   * tarmac read as a ladder standing on the road; leaving more tarmac than paint keeps
   * it lying flat, which is the same reasoning the boulevard's zebra uses.
   */
  for (let y = 1; y + 2 <= crossingDepth - 1; y += 4) {
    canvas.fillRect(0, y, canvas.width, 2, 'white_00');
  }
  // Worn, because a crossing that has never been driven over looks painted on. Lighter
  // than the boulevard's own zebra takes: at two pixels a band, heavy wear closes the
  // gaps up and the stripes stop reading as stripes.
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
 * The ten countdown digits, as emissive glyphs.
 *
 * A 3x5 block face, which is the smallest a digit can be and still be told from its
 * neighbours, and exactly what fits the nine-pixel recess under the signal's outer
 * head. They were twice this size while the head was twice this size; both came back
 * down together.
 *
 * Emissive, so they composite additively over the head's dark panel and are lit at noon
 * as well as at midnight — a signal that only counts down after dark is a signal nobody
 * can read in the day.
 */
const DIGIT_GLYPHS: readonly (readonly string[])[] = Object.freeze([
  ['111', '1 1', '1 1', '1 1', '111'],
  [' 1 ', '11 ', ' 1 ', ' 1 ', '111'],
  ['111', '  1', '111', '1  ', '111'],
  ['111', '  1', '111', '  1', '111'],
  ['1 1', '1 1', '111', '  1', '  1'],
  ['111', '1  ', '111', '  1', '111'],
  ['111', '1  ', '111', '1 1', '111'],
  ['111', '  1', '  1', '  1', '  1'],
  ['111', '1 1', '111', '1 1', '111'],
  ['111', '1 1', '111', '  1', '111'],
]);

function forgeDigit(digit: number): PixelCanvas {
  const rows = DIGIT_GLYPHS[digit] as readonly string[];
  const canvas = new PixelCanvas(3, 5);
  rows.forEach((row, y) => {
    [...row].forEach((cell, x) => {
      if (cell === '1') canvas.plot(x, y, 'light_amber_03');
    });
  });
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
