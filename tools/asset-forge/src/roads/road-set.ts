/**
 * The road asset set (P2-T9).
 *
 * Surfaces, markings, kerbs, pavements, crossings, barriers, signs and street lights —
 * everything a street is *drawn* with. None of it carries meaning: which lane a car may
 * use, which way it runs and what it connects to are declared in `@carstasy/region-schema`
 *. These are the pictures painted over that data, and swapping
 * any of them for a hand-drawn PNG at the same size changes nothing but the look.
 *
 * ## Every dimension here is a length, not a pixel count
 *
 * That is the whole of this pass. The set was originally written with its pixel sizes
 * typed in — a 4 px kerb, a 24 px pavement, a 1 px lane line, a 14 px guardrail, a 56 px
 * street light — and every one of those numbers was chosen by eye against a 32 px/m world
 * and a 640 x 360 frame. When the scale doubled, the two dimensions that came from
 * constants (`TILE_PX`, `LANE_PX`) doubled with it and the typed-in ones did not, so the
 * artwork quietly halved in world size. The kerb became six centimetres tall, the lane
 * line two, and the street light under a metre — which is exactly why the street had no
 * visible edge and its lighting looked like a row of bollards.
 *
 * So nothing below is a pixel count. Every size is a length in metres put through `m()`,
 * which is the only way a number becomes a coordinate in this file. The set is correct at
 * any scale now, and the next time the world's resolution moves it moves with it.
 *
 * Two dimensions run through the whole set and both come from canonical constants:
 *
 * - `TILE_M` is 2 m, so a tile is 128 px. Wide enough that a run of them is cheap and
 *   short enough that a road can end on a whole tile almost anywhere.
 * - A lane band is `LANE_SPACING_M`, which is 80 px. Every surface tile is exactly one
 *   lane deep, so a four-lane road is four rows of the same tile and needs no new art.
 *
 * Everything tiles horizontally by construction rather than by inspection: surface
 * texture is uncorrelated speckle, which joins at any offset, and anything with structure
 * — a dash, a paving joint, a zebra stripe — has a period that divides its own tile width
 * exactly. A pattern whose period does not divide the tile is the classic way a
 * "tileable" texture turns out to have a visible seam every few metres.
 *
 * Everything is drawn neutral and unlit. Street lights in particular are the *fitting*,
 * not the light: the glow is a runtime light source, because there are no day and night
 * copies of anything (invariant 7).
 */

import {
  DEFAULT_CROSSING_WIDTH_M,
  DEFAULT_PEDESTRIAN_PATH_WIDTH_M,
  KERB_DEPTH_M,
  LANE_SPACING_M,
  PIXELS_PER_METER,
} from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';

/** Metres to whole native pixels. The only way a length becomes a coordinate here. */
const m = (metres: number): number => Math.round(metres * PIXELS_PER_METER);

/** Tile width in metres. */
export const TILE_M = 2;
/** Tile width in native pixels: 128. */
export const TILE_PX = m(TILE_M);
/** Depth of one lane band in native pixels: 80. */
export const LANE_PX = m(LANE_SPACING_M);

/**
 * Depth of a pavement tile, native pixels: 96.
 *
 * Exactly the walkable band the region declares, rather than a strip repeated down it.
 * The tile used to be 24 px against a 96 px band, so the slab grid restarted four times
 * between the kerb and the frontage — which is why the pavement read as graph paper
 * rather than as paving, and why every joint was the same weight in both directions.
 */
export const SIDEWALK_PX = m(DEFAULT_PEDESTRIAN_PATH_WIDTH_M);

/** Height of the kerb face between a pavement and the road, native pixels: 16. */
export const KERB_PX = m(KERB_DEPTH_M);

/** A paving slab: a metre across, three quarters of a metre deep. Both divide their tile. */
const SLAB_ACROSS_PX = m(1);
const SLAB_DOWN_PX = m(0.75);

/**
 * Painted line widths, and the one place in the road set where a real measurement is
 * the wrong number.
 *
 * A lane line is 120 mm of thermoplastic and a stop line is 300, which at 64 px/m is
 * eight pixels and nineteen. Both came out looking like kerbing, and the reason is that
 * `LANE_SPACING_M` is 1.25 rather than the 3.5 a real lane is: depth in this side view
 * is compressed to about a third so that four lanes and two pavements fit a frame at
 * all. Every *lateral* dimension inherits that compression — and a lane line's width is
 * lateral, so painting it at its true 120 mm makes it three times as wide, relative to
 * the lane it divides, as the real thing.
 *
 * So these are measured in the compressed space the lanes are measured in: the ratio a
 * driver actually sees between the line and the lane, not the ratio a tape measure
 * would give. Along-the-road dimensions — a dash's length, the gap between two dashes,
 * a zebra stripe's width — are *not* compressed and stay true, which is why they are
 * still written as plain metres below.
 */
const LATERAL_COMPRESSION = LANE_SPACING_M / 3.5;
const LINE_PX = Math.max(2, m(0.12 * LATERAL_COMPRESSION));
/** Not compressed: a stop line's 300 mm runs *along* the road, like a dash's length. */
const STOP_LINE_PX = m(0.3);

/**
 * The broken lane line: 3 m of paint in an 8 m period.
 *
 * On a tile of its own, 8 m wide, because the period cannot fit inside the 2 m surface
 * tile — and squeezing it in there is what produced the original: a 15 cm dash every
 * 25 cm, which at any distance reads as a solid line with a texture in it rather than as
 * a broken one.
 *
 * Shorter gaps than a real highway's 3-and-9, deliberately. The camera shows 30 m, so a
 * 12 m period puts two and a half dashes on screen and a stationary car sits in a gap
 * often enough that the road looks unmarked.
 */
const DASH_PAINT_PX = m(3);
const DASH_TILE_PX = m(8);

/** Kerb stones: a metre of concrete between joints. */
const KERB_STONE_PX = m(1);

/**
 * Seed for the whole set.
 *
 * One seed, forked per asset. Forking rather than sharing one stream means adding a
 * new tile does not shift the speckle on every tile after it — which would otherwise
 * rewrite the entire road set on every change and grow the LFS store for nothing.
 */
const ROAD_SEED = 'carstasy.roads.v1';

function streamFor(label: string): Rng {
  return createRng(ROAD_SEED).fork(label);
}

/**
 * Scatter uncorrelated speckle across a canvas.
 *
 * Uncorrelated is the point. Noise with any spatial structure has to be made periodic
 * to tile; noise with none tiles at every offset already, so the seam is safe without
 * a single wrap-around calculation.
 */
