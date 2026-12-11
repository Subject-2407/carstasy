/**
 * Venice's drawing kit: the wall, arcade, awning, mural and graffiti routines its
 * landmarks are built from (`venice-landmarks.ts`), and the shared helpers its parallax
 * panels use (`venice-parallax.ts`).
 *
 * Everything is drawn at `PIXELS_PER_METER` — no authored-scale bridge — and lit from
 * the upper left, the same light every other generator uses, so a Venice facade stands
 * in the same sun as the car parked in front of it. All of it is neutral daylight art:
 * night is an emissive companion, never a second drawing.
 *
 * The murals are original. Venice's real murals are other people's artwork, so these
 * are drawn *in the manner* of the boardwalk — sky-blue seascapes, sunset palms,
 * grisaille street scenes, layered aerosol — and copy nobody's composition.
 */

import { PIXELS_PER_METER, rampToneId } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { drawSignLetter, signLetterMetrics, signLetterWidth } from '../shapes.js';
import type { SignLetterMetrics } from '../shapes.js';

/** Metres to whole native pixels. */
export const m = (metres: number): number => Math.round(metres * PIXELS_PER_METER);

const VENICE_SEED = 'carstasy.venice.v1';

/** A named, independent stream, so editing one drawing never reshuffles another. */
export function veniceStream(label: string): Rng {
  return createRng(VENICE_SEED).fork(label);
}

/** A ramp step by fraction, dark `0` to light `1`. */
export const tone = rampToneId;

/** The eight mural paints, by name, so a drawing reads as a colour choice rather than a number. */
export const PAINT = Object.freeze({
  pink: 'mural_00',
  violet: 'mural_01',
  ultramarine: 'mural_02',
  cyan: 'mural_03',
  teal: 'mural_04',
  lime: 'mural_05',
  yellow: 'mural_06',
  orange: 'mural_07',
  red: 'mural_08',
  umber: 'mural_09',
  black: 'mural_10',
  white: 'mural_11',
});

/** The bright paints a graffiti fill or a mural accent draws from. */
export const BRIGHT_PAINTS: readonly string[] = Object.freeze([
  PAINT.pink,
  PAINT.violet,
  PAINT.ultramarine,
  PAINT.cyan,
  PAINT.teal,
  PAINT.lime,
  PAINT.yellow,
  PAINT.orange,
  PAINT.red,
]);

// ---------------------------------------------------------------------------
// Compositing
// ---------------------------------------------------------------------------

/** Copy every opaque pixel of `source` onto `target` with its top-left at `(x, y)`. */
export function stamp(target: PixelCanvas, source: PixelCanvas, x: number, y: number): void {
  for (let sy = 0; sy < source.height; sy++) {
    for (let sx = 0; sx < source.width; sx++) {
      target.copyFrom(x + sx, y + sy, source, sx, sy);
    }
  }
}

/** A column of `height` pixels shaded like a cylinder, light on the left. */
function cylinderTone(ramp: string, across: number): string {
  if (across < 0.15) return tone(ramp, 0.55);
  if (across < 0.4) return tone(ramp, 0.85);
  if (across < 0.75) return tone(ramp, 0.6);
  return tone(ramp, 0.3);
}

// ---------------------------------------------------------------------------
// Walls
// ---------------------------------------------------------------------------

export interface WallOptions {
  /** Grain density, `0..1`. Stucco is rough; a painted wall is barely grained. */
  grain?: number;
  /** Tone of the body of the wall, `0..1`. */
  body?: number;
}

/**
 * A rendered wall: its body tone, a sunlit band along the top, grime settling toward the
 * pavement, and grain in device space so it reads as a material rather than as a fill.
 */
export function paintWall(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  ramp: string,
  rng: Rng,
  options: WallOptions = {},
): void {
  const body = options.body ?? 0.62;
  canvas.fillRect(x, y, width, height, tone(ramp, body));
  // The top metre catches more sky; the bottom half-metre collects splash and shadow.
  for (let row = 0; row < height; row++) {
    const fromTop = row / Math.max(1, height - 1);
    const colour =
      fromTop < 0.06 ? tone(ramp, body + 0.2) : fromTop > 0.9 ? tone(ramp, body - 0.18) : null;
    if (colour === null) continue;
    for (let column = 0; column < width; column++) {
      // Dithered edges to the bands rather than a hard line across the wall.
      const edge = fromTop < 0.06 ? 1 - fromTop / 0.06 : (fromTop - 0.9) / 0.1;
      if (rng.chance(0.35 + edge * 0.6)) canvas.plot(x + column, y + row, colour);
    }
  }
  grainRect(canvas, rng, x, y, width, height, ramp, options.grain ?? 0.05);
}

