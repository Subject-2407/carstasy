/**
 * The Los Angeles parallax set (P2-T12, SRS §30A).
 *
 * Two tileable distance layers and the foreground objects that sit in front of the
 * road. The sky layer has no artwork at all: it is a gradient the lighting system
 * paints from the region's own time and weather, and baking a sky would mean a dawn
 * copy, a noon copy and a night copy of it (CLAUDE.md invariant 7).
 *
 * **Everything here is drawn neutral.** The reference is a sunset, and it is tempting
 * to draw the sunset — towers dark against orange, which is exactly what the photograph
 * shows and exactly what must not be baked in. Distant buildings are grey in the
 * `neutral` ramp; the runtime tints them toward whatever the sky is doing, so the same
 * skyline serves noon, dusk and fog. Windows are in the `glass` ramp for the same
 * reason the building kit's are: they light by remap, not by a second asset.
 *
 * The tower layout is **hand-specified, not generated**. Los Angeles reads as one tight
 * cluster of towers with a long low sprawl either side — not a Manhattan wall — and one
 * tower taller than the rest with a crown on it. Random heights produce a skyline that
 * could be anywhere, and a recognisable one is the entire point of the layer (SRS §8.1).
 *
 * Both distance layers tile, and the tiling is honest rather than clever: the left and
 * right edges are the same low sprawl height, so a repeat joins without a step. At a
 * parallax factor of 0.1 a 512 px panel is 320 m of city, so the repeat comes round
 * rarely; the real LA corridor in P7-T5 gets a longer, non-repeating panel.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';

/** Width of a distance panel, native pixels. */
export const PANEL_PX = 512;
/** Height of the far skyline panel. */
export const SKYLINE_FAR_PX = 160;
/** Height of the mid-distance panel. */
export const SKYLINE_MID_PX = 96;

const PARALLAX_SEED = 'carstasy.losangeles.parallax.v1';

function streamFor(label: string): Rng {
  return createRng(PARALLAX_SEED).fork(label);
}

/** What sits on top of a tower. The crown is most of a skyline's identity. */
type Crown = 'flat' | 'stepped' | 'ring' | 'spire' | 'pitched';

interface Tower {
  /** Left edge, native pixels from the panel's left. */
  x: number;
  width: number;
  height: number;
  crown: Crown;
  /** `0` furthest back, `2` nearest. Drives the tone, so the cluster has depth. */
  depth: 0 | 1 | 2;
}

/**
 * Downtown, laid out by hand from the reference.
 *
 * Reading left to right: low sprawl, a rise into the cluster, the tall crowned tower
 * just past the middle, a second cluster stepping down, then sprawl again. The two
 * ends are deliberately the same height so the panel repeats without a step.
 */
const DOWNTOWN: readonly Tower[] = [
  { x: 0, width: 26, height: 26, crown: 'flat', depth: 0 },
  { x: 24, width: 18, height: 34, crown: 'flat', depth: 1 },
  { x: 40, width: 30, height: 22, crown: 'flat', depth: 0 },
  { x: 68, width: 22, height: 40, crown: 'flat', depth: 1 },
  { x: 88, width: 26, height: 30, crown: 'flat', depth: 0 },
  { x: 112, width: 20, height: 52, crown: 'flat', depth: 1 },
  { x: 130, width: 28, height: 38, crown: 'pitched', depth: 0 },

  // The cluster.
  { x: 156, width: 24, height: 74, crown: 'flat', depth: 1 },
  { x: 178, width: 20, height: 96, crown: 'stepped', depth: 2 },
  { x: 196, width: 26, height: 88, crown: 'flat', depth: 1 },
  { x: 220, width: 22, height: 112, crown: 'flat', depth: 2 },
  // The tall one, with the crown that makes the skyline this skyline.
  { x: 240, width: 28, height: 134, crown: 'ring', depth: 2 },
  { x: 266, width: 24, height: 100, crown: 'flat', depth: 1 },
  { x: 288, width: 20, height: 116, crown: 'spire', depth: 2 },
  { x: 306, width: 26, height: 82, crown: 'stepped', depth: 1 },
  { x: 330, width: 22, height: 92, crown: 'flat', depth: 2 },
  { x: 350, width: 28, height: 66, crown: 'flat', depth: 1 },

  // Stepping back down into sprawl.
  { x: 376, width: 24, height: 48, crown: 'flat', depth: 0 },
  { x: 398, width: 30, height: 36, crown: 'flat', depth: 1 },
  { x: 426, width: 22, height: 44, crown: 'flat', depth: 0 },
  { x: 446, width: 28, height: 28, crown: 'pitched', depth: 1 },
  { x: 472, width: 20, height: 34, crown: 'flat', depth: 0 },
  { x: 490, width: 24, height: 26, crown: 'flat', depth: 0 },
];