function speckle(
  canvas: PixelCanvas,
  rng: Rng,
  area: { x: number; y: number; width: number; height: number },
  colours: readonly string[],
  density: number,
  options: { onlyOpaque?: boolean } = {},
): void {
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < area.x + area.width; x++) {
      /*
       * `onlyOpaque` keeps speckle inside a shape that has already been drawn. Without
       * it a decal's noise spreads to the edge of its own canvas and undoes the inset
       * that keeps the decal from looking cut off against a plain tile.
       */
      if (options.onlyOpaque === true && !canvas.isOpaque(x, y)) continue;
      if (!rng.chance(density)) continue;
      canvas.plot(x, y, rng.pick(colours));
    }
  }
}

/**
 * Coarse aggregate: clusters of two and three pixels rather than single ones.
 *
 * What separates a road surface from grey noise at this resolution. A 64 px/m surface has
 * four times the area a 32 px/m one had, and single-pixel speckle spread over that many
 * pixels averages out into a flat tone at any distance — the grain has to have a *size*
 * before it reads as stone in tar.
 *
 * Clusters wrap in x, so one straddling the right edge reappears on the left and the tile
 * still joins itself. They are allowed to run off the bottom, because a surface tile's
 * bottom edge meets the next lane band's top edge and both are the same material.
 */
function aggregate(
  canvas: PixelCanvas,
  rng: Rng,
  area: { x: number; y: number; width: number; height: number },
  colours: readonly string[],
  density: number,
): void {
  const right = area.x + area.width;
  for (let y = area.y; y < area.y + area.height; y++) {
    for (let x = area.x; x < right; x++) {
      if (!rng.chance(density)) continue;
      const colour = rng.pick(colours);
      canvas.plot(x, y, colour);
      if (rng.chance(0.55)) canvas.plot(area.x + ((x + 1 - area.x) % area.width), y, colour);
      if (rng.chance(0.3)) canvas.plot(x, y + 1, colour);
    }
  }
}

// ---------------------------------------------------------------------------
// Road surface
// ---------------------------------------------------------------------------

/**
 * Where a lane's two wheel tracks run, as fractions of the band's depth.
 *
 * A carriageway is not evenly worn: traffic polishes two strips where the tyres run and
 * leaves the crown between them and the gutter outside them coarser.
 *
 * **Texture only, never tone.** The first version of this pass darkened the tracks as
 * well, and a lane band is a *tile* — so the tonal change repeated at every lane boundary
 * and a four-lane boulevard came out as eight horizontal stripes. It looked exactly like
 * the three-step depth gradient it had just replaced, which had failed the same way for
 * the same reason. Modulating only the density of the aggregate gives the wear without
 * anything for the eye to line up across lanes: the tracks read as smoother, not lighter.
 */
const WHEEL_TRACKS = [0.3, 0.72] as const;

/** How close to a wheel track a row is, `1` at its centre and `0` a track-width away. */
function trackWeight(depth: number): number {
  let best = 0;
  for (const track of WHEEL_TRACKS) {
    const distance = Math.abs(depth - track);
    best = Math.max(best, Math.max(0, 1 - distance / 0.14));
  }
  return best;
}

/**
 * One lane of asphalt, `TILE_PX` by `LANE_PX`.
 *
 * Flat in tone across its depth apart from the wheel tracks, and that is a correction
 * rather than a simplification. The original ramped from the far edge to the near one in
 * three steps to stop the band reading as a wall — but a surface tile is one *lane*, and
 * a gradient inside it restarts at every lane boundary, so a four-lane road was four
 * visible bands with a hard step between each. What actually stops a road reading as a
 * wall is grain and wear, not a gradient, and both of those tile.
 *
 * The three variants differ **only in their aggregate**. Putting a patch or a crack into
 * a surface tile was the first attempt and it is worse than no variation at all: a 2 m
 * tile with a distinctive feature repeats that feature every two metres, and a road of it
 * reads as a dashed stripe of potholes. Wear is a *decal* instead, scattered sparsely over
 * the surface, which is also the only version that lets one road be pristine and the next
 * one ruined without new tiles.
 */
function forgeAsphaltLane(variant: number): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor(`asphalt_${variant}`);

  canvas.fillRect(0, 0, TILE_PX, LANE_PX, 'asphalt_02');

  // The coarse body of the surface, thinned inside the wheel tracks where it is worn
  // smooth. One tone throughout; only the grain changes.
  for (let y = 0; y < LANE_PX; y++) {
    const worn = trackWeight(y / (LANE_PX - 1));
    aggregate(
      canvas,
      rng,
      { x: 0, y, width: TILE_PX, height: 1 },
      ['asphalt_01', 'asphalt_03'],
      (0.06 + variant * 0.012) * (1 - worn * 0.7),
    );
  }

  // A few pale chips of exposed stone, sparse enough to be noticed rather than seen.
  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: LANE_PX }, ['asphalt_04'], 0.006);

  /*
   * Oil and rubber: a handful of soft dark blots, placed rather than scattered. They are
   * what keeps a uniform tone from reading as a flat fill, and being *placed* is the
   * point — a per-pixel dark speckle just lowers the average and comes out flat again.
   */
  for (let i = 0; i < 3 + variant; i++) {
    const cx = rng.int(0, TILE_PX - 1);
    const cy = rng.int(0, LANE_PX - 1);
    const radius = rng.int(m(0.04), m(0.13));
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        if (!rng.chance(0.55)) continue;
        // Wrapped in x so a blot on the seam continues on the other side of it.
        canvas.plot(((x % TILE_PX) + TILE_PX) % TILE_PX, y, 'asphalt_01');
      }
    }
  }

  return canvas;
}

/**
 * A concrete-slab carriageway, `TILE_PX` by `LANE_PX`.
 *
 * Not a recolour of the asphalt tile. Los Angeles genuinely has stretches of poured
 * concrete boulevard from the 1930s, and what identifies them is the *transverse
 * expansion joint* every few metres — so the joint is the asset. Its period is the tile
 * width itself, which is how it stays seamless: one joint per tile, at the tile's left
 * edge, means a run of them is evenly spaced however the run is assembled.
 */