/** `grain` confined to one rectangle, in device space. */
export function grainRect(
  canvas: PixelCanvas,
  rng: Rng,
  x: number,
  y: number,
  width: number,
  height: number,
  ramp: string,
  density: number,
): void {
  for (let row = y; row < y + height; row++) {
    for (let column = x; column < x + width; column++) {
      if (!canvas.isOpaque(column, row)) continue;
      if (!rng.chance(density)) continue;
      canvas.plot(column, row, rng.chance(0.5) ? tone(ramp, 0.35) : tone(ramp, 0.85));
    }
  }
}

/** A moulded band: a lit top, a body, a shadow line and the shadow it throws on the wall. */
export function cornice(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  depth: number,
  ramp: string,
): void {
  canvas.fillRect(x, y, width, depth, tone(ramp, 0.72));
  canvas.fillRect(x, y, width, Math.max(1, Math.round(depth * 0.25)), tone(ramp, 1));
  canvas.fillRect(x, y + depth - Math.max(1, Math.round(depth * 0.2)), width, Math.max(1, Math.round(depth * 0.2)), tone(ramp, 0.4));
  // The drop shadow on the wall below it: a cornice stands proud.
  canvas.fillRect(x, y + depth, width, Math.max(2, Math.round(depth * 0.35)), tone(ramp, 0.25));
}

/** A flat roof's parapet cap and the roof plant seen above it. */
export function parapet(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  ramp: string,
  rng: Rng,
  options: { plant?: boolean } = {},
): void {
  cornice(canvas, x, y, width, m(0.16), ramp);
  if (options.plant !== true) return;
  // A vent stack and an HVAC box behind the parapet, set back and smaller.
  const box = rng.int(m(0.9), m(1.4));
  const boxX = x + rng.int(m(0.6), Math.max(m(0.7), width - box - m(0.6)));
  canvas.fillRect(boxX, y - m(0.55), box, m(0.55), 'metal_03');
  canvas.fillRect(boxX, y - m(0.55), box, m(0.05), 'metal_05');
  for (let i = m(0.1); i < box - m(0.05); i += m(0.12)) canvas.vLine(boxX + i, y - m(0.45), m(0.3), 'metal_01');
  const ventX = x + rng.int(m(0.3), Math.max(m(0.4), width - m(0.4)));
  canvas.fillRect(ventX, y - m(0.8), m(0.12), m(0.8), 'metal_02');
  canvas.fillRect(ventX - m(0.04), y - m(0.86), m(0.2), m(0.08), 'metal_04');
}

// ---------------------------------------------------------------------------
// Openings
// ---------------------------------------------------------------------------

/**
 * A round-arched opening, drawn as a hole: deep shade inside, a lit intrados on the far
 * side and a moulded archivolt around it. Venice's colonnades are its signature — the
 * town was laid out as a Venetian arcade — so this carries more of the area's identity
 * than any one building does.
 */
export function roundArch(
  canvas: PixelCanvas,
  x: number,
  baseY: number,
  width: number,
  springY: number,
  mouldRamp: string,
  interior: (target: PixelCanvas, x: number, y: number, width: number, height: number) => void,
): void {
  const radius = width / 2;
  const centreX = x + radius - 0.5;
  const top = springY - radius;
  // The opening: rectangle below the springing line, half-disc above.
  const inside = (px: number, py: number): boolean => {
    if (px < x || px >= x + width || py >= baseY) return false;
    if (py >= springY) return true;
    const dx = (px - centreX) / radius;
    const dy = (py - springY) / radius;
    return dx * dx + dy * dy <= 1;
  };
  // The interior is painted on a scratch canvas and only its inside pixels come back, so
  // a rectangular shopfront cannot spill over the spandrels either side of the arch.
  const scratch = new PixelCanvas(canvas.width, canvas.height);
  interior(scratch, x, Math.round(top), width, Math.round(baseY - top));
  for (let py = Math.floor(top); py < baseY; py++) {
    for (let px = x; px < x + width; px++) {
      if (!inside(px, py)) continue;
      if (scratch.isOpaque(px, py)) canvas.copyFrom(px, py, scratch, px, py);
      else canvas.plot(px, py, 'ink_03');
    }
  }
  // Archivolt: a two-tone ring just outside the opening.
  const ring = m(0.14);
  for (let py = Math.floor(top) - ring; py < springY + 1; py++) {
    for (let px = x - ring; px < x + width + ring; px++) {
      if (inside(px, py)) continue;
      const dx = (px - centreX) / (radius + ring);
      const dy = (py - springY) / (radius + ring);
      if (py < springY && dx * dx + dy * dy > 1) continue;
      if (py >= springY) continue;
      canvas.plot(px, py, dy < -0.7 ? tone(mouldRamp, 1) : px < centreX ? tone(mouldRamp, 0.85) : tone(mouldRamp, 0.5));
    }
  }
  // Shadow thrown on the inside of the far jamb, which is what gives the arch depth.
  for (let py = springY; py < baseY; py++) {
    canvas.hLine(x, py, Math.max(2, m(0.08)), 'ink_02');
  }
}

