/**
 * The road asset set (P2-T9).
 *
 * Surfaces, markings, kerbs, pavements, crossings, barriers, signs and street lights —
 * everything a street is *drawn* with. None of it carries meaning: which lane a car may
 * use, which way it runs and what it connects to are declared in `@carstasy/region-schema`
 * (CLAUDE.md invariant 5). These are the pictures painted over that data, and swapping
 * any of them for a hand-drawn PNG at the same size changes nothing but the look.
 *
 * Two dimensions run through the whole set and both come from canonical constants:
 *
 * - `TILE_M` is 2 m, so a tile is 32 px. Wide enough that a run of them is cheap and
 *   short enough that a road can end on a whole tile almost anywhere.
 * - A lane band is `LANE_SPACING_M`, which is 20 px. Every surface tile is exactly one
 *   lane deep, so a four-lane road is four rows of the same tile and needs no new art.
 *
 * Everything tiles horizontally by construction rather than by inspection: surface
 * texture is uncorrelated speckle, which joins at any offset, and anything with
 * structure — a dash, a paving joint, a zebra stripe — has a period that divides the
 * tile width exactly. A pattern whose period does not divide the tile is the classic
 * way a "tileable" texture turns out to have a visible seam every few metres.
 *
 * Everything is drawn neutral and unlit. Street lights in particular are the *fitting*,
 * not the light: the glow is a runtime light source, because there are no day and night
 * copies of anything (invariant 7).
 */

import { LANE_SPACING_M, PIXELS_PER_METER } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';

/** Tile width in metres. */
export const TILE_M = 2;
/** Tile width in native pixels: 32. */
export const TILE_PX = TILE_M * PIXELS_PER_METER;
/** Depth of one lane band in native pixels: 20. */
export const LANE_PX = LANE_SPACING_M * PIXELS_PER_METER;
/** Depth of a pavement tile, native pixels. Slightly deeper than a lane. */
export const SIDEWALK_PX = 24;
/** Height of the kerb face between a pavement and the road, native pixels. */
export const KERB_PX = 4;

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

// ---------------------------------------------------------------------------
// Road surface
// ---------------------------------------------------------------------------

/**
 * One lane of asphalt, `TILE_PX` by `LANE_PX`.
 *
 * A shallow gradient from the far edge to the near one, because a flat band of one
 * grey reads as a wall rather than as ground receding. Three steps only: at twenty
 * pixels a smooth ramp is just noise.
 *
 * The three variants differ **only in their speckle**. Putting a patch or a crack into
 * a surface tile was the first attempt and it is worse than no variation at all: a
 * 32 px tile with a distinctive feature repeats that feature every two metres, and a
 * road of it reads as a dashed stripe of potholes. Wear is a *decal* instead, scattered
 * sparsely over the surface, which is also the only version that lets one road be
 * pristine and the next one ruined without new tiles.
 */
function forgeAsphaltLane(variant: number): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor(`asphalt_${variant}`);

  for (let y = 0; y < LANE_PX; y++) {
    const depth = y / (LANE_PX - 1);
    const step = depth < 0.35 ? 'asphalt_02' : depth < 0.75 ? 'asphalt_03' : 'asphalt_02';
    canvas.hLine(0, y, TILE_PX, step);
  }

  speckle(
    canvas,
    rng,
    { x: 0, y: 0, width: TILE_PX, height: LANE_PX },
    ['asphalt_01', 'asphalt_04'],
    0.06 + variant * 0.02,
  );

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
 *
 * Added for the district surfaces (`packages/game-data/src/generation-profiles.ts`).
 * Nothing that existed before this pass references it, and the asphalt tiles every
 * other area in the ring uses are untouched.
 */