function forgeConcreteLane(variant: number): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor(`concrete_lane_${variant}`);

  canvas.fillRect(0, 0, TILE_PX, LANE_PX, 'concrete_01');

  /*
   * The expansion joint: a dark gap with a bright lip on the near side, sized as a real
   * one rather than as a line. A 2 cm joint is one pixel and vanishes; 5 cm is three and
   * carries the whole identity of the surface.
   */
  const jointPx = m(0.05);
  canvas.fillRect(0, 0, jointPx, LANE_PX, 'concrete_00');
  canvas.vLine(jointPx, 0, LANE_PX, 'concrete_03');

  // A longitudinal joint down the middle of the second variant, so two lanes of it are
  // not the same tile twice.
  if (variant === 2) {
    canvas.hLine(0, Math.floor(LANE_PX / 2), TILE_PX, 'concrete_00');
    canvas.hLine(0, Math.floor(LANE_PX / 2) + 1, TILE_PX, 'concrete_03');
  }

  // Fine cement grain plus the occasional dark stain, which is what stops poured
  // concrete looking like a painted rectangle.
  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: LANE_PX }, ['concrete_00', 'concrete_03'], 0.05);
  aggregate(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: LANE_PX }, ['concrete_02'], 0.02);
  return canvas;
}

/**
 * A chipseal carriageway: coarse aggregate rolled into tar, which is what a road nobody
 * has resurfaced since the seventies looks like.
 *
 * The difference from asphalt is *grain size*, not colour — three-pixel clusters at a
 * quarter coverage, which reads as gravel rather than as noise.
 */
function forgeChipsealLane(variant: number): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor(`chipseal_lane_${variant}`);

  canvas.fillRect(0, 0, TILE_PX, LANE_PX, 'asphalt_01');

  for (let y = 0; y < LANE_PX; y++) {
    const worn = trackWeight(y / (LANE_PX - 1));
    for (let x = 0; x < TILE_PX; x++) {
      if (!rng.chance((0.13 + variant * 0.02) * (1 - worn * 0.35))) continue;
      const colour = rng.pick(['asphalt_00', 'asphalt_03', 'asphalt_04', 'neutral_00']);
      // Three-pixel clusters: the aggregate, not the tar between it.
      canvas.plot(x, y, colour);
      if (rng.chance(0.7)) canvas.plot((x + 1) % TILE_PX, y, colour);
      if (rng.chance(0.45)) canvas.plot(x, y + 1, colour);
    }
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Pavements
// ---------------------------------------------------------------------------

/**
 * Lay a slab grid over a pavement tile, with the joints cut as shadow-and-lip pairs.
 *
 * Shared by every paved variant, because the *grid* is what makes a pavement read as
 * paving and it should not be three slightly different grids. A joint is two pixels — a
 * dark line and a lighter lip below it — rather than one flat line: a single line reads as
 * ink drawn on a surface, and a pair reads as a gap between two slabs, which is what it is.
 *
 * `tone` is applied per slab from a stable hash of its grid position, so one slab is a
 * shade lighter than its neighbour and the field stops looking printed. It is stable
 * across a rebuild for the same reason everything else here is seeded.
 */
function slabGrid(
  canvas: PixelCanvas,
  ramp: { light: string; base: string; joint: string; lip: string },
  rng: Rng,
): void {
  const columns = Math.ceil(TILE_PX / SLAB_ACROSS_PX);
  const rows = Math.ceil(SIDEWALK_PX / SLAB_DOWN_PX);

  // Per-slab tone. Drawn before the joints so a joint is never tinted by its slab.
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (!rng.chance(0.42)) continue;
      const shade = rng.chance(0.5) ? ramp.light : ramp.joint;
      const x = column * SLAB_ACROSS_PX;
      const y = row * SLAB_DOWN_PX;
      for (let dy = 0; dy < SLAB_DOWN_PX && y + dy < SIDEWALK_PX; dy++) {
        for (let dx = 0; dx < SLAB_ACROSS_PX && x + dx < TILE_PX; dx++) {
          if (rng.chance(0.18)) canvas.plot(x + dx, y + dy, shade);
        }
      }
    }
  }

  for (let x = 0; x < TILE_PX; x += SLAB_ACROSS_PX) {
    canvas.vLine(x, 0, SIDEWALK_PX, ramp.joint);
    canvas.vLine(x + 1, 0, SIDEWALK_PX, ramp.lip);
  }
  for (let y = 0; y < SIDEWALK_PX; y += SLAB_DOWN_PX) {
    canvas.hLine(0, y, TILE_PX, ramp.joint);
    canvas.hLine(0, y + 1, TILE_PX, ramp.lip);
  }
}

/**
 * The default pavement: warm sand-toned slabs.
 *
 * Full band depth, so the grid runs once from the frontage to the kerb rather than
 * repeating four times down it.
 *
 * The top three rows are lighter and the bottom four darker, which is the one *vertical*
 * gradient in the set that is correct: a pavement tile is the whole band, not a strip
 * repeated down it, so the shading happens once. It puts light on the frontage edge and
 * grime in the gutter, which is where both are.
 */
function forgeSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'sand_02');
  slabGrid(canvas, { light: 'sand_03', base: 'sand_02', joint: 'sand_01', lip: 'sand_03' }, rng);

  // Light along the frontage edge, grime along the kerb edge.
  for (let y = 0; y < m(0.1); y++) canvas.hLine(0, y, TILE_PX, 'sand_03');
  for (let y = SIDEWALK_PX - m(0.12); y < SIDEWALK_PX; y++) canvas.hLine(0, y, TILE_PX, 'sand_01');

  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX }, ['sand_00', 'sand_04'], 0.045);
  // A little dirt worked into the gutter line, where it collects.
  speckle(
    canvas,
    rng,
    { x: 0, y: SIDEWALK_PX - m(0.25), width: TILE_PX, height: m(0.25) },
    ['sand_00', 'dirt_04'],
    0.12,
  );
  return canvas;
}

/**
 * Terrazzo paving: the Walk of Fame's own surface.
 *
 * Pinkish aggregate terrazzo divided by brass scoring strips into a grid of squares. The
 * strips are the identity, so they are drawn as brass rather than as a darker slab joint,
 * and they take the same periods as every other pavement so a terrazzo block can meet an
 * ordinary one without the grid stepping.
 */
function forgeTerrazzoSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk_terrazzo');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'stucco_03');
  for (let y = 0; y < m(0.08); y++) canvas.hLine(0, y, TILE_PX, 'stucco_04');
  for (let y = SIDEWALK_PX - m(0.1); y < SIDEWALK_PX; y++) canvas.hLine(0, y, TILE_PX, 'stucco_02');

  // The aggregate itself: dense fine chips, which is what terrazzo *is*. Laid before the
  // brass so a strip stays a clean line across it.
  speckle(
    canvas,
    rng,
    { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX },
    ['stucco_02', 'stucco_04', 'white_00'],
    0.15,
  );

  for (let x = 0; x < TILE_PX; x += SLAB_ACROSS_PX) {
    canvas.vLine(x, 0, SIDEWALK_PX, 'light_amber_01');
    canvas.vLine(x + 1, 0, SIDEWALK_PX, 'light_amber_02');
  }
  for (let y = 0; y < SIDEWALK_PX; y += SLAB_DOWN_PX) {
    canvas.hLine(0, y, TILE_PX, 'light_amber_01');
    canvas.hLine(0, y + 1, TILE_PX, 'light_amber_02');
  }
  return canvas;
}