/** Paint a shadowed shop interior inside an opening: a lit window, a door, stock. */
export function shadedShopInterior(
  canvas: PixelCanvas,
  rng: Rng,
  x: number,
  y: number,
  width: number,
  height: number,
): void {
  // The back wall in shade, and a shopfront in it.
  const glassTop = y + Math.round(height * 0.35);
  const glassBottom = y + height - m(0.35);
  canvas.fillRect(x, y, width, height, 'ink_04');
  canvas.fillRect(x, glassBottom, width, height - (glassBottom - y), 'neutral_00');
  if (rng.chance(0.4)) {
    // A doorway.
    const doorWidth = Math.min(m(1), width - m(0.4));
    const doorX = x + Math.round((width - doorWidth) / 2);
    canvas.fillRect(doorX, glassTop - m(0.3), doorWidth, glassBottom - glassTop + m(0.3), 'glass_01');
    canvas.fillRect(doorX, glassTop - m(0.3), doorWidth, m(0.05), 'metal_02');
    canvas.vLine(doorX + Math.round(doorWidth / 2), glassTop - m(0.3), glassBottom - glassTop + m(0.3), 'metal_01');
  } else {
    const glassX = x + m(0.15);
    const glassW = width - m(0.3);
    canvas.fillRect(glassX, glassTop, glassW, glassBottom - glassTop, 'glass_02');
    canvas.fillRect(glassX, glassTop, glassW, m(0.12), 'glass_03');
    // Shelves in the room behind, and stock on them: the reason anyone looks in.
    const shelves = [glassBottom, glassBottom - m(0.55), glassBottom - m(1.1)].filter((sy) => sy > glassTop + m(0.3));
    for (const shelfY of shelves) {
      if (shelfY !== glassBottom) canvas.hLine(glassX, shelfY, glassW, 'glass_00');
      for (let sx = glassX + rng.int(2, m(0.2)); sx < glassX + glassW - m(0.15); sx += rng.int(m(0.15), m(0.4))) {
        const w = rng.int(m(0.08), m(0.22));
        const h = rng.int(m(0.1), m(0.3));
        if (sx + w > glassX + glassW) break;
        canvas.fillRect(sx, shelfY - h, w, h, rng.pick(BRIGHT_PAINTS));
      }
    }
    // A reflection raking across the glass.
    const streak = rng.int(0, Math.max(1, glassW - 1));
    for (let row = glassTop; row < glassBottom; row++) {
      for (let k = 0; k < m(0.12); k++) {
        const sx = glassX + streak + Math.round((row - glassTop) * 0.6) + k;
        if (sx < glassX + glassW) canvas.plot(sx, row, 'glass_03');
      }
    }
  }
}

/**
 * A striped fabric awning seen from the street: a sloped canopy with a scalloped valance
 * and the shadow it throws on the wall under it.
 */
export function awning(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  depth: number,
  stripeA: string,
  stripeB: string,
): void {
  const stripe = m(0.25);
  const valance = m(0.18);
  for (let row = 0; row < depth; row++) {
    const through = row / Math.max(1, depth - 1);
    for (let column = 0; column < width; column++) {
      const band = Math.floor(column / stripe) % 2 === 0 ? stripeA : stripeB;
      canvas.plot(x + column, y + row, band);
      // The fold nearest the wall sits in its own shade.
      if (through < 0.12) canvas.plot(x + column, y + row, 'ink_04');
    }
  }
  // Valance: a row of shallow scallops, one per stripe.
  for (let column = 0; column < width; column++) {
    const phase = (column % stripe) / stripe;
    const drop = Math.round(valance * (0.55 + 0.45 * Math.sin(phase * Math.PI)));
    const band = Math.floor(column / stripe) % 2 === 0 ? stripeA : stripeB;
    canvas.vLine(x + column, y + depth, drop, band);
    canvas.plot(x + column, y + depth + drop, 'ink_03');
  }
  // Its shadow on the wall.
  canvas.fillRect(x + m(0.1), y + depth + valance + 1, width - m(0.2), m(0.2), 'ink_03');
}

// ---------------------------------------------------------------------------
// Lettering
// ---------------------------------------------------------------------------

/** Width of a word set in the landmark letters. */
export function wordWidth(word: string, metrics: SignLetterMetrics): number {
  let width = 0;
  for (const letter of word) width += signLetterWidth(letter, metrics) + metrics.gap;
  return width - metrics.gap;
}

/**
 * Set a word in the landmark letters, optionally with a one-pixel drop shadow under and
 * to the right of every stroke — painted lettering on a wall has one, channel letters
 * standing proud of it have a deeper one.
 */