function forgeConcreteLane(variant: number): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor(`concrete_lane_${variant}`);

  // Paler than asphalt and flatter across its depth: concrete does not fade toward the
  // kerb the way a bitumen surface does.
  for (let y = 0; y < LANE_PX; y++) {
    const depth = y / (LANE_PX - 1);
    canvas.hLine(
      0,
      y,
      TILE_PX,
      depth < 0.3 ? 'concrete_02' : depth < 0.8 ? 'concrete_01' : 'concrete_00',
    );
  }

  // The expansion joint, with a lighter lip on the near side of it.
  canvas.vLine(0, 0, LANE_PX, 'concrete_00');
  canvas.vLine(1, 0, LANE_PX, 'concrete_03');

  // A longitudinal joint down the middle of the second variant, so two lanes of it are
  // not the same tile twice.
  if (variant === 2) canvas.hLine(0, Math.floor(LANE_PX / 2), TILE_PX, 'concrete_00');

  speckle(
    canvas,
    rng,
    { x: 0, y: 0, width: TILE_PX, height: LANE_PX },
    ['concrete_00', 'concrete_03'],
    0.07,
  );
  return canvas;
}

/**
 * A chipseal carriageway: coarse aggregate rolled into tar, which is what a road nobody
 * has resurfaced since the seventies looks like.
 *
 * The difference from asphalt is *grain size*, not colour. Asphalt's speckle is single
 * pixels at 6-10%; this is two-pixel clusters at nearly a third coverage, which reads
 * as gravel rather than as noise. Uncorrelated, so it tiles at any offset already.
 */
function forgeChipsealLane(variant: number): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor(`chipseal_lane_${variant}`);

  canvas.fillRect(0, 0, TILE_PX, LANE_PX, 'asphalt_01');
  for (let y = 0; y < LANE_PX; y++) {
    for (let x = 0; x < TILE_PX; x++) {
      if (!rng.chance(0.16 + variant * 0.03)) continue;
      const colour = rng.pick(['asphalt_00', 'asphalt_03', 'asphalt_04', 'neutral_00']);
      // Two-pixel clusters: the aggregate, not the tar between it.
      canvas.plot(x, y, colour);
      if (rng.chance(0.5)) canvas.plot((x + 1) % TILE_PX, y, colour);
    }
  }
  return canvas;
}

/**
 * Terrazzo paving: the Walk of Fame's own surface.
 *
 * Pinkish aggregate terrazzo divided by brass scoring strips into a grid of squares.
 * The strips are the identity, and their periods (16 px across, 12 down) divide the
 * tile exactly, so the grid runs unbroken along a whole block.
 */
function forgeTerrazzoSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk_terrazzo');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'stucco_03');
  for (let y = 0; y < SIDEWALK_PX; y++) {
    if (y < 2) canvas.hLine(0, y, TILE_PX, 'stucco_04');
    else if (y > SIDEWALK_PX - 3) canvas.hLine(0, y, TILE_PX, 'stucco_02');
  }

  for (let x = 0; x < TILE_PX; x += 16) canvas.vLine(x, 0, SIDEWALK_PX, 'light_amber_01');
  for (let y = 0; y < SIDEWALK_PX; y += 12) canvas.hLine(0, y, TILE_PX, 'light_amber_01');

  // The aggregate itself: dense fine chips, which is what terrazzo *is*.
  speckle(
    canvas,
    rng,
    { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX },
    ['stucco_02', 'stucco_04', 'white_00'],
    0.16,
  );
  return canvas;
}