/** Plain scored concrete paving: cooler and greyer than the sand-toned default. */
function forgeConcreteSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk_concrete');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'concrete_03');
  slabGrid(
    canvas,
    { light: 'concrete_04', base: 'concrete_03', joint: 'concrete_01', lip: 'concrete_04' },
    rng,
  );

  for (let y = 0; y < m(0.1); y++) canvas.hLine(0, y, TILE_PX, 'concrete_04');
  for (let y = SIDEWALK_PX - m(0.12); y < SIDEWALK_PX; y++) canvas.hLine(0, y, TILE_PX, 'concrete_02');

  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX }, ['concrete_01', 'concrete_05'], 0.05);
  speckle(
    canvas,
    rng,
    { x: 0, y: SIDEWALK_PX - m(0.25), width: TILE_PX, height: m(0.25) },
    ['concrete_00', 'concrete_01'],
    0.12,
  );
  return canvas;
}

/**
 * Venice's Ocean Front Walk: sun-bleached concrete slabs with beach sand blown up
 * against the frontage edge and worked into the joints. The sand is the whole
 * difference between a boardwalk and a pavement, so it is drawn rather than tinted.
 */
function forgeBoardwalkSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk_boardwalk');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'pale_concrete_04');
  slabGrid(
    canvas,
    { light: 'pale_concrete_05', base: 'pale_concrete_04', joint: 'pale_concrete_02', lip: 'pale_concrete_05' },
    rng,
  );
  for (let y = SIDEWALK_PX - m(0.12); y < SIDEWALK_PX; y++) canvas.hLine(0, y, TILE_PX, 'pale_concrete_03');

  // Drifted sand along the frontage edge, thinning toward the kerb.
  for (let y = 0; y < SIDEWALK_PX; y++) {
    const through = y / (SIDEWALK_PX - 1);
    const density = Math.max(0, 0.75 - through * 1.6);
    for (let x = 0; x < TILE_PX; x++) {
      if (rng.chance(density)) canvas.plot(x, y, rng.chance(0.3) ? 'beach_sand_03' : 'beach_sand_04');
    }
  }
  // And a little in every joint.
  for (let x = 0; x < TILE_PX; x += SLAB_ACROSS_PX) {
    for (let y = 0; y < SIDEWALK_PX; y++) if (rng.chance(0.3)) canvas.plot(x, y, 'beach_sand_03');
  }
  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX }, ['pale_concrete_02', 'beach_sand_05'], 0.04);
  return canvas;
}

/**
 * Unpaved verge: what a pavement becomes once the boulevard climbs into the canyon.
 *
 * No joints at all — the absence of a grid is the whole read, and it is why this cannot
 * be a tint of the paving tile.
 */
function forgeDirtSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk_dirt');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'dirt_02');
  for (let y = 0; y < SIDEWALK_PX; y++) {
    const depth = y / (SIDEWALK_PX - 1);
    if (depth < 0.22) canvas.hLine(0, y, TILE_PX, 'dirt_03');
    else if (depth > 0.82) canvas.hLine(0, y, TILE_PX, 'dirt_01');
  }
  aggregate(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX }, ['dirt_00', 'dirt_04'], 0.09);

  // Dry grass pushing through, which is the other half of why this is not paving. Tufts
  // rather than single pixels, so they read as plants at this resolution.
  for (let x = 0; x < TILE_PX; x++) {
    if (!rng.chance(0.05)) continue;
    const y = rng.int(m(0.1), SIDEWALK_PX - m(0.1));
    const height = rng.int(m(0.06), m(0.16));
    for (let i = 0; i < height; i++) {
      canvas.plot(x, y - i, i > height / 2 ? 'dry_grass_02' : 'dry_grass_01');
      if (rng.chance(0.4)) canvas.plot(x + rng.int(-1, 1), y - i, 'dry_grass_01');
    }
  }
  return canvas;
}

/**
 * A surface decal: a repair patch or a crack, on its own transparent canvas.
 *
 * Placed sparsely by the renderer rather than tiled, so wear appears where a region
 * wants it and at whatever density it wants. Nothing here touches the canvas edge —
 * a decal is a thing on the road, not a thing that has to join anything.
 */