export function letter(
  canvas: PixelCanvas,
  word: string,
  x: number,
  y: number,
  metrics: SignLetterMetrics,
  colourId: string,
  shadow?: { colourId: string; offset: number },
): number {
  let cursor = x;
  for (const glyph of word) {
    const cell = signLetterMetrics(glyph, metrics);
    if (shadow !== undefined) {
      drawSignLetter(canvas, glyph, cursor + shadow.offset, y + shadow.offset, cell, shadow.colourId);
    }
    drawSignLetter(canvas, glyph, cursor, y, cell, colourId);
    cursor += cell.width + metrics.gap;
  }
  return cursor - metrics.gap - x;
}

// ---------------------------------------------------------------------------
// Fences and rails
// ---------------------------------------------------------------------------

/**
 * Chain-link: a diamond mesh drawn as its wires only, so whatever is behind the fence
 * shows through it the way it does through the real thing.
 */
export function chainLink(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  wire: string,
): void {
  const pitch = m(0.12);
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const a = (column + row) % pitch;
      const b = (column - row + pitch * 1000) % pitch;
      if (a === 0 || b === 0) canvas.plot(x + column, y + row, wire);
    }
  }
}

/** A pipe rail: round posts and top and mid rails, shaded as tubes. */
export function pipeRail(
  canvas: PixelCanvas,
  x: number,
  baseY: number,
  width: number,
  height: number,
  ramp: string,
  postSpacing: number,
): void {
  const pipe = m(0.07);
  const rails = [baseY - height, baseY - Math.round(height * 0.5)];
  for (const railY of rails) {
    canvas.fillRect(x, railY, width, pipe, tone(ramp, 0.6));
    canvas.hLine(x, railY, width, tone(ramp, 1));
    canvas.hLine(x, railY + pipe - 1, width, tone(ramp, 0.25));
  }
  for (let post = x; post <= x + width - pipe; post += postSpacing) {
    for (let i = 0; i < pipe; i++) canvas.vLine(post + i, baseY - height, height, cylinderTone(ramp, i / (pipe - 1)));
  }
  canvas.fillRect(x + width - pipe, baseY - height, pipe, height, tone(ramp, 0.5));
}

// ---------------------------------------------------------------------------
// Figures
// ---------------------------------------------------------------------------

const SKINS = ['skin_01', 'skin_02', 'skin_03', 'skin_04'] as const;
const CLOTHES = ['cloth_red_03', 'cloth_navy_02', 'cloth_teal_03', 'cloth_mustard_03', 'cloth_white_03', 'cloth_black_02', 'cloth_pink_03'] as const;

/**
 * A small person, for scenery only: a lifter at a bench, a skater on a rim, somebody on
 * the courts. Never a character — the avatar system draws those — just enough of a
 * silhouette that a place reads as used.
 */
export function figure(
  canvas: PixelCanvas,
  rng: Rng,
  footX: number,
  footY: number,
  heightPx: number,
  pose: 'stand' | 'lift' | 'skate' = 'stand',
): void {
  const skin = rng.pick(SKINS);
  const top = rng.pick(CLOTHES);
  const legs = rng.pick(['cloth_denim_01', 'cloth_black_01', 'cloth_khaki_02', 'cloth_grey_02', skin]);
  const head = Math.max(3, Math.round(heightPx * 0.14));
  const torso = Math.round(heightPx * 0.34);
  const leg = heightPx - head - torso;
  const width = Math.max(3, Math.round(heightPx * 0.22));
  const x = footX - Math.floor(width / 2);

  // Legs, a little apart.
  const legWidth = Math.max(1, Math.floor(width / 2) - 1);
  canvas.fillRect(x, footY - leg, legWidth, leg, legs);
  canvas.fillRect(x + width - legWidth, footY - leg, legWidth, leg, legs);
  // Torso and arms.
  const torsoY = footY - leg - torso;
  canvas.fillRect(x, torsoY, width, torso, top);
  const armY = pose === 'lift' ? torsoY - Math.round(torso * 0.6) : torsoY + 1;
  const armLength = pose === 'lift' ? Math.round(torso * 0.8) : Math.round(torso * 0.85);
  canvas.fillRect(x - 1, armY, 1, armLength, skin);
  canvas.fillRect(x + width, armY, 1, armLength, skin);
  if (pose === 'lift') canvas.fillRect(x - m(0.3), armY, width + m(0.6), 2, 'metal_04');
  // Head.
  canvas.fillRect(x + Math.floor((width - head) / 2), torsoY - head, head, head, skin);
  canvas.hLine(x + Math.floor((width - head) / 2), torsoY - head, head, rng.pick(['hair_00', 'hair_01', 'hair_03']));
  if (pose === 'skate') {
    canvas.fillRect(x - m(0.12), footY, width + m(0.24), 2, 'wood_02');
    canvas.plot(x - m(0.08), footY + 2, 'ink_02');
    canvas.plot(x + width + m(0.06), footY + 2, 'ink_02');
  }
}