/** Plain scored concrete paving: cooler and greyer than the sand-toned default. */
function forgeConcreteSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk_concrete');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'concrete_03');
  for (let y = 0; y < SIDEWALK_PX; y++) {
    if (y < 3) canvas.hLine(0, y, TILE_PX, 'concrete_04');
    else if (y > SIDEWALK_PX - 4) canvas.hLine(0, y, TILE_PX, 'concrete_02');
  }
  // Scored joints, on the same periods the default paving uses so the two can meet.
  for (let x = 0; x < TILE_PX; x += 16) canvas.vLine(x, 0, SIDEWALK_PX, 'concrete_01');
  for (let y = 8; y < SIDEWALK_PX; y += 8) canvas.hLine(0, y, TILE_PX, 'concrete_01');

  speckle(
    canvas,
    rng,
    { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX },
    ['concrete_01', 'concrete_05'],
    0.06,
  );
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
    if (depth < 0.25) canvas.hLine(0, y, TILE_PX, 'dirt_03');
    else if (depth > 0.8) canvas.hLine(0, y, TILE_PX, 'dirt_01');
  }
  speckle(
    canvas,
    rng,
    { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX },
    ['dirt_00', 'dirt_04'],
    0.18,
  );
  // Dry grass pushing through, which is the other half of why this is not paving.
  for (let x = 0; x < TILE_PX; x++) {
    if (!rng.chance(0.06)) continue;
    const y = rng.int(2, SIDEWALK_PX - 3);
    canvas.plot(x, y, 'dry_grass_01');
    canvas.plot(x, y - 1, 'dry_grass_02');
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
    const width = 14;
    const height = 9;
    const canvas = new PixelCanvas(width, height);
    // An irregular edge, because a rectangle of darker tarmac reads as a hole.
    for (let y = 1; y < height - 1; y++) {
      const inset = rng.int(0, 2);
      canvas.hLine(1 + inset, y, width - 2 - inset * 2, 'asphalt_01');
    }
    speckle(canvas, rng, { x: 0, y: 0, width, height }, ['asphalt_00', 'asphalt_02'], 0.22, {
      onlyOpaque: true,
    });
    return canvas;
  }

  const width = 10;
  const height = 16;
  const canvas = new PixelCanvas(width, height);
  let x = Math.floor(width / 2);
  for (let y = 0; y < height; y++) {
    canvas.plot(x, y, 'asphalt_00');
    if (rng.chance(0.3)) canvas.plot(x + rng.int(-1, 1), y, 'asphalt_01');
    x += rng.int(-1, 1);
    x = Math.min(Math.max(x, 1), width - 2);
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Markings
// ---------------------------------------------------------------------------

/**
 * A marking tile: transparent except for the line, drawn on the lane boundary.
 *
 * Separate from the surface rather than baked into it, so one asphalt tile serves a
 * lane with a dashed edge, a solid edge, a double centre line or none at all. Baking
 * them in would mean four times the surface art and no way to change a road's markings
 * without redrawing it (SRS §43.1).
 */
function forgeMarking(kind: 'dash' | 'solid' | 'double' | 'stop'): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);

  const paint = (x: number, y: number, length: number, colour: string): void => {
    canvas.hLine(x, y, length, colour);
    // A marking is paint on tarmac, so it has a shadow under its near edge.
    canvas.hLine(x, y + 1, length, 'asphalt_01');
  };

  if (kind === 'dash') {
    /*
     * Period 16, which divides the 32 px tile exactly. A period that does not divide
     * the tile is the classic way a "tileable" road turns out to have a visible stutter
     * every few metres.
     */
    for (let x = 0; x < TILE_PX; x += 16) canvas.fillRect(x, 0, 10, 1, 'white_00');
    for (let x = 0; x < TILE_PX; x += 16) canvas.fillRect(x, 1, 10, 1, 'asphalt_01');
  } else if (kind === 'solid') {
    paint(0, 0, TILE_PX, 'white_00');
  } else if (kind === 'double') {
    // The centre line of a two-way road, in the amber every warm-climate region uses.
    paint(0, 0, TILE_PX, 'light_amber_02');
    paint(0, 3, TILE_PX, 'light_amber_02');
  } else {
    // A stop line runs across the lane rather than along it.
    canvas.fillRect(TILE_PX - 6, 0, 3, LANE_PX, 'white_00');
    canvas.fillRect(TILE_PX - 3, 0, 1, LANE_PX, 'asphalt_01');
  }

  return canvas;
}

/**
 * A pedestrian crossing, one lane deep.
 *
 * Stripes run across the road, so in a side view they are vertical bars — and their
 * period divides the tile for the same reason the dashes' does.
 */
