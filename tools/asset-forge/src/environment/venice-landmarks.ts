/**
 * Venice's landmarks and boardwalk frontages, each one whole sprite
 * (`isSpriteBuildingAsset` in `@carstasy/game-data`), plus the props that line the walk.
 *
 * A Venice frontage is not a stack of storeys. A skatepark is a hollow in the sand, an
 * outdoor gym is a fence with equipment behind it, the VENICE sign is six letters on a
 * wire across a street — none of them is a wall with windows repeating up it, so none of
 * them is built from the kit. Each is drawn once, at its real size, standing on its own
 * ground line at the bottom of its canvas; the street renderer clips it into whichever
 * chunks it spans.
 *
 * Heights are a budget. With four lanes and the HUD up, a Venice frame shows about
 * 6.75 m above the facade line, so the signature of every building — the MUSCLE BEACH
 * letters, the HOSTEL sign, the VENICE sign's wire — sits within about seven metres of
 * the ground, the way the real boardwalk's two-storey blocks do. Taller things (palms)
 * run off the top of the frame, as they do from the street.
 *
 * Each landmark's emissive companion is `<name>_glow_01`: lit windows, neon, lamps.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { forgeEmissiveFrom, window } from '../shapes.js';
import type { SignLetterMetrics, WindowFrame } from '../shapes.js';
import { forgePalmCanvas } from './palm.js';
import {
  BRIGHT_PAINTS,
  PAINT,
  awning,
  chainLink,
  cornice,
  figure,
  graffitiSurface,
  letter,
  m,
  muralGrisaille,
  muralSeascape,
  muralSunsetPalms,
  paintWall,
  parapet,
  pipeRail,
  roundArch,
  shadedShopInterior,
  stamp,
  tone,
  veniceStream,
  wordWidth,
} from './venice-kit.js';

interface Landmark {
  base: PixelCanvas;
  glow?: PixelCanvas;
}

/** A sprite `widthM` by `heightM`, ground along its bottom row. */
function sprite(widthM: number, heightM: number): PixelCanvas {
  return new PixelCanvas(m(widthM), m(heightM));
}

/** The lit-window companion of a facade, with any extra lights added by `extra`. */
function litFacade(
  base: PixelCanvas,
  rng: Rng,
  frames: readonly WindowFrame[],
  chance: number,
  extra?: (glow: PixelCanvas) => void,
): PixelCanvas {
  const glow = forgeEmissiveFrom(base, rng, { litWindowChance: chance, mode: 'panes', wholeFrames: frames });
  extra?.(glow);
  return glow;
}