// ---------------------------------------------------------------------------
// Murals
// ---------------------------------------------------------------------------

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A sky-blue seascape mural: a painted sky, a rolling wave with its curl breaking toward
 * the viewer, a low sun, gulls, and a pair of dolphins. The boardwalk's commonest subject
 * and the one a Venice wall is recognised by at a distance.
 */
export function muralSeascape(canvas: PixelCanvas, rect: Rect, rng: Rng): void {
  const { x, y, width, height } = rect;
  // Painted sky: flat bands, the way a muralist blocks one in, dithered at each seam.
  const skyBands = ['sky_day_05', 'sky_day_04', 'sky_day_03'];
  const horizon = y + Math.round(height * 0.55);
  for (let row = y; row < horizon; row++) {
    const through = (row - y) / Math.max(1, horizon - y);
    const band = Math.min(skyBands.length - 1, Math.floor(through * skyBands.length));
    for (let column = x; column < x + width; column++) {
      const next = skyBands[Math.min(skyBands.length - 1, band + 1)] as string;
      const edge = through * skyBands.length - band;
      canvas.plot(column, row, edge > 0.8 && rng.chance((edge - 0.8) * 4) ? next : (skyBands[band] as string));
    }
  }
  // Sun low over the water.
  const sunX = x + Math.round(width * rng.range(0.62, 0.82));
  const sunR = Math.round(height * 0.14);
  canvas.fillCircle(sunX, horizon - Math.round(sunR * 0.5), sunR, PAINT.yellow);
  canvas.fillCircle(sunX, horizon - Math.round(sunR * 0.5), Math.round(sunR * 0.72), 'light_amber_03');
  // Sea below the horizon, deepening toward the viewer.
  for (let row = horizon; row < y + height; row++) {
    const through = (row - horizon) / Math.max(1, y + height - horizon);
    const colour = through < 0.3 ? 'sea_04' : through < 0.65 ? 'sea_03' : 'sea_02';
    canvas.hLine(x, row, width, colour);
  }
  // The wave: a curling crest sweeping from the left, foam along its lip.
  const crestBase = y + height;
  const waveWidth = Math.round(width * rng.range(0.55, 0.7));
  const waveX = x + Math.round(width * 0.04);
  for (let column = 0; column < waveWidth; column++) {
    const through = column / waveWidth;
    // Rises slowly, then rears up and curls over at about two thirds.
    const rise = Math.pow(Math.sin(Math.min(1, through / 0.72) * Math.PI * 0.5), 1.6);
    const crest = crestBase - Math.round(height * 0.72 * rise);
    for (let row = crest; row < crestBase; row++) {
      const depth = (row - crest) / Math.max(1, crestBase - crest);
      canvas.plot(waveX + column, row, depth < 0.08 ? 'surf_02' : depth < 0.25 ? 'sea_05' : depth < 0.6 ? 'sea_04' : 'sea_03');
    }
    // Streaks of foam down the face.
    if (column % m(0.35) < 2) {
      for (let row = crest + 4; row < crest + Math.round((crestBase - crest) * 0.45); row += 2) {
        canvas.plot(waveX + column, row, 'surf_01');
      }
    }
  }
  // The curl itself: a hook of foam over a hollow.
  const lipX = waveX + Math.round(waveWidth * 0.72);
  const lipY = crestBase - Math.round(height * 0.72);
  const curlR = Math.round(height * 0.16);
  for (let angle = -0.2; angle < Math.PI * 1.35; angle += 0.02) {
    for (let thickness = 0; thickness < Math.max(3, Math.round(curlR * 0.35)); thickness++) {
      const r = curlR - thickness;
      canvas.plot(lipX + Math.round(Math.cos(angle) * r), lipY + curlR + Math.round(-Math.sin(angle) * r), thickness < 2 ? 'surf_02' : 'surf_01');
    }
  }
  canvas.fillCircle(lipX, lipY + curlR, Math.round(curlR * 0.45), 'sea_01');
  // Dolphins: two leaping arcs.
  for (let i = 0; i < 2; i++) {
    const dx = x + Math.round(width * (0.78 + i * 0.1));
    const dy = horizon + Math.round(height * (0.12 + i * 0.08));
    const length = Math.round(height * 0.2);
    for (let t = 0; t <= length; t++) {
      const px = dx + t;
      const py = dy - Math.round(Math.sin((t / length) * Math.PI) * length * 0.35);
      const thick = Math.round(Math.sin((t / length) * Math.PI) * Math.max(2, length * 0.14));
      canvas.fillRect(px, py - thick, 1, thick * 2 + 1, 'neutral_02');
      canvas.plot(px, py - thick, 'neutral_05');
    }
  }
  // Gulls: flattened Ms.
  for (let i = 0; i < 4; i++) {
    const gx = x + rng.int(Math.round(width * 0.1), Math.round(width * 0.6));
    const gy = y + rng.int(Math.round(height * 0.08), Math.round(height * 0.35));
    const span = rng.int(m(0.16), m(0.3));
    for (let t = -span; t <= span; t++) {
      canvas.plot(gx + t, gy - Math.round(Math.abs(Math.sin((t / span) * Math.PI)) * span * 0.3), 'white_02');
    }
  }
}

