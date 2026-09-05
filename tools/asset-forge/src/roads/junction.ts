/**
 * Junction artwork: the mouth of a cross street, its stop line, and the countdown
 * digits a signal head displays (SRS §7.3.8, §32).
 *
 * Lives under `roads/` rather than in a region's own set because none of it is
 * Hollywood's. A junction mouth is road infrastructure the way a kerb is, and the
 * digits are a font — any area that authors an `Intersection`
 * (`packages/region-schema/src/intersection.ts`) draws them.
 *
 * ## The awkward part: a cross street in a side view
 *
 * The camera is side-on, so a street meeting this one runs *into the screen* and there
 * is no x for it to run along. What the player can see of it is its mouth, and what is
 * beyond that is a matter of perspective — which a strictly orthographic side view does
 * not have. So the receding street is **baked into the panel** rather than assembled
 * from tiles at runtime: one authored picture of a street going away, hard-edged, on
 * the pixel grid, which is the honest way to draw a thing the projection cannot express
 * (invariant 8 forbids resampling, not vanishing points).
 *
 * The two arms get very different amounts of room and that is geometry, not a choice.
 * The far arm has the whole building line to recede into. The near arm has the near
 * pavement and then the bottom of the world — `groundScreenYFor` puts the area's
 * nearest surface on the HUD's top row — so it is twenty-eight pixels of tarmac and two
 * kerb returns, and it reads as a street opening toward the camera and being cut off by
 * the frame. Which is what it is.
 */

import { JUNCTION_MOUTH_PX, LANE_SPACING_PX } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { grain } from '../shapes.js';

const JUNCTION_SEED = 'carstasy.roads.junction.v1';

function streamFor(label: string): Rng {
  return createRng(JUNCTION_SEED).fork(label);
}

/** How far the kerb curls into the cross street at each edge of the mouth, pixels. */
const KERB_RETURN_PX = 10;
/** The kerb face, matching `roads/road-set.ts`. */
const KERB_PX = 4;

// ---------------------------------------------------------------------------
// The far arm: a street receding between the buildings
// ---------------------------------------------------------------------------

/**
 * The cross street running away from the camera.
 *
 * Anchored by its **bottom edge** to the far edge of the carriageway, so the bottom
 * `pavementDepth` rows are the kerb and pavement the mouth interrupts and everything
 * above them is the side street.
 *
 * One-point perspective, everything converging on a vanishing point up the middle: the
 * carriageway edges, the pavement edges, and the tops of the frontages either side.
 * Drawn back to front — the far rows first — so near geometry paints over far and the
 * whole thing layers correctly without a depth test.
 *
 * The silhouette is the part that matters. This panel fills a *gap* in the building
 * line, so unlike every other piece of street artwork it is seen against the sky rather
 * than against something else, and its outline is what a player reads as "a street goes
 * off there". A rectangle filled to the top of the canvas reads as a wall instead —
 * which is what the first version was, and it stood four metres over a residential
 * district of three-metre bungalows.
 *
 * Diagonals are stepped and hard-edged. A slope in pixel art is a staircase, and
 * smoothing one is the thing invariant 8 is most explicit about.
 */