function forgeCrossing(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, LANE_PX);
  const rng = streamFor('crossing');

  /*
   * **Only the paint.** The gaps between the stripes are transparent, so whatever the
   * district has paved this stretch with shows through them — this used to fill its own
   * `asphalt_02` base, which meant a crossing on the concrete-slab stretch at Vine, or
   * the chipseal under the freeway, was a rectangle of asphalt painted across the road.
   * A crossing is markings, and markings do not carry a road with them.
   *
   * Period 8, with a three-pixel stripe rather than four. Equal bars of paint and
   * tarmac read as a fence standing across the road; leaving more tarmac than paint
   * keeps it lying flat, which is what a crossing seen from the side has to do.
   */
  for (let x = 0; x < TILE_PX; x += 8) {
    canvas.fillRect(x, 0, 3, LANE_PX, 'white_00');
    // Worn, because a crossing that has never been driven over looks painted on.
    speckle(canvas, rng, { x, y: 0, width: 3, height: LANE_PX }, ['asphalt_04', 'asphalt_03'], 0.18);
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// Kerbs and pavement
// ---------------------------------------------------------------------------

/** The kerb face where the road meets a pavement. */
function forgeKerb(side: 'far' | 'near'): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, KERB_PX);
  const rng = streamFor(`kerb_${side}`);

  /*
   * The far kerb is seen from above and the near one from below, so their light and
   * shadow rows swap. One drawing mirrored vertically would put the highlight on the
   * wrong edge of one of them, which is exactly the sort of thing that reads as
   * "wrong" without anyone being able to say why.
   */
  const rows =
    side === 'far'
      ? ['concrete_05', 'concrete_03', 'concrete_01', 'concrete_00']
      : ['concrete_00', 'concrete_01', 'concrete_05', 'concrete_03'];

  rows.forEach((colour, y) => canvas.hLine(0, y, TILE_PX, colour));
  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: KERB_PX }, ['concrete_00', 'concrete_05'], 0.06);
  return canvas;
}

/** A pavement tile with slab joints. */
function forgeSidewalk(): PixelCanvas {
  const canvas = new PixelCanvas(TILE_PX, SIDEWALK_PX);
  const rng = streamFor('sidewalk');

  canvas.fillRect(0, 0, TILE_PX, SIDEWALK_PX, 'sand_02');
  for (let y = 0; y < SIDEWALK_PX; y++) {
    if (y < 3) canvas.hLine(0, y, TILE_PX, 'sand_03');
    else if (y > SIDEWALK_PX - 4) canvas.hLine(0, y, TILE_PX, 'sand_01');
  }

  // Slab joints on periods that divide the tile: 16 across, 8 down.
  for (let x = 0; x < TILE_PX; x += 16) canvas.vLine(x, 0, SIDEWALK_PX, 'sand_01');
  for (let y = 8; y < SIDEWALK_PX; y += 8) canvas.hLine(0, y, TILE_PX, 'sand_01');

  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height: SIDEWALK_PX }, ['sand_00', 'sand_04'], 0.05);
  return canvas;
}

// ---------------------------------------------------------------------------
// Roadside furniture
// ---------------------------------------------------------------------------

/** A steel guardrail on posts, one tile wide. */
function forgeGuardrail(): PixelCanvas {
  const height = 14;
  const canvas = new PixelCanvas(TILE_PX, height);

  // Posts on a period of 16, so a run of tiles has evenly spaced posts across the seam.
  for (let x = 4; x < TILE_PX; x += 16) {
    canvas.fillRect(x, 4, 2, height - 4, 'metal_02');
    canvas.vLine(x, 4, height - 4, 'metal_03');
  }

  // The rail itself: a bright top edge, a body, a shadow beneath.
  canvas.hLine(0, 3, TILE_PX, 'metal_05');
  canvas.hLine(0, 4, TILE_PX, 'metal_04');
  canvas.hLine(0, 5, TILE_PX, 'metal_03');
  canvas.hLine(0, 6, TILE_PX, 'metal_01');
  return canvas;
}

/** A concrete barrier of the kind that separates carriageways. */
function forgeConcreteBarrier(): PixelCanvas {
  const height = 16;
  const canvas = new PixelCanvas(TILE_PX, height);
  const rng = streamFor('barrier_concrete');

  /*
   * The flared foot is what makes this read as a Jersey barrier rather than a wall,
   * and it is drawn as a profile so the silhouette carries it at any length.
   */
  for (let y = 0; y < height; y++) {
    const depth = y / (height - 1);
    const inset = depth < 0.55 ? 3 : Math.round(3 - (depth - 0.55) * 6);
    const colour = y < 2 ? 'concrete_04' : depth < 0.6 ? 'concrete_03' : 'concrete_02';
    canvas.hLine(inset, y, TILE_PX - inset * 2, colour);
  }
  speckle(canvas, rng, { x: 0, y: 0, width: TILE_PX, height }, ['concrete_01', 'concrete_05'], 0.07);
  canvas.outline('ink');
  return canvas;
}