/** A sunset mural: stripes of orange through pink to violet, black palms, a sea line. */
export function muralSunsetPalms(canvas: PixelCanvas, rect: Rect, rng: Rng): void {
  const { x, y, width, height } = rect;
  const stripes = [PAINT.violet, PAINT.pink, PAINT.red, PAINT.orange, PAINT.yellow, 'light_amber_03'];
  const sea = y + Math.round(height * 0.74);
  for (let row = y; row < sea; row++) {
    const through = (row - y) / Math.max(1, sea - y);
    const band = Math.min(stripes.length - 1, Math.floor(through * stripes.length));
    canvas.hLine(x, row, width, stripes[band] as string);
  }
  const sunX = x + Math.round(width * rng.range(0.35, 0.6));
  const sunR = Math.round(height * 0.2);
  for (let dy = -sunR; dy <= 0; dy++) {
    for (let dx = -sunR; dx <= sunR; dx++) {
      if (dx * dx + dy * dy > sunR * sunR) continue;
      // A retro sun, cut by thin gaps toward its base.
      if (dy > -sunR * 0.5 && (dy & 3) === 0) continue;
      canvas.plot(sunX + dx, sea + dy, 'light_amber_03');
    }
  }
  for (let row = sea; row < y + height; row++) {
    canvas.hLine(x, row, width, (row - sea) % 5 === 0 ? PAINT.cyan : PAINT.ultramarine);
  }
  // Palm silhouettes rising out of the bottom edge, leaning.
  const palms = Math.max(2, Math.round(width / m(3)));
  for (let i = 0; i < palms; i++) {
    const baseX = x + Math.round(((i + 0.5) / palms) * width) + rng.int(-m(0.4), m(0.4));
    const topY = y + rng.int(Math.round(height * 0.08), Math.round(height * 0.3));
    const lean = rng.int(-m(0.6), m(0.6));
    silhouettePalm(canvas, baseX, y + height, topY, lean, Math.round(height * 0.22), PAINT.black, rng);
  }
}

/** A flat palm silhouette, for murals and distant haze. */
export function silhouettePalm(
  canvas: PixelCanvas,
  baseX: number,
  baseY: number,
  topY: number,
  lean: number,
  reach: number,
  colourId: string,
  rng: Rng,
): void {
  const trunk = Math.max(2, Math.round(reach * 0.12));
  for (let row = baseY; row >= topY; row--) {
    const through = (baseY - row) / Math.max(1, baseY - topY);
    const cx = baseX + Math.round(Math.sin(through * 1.8) * lean);
    canvas.fillRect(cx - Math.floor(trunk / 2), row, Math.max(1, Math.round(trunk * (1 - through * 0.4))), 1, colourId);
  }
  const topX = baseX + Math.round(Math.sin(1.8) * lean);
  const fronds = 9;
  for (let i = 0; i < fronds; i++) {
    const angle = Math.PI * (1 + i / (fronds - 1));
    const length = reach * rng.range(0.8, 1.05);
    const droop = length * (0.2 + Math.abs(Math.cos(angle)) * 0.7);
    for (let s = 0; s <= length; s++) {
      const t = s / length;
      const px = topX + Math.round(Math.cos(angle) * length * t);
      const py = topY + Math.round(Math.sin(angle) * length * t + droop * t * t);
      const thick = Math.max(1, Math.round((1 - Math.abs(t - 0.45)) * Math.max(2, reach * 0.08)));
      canvas.fillRect(px, py - Math.floor(thick / 2), 1, thick, colourId);
    }
  }
}

/**
 * A grisaille mural: a black-and-white street scene of arcades, the old pier and a
 * streetcar, painted as if from an old photograph. Venice's history is on its walls.
 */