/** Light a region of the companion wherever the base has one of the given colours. */
function neonOver(
  glow: PixelCanvas,
  base: PixelCanvas,
  rect: { x: number; y: number; width: number; height: number },
  matches: (hex: string) => boolean,
  colourId: string,
): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const pixel = base.get(x, y);
      if (pixel === null) continue;
      const hex = `#${[pixel.r, pixel.g, pixel.b].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
      if (matches(hex)) glow.plot(x, y, colourId);
    }
  }
}

/** A small hanging-merchandise rack: t-shirts and hats on a rail in a shop mouth. */
function merchRack(canvas: PixelCanvas, rng: Rng, x: number, y: number, width: number): void {
  canvas.hLine(x, y, width, 'metal_03');
  for (let px = x + m(0.05); px < x + width - m(0.3); px += m(0.36)) {
    const shirt = rng.pick([...BRIGHT_PAINTS, 'white_02', 'cloth_black_02', 'cloth_sky_03']);
    const w = m(0.3);
    const h = m(0.36);
    canvas.fillRect(px, y + 2, w, h, shirt);
    canvas.fillRect(px - m(0.05), y + 2, m(0.07), m(0.14), shirt);
    canvas.fillRect(px + w - m(0.02), y + 2, m(0.07), m(0.14), shirt);
    canvas.hLine(px + m(0.1), y + 2, m(0.1), 'ink_03');
    if (rng.chance(0.4)) canvas.fillRect(px + m(0.08), y + m(0.12), m(0.14), m(0.1), rng.pick(BRIGHT_PAINTS));
  }
}

/** A blank signboard over a shop: a colour field, a frame and faux lettering strokes. */
function signboard(canvas: PixelCanvas, rng: Rng, x: number, y: number, width: number, height: number, field: string, ink: string): void {
  canvas.fillRect(x, y, width, height, field);
  canvas.hLine(x, y, width, 'white_01');
  canvas.hLine(x, y + height - 1, width, 'ink_02');
  canvas.vLine(x, y, height, 'ink_02');
  canvas.vLine(x + width - 1, y, height, 'ink_02');
  /*
   * An emblem and a rule rather than lettering. Invented glyphs read as runes up close,
   * and real words are a font's job — a shop sign is recognised from across
   * the street by its shape and colour, which is what this gives it.
   */
  const emblemR = Math.max(3, Math.round(height * 0.3));
  const emblemX = x + Math.round(width * rng.range(0.2, 0.8));
  const emblemY = y + Math.round(height / 2);
  const shape = rng.int(0, 2);
  if (shape === 0) {
    canvas.fillCircle(emblemX, emblemY, emblemR, ink);
    canvas.fillCircle(emblemX, emblemY, Math.max(1, emblemR - 3), field);
    canvas.fillCircle(emblemX, emblemY, Math.max(1, Math.round(emblemR * 0.35)), ink);
  } else if (shape === 1) {
    for (let dy = -emblemR; dy <= emblemR; dy++) {
      const half = emblemR - Math.abs(dy);
      canvas.hLine(emblemX - half, emblemY + dy, half * 2 + 1, ink);
    }
  } else {
    canvas.fillRect(emblemX - emblemR * 2, emblemY - Math.round(emblemR * 0.5), emblemR * 4, emblemR, ink);
  }
  // Two thin rules either side of it, the way a painted fascia is framed.
  for (const side of [-1, 1] as const) {
    const from = side < 0 ? x + m(0.2) : emblemX + emblemR * 2 + m(0.2);
    const to = side < 0 ? emblemX - emblemR * 2 - m(0.2) : x + width - m(0.2);
    if (to - from < m(0.3)) continue;
    canvas.hLine(from, emblemY - 2, to - from, ink);
    canvas.hLine(from, emblemY + 2, to - from, ink);
  }
}

// ---------------------------------------------------------------------------
// Muscle Beach
// ---------------------------------------------------------------------------

/** The red Muscle Beach block: two storeys of shops under the famous black letters. */
function forgeMuscleBeachBlock(): Landmark {
  const canvas = sprite(18, 7.4);
  const rng = veniceStream('musclebeach_block');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];

  paintWall(canvas, 0, 0, W, H, 'coral', rng, { body: 0.6, grain: 0.04 });
  // The top band the letters are painted on, a lighter coat of the same red.
  const band = m(1.0);
  canvas.fillRect(0, 0, W, band, 'coral_04');
  canvas.hLine(0, 0, W, 'coral_05');
  cornice(canvas, 0, band, W, m(0.12), 'coral');
  const metrics: SignLetterMetrics = { width: m(0.6), height: m(0.72), stroke: m(0.14), gap: m(0.12) };
  const word = 'MUSCLE BEACH';
  const wordX = Math.round((W - wordWidth(word, metrics)) / 2);
  letter(canvas, word, wordX, Math.round((band - metrics.height) / 2), metrics, PAINT.black, { colourId: 'coral_02', offset: 2 });

  // Upper floor: four windows under orange awnings.
  const upperTop = band + m(0.55);
  for (let i = 0; i < 4; i++) {
    const wx = m(1.3) + i * m(4.15);
    awning(canvas, wx - m(0.15), upperTop - m(0.35), m(1.9), m(0.3), 'cloth_orange_03', 'cloth_orange_02');
    frames.push(window(canvas, wx, upperTop + m(0.25), m(1.6), m(1.25), 'coral', { cols: 2, rows: 1 }, rng));
  }
  // Security cameras at the corners, the Muscle Beach block's least glamorous detail.
  for (const cx of [m(0.4), W - m(0.7)]) {
    canvas.fillRect(cx, band + m(0.3), m(0.3), m(0.14), 'white_01');
    canvas.fillRect(cx + m(0.22), band + m(0.34), m(0.12), m(0.08), 'ink_02');
    canvas.vLine(cx + m(0.1), band + m(0.44), m(0.12), 'metal_03');
  }

  // Ground floor: three shops. Belt course first.
  const groundTop = H - m(3.3);
  cornice(canvas, 0, groundTop - m(0.14), W, m(0.14), 'coral');
  const bays = 3;
  const bayW = Math.floor(W / bays);
  const fields = ['ink_03', 'ink_02', 'coral_01'];
  for (let i = 0; i < bays; i++) {
    const bx = i * bayW + m(0.35);
    const bw = bayW - m(0.7);
    signboard(canvas, rng, bx, groundTop + m(0.12), bw, m(0.55), fields[i] as string, i === 2 ? 'white_02' : 'light_amber_02');
    const openTop = groundTop + m(0.85);
    shadedShopInterior(canvas, rng, bx, openTop, bw, H - openTop);
    if (i === 0) merchRack(canvas, rng, bx + m(0.2), openTop + m(0.25), bw - m(0.4));
    // Piers between the shops.
    canvas.fillRect(i * bayW, groundTop, m(0.35), m(3.3), 'coral_03');
    canvas.vLine(i * bayW, groundTop, m(3.3), 'coral_04');
  }
  canvas.fillRect(W - m(0.35), groundTop, m(0.35), m(3.3), 'coral_02');
  // A downpipe down the left side.
  canvas.fillRect(m(0.1), band, m(0.08), H - band, 'coral_02');

  const glow = litFacade(canvas, rng, frames, 0.55);
  return { base: canvas, glow };
}

/**
 * Muscle Beach itself: the outdoor weight pen behind its blue pipe rail, the pavilion
 * with its name along the fascia, and the blue gateway carrying the great plate.
 */
function forgeMuscleBeachGym(): Landmark {
  const canvas = sprite(48, 6.2);
  const rng = veniceStream('musclebeach_gym');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  const ground = H;

  // The pavilion, on the left: a low building with a rounded end and a blue fascia.
  const pavW = m(13);
  const pavH = m(3.6);
  paintWall(canvas, 0, ground - pavH, pavW, pavH, 'neutral', rng, { body: 0.82, grain: 0.02 });
  canvas.fillRect(0, ground - pavH, pavW, m(0.7), 'neutral_06');
  canvas.fillRect(0, ground - pavH + m(0.7), pavW, m(0.12), 'accent_blue_01');
  canvas.fillRect(0, ground - pavH - m(0.18), pavW + m(0.3), m(0.18), 'white_00');
  letter(canvas, 'MUSCLE BEACH', m(1.2), ground - pavH + m(0.2), { width: m(0.3), height: m(0.34), stroke: m(0.07), gap: m(0.07) }, 'accent_blue_00');
  // Three big openings with machines in the shade inside.
  for (let i = 0; i < 3; i++) {
    const ox = m(0.8) + i * m(4);
    const oy = ground - pavH + m(1.1);
    canvas.fillRect(ox, oy, m(3.2), pavH - m(1.1), 'ink_03');
    canvas.fillRect(ox, oy, m(3.2), m(0.1), 'ink_01');
    for (let k = 0; k < 3; k++) {
      const mx = ox + m(0.3) + k * m(0.95);
      canvas.fillRect(mx, ground - m(1.3), m(0.12), m(1.3), 'metal_02');
      canvas.fillRect(mx - m(0.2), ground - m(1.3), m(0.52), m(0.1), 'metal_03');
      canvas.fillRect(mx - m(0.25), ground - m(0.5), m(0.6), m(0.14), 'accent_blue_01');
    }
    frames.push(window(canvas, ox + m(0.4), oy + m(0.3), m(2.4), m(0.5), 'neutral', { cols: 3, rows: 1 }, rng));
  }

  // The weight pen: wooden frames, benches, racks and plates.
  const penFrom = pavW + m(0.8);
  const penTo = W - m(11);
  for (let x = penFrom; x < penTo; ) {
    const kind = rng.int(0, 3);
    if (kind === 0) {
      // A timber A-frame rig, the old Muscle Beach apparatus.
      const w = m(2.2);
      const h = m(2.7);
      canvas.line(x, ground - 1, x + Math.round(w / 2), ground - h, 'wood_02');
      canvas.line(x + 1, ground - 1, x + Math.round(w / 2) + 1, ground - h, 'wood_03');
      canvas.line(x + w, ground - 1, x + Math.round(w / 2), ground - h, 'wood_01');
      canvas.fillRect(x + m(0.2), ground - Math.round(h * 0.55), w - m(0.4), m(0.08), 'wood_03');
      canvas.fillRect(x - m(0.1), ground - h, w + m(0.2), m(0.1), 'wood_02');
      x += w + m(0.6);
    } else if (kind === 1) {
      // A bench press: pad, uprights, bar and plates.
      canvas.fillRect(x, ground - m(0.55), m(1.4), m(0.16), 'accent_blue_01');
      canvas.hLine(x, ground - m(0.55), m(1.4), 'accent_blue_03');
      canvas.fillRect(x + m(0.1), ground - m(0.4), m(0.08), m(0.4), 'metal_02');
      canvas.fillRect(x + m(1.2), ground - m(0.4), m(0.08), m(0.4), 'metal_02');
      canvas.fillRect(x + m(1.3), ground - m(1.1), m(0.08), m(1.1), 'metal_03');
      canvas.fillRect(x - m(0.4), ground - m(1.05), m(2.4), m(0.05), 'chrome_02');
      for (const px of [x - m(0.35), x + m(1.75)]) canvas.fillRect(px, ground - m(1.3), m(0.12), m(0.5), 'rubber_01');
      if (rng.chance(0.6)) figure(canvas, rng, x + m(0.7), ground - m(0.55), m(0.9), 'lift');
      x += m(2.6);
    } else if (kind === 2) {
      // A squat rack.
      const w = m(1.4);
      for (const px of [x, x + w]) {
        canvas.fillRect(px, ground - m(2.3), m(0.1), m(2.3), 'metal_02');
        canvas.vLine(px, ground - m(2.3), m(2.3), 'metal_04');
      }
      canvas.fillRect(x, ground - m(2.3), w + m(0.1), m(0.08), 'metal_03');
      canvas.fillRect(x - m(0.5), ground - m(1.5), w + m(1.1), m(0.05), 'chrome_02');
      for (const px of [x - m(0.45), x + w + m(0.45)]) canvas.fillRect(px, ground - m(1.75), m(0.14), m(0.55), 'rubber_02');
      if (rng.chance(0.7)) figure(canvas, rng, x + Math.round(w / 2), ground, m(1.75), 'lift');
      x += w + m(1.4);
    } else {
      // Plates stacked against a tree, and a lifter between sets.
      for (let k = 0; k < 4; k++) canvas.fillCircle(x + m(0.2) + k * m(0.08), ground - m(0.28) - k * m(0.02), m(0.26) - k * m(0.04), k % 2 === 0 ? 'rubber_01' : 'rubber_02');
      figure(canvas, rng, x + m(1), ground, m(1.7));
      x += m(1.8);
    }
  }

  // The gateway: two blue piers, a lintel, and the plate standing on it.
  const gateFrom = W - m(9.5);
  const pierW = m(1.4);
  const pierH = m(2.9);
  const span = m(6.2);
  for (const px of [gateFrom, gateFrom + span]) {
    canvas.fillRect(px, ground - pierH, pierW, pierH, 'accent_blue_01');
    canvas.fillRect(px, ground - pierH, m(0.25), pierH, 'accent_blue_02');
    canvas.fillRect(px + pierW - m(0.25), ground - pierH, m(0.25), pierH, 'accent_blue_00');
    canvas.fillRect(px - m(0.1), ground - pierH - m(0.12), pierW + m(0.2), m(0.12), 'accent_blue_03');
  }
  const lintelY = ground - pierH - m(0.8);
  canvas.fillRect(gateFrom - m(0.2), lintelY, span + pierW + m(0.4), m(0.7), 'pale_concrete_04');
  canvas.hLine(gateFrom - m(0.2), lintelY, span + pierW + m(0.4), 'pale_concrete_05');
  canvas.fillRect(gateFrom - m(0.2), lintelY + m(0.62), span + pierW + m(0.4), m(0.08), 'pale_concrete_02');
  const plateX = gateFrom + Math.round((span + pierW) / 2);
  const plateR = m(1.05);
  canvas.fillRect(plateX - m(0.25), lintelY - m(0.35), m(0.5), m(0.35), 'pale_concrete_03');
  canvas.fillCircle(plateX, lintelY - m(0.35) - plateR, plateR, 'accent_blue_00');
  canvas.fillCircle(plateX, lintelY - m(0.35) - plateR, plateR - m(0.14), 'cloth_navy_01');
  canvas.fillCircle(plateX, lintelY - m(0.35) - plateR, m(0.22), 'accent_blue_02');
  canvas.strokeCircle(plateX, lintelY - m(0.35) - plateR, plateR - m(0.5), 'cloth_navy_02');

  // The blue pipe rail across the front, with black mesh between the rails.
  const railH = m(1.15);
  chainLink(canvas, pavW, ground - railH, W - pavW, railH, 'ink_02');
  pipeRail(canvas, pavW, ground, W - pavW, railH, 'accent_blue', m(2.4));
  // The kerb it stands on, with the stencilled steel plates set in it.
  canvas.fillRect(0, ground - m(0.28), W, m(0.28), 'pale_concrete_03');
  canvas.hLine(0, ground - m(0.28), W, 'pale_concrete_05');
  for (let x = pavW + m(0.6); x < W; x += m(3.1)) canvas.fillRect(x, ground - m(0.22), m(0.36), m(0.16), 'metal_02');

  const glow = litFacade(canvas, rng, frames, 0.8);
  return { base: canvas, glow };
}

// ---------------------------------------------------------------------------
// Courts
// ---------------------------------------------------------------------------

/** Two basketball courts end-on behind a chain-link fence, hoops facing the street. */
function forgeCourts(): Landmark {
  const canvas = sprite(36, 4.8);
  const rng = veniceStream('courts');
  const W = canvas.width;
  const H = canvas.height;
  const courtTop = H - m(0.8);

  // The court surface, seen at a shallow angle: two courts, their keys and lines.
  canvas.fillRect(0, courtTop, W, H - courtTop, 'cloth_teal_02');
  for (let y = courtTop; y < H; y++) if ((y - courtTop) % 6 === 0) canvas.hLine(0, y, W, 'cloth_teal_01');
  canvas.hLine(0, courtTop, W, 'white_01');
  for (const cx of [m(9), m(27)]) {
    const keyW = m(4.9);
    canvas.fillRect(cx - Math.round(keyW / 2), courtTop, keyW, m(0.5), 'cloth_red_02');
    canvas.hLine(cx - Math.round(keyW / 2), courtTop + m(0.5), keyW, 'white_01');
    canvas.vLine(cx - Math.round(keyW / 2), courtTop, m(0.5), 'white_01');
    canvas.vLine(cx + Math.round(keyW / 2), courtTop, m(0.5), 'white_01');
    // Three-point arc, flattened by the angle.
    for (let a = 0; a <= Math.PI; a += 0.004) {
      canvas.plot(cx + Math.round(Math.cos(a) * m(6.7)), courtTop + Math.round(Math.sin(a) * m(0.7)), 'white_01');
    }
  }
  canvas.vLine(m(18), courtTop, H - courtTop, 'white_01');

  // Hoops: pole, arm, backboard face-on, rim and net.
  for (const cx of [m(9), m(27)]) {
    const poleX = cx - m(0.1);
    canvas.fillRect(poleX, courtTop - m(3.4), m(0.2), m(3.4), 'metal_02');
    canvas.vLine(poleX, courtTop - m(3.4), m(3.4), 'metal_04');
    const boardW = m(1.8);
    const boardH = m(1.05);
    const boardY = courtTop - m(4.1);
    canvas.fillRect(cx - boardW / 2, boardY, boardW, boardH, 'white_01');
    canvas.hLine(cx - boardW / 2, boardY, boardW, 'white_02');
    canvas.fillRect(cx - boardW / 2, boardY + boardH - 3, boardW, 3, 'neutral_04');
    // The target square.
    const sq = m(0.6);
    const sqY = boardY + boardH - m(0.55);
    canvas.fillRect(cx - sq / 2, sqY, sq, m(0.06), 'ui_accent_00');
    canvas.fillRect(cx - sq / 2, sqY, m(0.06), m(0.45), 'ui_accent_00');
    canvas.fillRect(cx + sq / 2 - m(0.06), sqY, m(0.06), m(0.45), 'ui_accent_00');
    // Rim, as a flattened ellipse, and the chain net under it.
    const rimY = boardY + boardH + m(0.05);
    for (let a = 0; a < Math.PI * 2; a += 0.02) {
      canvas.plot(cx + Math.round(Math.cos(a) * m(0.25)), rimY + Math.round(Math.sin(a) * m(0.05)), 'ui_accent_01');
    }
    for (let k = -3; k <= 3; k++) canvas.line(cx + k * m(0.07), rimY + 2, cx + Math.round(k * m(0.045)), rimY + m(0.4), 'white_01');
  }
  // Players.
  for (let i = 0; i < 7; i++) {
    figure(canvas, rng, rng.int(m(2), W - m(2)), courtTop + rng.int(m(0.1), m(0.7)), rng.int(m(1.6), m(1.85)));
  }
  // Benches at the ends.
  for (const bx of [m(0.6), W - m(2.6)]) {
    canvas.fillRect(bx, courtTop - m(0.45), m(2), m(0.1), 'wood_03');
    canvas.fillRect(bx + m(0.1), courtTop - m(0.35), m(0.08), m(0.35), 'metal_02');
    canvas.fillRect(bx + m(1.8), courtTop - m(0.35), m(0.08), m(0.35), 'metal_02');
  }

  // The fence: mesh first, then its posts and top rail, so the mesh reads as behind them.
  const fenceH = m(3.6);
  chainLink(canvas, 0, courtTop - fenceH + m(0.5), W, fenceH, 'metal_04');
  for (let x = 0; x < W; x += m(3)) {
    canvas.fillRect(x, courtTop - fenceH + m(0.5), m(0.08), fenceH, 'metal_03');
    canvas.vLine(x, courtTop - fenceH + m(0.5), fenceH, 'metal_05');
  }
  canvas.fillRect(0, courtTop - fenceH + m(0.5), W, m(0.06), 'metal_05');
  return { base: canvas };
}

// ---------------------------------------------------------------------------
// Art Walls
// ---------------------------------------------------------------------------

/** Paint a surface's graffiti over a cylinder-shaded body: light left, dark right. */
function cylinderShadeOver(canvas: PixelCanvas, rng: Rng, mask: (x: number, y: number) => boolean, left: (y: number) => number, right: (y: number) => number, top: number, bottom: number): void {
  for (let y = top; y < bottom; y++) {
    const l = left(y);
    const r = right(y);
    for (let x = Math.floor(l); x <= Math.ceil(r); x++) {
      if (!mask(x, y)) continue;
      const across = (x - l) / Math.max(1, r - l);
      if (across > 0.72 && rng.chance((across - 0.72) * 2.4)) canvas.plot(x, y, 'ink_03');
      else if (across < 0.12 && rng.chance(0.35)) canvas.plot(x, y, PAINT.white);
    }
  }
}

/** A painted palm: a real palm, with graffiti up the first three metres of its trunk. */
function paintedPalm(rng: Rng, heightPx: number): PixelCanvas {
  const palm = forgePalmCanvas(rng, {
    widthPx: m(5.6),
    heightPx,
    crownYPx: m(1.1),
    leanPx: rng.int(-m(0.3), m(0.3)),
    frondCount: 13,
    reachPx: m(2.1),
  });
  /*
   * Painted in bands and splashes rather than pieces: a trunk is too narrow for lettering
   * to land on, and what a painted Venice palm actually looks like is layer on layer of
   * colour rings with tags scrawled over them.
   */
  const trunkPainted = heightPx - m(3.2);
  const isTrunk = (x: number, y: number): boolean =>
    y >= trunkPainted && palm.isOpaque(x, y) && palm.isOpaque(x - 1, y) && palm.isOpaque(x + 1, y);
  let y = trunkPainted;
  while (y < heightPx) {
    const band = rng.int(m(0.08), m(0.35));
    const colour = rng.pick([...BRIGHT_PAINTS, PAINT.white, PAINT.black]);
    for (let row = y; row < Math.min(heightPx, y + band); row++) {
      for (let x = 0; x < palm.width; x++) if (isTrunk(x, row)) palm.plot(x, row, colour);
    }
    y += band;
  }
  for (let i = 0; i < 14; i++) {
    const sy = rng.int(trunkPainted, heightPx - 2);
    const colour = rng.pick([PAINT.black, PAINT.white, ...BRIGHT_PAINTS]);
    for (let x = 0; x < palm.width; x++) {
      if (isTrunk(x, sy) && rng.chance(0.6)) palm.plot(x, sy + (x % 3 === 0 ? 1 : 0), colour);
    }
  }
  // The round of the trunk survives the paint: shade its right third.
  for (let row = trunkPainted; row < heightPx; row++) {
    let right = -1;
    for (let x = palm.width - 1; x >= 0; x--) if (isTrunk(x, row)) { right = x; break; }
    for (let k = 0; k < m(0.1) && right - k >= 0; k++) if (isTrunk(right - k, row) && (k + row) % 2 === 0) palm.plot(right - k, row, 'ink_03');
  }
  return palm;
}

/**
 * The Venice Art Walls: free-standing concrete walls and cones in the sand, painted over
 * and over, with painted bins, painted palm trunks and the solar lamps above them.
 */
function forgeArtWalls(variant: 1 | 2): Landmark {
  const canvas = sprite(44, 12);
  const glow = new PixelCanvas(canvas.width, canvas.height);
  const rng = veniceStream(`artwalls_${variant}`);
  const W = canvas.width;
  const H = canvas.height;
  const ground = H - m(0.3);

  // Palms at the back.
  const palmXs = variant === 1 ? [m(3.5), m(38)] : [m(10), m(24), m(41)];
  for (const [i, px] of palmXs.entries()) {
    const palm = paintedPalm(createRng(`carstasy.venice.artwalls.${variant}.palm.${i}`), m(rng.range(10.5, 11.8)));
    stamp(canvas, palm, px - Math.floor(palm.width / 2), ground - palm.height + m(0.1));
  }

  // Solar lamps: painted posts with a tilted panel and a lamp head, pigeons on top.
  const lampXs = variant === 1 ? [m(12.5), m(27)] : [m(4.5), m(33)];
  for (const lx of lampXs) {
    const postH = m(5);
    const top = ground - postH;
    canvas.fillRect(lx, top, m(0.16), postH, 'neutral_05');
    graffitiSurface(canvas, { x: lx, y: top + m(1.5), width: m(0.16), height: postH - m(1.5) }, rng, (x) => x >= lx && x < lx + m(0.16));
    canvas.line(lx - m(0.6), top - m(0.1), lx + m(0.7), top - m(0.5), 'metal_02');
    for (let k = 0; k < m(0.14); k++) canvas.line(lx - m(0.6), top - m(0.1) + k, lx + m(0.7), top - m(0.5) + k, k < 3 ? 'glass_03' : 'glass_01');
    canvas.fillRect(lx - m(0.25), top + m(0.3), m(0.66), m(0.2), 'metal_02');
    canvas.fillRect(lx - m(0.2), top + m(0.5), m(0.56), m(0.06), 'light_head_01');
    glow.fillRect(lx - m(0.2), top + m(0.5), m(0.56), m(0.06), 'neon_07');
    for (let g = 0; g < m(0.46); g += m(0.14)) glow.fillRect(lx - m(0.15) + g, top + m(0.56), m(0.1), m(0.04), 'glass_lit_01');
    for (let p = 0; p < 4; p++) {
      const bx = lx - m(0.5) + p * m(0.3);
      const by = top - m(0.18) - Math.round(((bx - (lx - m(0.6))) / m(1.3)) * m(0.4));
      canvas.fillRect(bx, by - m(0.08), m(0.12), m(0.08), 'neutral_04');
      canvas.plot(bx + m(0.1), by - m(0.1), 'neutral_03');
    }
  }

  // The walls.
  const walls = variant === 1
    ? [[m(0.4), m(8)], [m(9), m(16.5)], [m(19), m(25)], [m(28), m(35.5)], [m(36.4), m(43.4)]]
    : [[m(0.8), m(7.5)], [m(8.4), m(14)], [m(15.2), m(22.6)], [m(25.5), m(31)], [m(34.5), m(43)]];
  const wallH = m(2.3);
  for (const [from, to] of walls) {
    const fx = from as number;
    const tx = to as number;
    const top = ground - wallH;
    canvas.fillRect(fx, top, tx - fx, wallH, 'pale_concrete_03');
    graffitiSurface(canvas, { x: fx, y: top + 2, width: tx - fx, height: wallH - 4 }, rng, (x, y) => x >= fx && x < tx && y >= top + 2 && y < ground - 2);
    // The cap, the return at the right end, and a scuffed foot.
    canvas.fillRect(fx, top, tx - fx, m(0.08), 'pale_concrete_05');
    canvas.fillRect(tx, top + m(0.05), m(0.28), wallH - m(0.05), 'pale_concrete_01');
    graffitiSurface(canvas, { x: tx, y: top + m(0.3), width: m(0.28), height: wallH - m(0.6) }, rng, (x, y) => x >= tx && x < tx + m(0.28) && y > top + m(0.3) && y < ground - m(0.3));
    for (let y = top + m(0.05); y < ground; y++) if (rng.chance(0.5)) canvas.plot(tx + m(0.27), y, 'ink_03');
    canvas.fillRect(fx, ground - m(0.12), tx - fx + m(0.28), m(0.12), 'beach_sand_02');
  }

  // Cones, standing forward of the walls.
  const cones = variant === 1 ? [m(17.8), m(33)] : [m(23.8), m(33.2)];
  for (const cx of cones) {
    const baseHalf = m(1.3);
    const topHalf = m(0.42);
    const coneH = m(4.4);
    const top = ground - coneH;
    const left = (y: number): number => cx - (topHalf + (baseHalf - topHalf) * ((y - top) / coneH));
    const right = (y: number): number => cx + (topHalf + (baseHalf - topHalf) * ((y - top) / coneH));
    const inCone = (x: number, y: number): boolean => y >= top && y < ground && x >= left(y) && x <= right(y);
    for (let y = top; y < ground; y++) canvas.hLine(Math.round(left(y)), y, Math.round(right(y) - left(y)) + 1, 'pale_concrete_04');
    graffitiSurface(canvas, { x: cx - baseHalf, y: top, width: baseHalf * 2 + 1, height: coneH }, rng, inCone);
    cylinderShadeOver(canvas, rng, inCone, left, right, top, ground);
    // The lip at the top, and a pigeon on it.
    canvas.fillRect(cx - topHalf, top - m(0.06), topHalf * 2 + 1, m(0.08), 'pale_concrete_05');
    canvas.fillRect(cx - m(0.05), top - m(0.2), m(0.16), m(0.14), 'neutral_03');
  }

  // Painted bins, in front of everything.
  const bins = variant === 1 ? [m(5.5), m(14.2), m(22), m(30.4), m(41)] : [m(2.5), m(12.6), m(20), m(28.3), m(38.5)];
  for (const bx of bins) drawBarrel(canvas, rng, bx, ground);

  // Sand under all of it.
  for (let y = ground; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (canvas.isOpaque(x, y) && y > ground + 1) continue;
      canvas.plot(x, y, rng.chance(0.1) ? 'beach_sand_05' : 'beach_sand_03');
    }
  }
  // A few people.
  for (let i = 0; i < 5; i++) figure(canvas, rng, rng.int(m(1), W - m(1)), ground + rng.int(0, m(0.2)), rng.int(m(1.6), m(1.8)));
  return { base: canvas, glow };
}

/** A painted trash barrel. */
function drawBarrel(canvas: PixelCanvas, rng: Rng, centreX: number, ground: number): void {
  const w = m(0.62);
  const h = m(0.9);
  const x = centreX - Math.floor(w / 2);
  const top = ground - h;
  canvas.fillRect(x, top, w, h, 'metal_03');
  graffitiSurface(canvas, { x, y: top, width: w, height: h }, rng, (px, py) => px >= x && px < x + w && py >= top && py < ground);
  for (let y = top; y < ground; y++) {
    canvas.plot(x, y, 'ink_02');
    canvas.plot(x + w - 1, y, 'ink_02');
    if (rng.chance(0.5)) canvas.plot(x + w - 2, y, 'ink_03');
  }
  canvas.fillRect(x - 1, top, w + 2, m(0.06), 'metal_05');
  canvas.fillRect(x - 1, top + Math.round(h * 0.5), w + 2, 2, 'metal_02');
  canvas.fillRect(x + 2, top + 2, w - 4, m(0.05), 'ink_01');
}

// ---------------------------------------------------------------------------
// Skatepark
// ---------------------------------------------------------------------------

/**
 * The skatepark: a pan of pale concrete in the sand with three bowls sunk in it and a
 * snake-run wall along its back, seen from the boardwalk at the same shallow angle as
 * the street. Skaters on the deck and the coping, palms at both ends, lamps.
 */
function forgeSkatepark(): Landmark {
  const canvas = sprite(60, 11.5);
  const glow = new PixelCanvas(canvas.width, canvas.height);
  const rng = veniceStream('skatepark');
  const W = canvas.width;
  const H = canvas.height;
  const ground = H;
  const deckDepth = m(2.5);
  const deckTop = ground - deckDepth;

  // Palms behind, in clusters at the ends and in two planters.
  const palms = [m(1.6), m(3.2), m(4.6), m(22.5), m(38), m(55.4), m(57), m(58.6)];
  for (const [i, px] of palms.entries()) {
    const palmRng = createRng(`carstasy.venice.skatepark.palm.${i}`);
    const palm = forgePalmCanvas(palmRng, {
      widthPx: m(5.4),
      heightPx: m(palmRng.range(9.6, 11.3)),
      crownYPx: m(1.1),
      leanPx: palmRng.int(-m(0.35), m(0.35)),
      frondCount: 13,
      reachPx: m(2),
    });
    stamp(canvas, palm, px - Math.floor(palm.width / 2), deckTop - palm.height + m(0.5));
  }
  // Lamps.
  for (const lx of [m(12), m(33), m(49)]) {
    canvas.fillRect(lx, deckTop - m(6.4), m(0.14), m(6.4), 'metal_03');
    canvas.vLine(lx, deckTop - m(6.4), m(6.4), 'metal_05');
    canvas.fillRect(lx - m(0.5), deckTop - m(6.5), m(1.1), m(0.18), 'metal_02');
    canvas.fillRect(lx - m(0.45), deckTop - m(6.32), m(1), m(0.05), 'light_head_01');
    glow.fillRect(lx - m(0.45), deckTop - m(6.32), m(1), m(0.06), 'neon_07');
    glow.fillRect(lx - m(0.35), deckTop - m(6.26), m(0.8), m(0.05), 'glass_lit_01');
  }

  // The snake-run wall: a low undulating concrete wall along the back of the deck.
  for (let x = 0; x < W; x++) {
    const hump = Math.round(m(0.45) + m(0.35) * Math.max(0, Math.sin(x / m(2.1)) * Math.sin(x / m(5.3) + 1)));
    for (let y = deckTop - hump; y < deckTop + m(0.12); y++) {
      canvas.plot(x, y, y < deckTop - hump + 3 ? 'pale_concrete_05' : y < deckTop ? 'pale_concrete_03' : 'pale_concrete_02');
    }
  }
  // The deck.
  for (let y = deckTop + m(0.12); y < ground; y++) {
    for (let x = 0; x < W; x++) canvas.plot(x, y, rng.chance(0.04) ? 'pale_concrete_03' : rng.chance(0.03) ? 'pale_concrete_05' : 'pale_concrete_04');
  }
  // Expansion joints.
  for (let x = m(4); x < W; x += m(4)) canvas.line(x, deckTop + m(0.12), x - m(0.6), ground - 1, 'pale_concrete_02');

  // Bowls: flattened kidney shapes, far wall lit, near wall in shade, coping around.
  const bowls = [
    { cx: m(15), rx: m(5.2), ry: m(0.62) },
    { cx: m(28), rx: m(4.2), ry: m(0.55) },
    { cx: m(43), rx: m(6), ry: m(0.66) },
  ];
  const bowlY = deckTop + m(1.25);
  for (const bowl of bowls) {
    const lobe = rng.range(0.25, 0.45);
    const inBowl = (x: number, y: number): number => {
      // Two overlapping ellipses make a kidney.
      const a = ((x - (bowl.cx - bowl.rx * lobe)) / (bowl.rx * 0.66)) ** 2 + ((y - bowlY) / bowl.ry) ** 2;
      const b = ((x - (bowl.cx + bowl.rx * lobe)) / (bowl.rx * 0.62)) ** 2 + ((y - bowlY - 2) / (bowl.ry * 0.9)) ** 2;
      return Math.min(a, b);
    };
    for (let y = bowlY - bowl.ry - 4; y < bowlY + bowl.ry + 6; y++) {
      for (let x = bowl.cx - bowl.rx - 4; x < bowl.cx + bowl.rx + 4; x++) {
        const d = inBowl(x, y);
        if (d > 1.12) continue;
        if (d > 1) {
          // The coping: steel along the far lip, a pale lip along the near one.
          canvas.plot(x, y, y < bowlY ? (d > 1.06 ? 'metal_05' : 'ink_03') : 'pale_concrete_05');
          continue;
        }
        /*
         * Looking down into a hole from its near side. The far wall's inner face is what
         * you see, with a band of shadow under the far coping; then the floor, darker;
         * then the near wall's lip, turned away from you and caught only at its edge.
         */
        const v = (y - (bowlY - bowl.ry)) / (bowl.ry * 2);
        const colour =
          v < 0.16 ? 'pale_concrete_00' : v < 0.28 ? 'pale_concrete_01' : v < 0.56 ? 'pale_concrete_03' : v < 0.84 ? 'pale_concrete_02' : 'pale_concrete_04';
        canvas.plot(x, y, colour);
      }
    }
  }
  // A flat bank and a ledge on the left.
  canvas.fillRect(m(3), deckTop + m(0.9), m(4), m(0.3), 'pale_concrete_05');
  canvas.fillRect(m(3), deckTop + m(1.2), m(4), m(0.12), 'pale_concrete_02');
  canvas.fillRect(m(8.5), deckTop + m(1.6), m(2.6), m(0.16), 'metal_04');
  // Skaters.
  const skaters = [m(6), m(11), m(20.5), m(24.5), m(36), m(47.5), m(52)];
  for (const sx of skaters) figure(canvas, rng, sx, deckTop + rng.int(m(0.5), m(2.2)), rng.int(m(1.55), m(1.8)), 'skate');
  // People sitting on the wall.
  for (const px of [m(9.5), m(31), m(54)]) figure(canvas, rng, px, deckTop - m(0.1), m(1.2));

  // The front rail.
  pipeRail(canvas, 0, ground, W, m(0.9), 'metal', m(2.5));
  return { base: canvas, glow };
}

// ---------------------------------------------------------------------------
// Windward
// ---------------------------------------------------------------------------

/**
 * A cream Venice colonnade block: a ground-floor arcade of round arches, an upper floor
 * of paired windows and oval medallions, a cornice and a crested parapet. The Windward
 * arcades are what is left of Abbot Kinney's Venice of America, and the thing every
 * photograph of the corner is framed by.
 */
function forgeColonnade(variant: 1 | 2): Landmark {
  const widthM = variant === 1 ? 22 : 20;
  const canvas = sprite(widthM, 7.4);
  const rng = veniceStream(`colonnade_${variant}`);
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  const groundStorey = m(4.4);
  const beltY = H - groundStorey;

  paintWall(canvas, 0, 0, W, H, 'cream', rng, { body: 0.66, grain: 0.035 });
  // Parapet and crest.
  parapet(canvas, 0, m(0.35), W, 'cream', rng);
  const crestW = m(5);
  const crestX = Math.round((W - crestW) / 2);
  canvas.fillRect(crestX, 0, crestW, m(0.5), 'cream_04');
  canvas.fillRect(crestX, 0, crestW, m(0.06), 'cream_05');
  signboard(canvas, rng, crestX + m(0.5), m(0.1), crestW - m(1), m(0.3), 'cream_03', 'cream_01');
  cornice(canvas, 0, m(0.9), W, m(0.2), 'cream');

  // Upper floor: pairs of tall windows with an oval medallion between each pair.
  const pairs = variant === 1 ? 4 : 3;
  const pitch = W / pairs;
  for (let i = 0; i < pairs; i++) {
    const cx = Math.round(pitch * (i + 0.5));
    for (const side of [-1, 1] as const) {
      const wx = cx + side * m(0.95) - (side < 0 ? m(0.9) : 0);
      frames.push(window(canvas, wx, m(1.45), m(0.9), m(1.35), 'cream', { cols: 1, rows: 2 }, rng));
    }
    // The oval.
    for (let y = -m(0.28); y <= m(0.28); y++) {
      for (let x = -m(0.2); x <= m(0.2); x++) {
        const d = (x / m(0.2)) ** 2 + (y / m(0.28)) ** 2;
        if (d > 1) continue;
        canvas.plot(cx + x, m(2.1) + y, d > 0.7 ? 'cream_02' : y < 0 ? 'glass_03' : 'glass_02');
      }
    }
  }
  cornice(canvas, 0, beltY - m(0.2), W, m(0.2), 'cream');

  // The arcade. Five bays either way: at four across 20 m the arches' crowns rose into
  // the windows over them.
  const bays = 5;
  const bayW = W / bays;
  const pier = m(0.62);
  for (let i = 0; i < bays; i++) {
    const ax = Math.round(i * bayW + pier / 2);
    const aw = Math.round(bayW - pier);
    roundArch(canvas, ax, H, aw, H - m(2.5), 'cream', (target, x, y, w, h) => shadedShopInterior(target, rng, x, y, w, h));
    // Pier capital.
    canvas.fillRect(Math.round(i * bayW) - m(0.12), H - m(2.55), pier + m(0.24), m(0.12), 'cream_04');
  }
  canvas.fillRect(W - m(0.3), H - m(2.55), m(0.3), m(0.12), 'cream_04');

  // A vertical TATTOO blade sign on the second variant's corner.
  let tattoo: { x: number; y: number; w: number; h: number } | null = null;
  if (variant === 2) {
    const bw = m(0.55);
    const bh = m(2.6);
    const bx = W - m(1.6);
    const by = beltY - m(1.9);
    canvas.fillRect(bx - m(0.2), by + m(0.2), m(0.2), m(0.08), 'metal_02');
    canvas.fillRect(bx, by, bw, bh, 'ink_02');
    canvas.fillRect(bx, by, bw, m(0.05), 'metal_04');
    canvas.fillRect(bx, by + bh - m(0.05), bw, m(0.05), 'metal_04');
    const metrics: SignLetterMetrics = { width: m(0.34), height: m(0.32), stroke: m(0.07), gap: 0 };
    let ly = by + m(0.12);
    for (const glyph of 'TATTOO') {
      letter(canvas, glyph, bx + Math.round((bw - metrics.width) / 2), ly, metrics, 'white_01');
      ly += metrics.height + m(0.08);
    }
    tattoo = { x: bx, y: by, w: bw, h: bh };
  }

  const glow = litFacade(canvas, rng, frames, 0.5, (lit) => {
    if (tattoo === null) return;
    neonOver(lit, canvas, { x: tattoo.x, y: tattoo.y, width: tattoo.w, height: tattoo.h }, (hex) => hex === '#e8edf3', 'neon_00');
  });
  return { base: canvas, glow };
}

/**
 * The hostel on the north corner of Windward: painted red over brick, a ground-floor
 * arcade of white columns under yellow arches with palms painted on the wall behind, arched
 * upper windows, and its name on the roof.
 */
function forgeHostel(): Landmark {
  const canvas = sprite(22, 7.9);
  const rng = veniceStream('hostel');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  const roofY = m(0.9);

  paintWall(canvas, 0, roofY, W, H - roofY, 'coral', rng, { body: 0.52, grain: 0.03 });
  // Brick coursing showing through the paint.
  for (let y = roofY + m(0.2); y < H - m(4.4); y += m(0.14)) {
    for (let x = 0; x < W; x++) if (rng.chance(0.18)) canvas.plot(x, y, 'coral_02');
  }
  parapet(canvas, 0, roofY, W, 'coral', rng, { plant: true });

  // HOSTEL on a frame on the roof, over the corner.
  const metrics: SignLetterMetrics = { width: m(0.46), height: m(0.62), stroke: m(0.11), gap: m(0.1) };
  const word = 'HOSTEL';
  const signW = wordWidth(word, metrics) + m(0.4);
  const signX = W - signW - m(0.6);
  canvas.fillRect(signX, 0, signW, m(0.82), 'ink_02');
  canvas.hLine(signX, 0, signW, 'metal_04');
  for (const leg of [signX + m(0.3), signX + signW - m(0.4)]) canvas.fillRect(leg, m(0.82), m(0.08), roofY - m(0.82), 'metal_02');
  letter(canvas, word, signX + m(0.2), m(0.1), metrics, 'white_01');

  // Upper floor: round-headed windows in white frames.
  const upperTop = roofY + m(0.6);
  const count = 6;
  const pitch = W / count;
  for (let i = 0; i < count; i++) {
    const wx = Math.round(pitch * i + (pitch - m(1.1)) / 2);
    const archR = Math.round(m(1.1) / 2);
    canvas.fillCircle(wx + archR, upperTop + archR, archR + m(0.08), 'white_01');
    canvas.fillRect(wx - m(0.08), upperTop + archR, m(1.1) + m(0.16), m(1.4), 'white_01');
    for (let y = -archR; y <= 0; y++) {
      for (let x = -archR; x <= archR; x++) {
        if (x * x + y * y > archR * archR - archR) continue;
        canvas.plot(wx + archR + x, upperTop + archR + y, 'glass_03');
      }
    }
    frames.push(window(canvas, wx, upperTop + archR, m(1.1), m(1.3), 'coral', { cols: 2, rows: 2 }, rng));
  }

  // Ground floor: the arcade. The wall behind is painted with palms under a sunset.
  const arcadeTop = H - m(4.4);
  cornice(canvas, 0, arcadeTop - m(0.18), W, m(0.18), 'cream');
  const bays = 6;
  const bayW = W / bays;
  const colW = m(0.46);
  for (let i = 0; i < bays; i++) {
    const ax = Math.round(i * bayW + colW);
    const aw = Math.round(bayW - colW);
    roundArch(canvas, ax, H, aw, H - m(2.6), 'pastel', (target, x, y, w, h) => {
      muralSunsetPalms(target, { x, y, width: w, height: h }, rng);
      // A shop door deep in the arcade.
      if (i % 2 === 0) {
        target.fillRect(x + Math.round(w * 0.3), y + Math.round(h * 0.45), Math.round(w * 0.4), h - Math.round(h * 0.45), 'glass_01');
        target.fillRect(x + Math.round(w * 0.3), y + Math.round(h * 0.45), Math.round(w * 0.4), m(0.06), 'metal_02');
      }
    });
    // Yellow archivolt, then the column in front.
    const arcCentre = ax + aw / 2;
    for (let a = Math.PI; a <= Math.PI * 2; a += 0.005) {
      for (let t = 0; t < m(0.14); t++) {
        canvas.plot(Math.round(arcCentre + Math.cos(a) * (aw / 2 + t)), Math.round(H - m(2.6) + Math.sin(a) * (aw / 2 + t)), t < 3 ? 'pastel_03' : 'cream_04');
      }
    }
  }
  for (let i = 0; i <= bays; i++) {
    const cx = Math.round(i * bayW) + (i === bays ? -colW : 0);
    for (let k = 0; k < colW; k++) {
      const across = k / (colW - 1);
      canvas.vLine(cx + k, H - m(2.7), m(2.7), across < 0.2 ? 'white_00' : across < 0.55 ? 'white_02' : across < 0.8 ? 'white_01' : 'neutral_05');
    }
    // Capital: a flared block with a scroll either side.
    canvas.fillRect(cx - m(0.1), H - m(2.85), colW + m(0.2), m(0.18), 'white_02');
    canvas.fillCircle(cx - m(0.06), H - m(2.76), m(0.06), 'white_00');
    canvas.fillCircle(cx + colW + m(0.06), H - m(2.76), m(0.06), 'white_00');
    canvas.fillRect(cx - m(0.06), H - m(0.18), colW + m(0.12), m(0.18), 'white_01');
  }

  const glow = litFacade(canvas, rng, frames, 0.6, (lit) => {
    neonOver(lit, canvas, { x: signX, y: 0, width: signW, height: m(0.82) }, (hex) => hex === '#e8edf3', 'neon_00');
  });
  return { base: canvas, glow };
}

/**
 * The VENICE sign: six channel letters hung from a wire across Windward Avenue, seen
 * face-on down the street from Pacific. Each letter is a white sheet-metal face with a
 * row of bulbs in it by day; after dark each lights in its own colour, the way the real
 * one does, red through violet.
 */
function forgeVeniceSign(): Landmark {
  const canvas = sprite(20, 7.4);
  const glow = new PixelCanvas(canvas.width, canvas.height);
  const W = canvas.width;
  const cableY = (x: number): number => m(0.5) + Math.round(m(0.4) * Math.sin((x / (W - 1)) * Math.PI));

  // The wire, doubled so it survives a dark sky, and its anchor brackets.
  for (let x = 0; x < W; x++) {
    canvas.plot(x, cableY(x), 'ink_02');
    canvas.plot(x, cableY(x) + 1, 'metal_01');
  }
  for (const ax of [0, W - m(0.3)]) canvas.fillRect(ax, cableY(ax) - m(0.12), m(0.3), m(0.3), 'metal_02');

  const metrics: SignLetterMetrics = { width: m(0.82), height: m(1.2), stroke: m(0.19), gap: m(1.25) };
  const word = 'VENICE';
  const colours = ['neon_00', 'neon_01', 'neon_02', 'neon_03', 'neon_04', 'neon_06'];
  const total = wordWidth(word, metrics);
  let cursor = Math.round((W - total) / 2);
  [...word].forEach((glyph, index) => {
    const face = new PixelCanvas(m(1.4), m(1.5));
    const cellWidth = glyph === 'I' ? Math.max(metrics.stroke, Math.round(metrics.stroke * 1.6)) : metrics.width;
    const top = cableY(cursor + Math.round(cellWidth / 2)) + m(0.45);
    // Hangers from the wire.
    for (const hx of [cursor + m(0.08), cursor + cellWidth - m(0.1)]) canvas.vLine(hx, cableY(hx) + 1, top - cableY(hx) - 1, 'metal_02');
    letter(face, glyph, 2, 2, metrics, 'white_01');
    // The letter's return — the depth of the channel — as a darker offset behind the face.
    for (let y = 0; y < face.height; y++) {
      for (let x = 0; x < face.width; x++) {
        if (!face.isOpaque(x, y)) continue;
        canvas.plot(cursor + x - 2 + 3, top + y - 2 + 3, 'neutral_03');
      }
    }
    for (let y = 0; y < face.height; y++) {
      for (let x = 0; x < face.width; x++) {
        if (!face.isOpaque(x, y)) continue;
        const px = cursor + x - 2;
        const py = top + y - 2;
        const bulb = (x % 7 === 3 && y % 7 === 3) || (x % 7 === 3 && y % 7 === 4);
        canvas.plot(px, py, bulb ? 'light_head_01' : y < 5 ? 'white_02' : 'white_01');
        // Lit: the face in its colour, the bulbs white-hot.
        glow.plot(px, py, bulb ? 'neon_07' : (colours[index] as string));
      }
    }
    // A halo two pixels deep around the lit letter, dithered.
    const haloRng = createRng(`carstasy.venice.sign.halo.${index}`);
    for (let y = -3; y < face.height + 3; y++) {
      for (let x = -3; x < face.width + 3; x++) {
        const px = cursor + x - 2;
        const py = top + y - 2;
        if (glow.isOpaque(px, py)) continue;
        let near = false;
        for (let dy = -2; dy <= 2 && !near; dy++) {
          for (let dx = -2; dx <= 2 && !near; dx++) near = face.isOpaque(x + dx, y + dy);
        }
        if (near && haloRng.chance(0.45)) glow.plot(px, py, colours[index] as string);
      }
    }
    // Outline the face on the day canvas.
    for (let y = -1; y <= face.height; y++) {
      for (let x = -1; x <= face.width; x++) {
        if (face.isOpaque(x, y)) continue;
        const touches = face.isOpaque(x - 1, y) || face.isOpaque(x + 1, y) || face.isOpaque(x, y - 1) || face.isOpaque(x, y + 1);
        if (touches) canvas.plot(cursor + x - 2, top + y - 2, 'ink_01');
      }
    }
    cursor += cellWidth + metrics.gap;
  });
  return { base: canvas, glow };
}

// ---------------------------------------------------------------------------
// Boardwalk frontages
// ---------------------------------------------------------------------------

/** Three shops in a row at ground level, each with an awning, a signboard and stock. */
function shopRow(canvas: PixelCanvas, rng: Rng, frames: WindowFrame[], fromX: number, width: number, top: number, units: number): void {
  const H = canvas.height;
  const unitW = width / units;
  for (let i = 0; i < units; i++) {
    const ux = Math.round(fromX + unitW * i);
    const uw = Math.round(unitW);
    signboard(canvas, rng, ux + m(0.2), top, uw - m(0.4), m(0.5), rng.pick(['ink_02', 'ink_03', 'cloth_navy_01', 'coral_01']), rng.pick(['light_amber_02', 'white_02', 'pastel_03', 'pastel_00']));
    awning(canvas, ux + m(0.1), top + m(0.62), uw - m(0.2), m(0.34), rng.pick(BRIGHT_PAINTS), 'white_02');
    const openTop = top + m(1.2);
    shadedShopInterior(canvas, rng, ux + m(0.3), openTop, uw - m(0.6), H - openTop);
    if (rng.chance(0.6)) merchRack(canvas, rng, ux + m(0.45), openTop + m(0.2), uw - m(0.9));
    // A rack of sunglasses or hats on the walk in front, half the time.
    if (rng.chance(0.5)) {
      const rx = ux + rng.int(m(0.4), Math.max(m(0.5), uw - m(1.2)));
      canvas.fillRect(rx, H - m(1.6), m(0.06), m(1.6), 'metal_02');
      for (let k = 0; k < 6; k++) {
        canvas.fillRect(rx - m(0.2), H - m(1.5) + k * m(0.22), m(0.46), m(0.07), rng.pick(['ink_02', PAINT.red, PAINT.cyan, PAINT.yellow]));
      }
    }
  }
}

/** A seascape mural block: two storeys painted sky-blue, shops along the ground. */
function forgeMuralSeascape(): Landmark {
  const canvas = sprite(18, 7);
  const rng = veniceStream('mural_seascape');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  const shopTop = H - m(3.2);
  paintWall(canvas, 0, 0, W, H, 'neutral', rng, { body: 0.8, grain: 0.01 });
  muralSeascape(canvas, { x: 0, y: m(0.3), width: W, height: shopTop - m(0.5) }, rng);
  parapet(canvas, 0, 0, W, 'neutral', rng, { plant: true });
  for (let i = 0; i < 4; i++) {
    frames.push(window(canvas, m(1.3) + i * m(4.3), m(1.2), m(1.3), m(1.3), 'neutral', { cols: 2, rows: 1 }, rng));
  }
  cornice(canvas, 0, shopTop - m(0.2), W, m(0.16), 'neutral');
  shopRow(canvas, rng, frames, 0, W, shopTop, 3);
  const glow = litFacade(canvas, rng, frames, 0.6, (lit) => {
    // A neon OPEN-style squiggle in one shop window.
    for (let x = m(7.3); x < m(8.4); x++) lit.plot(x, H - m(1.8) + Math.round(Math.sin(x * 0.4) * 3), 'neon_06');
  });
  return { base: canvas, glow };
}

/** An orange block with a sunset-and-palms mural and a roller door. */
function forgeMuralSunset(): Landmark {
  const canvas = sprite(16, 6.6);
  const rng = veniceStream('mural_sunset');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  paintWall(canvas, 0, 0, W, H, 'coral', rng, { body: 0.85, grain: 0.02 });
  muralSunsetPalms(canvas, { x: m(0.3), y: m(0.6), width: W - m(0.6), height: H - m(3.6) }, rng);
  parapet(canvas, 0, m(0.1), W, 'coral', rng);
  // A roller door and a café window.
  const doorX = m(1);
  canvas.fillRect(doorX, H - m(2.8), m(4.2), m(2.8), 'metal_03');
  for (let y = H - m(2.8); y < H; y += m(0.1)) canvas.hLine(doorX, y, m(4.2), 'metal_02');
  canvas.fillRect(doorX, H - m(2.8), m(4.2), m(0.12), 'metal_05');
  graffitiSurface(canvas, { x: doorX, y: H - m(2.2), width: m(4.2), height: m(1.6) }, rng, (x, y) => x >= doorX && x < doorX + m(4.2) && y < H - m(0.4));
  awning(canvas, m(6.4), H - m(3.3), m(8.6), m(0.34), 'cloth_teal_03', 'white_02');
  frames.push(window(canvas, m(6.8), H - m(2.6), m(3.4), m(1.8), 'coral', { cols: 3, rows: 1 }, rng));
  frames.push(window(canvas, m(10.8), H - m(2.6), m(3.6), m(1.8), 'coral', { cols: 3, rows: 1 }, rng));
  const glow = litFacade(canvas, rng, frames, 0.7);
  return { base: canvas, glow };
}

/** A cream arcade with a grisaille history mural along its upper storey. */
function forgeMuralGrisaille(): Landmark {
  const canvas = sprite(20, 7.2);
  const rng = veniceStream('mural_grisaille');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  paintWall(canvas, 0, 0, W, H, 'cream', rng, { body: 0.6, grain: 0.03 });
  parapet(canvas, 0, m(0.2), W, 'cream', rng, { plant: true });
  muralGrisaille(canvas, { x: m(0.4), y: m(0.7), width: W - m(0.8), height: m(2.4) }, rng);
  cornice(canvas, 0, H - m(4) - m(0.2), W, m(0.2), 'cream');
  const bays = 4;
  const bayW = W / bays;
  for (let i = 0; i < bays; i++) {
    const ax = Math.round(i * bayW + m(0.35));
    const aw = Math.round(bayW - m(0.7));
    roundArch(canvas, ax, H, aw, H - m(2.3), 'cream', (target, x, y, w, h) => shadedShopInterior(target, rng, x, y, w, h));
  }
  const glow = litFacade(canvas, rng, frames, 0.5);
  return { base: canvas, glow };
}

/** A row of three small pastel shops: surf, souvenirs, snacks. */
function forgePastelShops(variant: 1 | 2): Landmark {
  const canvas = sprite(18, 6.4);
  const rng = veniceStream(`pastel_shops_${variant}`);
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  const ramps = variant === 1 ? ['cloth_sky', 'cloth_pink', 'cloth_teal'] : ['cloth_mustard', 'cloth_lilac', 'paint_green'];
  const unitW = W / 3;
  for (let i = 0; i < 3; i++) {
    const ux = Math.round(unitW * i);
    const uw = Math.round(unitW);
    const unitTop = m(rng.range(0.2, 0.9));
    const ramp = ramps[i] as string;
    paintWall(canvas, ux, unitTop, uw, H - unitTop, ramp, rng, { body: 0.7, grain: 0.03 });
    parapet(canvas, ux, unitTop, uw, ramp, rng);
    frames.push(window(canvas, ux + m(0.9), unitTop + m(0.8), m(1.5), m(1.2), ramp, undefined, rng));
    frames.push(window(canvas, ux + uw - m(2.4), unitTop + m(0.8), m(1.5), m(1.2), ramp, undefined, rng));
    // A pier between units.
    canvas.fillRect(ux, unitTop, m(0.14), H - unitTop, tone(ramp, 0.3));
  }
  shopRow(canvas, rng, frames, 0, W, H - m(3.3), 3);
  // A surfboard sign on the first shop's front.
  const boardX = m(2.2);
  const boardY = m(1.2);
  for (let y = 0; y < m(0.5); y++) {
    for (let x = 0; x < m(2.2); x++) {
      const nx = (x - m(1.1)) / m(1.1);
      const ny = (y - m(0.25)) / m(0.25);
      if (nx * nx + ny * ny > 1) continue;
      canvas.plot(boardX + x, boardY + y, Math.abs(ny) < 0.12 ? PAINT.red : y < m(0.12) ? 'white_02' : PAINT.yellow);
    }
  }
  const glow = litFacade(canvas, rng, frames, 0.6);
  return { base: canvas, glow };
}

/** The enterable vendor stall: three pop-up canopies over tables of goods. */
function forgeVendorStall(): Landmark {
  const canvas = sprite(10, 4.4);
  const glow = new PixelCanvas(canvas.width, canvas.height);
  const rng = veniceStream('vendor_stall');
  const W = canvas.width;
  const H = canvas.height;
  const canopies = [['white_02', 'cloth_royal_02'], ['cloth_red_03', 'white_02'], ['pastel_00', 'cloth_teal_02']];
  const canopyW = Math.round(W / 3);
  for (let i = 0; i < 3; i++) {
    const cx = i * canopyW;
    const [a, b] = canopies[i] as [string, string];
    const roofY = H - m(3.1);
    // Legs, then the peaked roof and valance.
    for (const lx of [cx + m(0.1), cx + canopyW - m(0.16)]) canvas.fillRect(lx, roofY, m(0.06), H - roofY, 'metal_04');
    for (let row = 0; row < m(0.5); row++) {
      const inset = Math.round((m(0.5) - row) * 1.6);
      canvas.hLine(cx + inset, roofY - m(0.5) + row, canopyW - inset * 2, row < 3 ? 'white_02' : a);
    }
    canvas.fillRect(cx, roofY, canopyW, m(0.3), a);
    for (let x = cx; x < cx + canopyW; x += m(0.25)) canvas.fillRect(x, roofY, m(0.12), m(0.3), b);
    canvas.hLine(cx, roofY + m(0.3), canopyW, 'ink_03');
    // A table with goods, a cloth over it.
    const tableY = H - m(0.85);
    canvas.fillRect(cx + m(0.3), tableY, canopyW - m(0.6), m(0.85), rng.pick(['cloth_purple_02', 'cloth_navy_02', 'cloth_forest_02']));
    for (let x = cx + m(0.4); x < cx + canopyW - m(0.5); x += m(0.22)) {
      canvas.fillRect(x, tableY - m(0.12), m(0.16), m(0.12), rng.pick([...BRIGHT_PAINTS, 'chrome_02', 'wood_03']));
    }
    // Paintings or shirts hung at the back.
    for (let x = cx + m(0.3); x < cx + canopyW - m(0.7); x += m(0.7)) {
      canvas.fillRect(x, roofY + m(0.5), m(0.55), m(0.7), rng.pick(['wood_01', 'white_01']));
      canvas.fillRect(x + m(0.05), roofY + m(0.55), m(0.45), m(0.6), rng.pick(BRIGHT_PAINTS));
    }
    // String lights under the valance.
    for (let x = cx + m(0.15); x < cx + canopyW - m(0.1); x += m(0.3)) {
      const sag = Math.round(Math.sin(((x - cx) / canopyW) * Math.PI) * m(0.12));
      canvas.plot(x, roofY + m(0.36) + sag, 'light_amber_00');
      glow.fillRect(x - 1, roofY + m(0.36) + sag - 1, 3, 3, 'light_amber_03');
    }
  }
  figure(canvas, rng, m(5.2), H, m(1.7));
  return { base: canvas, glow };
}

/** The sidewalk café up near Rose: white, green awnings, parasols on the terrace. */
function forgeCafe(): Landmark {
  const canvas = sprite(16, 6.8);
  const rng = veniceStream('cafe');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  paintWall(canvas, 0, m(0.3), W, H - m(0.3), 'cream', rng, { body: 0.9, grain: 0.02 });
  parapet(canvas, 0, m(0.3), W, 'cream', rng, { plant: true });
  // Upstairs balcony with planters.
  for (let i = 0; i < 3; i++) frames.push(window(canvas, m(1.2) + i * m(5), m(1.1), m(2.4), m(1.4), 'cream', { cols: 3, rows: 1 }, rng));
  canvas.fillRect(0, m(2.75), W, m(0.1), 'metal_02');
  for (let x = 0; x < W; x += m(0.14)) canvas.vLine(x, m(2.2), m(0.55), 'metal_02');
  for (let x = m(0.4); x < W; x += m(1.3)) {
    canvas.fillRect(x, m(2.35), m(0.6), m(0.4), 'wood_01');
    for (let k = 0; k < 8; k++) canvas.fillCircle(x + rng.int(0, m(0.6)), m(2.3) - rng.int(0, m(0.15)), m(0.1), rng.pick(['foliage_03', 'foliage_04', 'foliage_02']));
  }
  // Ground floor: big café windows under green awnings.
  const shopTop = H - m(3.4);
  cornice(canvas, 0, shopTop - m(0.14), W, m(0.14), 'cream');
  awning(canvas, m(0.2), shopTop + m(0.1), W - m(0.4), m(0.45), 'cloth_forest_02', 'cloth_forest_03');
  for (let i = 0; i < 4; i++) frames.push(window(canvas, m(0.6) + i * m(3.8), shopTop + m(0.9), m(3.2), m(2), 'cream', { cols: 2, rows: 1 }, rng));
  // The terrace: tables, chairs, parasols.
  for (let i = 0; i < 4; i++) {
    const tx = m(1.8) + i * m(3.8);
    canvas.fillRect(tx - m(0.05), H - m(2.3), m(0.06), m(2.3), 'metal_03');
    for (let row = 0; row < m(0.45); row++) {
      const half = Math.round(m(0.3) + row * 2);
      canvas.hLine(tx - half, H - m(2.7) + row, half * 2, row < 3 ? 'white_02' : i % 2 === 0 ? 'white_01' : 'cloth_forest_03');
    }
    canvas.fillRect(tx - m(0.4), H - m(0.75), m(0.8), m(0.06), 'wood_03');
    canvas.fillRect(tx - m(0.04), H - m(0.7), m(0.08), m(0.7), 'metal_02');
    for (const side of [-1, 1]) {
      canvas.fillRect(tx + side * m(0.7) - m(0.15), H - m(0.45), m(0.3), m(0.05), 'metal_03');
      canvas.fillRect(tx + side * m(0.7) + (side > 0 ? m(0.12) : -m(0.15)), H - m(0.9), m(0.04), m(0.9), 'metal_03');
    }
    if (rng.chance(0.7)) figure(canvas, rng, tx + m(0.7), H - m(0.1), m(1.25));
  }
  const glow = litFacade(canvas, rng, frames, 0.75);
  return { base: canvas, glow };
}

/** A modern Venice beach house: offset white boxes, cedar slats, glass, a roof deck. */
function forgeBeachHouseModern(): Landmark {
  const canvas = sprite(14, 8);
  const rng = veniceStream('beachhouse_modern');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  // Lower box, upper box cantilevered.
  paintWall(canvas, 0, H - m(3.4), m(10), m(3.4), 'white', rng, { body: 0.4, grain: 0.01 });
  paintWall(canvas, m(3), H - m(6.8), m(11), m(3.4), 'white', rng, { body: 0.5, grain: 0.01 });
  canvas.fillRect(m(3), H - m(3.5), m(11), m(0.12), 'neutral_03');
  // Cedar slat screen.
  for (let x = m(10.2); x < W; x += m(0.14)) canvas.fillRect(x, H - m(3.4), m(0.09), m(3.4), rng.chance(0.5) ? 'wood_03' : 'wood_02');
  for (let x = 0; x < m(2.8); x += m(0.14)) canvas.fillRect(x, H - m(6.8) + m(1), m(0.09), m(2.4), 'wood_03');
  // Glass.
  frames.push(window(canvas, m(0.6), H - m(3), m(4.4), m(2.6), 'white', { cols: 3, rows: 1 }, rng));
  frames.push(window(canvas, m(5.6), H - m(3), m(3.8), m(2.6), 'white', { cols: 2, rows: 1 }, rng));
  frames.push(window(canvas, m(4), H - m(6.4), m(6.4), m(2.4), 'white', { cols: 4, rows: 1 }, rng));
  // Roof deck: a glass balustrade and a parasol.
  canvas.fillRect(m(3), H - m(6.9), m(11), m(0.12), 'neutral_05');
  // Clear glass is the sky behind it: only its posts, its top rail and a glint per pane.
  for (let x = m(3.2); x < m(13.8); x += m(1.3)) {
    canvas.vLine(x, H - m(7.8), m(0.9), 'metal_03');
    canvas.line(x + m(0.3), H - m(7.0), x + m(0.6), H - m(7.7), 'glass_04');
    canvas.line(x + m(0.42), H - m(7.0), x + m(0.72), H - m(7.7), 'glass_03');
  }
  canvas.fillRect(m(3.2), H - m(7.8), m(10.6), m(0.05), 'metal_04');
  canvas.fillRect(m(11), H - m(7.9), m(0.05), m(1), 'metal_03');
  for (let row = 0; row < m(0.3); row++) canvas.hLine(m(10.4) - row, H - m(8) + row, m(1.2) + row * 2, 'cloth_teal_03');
  // A garden wall and gate at the street.
  canvas.fillRect(0, H - m(1.1), m(3), m(1.1), 'pale_concrete_04');
  canvas.fillRect(m(0.8), H - m(1.1), m(1.2), m(1.1), 'wood_02');
  const glow = litFacade(canvas, rng, frames, 0.55);
  return { base: canvas, glow };
}

/** A Craftsman bungalow: a low gable, shingles, a deep porch on tapered posts. */
function forgeBungalow(): Landmark {
  const canvas = sprite(12, 7.4);
  const rng = veniceStream('bungalow');
  const W = canvas.width;
  const H = canvas.height;
  const frames: WindowFrame[] = [];
  const eaves = H - m(4.2);
  // Clapboard walls.
  paintWall(canvas, m(0.5), eaves, W - m(1), H - eaves, 'cloth_sky', rng, { body: 0.75, grain: 0.02 });
  for (let y = eaves + m(0.2); y < H; y += m(0.18)) canvas.hLine(m(0.5), y, W - m(1), 'cloth_sky_02');
  // Gable.
  const apexX = Math.round(W / 2);
  const apexY = eaves - m(2.8);
  for (let y = apexY; y < eaves + m(0.3); y++) {
    const half = Math.round(((y - apexY) / (eaves + m(0.3) - apexY)) * (W / 2 + m(0.6)));
    canvas.hLine(apexX - half, y, half * 2, y > eaves ? 'wood_00' : (y - apexY) % m(0.16) < 2 ? 'wood_01' : 'wood_02');
  }
  // Shingled gable end inside the roof.
  for (let y = apexY + m(0.5); y < eaves - m(0.1); y++) {
    const half = Math.round(((y - apexY) / (eaves - apexY)) * (W / 2 - m(0.6)));
    canvas.hLine(apexX - half, y, half * 2, (y % m(0.2) < 2) ? 'cloth_sky_01' : 'cloth_sky_03');
  }
  frames.push(window(canvas, apexX - m(0.6), eaves - m(1.6), m(1.2), m(0.9), 'cloth_sky', { cols: 3, rows: 1 }, rng));
  // The porch.
  canvas.fillRect(m(0.3), H - m(2.9), W - m(0.6), m(0.3), 'white_01');
  for (const px of [m(0.6), m(4.2), m(7.4), m(10.8)]) {
    canvas.fillRect(px, H - m(2.6), m(0.35), m(2), 'white_01');
    canvas.fillRect(px - m(0.1), H - m(0.9), m(0.55), m(0.9), 'pale_concrete_03');
  }
  frames.push(window(canvas, m(1.4), H - m(2.3), m(2.2), m(1.5), 'cloth_sky', { cols: 3, rows: 2 }, rng));
  frames.push(window(canvas, m(8.2), H - m(2.3), m(2.2), m(1.5), 'cloth_sky', { cols: 3, rows: 2 }, rng));
  canvas.fillRect(m(5.3), H - m(2.3), m(1.2), m(2.3), 'wood_02');
  canvas.fillRect(m(5.5), H - m(2.1), m(0.8), m(0.6), 'glass_02');
  // The porch lamp beside the door, on whenever the lights are.
  canvas.fillRect(m(6.7), H - m(2.1), m(0.14), m(0.2), 'metal_01');
  canvas.fillRect(m(6.72), H - m(2.05), m(0.1), m(0.12), 'light_amber_00');
  const glow = litFacade(canvas, rng, frames, 0.7);
  return { base: canvas, glow };
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

/** Venice's boardwalk palm: tall, thin, straight-ish, small crown. Three sway frames. */
function forgeVenicePalm(variant: 1 | 2, swayPx: number): PixelCanvas {
  const rng = createRng(`carstasy.venice.palm.${variant}`);
  return forgePalmCanvas(rng, {
    widthPx: m(5.2),
    heightPx: variant === 1 ? m(11.6) : m(10.4),
    crownYPx: m(1.1),
    leanPx: variant === 1 ? m(0.35) : -m(0.22),
    frondCount: 13,
    reachPx: m(2),
    swayPx,
  });
}

/** The boardwalk's solar lamp: a slim post, a tilted panel, a lamp head. */
function forgeLamp(): { base: PixelCanvas; glow: PixelCanvas } {
  const base = sprite(1.8, 5.6);
  const glow = new PixelCanvas(base.width, base.height);
  const H = base.height;
  const cx = Math.round(base.width / 2);
  base.fillRect(cx - m(0.07), m(0.6), m(0.14), H - m(0.6), 'metal_03');
  base.vLine(cx - m(0.07), m(0.6), H - m(0.6), 'metal_05');
  base.fillRect(cx - m(0.14), H - m(0.3), m(0.28), m(0.3), 'metal_02');
  for (let k = 0; k < m(0.12); k++) base.line(cx - m(0.8), m(0.35) + k, cx + m(0.8), m(0.05) + k, k < 3 ? 'glass_03' : 'glass_01');
  base.fillRect(cx - m(0.3), m(0.72), m(0.7), m(0.2), 'metal_02');
  base.fillRect(cx - m(0.26), m(0.92), m(0.62), m(0.05), 'light_head_01');
  glow.fillRect(cx - m(0.26), m(0.92), m(0.62), m(0.06), 'neon_07');
  glow.fillRect(cx - m(0.2), m(0.98), m(0.5), m(0.05), 'glass_lit_01');
  base.outline('ink');
  return { base, glow };
}

/** A painted barrel on its own, for the walk. */
function forgeBarrelProp(variant: 1 | 2): PixelCanvas {
  const canvas = sprite(0.9, 1);
  drawBarrel(canvas, veniceStream(`barrel_${variant}`), Math.round(canvas.width / 2), canvas.height);
  return canvas;
}

// ---------------------------------------------------------------------------
// Everything
// ---------------------------------------------------------------------------

/** Frame offsets for the palms' sway, matching Hollywood's so the whole city moves alike. */
const PALM_SWAY_FRAMES = [0, 3, 6] as const;

/** Every Venice landmark and prop, keyed by its path under `environment/`. */
export function forgeVeniceLandmarks(): Map<string, PixelCanvas> {
  const out = new Map<string, PixelCanvas>();
  const add = (name: string, landmark: Landmark): void => {
    out.set(`venice/${name}_01.png`, landmark.base);
    if (landmark.glow !== undefined) out.set(`venice/${name}_glow_01.png`, landmark.glow);
  };
  add('musclebeach_block', forgeMuscleBeachBlock());
  add('musclebeach_gym', forgeMuscleBeachGym());
  add('courts', forgeCourts());
  add('artwalls', forgeArtWalls(1));
  add('artwalls_b', forgeArtWalls(2));
  add('skatepark', forgeSkatepark());
  add('colonnade', forgeColonnade(1));
  add('colonnade_b', forgeColonnade(2));
  add('hostel', forgeHostel());
  add('sign', forgeVeniceSign());
  add('mural_seascape', forgeMuralSeascape());
  add('mural_sunset', forgeMuralSunset());
  add('mural_grisaille', forgeMuralGrisaille());
  add('shops_pastel', forgePastelShops(1));
  add('shops_pastel_b', forgePastelShops(2));
  add('stall', forgeVendorStall());
  add('cafe', forgeCafe());
  add('beachhouse', forgeBeachHouseModern());
  add('bungalow', forgeBungalow());

  for (const variant of [1, 2] as const) {
    for (const [frame, swayPx] of PALM_SWAY_FRAMES.entries()) {
      const suffix = frame === 0 ? '' : `_sway_0${frame}`;
      out.set(`venice/palm_0${variant}${suffix}.png`, forgeVenicePalm(variant, swayPx));
    }
    out.set(`venice/barrel_0${variant}.png`, forgeBarrelProp(variant));
  }
  const lamp = forgeLamp();
  out.set('venice/lamp_01.png', lamp.base);
  out.set('venice/lamp_glow_01.png', lamp.glow);
  return out;
}