/**
 * A sign on a post.
 *
 * The plate is blank. A speed limit, a route number or a warning glyph is drawn over
 * it at runtime from the region's own data, so one sign serves every limit rather than
 * needing a file per number (SRS §43.1).
 */
function forgeSign(kind: 'speed' | 'stop'): PixelCanvas {
  const width = 12;
  const height = 28;
  const canvas = new PixelCanvas(width, height);

  const postX = Math.floor(width / 2) - 1;
  canvas.fillRect(postX, 10, 2, height - 10, 'metal_02');
  canvas.vLine(postX, 10, height - 10, 'metal_03');

  if (kind === 'speed') {
    canvas.fillRect(2, 0, 8, 10, 'white_01');
    canvas.fillRect(3, 1, 6, 8, 'white_02');
    // The red annulus every speed-limit sign in the world has.
    canvas.strokeCircle(width / 2 - 1, 5, 4, 'light_tail_02');
  } else {
    canvas.fillRect(2, 0, 8, 8, 'light_tail_02');
    canvas.fillRect(3, 1, 6, 6, 'light_tail_01');
  }

  canvas.outline('ink');
  return canvas;
}

/**
 * A street light: the fitting only.
 *
 * There is no lit variant and there never will be. The glow is a runtime light source
 * over a neutral base asset, which is what stops the whole world needing a day copy
 * and a night copy of everything (invariant 7, SRS §20.1).
 */
function forgeStreetLight(): PixelCanvas {
  const width = 20;
  const height = 56;
  const canvas = new PixelCanvas(width, height);

  const postX = width - 4;
  // Column, brighter down one side so it reads as round.
  canvas.fillRect(postX, 6, 3, height - 6, 'metal_02');
  canvas.vLine(postX, 6, height - 6, 'metal_04');
  canvas.vLine(postX + 2, 6, height - 6, 'metal_01');
  // Base flange.
  canvas.fillRect(postX - 1, height - 3, 5, 3, 'metal_02');

  // The arm curving out over the road, and the lamp head on the end of it.
  canvas.line(postX, 6, postX - 6, 2, 'metal_03');
  canvas.line(postX - 6, 2, postX - 12, 2, 'metal_03');
  canvas.fillRect(postX - 15, 2, 6, 3, 'metal_04');
  // The lens, in the unlit end of the headlight ramp: dark now, emissive at runtime.
  canvas.fillRect(postX - 14, 5, 4, 1, 'light_head_00');

  canvas.outline('ink');
  return canvas;
}

/**
 * The street light's emissive overlay: the lens, lit.
 *
 * The same canvas at the same origin as the fitting, so it is drawn at the identical
 * position and only its alpha and blend mode differ — and the fitting itself is
 * untouched, which matters because every area in the ring except Hollywood's own
 * signature districts uses it. Before this, the five districts on the shared fitting had
 * no lit state at all: their streetlights stayed dark all night while the ones on
 * Hollywood's ornate post came on.
 *
 * A hard-edged halo in two steps rather than a soft falloff, because a soft one needs
 * partial alpha and partial alpha is what the pixel contract forbids (invariant 8).
 */
function forgeStreetLightGlow(): PixelCanvas {
  const width = 20;
  const height = 56;
  const canvas = new PixelCanvas(width, height);
  const postX = width - 4;

  // Centred on the lens `forgeStreetLight` puts at `(postX - 14 .. -11, 5)`.
  const lensX = postX - 12;
  canvas.fillCircle(lensX, 5, 4, 'light_head_01');
  canvas.fillCircle(lensX, 5, 3, 'light_head_02');
  canvas.fillRect(lensX - 2, 4, 5, 2, 'light_head_03');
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
  /** Periods used by anything with structure. Each must divide the tile width. */
  periods: Object.freeze({ dash: 16, zebra: 8, slabAcross: 16, guardrailPost: 16 }),
});