export function muralGrisaille(canvas: PixelCanvas, rect: Rect, rng: Rng): void {
  const { x, y, width, height } = rect;
  const greys = ['neutral_00', 'neutral_02', 'neutral_04', 'neutral_06', 'white_00'];
  canvas.fillRect(x, y, width, height, 'neutral_05');
  // Sky with painted clouds.
  for (let i = 0; i < 6; i++) {
    const cx = x + rng.int(0, width);
    const cy = y + rng.int(Math.round(height * 0.05), Math.round(height * 0.3));
    const r = rng.int(m(0.3), m(0.7));
    canvas.fillCircle(cx, cy, r, 'neutral_06');
    canvas.fillCircle(cx + r, cy + 2, Math.round(r * 0.8), 'white_00');
  }
  // A receding colonnade: arches shrinking toward a vanishing point on the right.
  const vanishX = x + Math.round(width * 0.82);
  const groundY = y + Math.round(height * 0.86);
  let bayX = x + m(0.2);
  let bayW = Math.round(height * 0.34);
  while (bayX + bayW < vanishX && bayW > 4) {
    const bayH = Math.round(bayW * 1.6);
    const topY = groundY - bayH;
    canvas.fillRect(bayX, topY - Math.round(bayW * 0.3), bayW, bayH + Math.round(bayW * 0.3), greys[3] as string);
    const open = Math.round(bayW * 0.7);
    const ox = bayX + Math.round((bayW - open) / 2);
    const r = open / 2;
    for (let py = topY; py < groundY; py++) {
      for (let px = ox; px < ox + open; px++) {
        const inArch = py >= topY + r || Math.hypot(px - (ox + r - 0.5), py - (topY + r)) <= r;
        if (inArch) canvas.plot(px, py, greys[0] as string);
      }
    }
    canvas.hLine(bayX, topY - Math.round(bayW * 0.3), bayW, greys[4] as string);
    bayX += bayW;
    bayW = Math.round(bayW * 0.84);
  }
  // Street and a streetcar in silhouette.
  canvas.fillRect(x, groundY, width, y + height - groundY, greys[2] as string);
  const carX = x + Math.round(width * 0.3);
  const carW = Math.round(width * 0.24);
  const carH = Math.round(height * 0.2);
  canvas.fillRect(carX, groundY - carH, carW, carH, greys[1] as string);
  canvas.fillRect(carX, groundY - carH, carW, Math.max(2, Math.round(carH * 0.12)), greys[0] as string);
  for (let wx = carX + m(0.2); wx < carX + carW - m(0.4); wx += m(0.5)) {
    canvas.fillRect(wx, groundY - carH + Math.round(carH * 0.25), m(0.32), Math.round(carH * 0.3), greys[4] as string);
  }
  canvas.vLine(carX + Math.round(carW * 0.5), groundY - carH - m(0.6), m(0.6), greys[0] as string);
  canvas.hLine(x, groundY - carH - m(0.6), width, greys[0] as string);
  // People on the walk.
  for (let i = 0; i < 7; i++) {
    const px = x + rng.int(0, width - 4);
    const h = rng.int(m(0.35), m(0.6));
    canvas.fillRect(px, groundY - h, Math.max(2, Math.round(h * 0.25)), h, greys[rng.int(0, 1)] as string);
    canvas.fillRect(px, groundY - h - Math.round(h * 0.2), Math.max(2, Math.round(h * 0.22)), Math.round(h * 0.2), greys[1] as string);
  }
}

// ---------------------------------------------------------------------------
// Graffiti
// ---------------------------------------------------------------------------

/**
 * A graffiti piece: fat bubble letters in one fill, a second-colour highlight across
 * their tops, a black outline and a white 3D drop, over a background splash. Letters are
 * invented blobs, not words — at this size a real word reads as a font, and aerosol does
 * not.
 */
export function graffitiPiece(canvas: PixelCanvas, rect: Rect, rng: Rng): void {
  const { x, y, width, height } = rect;
  const fill = rng.pick(BRIGHT_PAINTS);
  const highlight = rng.pick(BRIGHT_PAINTS.filter((paint) => paint !== fill));
  const piece = new PixelCanvas(width, height);
  const count = Math.max(2, Math.round(width / (height * 0.62)));
  const cellW = width / count;
  // The whole word leans, the way a piece is sprayed: sheared by its own height.
  const lean = rng.range(0.15, 0.4);
  for (let i = 0; i < count; i++) {
    const cx = cellW * (i + 0.5) + rng.int(-2, 2);
    const cy = height * rng.range(0.45, 0.55);
    const rx = cellW * rng.range(0.5, 0.64);
    const ry = height * rng.range(0.3, 0.42);
    /*
     * A block letter with fat rounded corners — a superellipse — with a bite taken out
     * of one side and at most one counter, never centred. Two counters side by side are
     * a pair of eyes, and a wall of those is a wall of cartoon faces.
     */
    const bite = rng.int(0, 3);
    const counter = rng.chance(0.55);
    const counterY = rng.range(-0.35, 0.1);
    for (let py = Math.floor(cy - ry); py <= Math.ceil(cy + ry); py++) {
      for (let px = Math.floor(cx - rx - height * lean); px <= Math.ceil(cx + rx + height * lean); px++) {
        const sx = px - (height - py) * lean + height * lean * 0.5;
        const nx = (sx - cx) / rx;
        const ny = (py - cy) / ry;
        if (nx ** 4 + ny ** 4 > 1) continue;
        if (bite === 0 && nx > 0.2 && Math.abs(ny) < 0.22) continue;
        if (bite === 1 && ny < -0.25 && Math.abs(nx) < 0.18) continue;
        if (bite === 2 && ny > 0.3 && Math.abs(nx) < 0.22) continue;
        if (counter && Math.abs(nx + 0.08) < 0.22 && Math.abs(ny - counterY) < 0.18) continue;
        piece.plot(px, py, fill);
      }
    }
  }
  // Highlight across the top third of the fill.
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      if (!piece.isOpaque(px, py)) continue;
      if (piece.isOpaque(px, py - Math.max(3, Math.round(height * 0.12)))) continue;
      piece.plot(px, py, highlight);
    }
  }
  // The 3D drop, then the outline, then onto the wall.
  const drop = Math.max(2, Math.round(height * 0.06));
  for (let py = height - 1; py >= 0; py--) {
    for (let px = width - 1; px >= 0; px--) {
      if (!piece.isOpaque(px, py)) continue;
      for (let d = 1; d <= drop; d++) canvas.plot(x + px + d, y + py + d, PAINT.white);
    }
  }
  piece.outline('ink');
  stamp(canvas, piece, x, y);
  // White sparkle marks, the tagger's signature flourish.
  for (let i = 0; i < 3; i++) {
    const sx = x + rng.int(0, width);
    const sy = y + rng.int(0, height);
    canvas.hLine(sx - 2, sy, 5, PAINT.white);
    canvas.vLine(sx, sy - 2, 5, PAINT.white);
  }
}