function forgeMouthFar(): PixelCanvas {
  const { width, farHeight: height, pavementDepth, farWallHeight } = JUNCTION_MOUTH_PX;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('mouth_far');

  const centre = width / 2;
  /** The row the main street's building line sits on: where the cross street starts. */
  const facadeY = height - pavementDepth;
  /** Where everything converges. Above it there is nothing but the capping frontage. */
  const vanishY = 20;

  /*
   * The frontage capping the view, drawn first so the receding street paints over its
   * base — a building at the end of a street stands behind the road, not on it, and
   * that ordering is the whole reason this is painted back to front.
   */
  const capWidth = 26;
  const capTop = vanishY - 12;
  canvas.fillRect(centre - capWidth / 2, capTop, capWidth, vanishY - capTop + 4, 'concrete_02');
  canvas.hLine(centre - capWidth / 2, capTop, capWidth, 'concrete_04');
  for (let x = centre - capWidth / 2 + 3; x < centre + capWidth / 2 - 2; x += 5) {
    canvas.fillRect(x, capTop + 3, 3, 4, 'glass_01');
    canvas.fillRect(x, capTop + 8, 3, 3, 'glass_01');
  }

  /*
   * Back to front. `k` runs 1 at the vanishing point to 0 at the mouth, and every
   * width is scaled by `1 - k` — linear, because screen y is already roughly
   * proportional to one over distance in a projection like this one, and a second
   * curve on top of it makes the street look like a funnel.
   */
  for (let y = vanishY; y <= facadeY; y++) {
    const k = (facadeY - y) / (facadeY - vanishY);
    const road = Math.round((width / 2 - KERB_RETURN_PX) * (1 - k));
    const gap = Math.round((width / 2) * (1 - k));
    const wallTop = Math.round(y - farWallHeight * (1 - k));

    // The frontages flanking the cross street, standing on its pavements. Left in
    // shade, right catching the light, which is what tells the eye it is a canyon.
    canvas.fillRect(0, wallTop, Math.max(0, Math.round(centre - gap)), y - wallTop + 1, 'concrete_01');
    canvas.fillRect(
      Math.round(centre + gap),
      wallTop,
      Math.max(0, Math.round(centre - gap) + 1),
      y - wallTop + 1,
      'concrete_02',
    );

    // Their pavements, then the carriageway between.
    canvas.fillRect(Math.round(centre - gap), y, gap - road, 1, 'concrete_03');
    canvas.fillRect(Math.round(centre + road), y, gap - road, 1, 'concrete_03');
    canvas.fillRect(Math.round(centre - road), y, road * 2, 1, 'asphalt_01');
    if (road > 0) {
      canvas.plot(Math.round(centre - road) - 1, y, 'concrete_04');
      canvas.plot(Math.round(centre + road), y, 'concrete_04');
    }
  }

  /*
   * The bottom band: the main street's own pavement and kerb, cut away for the mouth.
   * The returns are the corners where the kerb turns up into the cross street, and they
   * are most of what makes this read as a junction rather than a hole in the pavement.
   */
  canvas.fillRect(0, facadeY, width, pavementDepth, 'asphalt_02');
  /*
   * The corners, as a quarter-round rather than a square notch. A junction's pavement
   * turns the corner on a radius so a lorry can make the turn, and the curve is most of
   * what stops a mouth reading as a rectangle punched out of the kerb. Widest at the
   * building line, tightest at the kerb.
   */
  for (let step = 0; step < pavementDepth; step++) {
    const y = facadeY + step;
    const through = step / (pavementDepth - 1);
    const run = Math.round(KERB_RETURN_PX * 2 * (1 - through * through) + 2);
    const colour = y >= height - KERB_PX ? 'concrete_04' : 'concrete_03';
    canvas.fillRect(0, y, run, 1, colour);
    canvas.fillRect(width - run, y, run, 1, colour);
    if (y < height - KERB_PX) {
      canvas.plot(run - 1, y, 'concrete_04');
      canvas.plot(width - run, y, 'concrete_04');
    }
  }

  // A centre line running up the cross street, fading out with distance.
  for (let y = facadeY - 3; y > vanishY + 6; y -= 6) {
    const k = (facadeY - y) / (facadeY - vanishY);
    canvas.fillRect(centre - 1, y, 2, Math.max(1, Math.round(3 * (1 - k))), 'light_amber_01');
  }

  grain(canvas, rng, 'asphalt', 0.03);
  return canvas;
}