/** Tone for a tower at a given depth. Further back is flatter and paler: haze. */
const BODY_TONE: Readonly<Record<0 | 1 | 2, string>> = {
  0: 'neutral_04',
  1: 'neutral_03',
  2: 'neutral_02',
};
const EDGE_TONE: Readonly<Record<0 | 1 | 2, string>> = {
  0: 'neutral_05',
  1: 'neutral_04',
  2: 'neutral_03',
};

/** Draw one tower, its crown, and a scatter of lit windows. */
function drawTower(canvas: PixelCanvas, tower: Tower, rng: Rng, groundY: number): void {
  const top = groundY - tower.height;
  canvas.fillRect(tower.x, top, tower.width, tower.height, BODY_TONE[tower.depth]);
  // A lit edge down one side and a dark one down the other keeps the block from
  // reading as a flat rectangle even at this size.
  canvas.vLine(tower.x, top, tower.height, EDGE_TONE[tower.depth]);
  canvas.vLine(tower.x + tower.width - 1, top, tower.height, 'neutral_01');
  canvas.hLine(tower.x, top, tower.width, EDGE_TONE[tower.depth]);

  switch (tower.crown) {
    case 'stepped': {
      const inset = Math.max(2, Math.floor(tower.width / 4));
      canvas.fillRect(tower.x + inset, top - 4, tower.width - inset * 2, 4, BODY_TONE[tower.depth]);
      canvas.hLine(tower.x + inset, top - 4, tower.width - inset * 2, EDGE_TONE[tower.depth]);
      break;
    }
    case 'ring': {
      // The crown the reference's tallest tower wears, and the single most
      // recognisable thing in the whole silhouette.
      const inset = Math.max(2, Math.floor(tower.width / 5));
      canvas.fillRect(tower.x + inset, top - 5, tower.width - inset * 2, 5, BODY_TONE[tower.depth]);
      canvas.hLine(tower.x + inset - 1, top - 5, tower.width - inset * 2 + 2, EDGE_TONE[tower.depth]);
      canvas.hLine(tower.x + inset - 1, top - 6, tower.width - inset * 2 + 2, 'neutral_05');
      break;
    }
    case 'spire': {
      const centre = tower.x + Math.floor(tower.width / 2);
      canvas.vLine(centre, top - 10, 10, 'neutral_04');
      canvas.plot(centre, top - 11, 'neutral_06');
      break;
    }
    case 'pitched': {
      for (let step = 0; step < 4; step++) {
        canvas.hLine(tower.x + step, top - 1 - step, tower.width - step * 2, BODY_TONE[tower.depth]);
      }
      break;
    }
    default:
      break;
  }

  /*
   * Windows, in the `glass` ramp so the lighting system can turn them on at dusk by
   * remap. Sparse and irregular: a full grid of lit windows reads as graph paper, and
   * an office block at nine in the evening is mostly dark anyway.
   */
  for (let y = top + 3; y < groundY - 2; y += 3) {
    for (let x = tower.x + 2; x < tower.x + tower.width - 2; x += 3) {
      if (!rng.chance(0.45)) continue;
      canvas.plot(x, y, rng.chance(0.3) ? 'glass_03' : 'glass_01');
    }
  }
}

/** The far skyline: downtown at 0.1, hazy and low on detail. */
function forgeSkylineFar(): PixelCanvas {
  const canvas = new PixelCanvas(PANEL_PX, SKYLINE_FAR_PX);
  const rng = streamFor('skyline_far');
  const groundY = SKYLINE_FAR_PX;

  for (const tower of DOWNTOWN) drawTower(canvas, tower, rng, groundY);

  /*
   * A band of haze along the bottom. Distance in a side-view city is carried almost
   * entirely by this: without it the skyline sits on the road like a cut-out.
   */
  for (let y = groundY - 6; y < groundY; y++) {
    for (let x = 0; x < PANEL_PX; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (rng.chance((y - (groundY - 6)) / 6)) canvas.plot(x, y, 'neutral_05');
    }
  }

  return canvas;
}

/**
 * The mid-distance band: the low sprawl between downtown and the street.
 *
 * Nearer, so darker and more detailed than the far layer — and deliberately much
 * flatter in silhouette, because the thing that makes a city read as Los Angeles is
 * how far the low-rise runs before anything tall happens.
 */