function forgeAsphaltDecal(kind: 'patch' | 'crack'): PixelCanvas {
  const rng = streamFor(`decal_${kind}`);

  if (kind === 'patch') {
    const width = m(0.9);
    const height = m(0.55);
    const canvas = new PixelCanvas(width, height);
    // An irregular edge, because a rectangle of darker tarmac reads as a hole. Each row
    // steps at most two pixels from the last, so the outline is ragged rather than noisy.
    // Never below two pixels: a decal must stay clear of its own canvas edge, or it
    // reads as a rectangle cut off rather than as a patch lying on the road.
    let inset = m(0.06);
    for (let y = 1; y < height - 1; y++) {
      inset = Math.min(m(0.15), Math.max(2, inset + rng.int(-2, 2)));
      canvas.hLine(1 + inset, y, width - 2 - inset * 2, 'asphalt_01');
    }
    // The seam where the patch meets the road: a darker line just inside its own edge.
    canvas.outline('asphalt');
    /*
     * Grain, and only where the patch already is. `aggregate` writes unconditionally, so
     * running it over the whole canvas sprays the patch's texture out to the canvas edge
     * and undoes the inset that keeps the decal from looking cut off.
     */
    speckle(canvas, rng, { x: 0, y: 0, width, height }, ['asphalt_00', 'asphalt_02'], 0.16, {
      onlyOpaque: true,
    });
    return canvas;
  }

  const width = m(0.5);
  const height = m(1);
  const canvas = new PixelCanvas(width, height);
  let x = Math.floor(width / 2);
  for (let y = 0; y < height; y++) {
    canvas.plot(x, y, 'asphalt_00');
    // A crack is a split, not a pen stroke: the pixel beside it is the lip of the split
    // catching light, which is what makes it read as depth.
    if (rng.chance(0.55)) canvas.plot(x + 1, y, 'asphalt_04');
    if (rng.chance(0.25)) canvas.plot(x + rng.int(-2, 2), y, 'asphalt_00');
    x += rng.int(-1, 1);
    x = Math.min(Math.max(x, 2), width - 3);
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Markings
// ---------------------------------------------------------------------------

/**
 * Paint a line of thermoplastic along a marking tile.
 *
 * Three parts, and all three matter at this resolution: the paint itself, a bright top
 * edge where it catches the light, and a shadow under its near edge. A flat white bar has
 * no thickness and reads as a decal; paint on a road is a raised ridge a few millimetres
 * proud of it.
 */
function paintLine(
  canvas: PixelCanvas,
  x: number,
  y: number,
  length: number,
  thickness: number,
  colour: string,
  highlight: string,
): void {
  canvas.fillRect(x, y, length, thickness, colour);
  canvas.hLine(x, y, length, highlight);
  canvas.hLine(x, y + thickness, length, 'asphalt_01');
}

/**
 * A marking tile: transparent except for the line, drawn on the lane boundary.
 *
 * Separate from the surface rather than baked into it, so one asphalt tile serves a lane
 * with a dashed edge, a solid edge, a double centre line or none at all. Baking them in
 * would mean four times the surface art and no way to change a road's markings without
 * redrawing it.
 *
 * The dash gets a wider tile than the others so its period can be a real one; the rest
 * stay on the 2 m surface tile, where a continuous line has no period to speak of.
 */
function forgeMarking(kind: 'dash' | 'solid' | 'double' | 'stop'): PixelCanvas {
  const width = kind === 'dash' ? DASH_TILE_PX : TILE_PX;
  const canvas = new PixelCanvas(width, LANE_PX);
  const rng = streamFor(`marking_${kind}`);

  if (kind === 'dash') {
    paintLine(canvas, 0, 0, DASH_PAINT_PX, LINE_PX, 'white_00', 'white_01');
  } else if (kind === 'solid') {
    paintLine(canvas, 0, 0, width, LINE_PX, 'white_00', 'white_01');
  } else if (kind === 'double') {
    // The centre line of a two-way road, in the amber every warm-climate region uses.
    // Separated by the width of one line, which is what the standard actually specifies.
    paintLine(canvas, 0, 0, width, LINE_PX, 'light_amber_02', 'light_amber_03');
    paintLine(canvas, 0, LINE_PX * 2, width, LINE_PX, 'light_amber_02', 'light_amber_03');
  } else {
    // A stop line runs across the lane rather than along it, and is wider than a lane line.
    canvas.fillRect(width - STOP_LINE_PX - m(0.1), 0, STOP_LINE_PX, LANE_PX, 'white_00');
    canvas.vLine(width - STOP_LINE_PX - m(0.1), 0, LANE_PX, 'white_01');
    canvas.fillRect(width - m(0.1), 0, m(0.04), LANE_PX, 'asphalt_01');
  }

  /*
   * Wear. Paint on a boulevard is scuffed by the traffic that crosses it, and unbroken
   * white at this resolution is the single most artificial thing on the street. Applied
   * only where paint already is, so it thins the line rather than speckling the tarmac.
   */
  speckle(canvas, rng, { x: 0, y: 0, width, height: LANE_PX }, ['neutral_05', 'neutral_06'], 0.05, {
    onlyOpaque: true,
  });

  return canvas;
}

/**
 * A pedestrian crossing, `DEFAULT_CROSSING_WIDTH_M` deep and one lane tall.
 *
 * Stripes run across the road, so in a side view they are vertical bars. Baked to the
 * crossing's own real span with a **fixed count** of them — three — rather than tiled
 * from a fixed pitch: the same rule the cross-street crossing already follows
 * (`forgeCrossCrossing` in `junction.ts`, whose own comment has the full reasoning for
 * three over five). A fixed half-metre pitch used to be tiled across whatever width a
 * crossing happened to be, which put six bars across this one — a fence of paint, not
 * three strides across the road.
 *
 * Not a tileable texture, and not drawn on `TILE_PX`: a crossing is a discrete thing at
 * a discrete width, not a road surface repeating indefinitely, so it gets a canvas sized
 * to exactly the width the region places it at.
 *
 * **Only the paint.** The gaps between the stripes are transparent, so whatever the
 * district has paved this stretch with shows through them — this used to fill its own
 * `asphalt_02` base, which meant a crossing on the concrete-slab stretch at Vine, or the
 * chipseal under the freeway, was a rectangle of asphalt painted across the road.
 */
function forgeCrossing(): PixelCanvas {
  const width = m(DEFAULT_CROSSING_WIDTH_M);
  const canvas = new PixelCanvas(width, LANE_PX);
  const rng = streamFor('crossing');

  const bands = 3;
  /*
   * A thin bar and a tight gap can't both grow the *spread* of three stripes evenly
   * across the whole width — thinner and closer together at a fixed span is a smaller
   * cluster, not a wider one. So the three stripes are drawn as a tight cluster of their
   * own, centred on the crossing, with the extra room that leaves taken up as plain
   * tarmac margin at each end rather than as more space between the stripes. A crossing
   * still reads as three strides across the road either way; only where the bare tarmac
   * sits changes.
   */
  const stripe = Math.max(2, Math.round(width * 0.055));
  const innerGap = Math.round(width * 0.1);
  const clusterPeriod = stripe + innerGap;
  const clusterWidth = clusterPeriod * bands - innerGap;
  const marginStart = Math.round((width - clusterWidth) / 2);
  for (let band = 0; band < bands; band++) {
    const x = marginStart + band * clusterPeriod;
    canvas.fillRect(x, 0, stripe, LANE_PX, 'white_00');
    // A lit leading edge and a shadowed trailing one, so a stripe has thickness. The
    // same three-part treatment `paintLine` gives a lane line, turned ninety degrees.
    canvas.vLine(x, 0, LANE_PX, 'white_01');
    canvas.vLine(x + stripe - 1, 0, LANE_PX, 'neutral_05');
    // Worn where the wheels cross it, which is the only part of a crossing that ever is.
    for (let y = 0; y < LANE_PX; y++) {
      const worn = trackWeight(y / (LANE_PX - 1));
      if (worn <= 0) continue;
      speckle(
        canvas,
        rng,
        { x, y, width: stripe, height: 1 },
        ['neutral_05', 'neutral_04'],
        0.05 + worn * 0.16,
        { onlyOpaque: true },
      );
    }
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// Kerbs and pavement
// ---------------------------------------------------------------------------

/**
 * The kerb face where the road meets a pavement, `KERB_DEPTH_M` deep.
 *
 * **This is the "invisible kerb".** It was four pixels tall, which was a reasonable line
 * at 32 px/m and is six centimetres of pale grey at 64 — so the pavement met the
 * carriageway with nothing between them and the street had no edge. It is now the kerb
 * the region's own geometry already reserved space for (`KERB_DEPTH_M`), and it is drawn
 * as a kerb rather than as a line: a lit top arris, a vertical face that falls off into
 * shadow, a dark gutter shadow where it meets the tarmac, and a joint every metre because
 * a kerb is laid in stones.
 *
 * The far kerb is seen from above and the near one from below, so the order of those
 * parts reverses. One drawing mirrored vertically would put the lit arris on the wrong
 * edge of one of them, which reads as "wrong" without anyone being able to say why.
 */
function forgeKerb(side: 'far' | 'near'): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, KERB_PX);
  const rng = streamFor(`kerb_${side}`);

  const arris = m(0.03);
  const gutter = m(0.04);

  for (let y = 0; y < KERB_PX; y++) {
    /*
     * `t` runs from the pavement edge of the kerb to the road edge, whichever way up
     * this one is. Everything below is written once, in that space.
     */
    const t = side === 'far' ? y / (KERB_PX - 1) : 1 - y / (KERB_PX - 1);
    const colour =
      t < arris / KERB_PX
        ? 'concrete_05'
        : t < 0.3
          ? 'concrete_03'
          : t < 0.72
            ? 'concrete_02'
            : t < 1 - gutter / KERB_PX
              ? 'concrete_01'
              : 'asphalt_00';
    canvas.hLine(0, y, TILE_PX, colour);
  }

  // Joints between kerb stones: a dark cut with a lighter lip, exactly as the paving
  // joints are drawn, so a kerb and the pavement above it read as the same masonry.
  for (let x = 0; x < TILE_PX; x += KERB_STONE_PX) {
    canvas.vLine(x, 0, KERB_PX, 'concrete_00');
    canvas.vLine(x + 1, 0, KERB_PX, 'concrete_04');
  }

  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: KERB_PX }, ['concrete_00', 'concrete_05'], 0.05);
  return canvas;
}