/** Lit windows in the frontage capping the far arm. Additive, drawn after dark. */
function forgeMouthFarGlow(): PixelCanvas {
  const { width, farHeight: height } = JUNCTION_MOUTH_PX;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('mouth_far_glow');
  const centre = width / 2;
  const capWidth = 26;
  const capTop = 20 - 12;
  for (let x = centre - capWidth / 2 + 3; x < centre + capWidth / 2 - 2; x += 5) {
    // Fewer than half. The overlay is additive, so density is the brightness, and a
    // distant frontage with every window on reads as an office being cleaned.
    if (rng.chance(0.45)) canvas.fillRect(x, capTop + 3, 3, 4, rng.pick(['glass_lit_00', 'glass_lit_01']));
    if (rng.chance(0.35)) canvas.fillRect(x, capTop + 8, 3, 3, rng.pick(['glass_lit_00', 'glass_lit_01']));
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// The near arm: twenty-eight pixels of street coming at you
// ---------------------------------------------------------------------------

/**
 * The cross street opening toward the camera.
 *
 * Anchored by its **top edge** to the near edge of the carriageway. Widens very
 * slightly downward, which at this height is two pixels and is still the difference
 * between a street and a rectangle.
 */
function forgeMouthNear(): PixelCanvas {
  const { width, nearHeight: height } = JUNCTION_MOUTH_PX;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('mouth_near');

  canvas.fillRect(0, 0, width, height, 'asphalt_02');

  // Kerb returns curling out of the main street's near kerb into the side street.
  for (let step = 0; step < KERB_RETURN_PX; step++) {
    const y = KERB_PX + step;
    const inset = Math.round((step * step) / KERB_RETURN_PX);
    const run = KERB_RETURN_PX - inset;
    canvas.fillRect(0, y, run, 1, 'concrete_03');
    canvas.fillRect(width - run, y, run, 1, 'concrete_03');
    canvas.plot(run, y, 'concrete_04');
    canvas.plot(width - run - 1, y, 'concrete_04');
  }
  canvas.fillRect(0, 0, KERB_RETURN_PX, KERB_PX, 'concrete_03');
  canvas.fillRect(width - KERB_RETURN_PX, 0, KERB_RETURN_PX, KERB_PX, 'concrete_03');

  // A centre line running down the side street, so it reads as carriageway.
  for (let y = KERB_PX + 2; y < height; y += 4) {
    canvas.fillRect(width / 2 - 1, y, 2, 2, 'light_amber_02');
  }

  grain(canvas, rng, 'asphalt', 0.05);
  return canvas;
}

// ---------------------------------------------------------------------------
// Markings and digits
// ---------------------------------------------------------------------------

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
 * A 3x5 block face at scale 2, which is the same construction the Hollywood sign's
 * letters use and for the same reason: an LED countdown *is* a coarse dot matrix, so
 * the honest drawing of one is a coarse dot matrix. At 1x they were unreadable from the
 * driving position; at 2x a two-digit display is six pixels a glyph and legible across
 * the 40 m the camera shows.
 *
 * Emissive, so they are composited additively over the head's dark panel and are lit at
 * noon as well as at midnight — a signal that only counts down after dark is a signal
 * nobody can read in the day.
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
  const canvas = new PixelCanvas(6, 10);
  rows.forEach((row, rowIndex) => {
    [...row].forEach((cell, columnIndex) => {
      if (cell !== '1') return;
      canvas.fillRect(columnIndex * 2, rowIndex * 2, 2, 2, 'light_amber_03');
    });
  });
  return canvas;
}

/** Everything this generator produces, keyed by path under `assets/roads/`. */
export function forgeJunctionSet(): Map<string, PixelCanvas> {
  const set = new Map<string, PixelCanvas>([
    ['junction/mouth_far_01.png', forgeMouthFar()],
    ['junction/mouth_far_glow_01.png', forgeMouthFarGlow()],
    ['junction/mouth_near_01.png', forgeMouthNear()],
    ['marking/stopline_01.png', forgeStopLine()],
  ]);
  for (let digit = 0; digit <= 9; digit++) {
    set.set(`signal/digit_0${digit}.png`, forgeDigit(digit));
  }
  return set;
}