export function forgeSkylineMid(seedLabel = 'skyline_mid'): PixelCanvas {
  const canvas = new PixelCanvas(PANEL_PX, SKYLINE_MID_PX);
  const rng = streamFor(seedLabel);
  const groundY = SKYLINE_MID_PX;

  /*
   * Widths first, so the run adds up to exactly the panel and the last block is a
   * whole one. Growing blocks until the edge and clipping the last leaves a sliver,
   * and a sliver at the seam is precisely where a tiled panel gets noticed.
   */
  const widths: number[] = [];
  let laid = 0;
  while (PANEL_PX - laid > 40) {
    const width = rng.int(18, 34);
    widths.push(width);
    laid += width;
  }
  widths.push(PANEL_PX - laid);

  /*
   * The first and last blocks are the same height, which is the entire tiling
   * contract for this panel: a repeat then joins without a step, and a step here is a
   * skyline that jumps a storey every 512 px — far more obvious in motion than in a
   * screenshot.
   */
  const EDGE_HEIGHT = 22;

  let x = 0;
  let previousHeight = EDGE_HEIGHT;
  for (const [index, clipped] of widths.entries()) {
    const atEdge = index === 0 || index === widths.length - 1;
    const height = atEdge
      ? EDGE_HEIGHT
      : Math.max(14, Math.min(46, previousHeight + rng.int(-8, 8)));
    const top = groundY - height;

    canvas.fillRect(x, top, clipped, height, 'neutral_02');
    canvas.hLine(x, top, clipped, 'neutral_03');
    canvas.vLine(x, top, height, 'neutral_03');
    canvas.vLine(x + clipped - 1, top, height, 'neutral_00');

    // Roof furniture: a water tank or a plant box, which is what a Los Angeles roofline
    // is actually made of.
    if (clipped > 20 && rng.chance(0.4)) {
      const boxWidth = rng.int(4, 8);
      const boxX = x + rng.int(2, Math.max(3, clipped - boxWidth - 2));
      canvas.fillRect(boxX, top - 3, boxWidth, 3, 'neutral_01');
      canvas.hLine(boxX, top - 3, boxWidth, 'neutral_03');
    }

    for (let wy = top + 3; wy < groundY - 3; wy += 4) {
      for (let wx = x + 3; wx < x + clipped - 3; wx += 4) {
        if (!rng.chance(0.5)) continue;
        canvas.plot(wx, wy, 'glass_01');
        canvas.plot(wx + 1, wy, 'glass_02');
      }
    }

    previousHeight = height;
    x += clipped;
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// Foreground
// ---------------------------------------------------------------------------

/**
 * A palm, which is the one object that says Los Angeles on its own.
 *
 * Drawn tall and bare-trunked with the crown near the top of the canvas, so on the
 * foreground layer it runs off the top of the screen the way a real one does — a palm
 * whose whole height fits on screen reads as a pot plant.
 */
function forgePalm(variant: number): PixelCanvas {
  const width = 56;
  const height = 200;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor(`palm_${variant}`);

  const lean = variant === 1 ? 0 : 1;
  const baseX = Math.floor(width / 2);
  const crownY = 30;

  // Trunk: five pixels at the base tapering to three, with the ring texture palms have.
  for (let y = height - 1; y >= crownY; y--) {
    const through = (height - 1 - y) / (height - 1 - crownY);
    const x = baseX + Math.round(Math.sin(through * 2.2) * lean * 5);
    const thickness = through < 0.15 ? 5 : through < 0.6 ? 4 : 3;
    const left = x - Math.floor(thickness / 2);
    canvas.fillRect(left, y, thickness, 1, 'wood_02');
    canvas.plot(left, y, 'wood_03');
    canvas.plot(left + thickness - 1, y, 'wood_01');
    if ((height - 1 - y) % 5 === 0) canvas.fillRect(left, y, thickness, 1, 'wood_01');
  }

  const topX = baseX + Math.round(Math.sin(2.2) * lean * 5);

  /*
   * Fronds. The first version drew seven thin arcs that drooped hard, and the result
   * was a weeping willow — a palm's fronds are *stiff*: they radiate outward first and
   * only fall away at the tip, and there are a dozen of them, not seven. Both fixes
   * matter; a dense crown that still droops is a fern.
   */
  const frondCount = 13;
  for (let index = 0; index < frondCount; index++) {
    const spread = (index / (frondCount - 1)) * 2 - 1;
    const reach = 18 + rng.int(-2, 4);
    // Fronds pointing sideways stay up; only the outermost ones fall.
    const droop = 4 + Math.round(Math.abs(spread) * 12) + rng.int(-1, 2);
    const rise = 7 - Math.round(Math.abs(spread) * 5);

    for (let step = 0; step <= reach; step++) {
      const through = step / reach;
      const x = topX + Math.round(spread * reach * through);
      const y =
        crownY - Math.round(Math.sin(through * Math.PI * 0.7) * rise) + Math.round(droop * through * through);
      // Two rows thick along most of its length, tapering to one at the tip.
      canvas.plot(x, y, through < 0.75 ? 'foliage_04' : 'foliage_03');
      if (through < 0.8) canvas.plot(x, y + 1, 'foliage_02');
      if (through < 0.35) canvas.plot(x, y - 1, 'dry_grass_02');
    }
  }

  // The crown itself, where the fronds meet, and the dead skirt under it.
  canvas.fillRect(topX - 3, crownY - 1, 7, 5, 'wood_01');
  canvas.fillRect(topX - 2, crownY + 4, 5, 3, 'dry_grass_00');
  canvas.outline('ink');
  return canvas;
}

/** A utility pole with crossarms — the other thing that lines every LA street. */
function forgePole(): PixelCanvas {
  const width = 26;
  const height = 180;
  const canvas = new PixelCanvas(width, height);
  const poleX = Math.floor(width / 2);

  canvas.fillRect(poleX - 1, 0, 3, height, 'wood_02');
  canvas.vLine(poleX - 1, 0, height, 'wood_03');
  canvas.vLine(poleX + 1, 0, height, 'wood_01');

  // Two crossarms with insulators. The insulators are the detail that stops a pole
  // reading as a plank.
  for (const armY of [14, 34]) {
    canvas.fillRect(2, armY, width - 4, 2, 'wood_02');
    canvas.hLine(2, armY, width - 4, 'wood_03');
    for (const insulatorX of [4, poleX, width - 6]) {
      canvas.fillRect(insulatorX, armY - 2, 2, 2, 'glass_02');
    }
  }

  canvas.outline('ink');
  return canvas;
}

/**
 * A roadside billboard on legs.
 *
 * The plate is blank, in the neutral UI ramp, because the advertisement on it is a
 * decal chosen per region and per event — one board serves every campaign rather than
 * needing a file per poster (SRS §43.1).
 */
function forgeBillboard(): PixelCanvas {
  const width = 72;
  const height = 120;
  const canvas = new PixelCanvas(width, height);

  const boardHeight = 40;
  canvas.fillRect(0, 0, width, boardHeight, 'ui_02');
  canvas.fillRect(2, 2, width - 4, boardHeight - 4, 'ui_03');
  canvas.hLine(0, 0, width, 'ui_04');
  canvas.hLine(0, boardHeight - 1, width, 'ui_00');

  // Two legs, braced, because a billboard on one post looks like a lollipop.
  for (const legX of [Math.floor(width * 0.3), Math.floor(width * 0.7)]) {
    canvas.fillRect(legX, boardHeight, 3, height - boardHeight, 'metal_02');
    canvas.vLine(legX, boardHeight, height - boardHeight, 'metal_04');
  }
  canvas.line(
    Math.floor(width * 0.3) + 1,
    height - 30,
    Math.floor(width * 0.7) + 1,
    boardHeight + 10,
    'metal_01',
  );

  // The lamps that light the face at night — fittings only, lit at runtime.
  for (const lampX of [Math.floor(width * 0.25), Math.floor(width * 0.6)]) {
    canvas.fillRect(lampX, boardHeight + 2, 5, 2, 'metal_03');
    canvas.hLine(lampX, boardHeight + 1, 5, 'light_head_00');
  }

  canvas.outline('ink');
  return canvas;
}

// ---------------------------------------------------------------------------

/** Everything this generator produces, keyed by path under `assets/environment/`. */
export function forgeLosAngelesParallax(): Map<string, PixelCanvas> {
  return new Map<string, PixelCanvas>([
    ['losangeles/skyline_far_01.png', forgeSkylineFar()],
    ['losangeles/skyline_mid_01.png', forgeSkylineMid()],
    ['losangeles/palm_01.png', forgePalm(1)],
    ['losangeles/palm_02.png', forgePalm(2)],
    ['losangeles/pole_01.png', forgePole()],
    ['losangeles/billboard_01.png', forgeBillboard()],
  ]);
}

/** Geometry the set is built on, exported so tests and the region data agree. */
export const LA_PARALLAX = Object.freeze({
  panelPx: PANEL_PX,
  skylineFarPx: SKYLINE_FAR_PX,
  skylineMidPx: SKYLINE_MID_PX,
  towerCount: DOWNTOWN.length,
  /** The tallest tower, which is the one the silhouette is recognised by. */
  tallestHeightPx: Math.max(...DOWNTOWN.map((tower) => tower.height)),
});