// ---------------------------------------------------------------------------
// Roadside furniture
// ---------------------------------------------------------------------------

/** A steel guardrail on posts, one tile wide. 750 mm to the top of the rail. */
function forgeGuardrail(): PixelCanvas {
  const height = m(0.75);
  const canvas = new PixelCanvas(TILE_PX, height);

  const postWidth = m(0.1);
  const railTop = m(0.18);
  const railDepth = m(0.3);

  // One post per tile, so a run has evenly spaced posts across every seam.
  for (let x = m(0.25); x < TILE_PX; x += m(2)) {
    canvas.fillRect(x, railTop, postWidth, height - railTop, 'metal_02');
    canvas.vLine(x, railTop, height - railTop, 'metal_04');
    canvas.vLine(x + postWidth - 1, railTop, height - railTop, 'metal_01');
  }

  /*
   * The rail is a W-beam, and the two folds in it are the whole silhouette — a flat bar
   * with a highlight on top is a fence, not a crash barrier.
   */
  for (let y = 0; y < railDepth; y++) {
    const t = y / (railDepth - 1);
    const fold = t < 0.18 || (t > 0.44 && t < 0.58) || t > 0.88;
    canvas.hLine(0, railTop + y, TILE_PX, fold ? 'metal_05' : t < 0.5 ? 'metal_04' : 'metal_03');
  }
  canvas.hLine(0, railTop - 1, TILE_PX, 'metal_05');
  canvas.hLine(0, railTop + railDepth, TILE_PX, 'metal_01');
  return canvas;
}

/** A concrete barrier of the kind that separates carriageways. A metre tall. */
function forgeConcreteBarrier(): PixelCanvas {
  const height = m(1);
  const canvas = new PixelCanvas(TILE_PX, height);
  const rng = streamFor('barrier_concrete');

  /*
   * The flared foot is what makes this read as a Jersey barrier rather than a wall, and
   * it is drawn as a profile so the silhouette carries it at any length. The break in the
   * flare is at 55% of the height, which is where a real one's is.
   */
  const shoulder = m(0.12);
  for (let y = 0; y < height; y++) {
    const depth = y / (height - 1);
    const inset =
      depth < 0.55 ? shoulder : Math.round(shoulder - (depth - 0.55) * shoulder * 2.2);
    const colour = depth < 0.04 ? 'concrete_04' : depth < 0.6 ? 'concrete_03' : 'concrete_02';
    canvas.hLine(inset, y, TILE_PX - inset * 2, colour);
  }
  // The joint between one barrier section and the next, at the tile edge so a run of them
  // is evenly divided.
  canvas.vLine(0, 0, height, 'concrete_01');
  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height }, ['concrete_01', 'concrete_05'], 0.06);
  canvas.outline('ink');
  return canvas;
}

/**
 * A sign on a post.
 *
 * The plate is blank. A speed limit, a route number or a warning glyph is drawn over it
 * at runtime from the region's own data, so one sign serves every limit rather than
 * needing a file per number.
 *
 * 2.4 m to the bottom of the plate, which is the height a real one is mounted at and four
 * times what this used to be — it stood 44 cm tall, at knee height beside the car.
 */
function forgeSign(kind: 'speed' | 'stop'): PixelCanvas {
  const plate = m(0.75);
  const width = plate + m(0.1);
  const height = m(3.1);
  const canvas = new PixelCanvas(width, height);

  const postWidth = m(0.08);
  const postX = Math.floor((width - postWidth) / 2);
  canvas.fillRect(postX, plate, postWidth, height - plate, 'metal_02');
  canvas.vLine(postX, plate, height - plate, 'metal_04');
  canvas.vLine(postX + postWidth - 1, plate, height - plate, 'metal_01');

  const left = Math.floor((width - plate) / 2);
  if (kind === 'speed') {
    canvas.fillRect(left, 0, plate, plate, 'white_01');
    canvas.fillRect(left + m(0.04), m(0.04), plate - m(0.08), plate - m(0.08), 'white_02');
    // The red annulus every speed-limit sign in the world has, two pixels thick so it
    // survives at a distance.
    const centre = left + plate / 2;
    canvas.strokeCircle(centre, plate / 2, plate / 2 - m(0.06), 'light_tail_02');
    canvas.strokeCircle(centre, plate / 2, plate / 2 - m(0.06) - 1, 'light_tail_02');
    canvas.strokeCircle(centre, plate / 2, plate / 2 - m(0.06) - 2, 'light_tail_03');
  } else {
    // An octagon, cut as a profile: a red square is a warning sign, not a stop sign.
    const bevel = Math.round(plate * 0.3);
    for (let y = 0; y < plate; y++) {
      const fromTop = Math.min(y, plate - 1 - y);
      const inset = fromTop < bevel ? bevel - fromTop : 0;
      canvas.hLine(left + inset, y, plate - inset * 2, 'light_tail_02');
      canvas.hLine(left + inset + m(0.04), y, plate - inset * 2 - m(0.08), y < plate / 2 ? 'light_tail_03' : 'light_tail_02');
    }
    canvas.fillRect(left + m(0.16), plate / 2 - m(0.05), plate - m(0.32), m(0.1), 'white_02');
  }

  canvas.outline('ink');
  return canvas;
}

