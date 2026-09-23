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

import { AUTHORED_ART_SCALE, PIXELS_PER_METER } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { forgePalmCanvas } from './palm.js';

/** Width of a distance panel, native pixels. */
export const PANEL_PX = 512;
/** Height of the far skyline panel. */
export const SKYLINE_FAR_PX = 160;
/** Height of the mid-distance panel. */
export const SKYLINE_MID_PX = 96;

/** Metres to whole native pixels. */
const m = (metres: number): number => Math.round(metres * PIXELS_PER_METER);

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
  const canvas = new PixelCanvas(PANEL_PX, SKYLINE_FAR_PX, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(PANEL_PX, SKYLINE_MID_PX, AUTHORED_ART_SCALE);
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
 * The frond geometry lives in `palm.ts` and is shared with the area-specific variants
 * (Hollywood's boulevard palm) rather than copied into each: an area wanting its own
 * palm re-tunes the parameters and never re-derives the drawing. The numbers below are
 * the region set's own, and they are the numbers this asset has always been drawn with
 * — the extraction changed where the code lives and not one pixel of its output.
 */
function forgePalm(variant: number): PixelCanvas {
  /*
   * In metres, since `palm.ts` draws at `PIXELS_PER_METER`. A street palm is shorter and
   * plainer than Hollywood's boulevard one — seven metres, thirteen fronds, barely a lean.
   */
  return forgePalmCanvas(streamFor(`palm_${variant}`), {
    widthPx: m(4),
    heightPx: m(7.2),
    crownYPx: m(1),
    // Variant 1 stands straight, variant 2 leans, so a row of them is not a comb.
    leanPx: variant === 1 ? 0 : m(0.4),
    frondCount: 10,
    reachPx: m(1.75),
  });
}

/**
 * A utility pole — the other thing that lines every Los Angeles street, and the thing
 * the city's own photographs are full of.
 *
 * ## Nine metres, and why it grew
 *
 * It was 5.6 m: shorter than the shopfronts it stands in front of, and only a metre
 * taller than the street light beside it. A distribution pole is 9 to 12 m — it has to
 * carry primary conductors clear of everything, which is precisely why the skyline of
 * an LA street is cut up by them. At five and a half it read as a signpost. At nine it
 * reads as infrastructure, which is what it is, and it now stands a clear three metres
 * over the lighting column next to it.
 *
 * ## Drawn at 64 px/m rather than through the authored-scale bridge
 *
 * The details that make a pole a pole are all small: a 60 mm insulator, a climbing
 * bolt, the grain of a creosoted trunk. Every one of those was a single drawing pixel
 * rasterised as a 2 x 2 block, so the insulators were square beads and the trunk was a
 * flat plank with two stripes. At this resolution an insulator is a little ribbed glass
 * shape on a pin and the trunk has bark in it.
 */
const POLE_HEIGHT_M = 9;
const POLE_WIDTH_M = 2.6;

function forgePole(): PixelCanvas {
  const width = m(POLE_WIDTH_M);
  const height = m(POLE_HEIGHT_M);
  const canvas = new PixelCanvas(width, height);
  const rng = createRng('carstasy.losangeles.pole.v2');

  const centreX = Math.round(width / 2);
  const topWidth = m(0.2);
  const baseWidth = m(0.32);

  /*
   * The trunk, tapered and shaded across its width so it reads as round. A pole is a
   * whole tree with the bark shaved off, so it is genuinely circular in section — four
   * tones with the lit edge one step in from the silhouette is what carries that.
   */
  for (let y = 0; y < height; y++) {
    const through = y / (height - 1);
    /*
     * The top four rows are pulled in, so the pole *ends* instead of being cut off by
     * the canvas. A sawn pole top is chamfered or domed to shed rain, and without it the
     * first thing the eye finds is a flat edge where the sky should be.
     */
    const crown = y < 4 ? Math.round((4 - y) * 0.9) : 0;
    const thickness = Math.max(2, Math.round(topWidth + (baseWidth - topWidth) * through) - crown * 2);
    const left = centreX - Math.floor(thickness / 2);
    for (let i = 0; i < thickness; i++) {
      const across = thickness === 1 ? 0.5 : i / (thickness - 1);
      canvas.plot(
        left + i,
        y,
        across < 0.16 ? 'wood_00' : across < 0.48 ? 'wood_03' : across < 0.8 ? 'wood_02' : 'wood_01',
      );
    }
  }

  /*
   * Bark: short vertical scores rather than scattered pixels. A shaved pole keeps the
   * length of the grain, and grain that runs the wrong way is the one thing that makes
   * wood read as plastic.
   */
  for (let y = 0; y < height; y += 3) {
    const through = y / (height - 1);
    const thickness = Math.round(topWidth + (baseWidth - topWidth) * through);
    const left = centreX - Math.floor(thickness / 2);
    if (!rng.chance(0.55)) continue;
    const x = left + rng.int(1, Math.max(2, thickness - 1));
    canvas.vLine(x, y, rng.int(2, 7), rng.chance(0.5) ? 'wood_01' : 'wood_00');
  }

  /*
   * Creosote. The bottom two and a half metres of a pole are visibly darker than the
   * rest of it, and the transition is a stain rather than a line — dithered, because
   * binary alpha has no other way to fade one colour into another (invariant 8).
   */
  const stainTop = height - m(2.6);
  for (let y = stainTop; y < height; y++) {
    const into = (y - stainTop) / (height - stainTop);
    for (let x = 0; x < width; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (!rng.chance(Math.min(1, into * 1.4))) continue;
      canvas.plot(x, y, rng.chance(0.6) ? 'wood_00' : 'wood_01');
    }
  }

  /*
   * Two crossarms: a 2.4 m primary arm near the top and a shorter secondary below it.
   * Both are bolted through the pole and braced down to it, and the brace is most of
   * what stops an arm reading as a plank resting on a post.
   */
  const arms: readonly { y: number; span: number; pins: number }[] = [
    // Far enough down that the pole's own top, and the insulators standing on the arm,
    // both have room above them. A crossarm bolted to the very top of a pole is a mast.
    { y: m(0.85), span: m(2.4), pins: 3 },
    { y: m(1.95), span: m(1.6), pins: 3 },
  ];

  for (const arm of arms) {
    const armThickness = m(0.12);
    const left = centreX - Math.floor(arm.span / 2);
    canvas.fillRect(left, arm.y, arm.span, armThickness, 'wood_02');
    canvas.hLine(left, arm.y, arm.span, 'wood_03');
    canvas.hLine(left, arm.y + armThickness - 1, arm.span, 'wood_00');
    // The end of an arm is chamfered, not square.
    for (let i = 0; i < 2; i++) {
      canvas.clear(left + i, arm.y + armThickness - 1 - i);
      canvas.clear(left + arm.span - 1 - i, arm.y + armThickness - 1 - i);
    }

    // Diagonal braces from the underside of the arm back to the pole.
    for (const side of [-1, 1] as const) {
      canvas.line(
        centreX + side * Math.round(arm.span * 0.34),
        arm.y + armThickness,
        centreX + side * Math.floor(topWidth / 2),
        arm.y + armThickness + m(0.45),
        'metal_01',
      );
    }

    /*
     * Insulators on pins. These are the detail that stops an arm reading as a plank —
     * a little ribbed glass bell with a highlight where the sky catches it, and now
     * with enough pixels to actually be bell-shaped.
     */
    for (let pin = 0; pin < arm.pins; pin++) {
      const t = arm.pins === 1 ? 0.5 : pin / (arm.pins - 1);
      const x = Math.round(left + m(0.12) + t * (arm.span - m(0.24)));
      // The steel pin the insulator screws onto.
      canvas.fillRect(x - 1, arm.y - m(0.07), 2, m(0.07), 'metal_02');
      // Two skirts, the lower wider than the upper.
      canvas.fillRect(x - m(0.05), arm.y - m(0.13), m(0.1), m(0.06), 'glass_02');
      canvas.fillRect(x - m(0.07), arm.y - m(0.08), m(0.14), m(0.03), 'glass_01');
      canvas.plot(x - m(0.04), arm.y - m(0.12), 'glass_04');
    }
  }

  /*
   * A pole-mounted transformer, on the pole rather than on an arm. Half the poles in
   * Los Angeles carry one and it is the single most recognisable lump on the skyline —
   * a grey drum with a lid, two bushings on top and a cooling fin down its side.
   */
  const canTop = m(2.7);
  const canWidth = m(0.42);
  const canHeight = m(0.62);
  const canX = centreX + Math.ceil(baseWidth / 2);
  for (let i = 0; i < canWidth; i++) {
    const across = i / (canWidth - 1);
    canvas.fillRect(
      canX + i,
      canTop,
      1,
      canHeight,
      across < 0.2 ? 'metal_03' : across < 0.6 ? 'metal_02' : 'metal_01',
    );
  }
  canvas.fillRect(canX - 1, canTop - m(0.05), canWidth + 2, m(0.05), 'metal_03');
  canvas.hLine(canX - 1, canTop - m(0.05), canWidth + 2, 'metal_04');
  canvas.fillRect(canX - 1, canTop + canHeight, canWidth + 2, m(0.04), 'metal_01');
  // Bushings on the lid.
  for (const bushing of [canX + m(0.1), canX + canWidth - m(0.14)]) {
    canvas.fillRect(bushing, canTop - m(0.12), m(0.05), m(0.07), 'glass_02');
  }
  // The band that straps it to the pole.
  canvas.fillRect(centreX, canTop + m(0.1), canX - centreX, m(0.04), 'metal_04');

  // Climbing bolts, alternating sides up the trunk — the thing a lineman actually uses.
  for (let y = m(3); y < height - m(0.8); y += m(0.75)) {
    const side = ((y / m(0.75)) | 0) % 2 === 0 ? -1 : 1;
    canvas.fillRect(centreX + side * m(0.16), y, m(0.1), 2, 'metal_02');
  }

  // A service drop bracket low down, where the line to a building leaves the pole.
  canvas.fillRect(centreX - m(0.2), m(3.4), m(0.2), 2, 'metal_02');
  canvas.plot(centreX - m(0.2), m(3.4), 'metal_04');

  canvas.outline('ink', { skipContactRow: true });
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
  const canvas = new PixelCanvas(width, height, AUTHORED_ART_SCALE);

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