/** A tag: a fast single-line scrawl in one colour. */
export function graffitiTag(canvas: PixelCanvas, rect: Rect, rng: Rng): void {
  const colour = rng.pick([PAINT.black, PAINT.white, rng.pick(BRIGHT_PAINTS)]);
  let px = rect.x;
  let py = rect.y + Math.round(rect.height * 0.6);
  const thickness = Math.max(1, Math.round(rect.height * 0.08));
  while (px < rect.x + rect.width) {
    const nx = px + rng.int(2, Math.max(3, Math.round(rect.height * 0.3)));
    const ny = rect.y + rng.int(0, rect.height);
    const steps = Math.max(Math.abs(nx - px), Math.abs(ny - py));
    for (let s = 0; s <= steps; s++) {
      const t = steps === 0 ? 0 : s / steps;
      canvas.fillRect(Math.round(px + (nx - px) * t), Math.round(py + (ny - py) * t), thickness, thickness, colour);
    }
    px = nx;
    py = ny;
  }
  // A drip or two.
  for (let i = 0; i < 2; i++) {
    const dx = rect.x + rng.int(0, rect.width);
    canvas.vLine(dx, rect.y + rect.height, rng.int(2, m(0.2)), colour);
  }
}

/**
 * Cover a surface in layered graffiti: a background of old fills, then pieces, then tags
 * over the top. `mask` decides which pixels are the surface — a wall, a cone, a trunk.
 */
export function graffitiSurface(
  canvas: PixelCanvas,
  rect: Rect,
  rng: Rng,
  mask: (x: number, y: number) => boolean,
): void {
  const layer = new PixelCanvas(canvas.width, canvas.height);
  // Old buffed-over patches, big and flat.
  for (let i = 0; i < Math.max(3, Math.round((rect.width * rect.height) / (m(1.2) * m(1.2)))); i++) {
    const w = rng.int(m(0.6), m(2.2));
    const h = rng.int(m(0.4), m(1.4));
    layer.fillRect(rect.x + rng.int(-m(0.3), rect.width), rect.y + rng.int(-m(0.2), rect.height), w, h, rng.pick([...BRIGHT_PAINTS, PAINT.white, 'neutral_05']));
  }
  // Pieces.
  let cursor = rect.x - m(0.2);
  while (cursor < rect.x + rect.width) {
    const w = rng.int(m(1.4), m(3.2));
    const h = Math.min(rect.height - 2, rng.int(m(0.7), m(1.5)));
    graffitiPiece(layer, { x: cursor, y: rect.y + rng.int(0, Math.max(0, rect.height - h)), width: w, height: Math.max(8, h) }, rng);
    cursor += Math.round(w * rng.range(0.7, 0.95));
  }
  // Tags over everything.
  for (let i = 0; i < Math.max(2, Math.round(rect.width / m(0.9))); i++) {
    const w = rng.int(m(0.4), m(1.1));
    const h = rng.int(m(0.14), m(0.35));
    graffitiTag(layer, { x: rect.x + rng.int(0, rect.width), y: rect.y + rng.int(0, rect.height), width: w, height: h }, rng);
  }
  for (let py = rect.y; py < rect.y + rect.height; py++) {
    for (let px = rect.x; px < rect.x + rect.width; px++) {
      if (!mask(px, py)) continue;
      canvas.copyFrom(px, py, layer, px, py);
    }
  }
}