/**
 * A street light: the fitting only.
 *
 * 5.5 m to the arm, which is what a boulevard light is. It used to be 56 px — under a
 * metre — so five of the ring's six districts lit their streets with knee-high bollards,
 * and the difference between them and Hollywood's own ornate post looked like two
 * different worlds rather than two different fittings.
 *
 * There is no lit variant and there never will be. The glow is a runtime light source
 * over a neutral base asset, which is what stops the whole world needing a day copy and a
 * night copy of everything.
 */
const LIGHT_HEIGHT_PX = m(5.5);
const LIGHT_REACH_PX = m(1.9);
const LIGHT_WIDTH_PX = LIGHT_REACH_PX + m(0.6);
/** Centre column of the mast, near the right edge: the arm reaches out to the left. */
const LIGHT_POST_X = LIGHT_WIDTH_PX - m(0.3);
/** Where the lamp head hangs, shared by the fitting and its glow so they cannot drift. */
const LIGHT_LENS_X = LIGHT_POST_X - LIGHT_REACH_PX;
const LIGHT_LENS_Y = m(0.42);
/** Row the underside of the luminaire — the glass — sits on. Shared with the glow. */
const LIGHT_GLASS_Y = LIGHT_LENS_Y + m(0.2);

function forgeStreetLight(): PixelCanvas {
  const canvas = new PixelCanvas(LIGHT_WIDTH_PX, LIGHT_HEIGHT_PX);

  const shaftHead = m(0.13);
  const shaftBase = m(0.22);
  const armY = m(0.3);

  /*
   * The column.
   *
   * Round rather than flat: four tones across its width with the lit edge one step in
   * from the silhouette, which is what a galvanised tube looks like against a sky. It
   * was three tones on a constant-width shaft, and at five and a half metres that reads
   * as scaffolding — a lighting column is noticeably thicker at the base than at the
   * arm, and the taper is most of what makes it read as a column at all.
   */
  for (let y = armY; y < LIGHT_HEIGHT_PX; y++) {
    const through = (y - armY) / (LIGHT_HEIGHT_PX - armY);
    const width = Math.round(shaftHead + (shaftBase - shaftHead) * through);
    const left = LIGHT_POST_X - Math.floor(width / 2);
    for (let i = 0; i < width; i++) {
      const across = width === 1 ? 0.5 : i / (width - 1);
      canvas.plot(
        left + i,
        y,
        across < 0.18 ? 'metal_01' : across < 0.46 ? 'metal_04' : across < 0.8 ? 'metal_02' : 'metal_00',
      );
    }
  }

  /*
   * The access door a third of the way up, and the bolted flange at the foot. Both are
   * there because a bare tube has no scale to it — the door says how big the post is
   * without anything else having to.
   */
  const doorTop = LIGHT_HEIGHT_PX - m(1.1);
  const doorWidth = m(0.1);
  canvas.fillRect(LIGHT_POST_X - Math.floor(doorWidth / 2), doorTop, doorWidth, m(0.5), 'metal_00');
  canvas.hLine(LIGHT_POST_X - Math.floor(doorWidth / 2), doorTop, doorWidth, 'metal_03');

  const flange = m(0.36);
  const flangeHeight = m(0.1);
  canvas.fillRect(LIGHT_POST_X - flange / 2, LIGHT_HEIGHT_PX - flangeHeight, flange, flangeHeight, 'metal_02');
  canvas.hLine(LIGHT_POST_X - flange / 2, LIGHT_HEIGHT_PX - flangeHeight, flange, 'metal_04');
  // Holding-down bolts, two a side of the visible face.
  for (const boltX of [LIGHT_POST_X - flange / 2 + m(0.05), LIGHT_POST_X + flange / 2 - m(0.09)]) {
    canvas.fillRect(boltX, LIGHT_HEIGHT_PX - flangeHeight - m(0.04), m(0.04), m(0.04), 'metal_04');
  }
  // The root cover where the column meets the pavement, so it is planted rather than
  // resting on the ground.
  canvas.fillRect(
    LIGHT_POST_X - flange / 2 - m(0.05),
    LIGHT_HEIGHT_PX - m(0.04),
    flange + m(0.1),
    m(0.04),
    'concrete_02',
  );

  /*
   * The arm: a quarter circle out of the top of the column and then a straight run to the
   * lamp. Drawn as a swept curve rather than two line segments — at 5.5 m the elbow of a
   * two-segment arm is a visible kink, and a mast arm does not have one.
   */
  const armThickness = m(0.09);
  const armTop = LIGHT_LENS_Y;
  const sweep = m(0.8);
  for (let i = 0; i <= sweep; i++) {
    const t = i / sweep;
    const x = LIGHT_POST_X - Math.round(t * sweep);
    const y = armY - Math.round(Math.sin((t * Math.PI) / 2) * (armY - armTop));
    canvas.fillRect(x, y, 1, armThickness, 'metal_02');
    canvas.plot(x, y, 'metal_04');
    canvas.plot(x, y + armThickness, 'metal_00');
  }
  const runFrom = LIGHT_LENS_X;
  const runTo = LIGHT_POST_X - sweep;
  canvas.fillRect(runFrom, armTop, runTo - runFrom + 1, armThickness, 'metal_02');
  canvas.hLine(runFrom, armTop, runTo - runFrom + 1, 'metal_04');
  canvas.hLine(runFrom, armTop + armThickness, runTo - runFrom + 1, 'metal_00');

  /*
   * The luminaire: a cobra head, which is a teardrop casting with a flat glass bowl
   * under it. Drawn as a profile so it swells behind the arm and tapers toward the road
   * — the previous one was a straight wedge, and a wedge on a stick is a floodlight.
   */
  const headBack = LIGHT_LENS_X - m(0.34);
  const headLength = m(0.78);
  const headDepth = LIGHT_GLASS_Y - armTop;
  for (let y = 0; y < headDepth; y++) {
    const through = y / Math.max(1, headDepth - 1);
    // Widest a third of the way down, so the silhouette bulges rather than splaying.
    const swell = Math.sin(Math.min(1, through * 1.35) * Math.PI);
    const front = Math.round(headLength * (0.42 + swell * 0.58));
    canvas.fillRect(
      headBack,
      armTop + y,
      front,
      1,
      through < 0.28 ? 'metal_04' : through < 0.7 ? 'metal_02' : 'metal_01',
    );
  }
  // The casting's own seam, where the bowl is hinged to the body.
  canvas.hLine(headBack, LIGHT_GLASS_Y - m(0.05), Math.round(headLength * 0.9), 'metal_00');

  /*
   * The glass. In the unlit end of the headlight ramp — dark now, emissive at runtime —
   * and on the *underside*, because a cobra head points at the road. `LIGHT_GLASS_Y` is
   * shared with the glow overlay so the two cannot drift apart by a pixel, which is the
   * one error that would be invisible until dusk.
   */
  const glassWidth = m(0.46);
  canvas.fillRect(LIGHT_LENS_X - m(0.2), LIGHT_GLASS_Y, glassWidth, m(0.07), 'light_head_00');
  canvas.hLine(LIGHT_LENS_X - m(0.2), LIGHT_GLASS_Y + m(0.07), glassWidth, 'metal_00');

  canvas.outline('ink');
  return canvas;
}

/**
 * The street light's emissive overlay: the lamp, lit.
 *
 * The same canvas at the same origin as the fitting, so it is drawn at the identical
 * position and only its alpha and blend mode differ — and the fitting itself is
 * untouched, which matters because every area in the ring except Hollywood's own
 * signature districts uses it.
 *
 * A hard-edged halo in three steps rather than a soft falloff, because a soft one needs
 * partial alpha and partial alpha is what the pixel contract forbids (invariant 8).
 *
 * **No cone.** There used to be one — a widening dithered wedge under the lens, reaching
 * a metre down toward the road — and it is gone deliberately. A light shaft is a
 * *volumetric* effect: it depends on the air (fog, rain, dust) and on the angle it is
 * seen from, both of which are runtime state this panel cannot know. Baked in, it was on
 * at full strength on a clear night, it did not move when the weather did, and it was
 * the same wedge on every one of the hundreds of lamps in an area, which read as a row
 * of paper cones rather than as lit air. It belongs in VFX with the rest of the
 * atmospherics; what belongs here is the lamp.
 */
function forgeStreetLightGlow(): PixelCanvas {
  const canvas = new PixelCanvas(LIGHT_WIDTH_PX, LIGHT_HEIGHT_PX);
  const lensY = LIGHT_GLASS_Y + m(0.03);
  const lensX = LIGHT_LENS_X;

  /*
   * Three concentric steps, biased downward. The glass faces the road, so the light
   * leaving it is brighter below the fitting than above it — a symmetrical halo reads as
   * a bare bulb hanging in the air, and the casting above the glass is opaque.
   */
  canvas.fillCircle(lensX, lensY, m(0.3), 'light_head_01');
  canvas.fillCircle(lensX, lensY + m(0.04), m(0.19), 'light_head_02');
  canvas.fillRect(lensX - m(0.21), lensY - m(0.02), m(0.44), m(0.06), 'light_head_03');

  /*
   * Everything above the glass line is cut away, so the halo cannot sit over the casting
   * that is physically in front of it. Cheaper and more reliable than drawing around the
   * head: the head's own profile is in the fitting, and this only needs the one row it
   * hangs from.
   */
  const cutTo = LIGHT_GLASS_Y - m(0.03);
  for (let y = 0; y < cutTo; y++) {
    for (let x = 0; x < LIGHT_WIDTH_PX; x++) canvas.clear(x, y);
  }
  return canvas;
}

// ---------------------------------------------------------------------------

/** Everything this generator produces, keyed by path under `assets/roads/`. */
export function forgeRoadSet(): Map<string, PixelCanvas> {
  return new Map<string, PixelCanvas>([
    ['asphalt/lane_01.png', forgeAsphaltLane(1)],
    ['asphalt/lane_02.png', forgeAsphaltLane(2)],
    ['asphalt/lane_03.png', forgeAsphaltLane(3)],

    // Alternative carriageway materials, named by a district's `surfaces`.
    ['concrete/lane_01.png', forgeConcreteLane(1)],
    ['concrete/lane_02.png', forgeConcreteLane(2)],
    ['chipseal/lane_01.png', forgeChipsealLane(1)],
    ['chipseal/lane_02.png', forgeChipsealLane(2)],
    ['asphalt/patch_01.png', forgeAsphaltDecal('patch')],
    ['asphalt/crack_01.png', forgeAsphaltDecal('crack')],

    ['marking/dash_01.png', forgeMarking('dash')],
    ['marking/solid_01.png', forgeMarking('solid')],
    ['marking/double_01.png', forgeMarking('double')],
    ['marking/stop_01.png', forgeMarking('stop')],

    ['crossing/zebra_01.png', forgeCrossing()],

    ['kerb/far_01.png', forgeKerb('far')],
    ['kerb/near_01.png', forgeKerb('near')],
    ['sidewalk/paving_01.png', forgeSidewalk()],
    ['sidewalk/terrazzo_01.png', forgeTerrazzoSidewalk()],
    ['sidewalk/concrete_01.png', forgeConcreteSidewalk()],
    ['sidewalk/dirt_01.png', forgeDirtSidewalk()],
    ['sidewalk/boardwalk_01.png', forgeBoardwalkSidewalk()],

    ['barrier/guardrail_01.png', forgeGuardrail()],
    ['barrier/concrete_01.png', forgeConcreteBarrier()],

    ['sign/speed_01.png', forgeSign('speed')],
    ['sign/stop_01.png', forgeSign('stop')],

    ['light/street_01.png', forgeStreetLight()],
    ['light/street_glow_01.png', forgeStreetLightGlow()],
  ]);
}

/** Geometry this generator derived, exported so tests can assert against it. */
export const ROAD_GEOMETRY = Object.freeze({
  tilePx: TILE_PX,
  lanePx: LANE_PX,
  sidewalkPx: SIDEWALK_PX,
  kerbPx: KERB_PX,
  /** The dash's own wider tile. */
  dashTilePx: DASH_TILE_PX,
  /** The crossing's own discrete width — not a tile, drawn to fit exactly. */
  crossingWidthPx: m(DEFAULT_CROSSING_WIDTH_M),
  /**
   * Periods used by anything with structure. Each must divide the tile it is drawn on —
   * the dash divides `dashTilePx`, everything else divides `tilePx`. The crossing's own
   * stripe pitch is not here: it divides the crossing's discrete width, not a tile.
   */
  periods: Object.freeze({
    dash: DASH_TILE_PX,
    slabAcross: SLAB_ACROSS_PX,
    kerbStone: KERB_STONE_PX,
    guardrailPost: m(2),
  }),
  /** Periods that run *down* a tile, so they divide its height rather than its width. */
  verticalPeriods: Object.freeze({ slabDown: SLAB_DOWN_PX }),
});
