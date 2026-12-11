/**
 * Venice's parallax set: the view west, out to sea.
 *
 * Every other area in the ring looks at hills or at a skyline. Venice faces the Pacific,
 * so its background is three planes of beach and water rather than of buildings:
 *
 * - **Horizon** (`horizon_01`, the most distant layer): open sea to a flat horizon, the
 *   Santa Monica Mountains running down to Point Dume on the right, the Venice Pier
 *   reaching out to sea on the left and the Santa Monica Pier with its Ferris wheel far
 *   off to the north. Its companion lights the wheel, both piers and the houses along the
 *   Malibu shore after dark.
 * - **Surf** (`surf_01`): the breaking waves, the wash on the wet sand and the dry beach
 *   behind it.
 * - **Beach** (`beach_01`): the near sand, with the tall palms in clusters, the pastel
 *   lifeguard towers, volleyball nets, umbrellas and the bike path along its foot.
 *
 * Each bottoms out on the facade row, so the beach meets the boardwalk. The gameplay
 * layer's landmarks stand in front of them; between those, the sea shows through.
 *
 * The horizon is placed by where this panel puts it, and the sky gradient's brightest
 * band is placed on it (`VENICE_HORIZON_ROW`): the sky ends at the sea, not at the street.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { forgePalmCanvas } from './palm.js';
import { figure, stamp, veniceStream } from './venice-kit.js';

// ---------------------------------------------------------------------------
// Panel geometry — mirrored in `tools/region-builder/.../areas/venice.ts`
// ---------------------------------------------------------------------------

/**
 * The horizon panel: 4,096 px, the widest a texture is safe at, and at factor 0.008 the
 * window slides about 790 px along it across the whole 1,536 m drive — plus the frame a
 * 0.6 zoom shows — so the piers and the mountains are places, not wallpaper: the Venice
 * Pier is off to the left as you leave the south end and gone by Windward, and the Ferris
 * wheel slides into the right of the frame over the second half.
 */
export const VENICE_HORIZON_PX = 4096;
export const VENICE_HORIZON_HEIGHT_PX = 344;
/** The row of the panel the sea's horizon is drawn on. */
export const VENICE_HORIZON_ROW = 112;

/** The surf: 2,048 px at factor 0.1 comes round every 320 m, which waves may. */
export const VENICE_SURF_PX = 2048;
export const VENICE_SURF_HEIGHT_PX = 160;

/** The beach: 4,096 px at factor 0.3 comes round every 213 m, about a lifeguard tower's spacing. */
export const VENICE_BEACH_PX = 4096;
export const VENICE_BEACH_HEIGHT_PX = 400;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function wrap(x: number, width: number): number {
  return ((x % width) + width) % width;
}

/** A value that tiles over `width`: a sum of sines whose periods divide it exactly. */
function tiledNoise(x: number, width: number, terms: readonly [number, number, number][]): number {
  let sum = 0;
  for (const [cycles, amplitude, phase] of terms) sum += Math.sin((x / width) * Math.PI * 2 * cycles + phase) * amplitude;
  return sum;
}

/** Plot `a` or `b`, choosing `b` with probability `t`: a dithered blend in device space. */
function dither(canvas: PixelCanvas, rng: Rng, x: number, y: number, a: string, b: string, t: number): void {
  canvas.plot(x, y, rng.chance(t) ? b : a);
}

// ---------------------------------------------------------------------------
// Horizon
// ---------------------------------------------------------------------------

/** How far a mountain rises above the horizon at a panel column, pixels. `0` is sea. */
function ridgeHeight(x: number, near: boolean): number {
  const start = near ? 1700 : 1350;
  const end = near ? 3980 : 3900;
  if (x <= start || x >= end) return 0;
  const through = (x - start) / (end - start);
  // Rises slowly out of the sea, holds, then drops steeply to Point Dume.
  const envelope = Math.pow(Math.sin(Math.min(1, through / 0.82) * Math.PI * 0.5), 1.4) * (through > 0.82 ? Math.max(0, 1 - (through - 0.82) / 0.18) : 1);
  const peaks = near
    ? 30 + 11 * Math.sin(x * 0.011) + 7 * Math.sin(x * 0.029 + 1.3) + 3 * Math.sin(x * 0.083)
    : 70 + 18 * Math.sin(x * 0.006 + 0.4) + 10 * Math.sin(x * 0.017 + 2.1) + 5 * Math.sin(x * 0.051);
  return Math.max(0, Math.round(envelope * peaks));
}

function forgeHorizon(): { base: PixelCanvas; glow: PixelCanvas } {
  const W = VENICE_HORIZON_PX;
  const H = VENICE_HORIZON_HEIGHT_PX;
  const HZ = VENICE_HORIZON_ROW;
  const base = new PixelCanvas(W, H);
  const glow = new PixelCanvas(W, H);
  const rng = veniceStream('horizon');

  // The far range: pale, hazy, the colour a mountain is at thirty kilometres.
  for (let x = 0; x < W; x++) {
    const far = ridgeHeight(x, false);
    for (let y = HZ - far; y < HZ; y++) {
      const fromTop = (y - (HZ - far)) / Math.max(1, far);
      const lit = Math.sin(x * 0.02 + y * 0.05) > 0.35 && fromTop < 0.7;
      base.plot(x, y, lit ? 'neutral_06' : fromTop > 0.75 ? 'white_00' : 'neutral_05');
    }
    // The nearer shoulder of the Santa Monica Mountains, darker, with its ridgelines.
    const near = ridgeHeight(x, true);
    for (let y = HZ - near; y < HZ; y++) {
      const fromTop = (y - (HZ - near)) / Math.max(1, near);
      const gully = Math.sin(x * 0.045 + fromTop * 3) > 0.55;
      base.plot(x, y, gully ? 'neutral_02' : fromTop < 0.15 ? 'neutral_04' : fromTop > 0.8 ? 'neutral_05' : 'neutral_03');
    }
    // Haze where the mountains meet the water.
    for (let y = HZ - 6; y < HZ; y++) {
      if (base.isOpaque(x, y) && rng.chance((y - (HZ - 6)) / 7)) base.plot(x, y, 'neutral_06');
    }
  }

  // The sea: deep at the horizon, lighter and more textured as it comes in.
  for (let y = HZ; y < H; y++) {
    const f = (y - HZ) / (H - HZ);
    const [a, b, t] =
      f < 0.04
        ? ['sea_01', 'neutral_05', 0.35]
        : f < 0.25
          ? ['sea_01', 'sea_02', (f - 0.04) / 0.21]
          : f < 0.6
            ? ['sea_02', 'sea_03', (f - 0.25) / 0.35]
            : ['sea_03', 'sea_04', (f - 0.6) / 0.4];
    for (let x = 0; x < W; x++) dither(base, rng, x, y, a as string, b as string, (t as number) * (t as number));
  }
  // The horizon line itself, a band of haze a pixel or two deep.
  base.hLine(0, HZ, W, 'sea_05');
  for (let x = 0; x < W; x++) if (rng.chance(0.5)) base.plot(x, HZ + 1, 'sea_04');

  // Swell: short light and dark strokes, longer and further apart as the water nears.
  for (let y = HZ + 3; y < H; y += 1) {
    const f = (y - HZ) / (H - HZ);
    const every = 3 + Math.round(f * 9);
    if ((y - HZ) % every !== 0) continue;
    const length = 3 + Math.round(f * 26);
    let x = rng.int(0, length * 3);
    while (x < W + length) {
      const light = rng.chance(0.55);
      const colour = light ? (f < 0.5 ? 'sea_03' : 'sea_05') : f < 0.3 ? 'sea_00' : 'sea_02';
      for (let i = 0; i < length; i++) base.plot(wrap(x + i, W), y, colour);
      if (light && f > 0.45 && rng.chance(0.25)) {
        for (let i = 2; i < Math.min(length, 7); i++) base.plot(wrap(x + i, W), y - 1, 'surf_00');
      }
      x += length + rng.int(length, length * 4);
    }
  }

  drawVenicePier(base, glow, rng);
  drawSantaMonicaPier(base, glow, rng);

  // Malibu after dark: houses strung along the foot of the range and up its canyons.
  for (let x = 1700; x < 3950; x += rng.int(3, 11)) {
    const near = ridgeHeight(x, true);
    if (near < 3) continue;
    const y = HZ - rng.int(1, Math.max(2, Math.round(near * 0.5)));
    glow.plot(x, y, rng.pick(['glass_lit_00', 'glass_lit_01', 'light_amber_02']));
  }
  return { base, glow };
}

/**
 * The Venice Pier, reaching from the shore to the south out to sea: near end low and to
 * the right, far end on the horizon to the left, getting thinner as it goes, with the
 * round platform at its tip. Its lamps light after dark.
 */
function drawVenicePier(base: PixelCanvas, glow: PixelCanvas, rng: Rng): void {
  const nearX = 1060;
  const nearY = 262;
  const farX = 230;
  const farY = VENICE_HORIZON_ROW + 10;
  const steps = nearX - farX;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps; // 0 at the far end
    const x = farX + i;
    const y = Math.round(farY + (nearY - farY) * Math.pow(t, 1.6));
    const deck = Math.max(1, Math.round(1 + t * 5));
    const piling = Math.round(3 + t * 26);
    base.fillRect(x, y, 1, deck, t < 0.3 ? 'neutral_04' : 'pale_concrete_03');
    base.plot(x, y, t < 0.3 ? 'neutral_05' : 'pale_concrete_05');
    // Pilings: denser than they look, so only every so often a dark stroke reads.
    const pitch = Math.max(2, Math.round(3 + t * 14));
    if (i % pitch === 0) base.vLine(x, y + deck, piling, t < 0.3 ? 'neutral_03' : 'concrete_01');
    // Railing posts and a lamp now and then.
    if (i % Math.max(3, Math.round(4 + t * 22)) === 0) {
      base.vLine(x, y - Math.max(1, Math.round(t * 5)), Math.max(1, Math.round(t * 5)), 'pale_concrete_02');
    }
    if (i % Math.max(8, Math.round(10 + t * 60)) === 0) {
      const lampH = Math.max(2, Math.round(3 + t * 12));
      base.vLine(x, y - lampH, lampH, 'metal_02');
      glow.plot(x, y - lampH, 'glass_lit_02');
      if (t > 0.4) glow.plot(x + 1, y - lampH, 'glass_lit_01');
    }
  }
  // The platform at the end.
  base.fillRect(farX - 22, farY - 1, 26, 3, 'neutral_04');
  base.hLine(farX - 22, farY - 1, 26, 'neutral_05');
  for (let x = farX - 22; x < farX + 4; x += 3) base.vLine(x, farY + 2, 3, 'neutral_03');
  void rng;
}

/**
 * The Santa Monica Pier, far off to the north: a long low deck on the horizon with
 * Pacific Park on it — the roller coaster's lattice and the Ferris wheel. Its wheel is
 * the one light on this coast everybody knows, so the companion rings it in colour.
 */
function drawSantaMonicaPier(base: PixelCanvas, glow: PixelCanvas, rng: Rng): void {
  const HZ = VENICE_HORIZON_ROW;
  const fromX = 2180;
  const toX = 2860;
  const deckY = HZ + 5;
  // Deck and pilings.
  base.fillRect(fromX, deckY, toX - fromX, 2, 'neutral_03');
  base.hLine(fromX, deckY, toX - fromX, 'neutral_04');
  for (let x = fromX; x < toX; x += 2) base.vLine(x, deckY + 2, 3, rng.chance(0.6) ? 'neutral_02' : 'sea_01');
  // Buildings along the deck: the carousel hall, arcades, restaurants.
  for (let x = fromX + 18; x < toX - 40; ) {
    const w = rng.int(10, 26);
    const h = rng.int(4, 10);
    base.fillRect(x, deckY - h, w, h, rng.pick(['neutral_03', 'neutral_04', 'pale_concrete_02']));
    base.hLine(x, deckY - h, w, 'neutral_05');
    for (let wx = x + 2; wx < x + w - 2; wx += 4) {
      base.plot(wx, deckY - Math.round(h / 2), 'glass_01');
      if (rng.chance(0.7)) glow.plot(wx, deckY - Math.round(h / 2), 'glass_lit_01');
    }
    x += w + rng.int(2, 10);
  }
  // The roller coaster: a lattice of crossed struts under a humped track.
  const coasterFrom = 2450;
  const coasterTo = 2560;
  for (let x = coasterFrom; x < coasterTo; x++) {
    const t = (x - coasterFrom) / (coasterTo - coasterFrom);
    const top = deckY - Math.round(8 + 14 * Math.abs(Math.sin(t * Math.PI * 2.2)));
    base.plot(x, top, 'neutral_01');
    if (x % 4 === 0) base.vLine(x, top, deckY - top, 'neutral_02');
    if (x % 6 === 0) glow.plot(x, top, rng.pick(['neon_00', 'neon_02', 'neon_04']));
  }
  // The Ferris wheel.
  const cx = 2640;
  const r = 30;
  const cy = deckY - r - 6;
  base.vLine(cx - 1, cy, deckY - cy, 'neutral_01');
  base.line(cx - 12, deckY, cx, cy, 'neutral_01');
  base.line(cx + 12, deckY, cx, cy, 'neutral_01');
  base.strokeCircle(cx, cy, r, 'neutral_01');
  base.strokeCircle(cx, cy, r - 3, 'neutral_02');
  const spokes = 20;
  const rim = ['neon_00', 'neon_01', 'neon_02', 'neon_03', 'neon_04', 'neon_05', 'neon_06'];
  for (let s = 0; s < spokes; s++) {
    const a = (s / spokes) * Math.PI * 2;
    const ex = cx + Math.round(Math.cos(a) * (r - 1));
    const ey = cy + Math.round(Math.sin(a) * (r - 1));
    base.line(cx, cy, ex, ey, 'neutral_02');
    // Gondolas.
    base.fillRect(ex - 1, ey + 1, 3, 3, 'neutral_03');
    glow.line(cx, cy, ex, ey, rim[s % rim.length] as string);
  }
  // Its LED rim, in bands of colour, doubled so it reads as a ring of light.
  for (let a = 0; a < Math.PI * 2; a += 0.01) {
    for (const rr of [r, r - 1]) {
      const band = Math.floor(((a / (Math.PI * 2)) * 21)) % rim.length;
      glow.plot(cx + Math.round(Math.cos(a) * rr), cy + Math.round(Math.sin(a) * rr), rim[band] as string);
    }
  }
  glow.fillCircle(cx, cy, 2, 'neon_07');
  // Deck lamps.
  for (let x = fromX + 4; x < toX; x += 7) glow.plot(x, deckY - 1, 'glass_lit_02');
}

// ---------------------------------------------------------------------------
// Surf
// ---------------------------------------------------------------------------

function forgeSurf(): PixelCanvas {
  const W = VENICE_SURF_PX;
  const H = VENICE_SURF_HEIGHT_PX;
  const canvas = new PixelCanvas(W, H);
  const rng = veniceStream('surf');

  // Whitecaps out in the swell, over the horizon panel's own sea.
  for (let y = 2; y < 28; y += 3) {
    let x = rng.int(0, 60);
    while (x < W) {
      const length = rng.int(3, 7 + y);
      for (let i = 0; i < length; i++) {
        const px = wrap(x + i, W);
        canvas.plot(px, y, i === 0 || i === length - 1 ? 'sea_04' : 'surf_00');
      }
      x += length + rng.int(40, 180);
    }
  }

  // The shallows and two lines of breaking waves.
  const crestA = (x: number): number => 32 + Math.round(tiledNoise(x, W, [[3, 2.5, 0.3], [7, 1.2, 1.7], [16, 0.6, 0.2]]));
  const crestB = (x: number): number => 48 + Math.round(tiledNoise(x, W, [[4, 2.2, 2.1], [9, 1.3, 0.4], [21, 0.5, 1.1]]));
  const shore = (x: number): number => 66 + Math.round(tiledNoise(x, W, [[2, 3.5, 0.9], [5, 2, 2.6], [13, 1, 0.5]]));
  for (let x = 0; x < W; x++) {
    const a = crestA(x);
    const b = crestB(x);
    const s = shore(x);
    for (let y = a - 4; y < s; y++) {
      // The water between the lines: the face of the next wave is lit, the trough darker.
      const sinceA = y - a;
      const sinceB = y - b;
      let colour = sinceB >= 0 ? 'sea_05' : 'sea_04';
      if (sinceA >= -4 && sinceA < 0) colour = 'sea_06';
      if (sinceB >= -3 && sinceB < 0) colour = 'sea_06';
      canvas.plot(x, y, colour);
    }
    // The crests: bright foam, a rolling edge and whitewater spilling behind.
    for (const crest of [a, b]) {
      canvas.plot(x, crest, 'surf_02');
      canvas.plot(x, crest + 1, 'surf_02');
      canvas.plot(x, crest + 2, rng.chance(0.7) ? 'surf_01' : 'surf_02');
      for (let y = crest + 3; y < crest + 10; y++) {
        if (rng.chance(0.55 - (y - crest) * 0.05)) canvas.plot(x, y, rng.chance(0.5) ? 'surf_01' : 'surf_00');
      }
    }
    // The swash: a lace of foam on a film of water over the wet sand.
    for (let y = s; y < s + 14; y++) {
      const t = (y - s) / 14;
      canvas.plot(x, y, t < 0.35 ? 'beach_sand_01' : 'beach_sand_02');
    }
    canvas.plot(x, s, 'surf_02');
    if (rng.chance(0.6)) canvas.plot(x, s + 1, 'surf_01');
    if (Math.sin(x * 0.07) > 0.6) canvas.plot(x, s + 2, 'surf_00');
    // Dry sand from there down.
    for (let y = s + 14; y < H; y++) {
      const t = (y - s - 14) / (H - s - 14);
      canvas.plot(x, y, rng.chance(0.15) ? 'beach_sand_04' : t < 0.12 ? 'beach_sand_02' : 'beach_sand_03');
    }
  }
  // The foam lace a retreating wave leaves: loops of bubbles on the wet sand.
  for (let i = 0; i < 90; i++) {
    const x = rng.int(0, W - 1);
    const y = shore(x) + rng.int(2, 9);
    const r = rng.int(2, 5);
    for (let a = 0; a < Math.PI * 2; a += 0.35) {
      canvas.plot(wrap(x + Math.round(Math.cos(a) * r * 2), W), y + Math.round(Math.sin(a) * r * 0.5), 'surf_01');
    }
  }
  // Tracks: the beach-cleaning tractor's twin furrows, wandering along the sand.
  for (const offset of [0, 7]) {
    for (let x = 0; x < W; x++) {
      const y = 104 + offset + Math.round(tiledNoise(x, W, [[2, 6, 0.4], [5, 2, 1.9]]));
      canvas.plot(x, y, 'beach_sand_02');
      canvas.plot(x, y + 1, 'beach_sand_04');
    }
  }
  // Ripples and footprints.
  for (let i = 0; i < 1400; i++) {
    const x = rng.int(0, W - 1);
    const y = rng.int(84, H - 2);
    if (rng.chance(0.5)) {
      for (let k = 0; k < rng.int(3, 7); k++) canvas.plot(wrap(x + k, W), y, 'beach_sand_02');
      canvas.plot(x, y + 1, 'beach_sand_04');
    } else {
      canvas.plot(x, y, 'beach_sand_01');
    }
  }
  return canvas;
}

// ---------------------------------------------------------------------------
// Beach
// ---------------------------------------------------------------------------

/**
 * One lifeguard tower: a pastel hut on stilts with a ramp down to the sand. Drawn on its
 * own canvas so its outline is its own, then stood on the beach.
 */
function lifeguardTower(target: PixelCanvas, rng: Rng, centreX: number, groundY: number, paint: string): void {
  const hutW = 76;
  const hutH = 44;
  const legs = 50;
  const canvas = new PixelCanvas(200, 130);
  const localGround = 128;
  const hutX = 40;
  const hutY = localGround - legs - hutH;
  const standOn = groundY;
  const finish = (): void => {
    canvas.outline('ink');
    stamp(target, canvas, centreX - hutX - hutW / 2, standOn - localGround);
  };
  groundY = localGround;
  // Stilts and cross-bracing.
  for (const lx of [hutX + 6, hutX + hutW - 10]) {
    canvas.fillRect(lx, hutY + hutH, 4, legs, 'wood_02');
    canvas.vLine(lx, hutY + hutH, legs, 'wood_03');
  }
  canvas.line(hutX + 8, hutY + hutH + 4, hutX + hutW - 8, groundY - 4, 'wood_01');
  canvas.line(hutX + hutW - 8, hutY + hutH + 4, hutX + 8, groundY - 4, 'wood_01');
  // The deck and the hut.
  canvas.fillRect(hutX - 8, hutY + hutH - 4, hutW + 16, 5, 'white_00');
  canvas.fillRect(hutX, hutY, hutW, hutH - 4, paint);
  canvas.fillRect(hutX, hutY, 3, hutH - 4, 'white_01');
  canvas.fillRect(hutX + hutW - 4, hutY, 4, hutH - 4, 'neutral_05');
  // The wraparound window facing the sea, and its frame.
  canvas.fillRect(hutX + 8, hutY + 8, hutW - 16, 14, 'glass_02');
  canvas.hLine(hutX + 8, hutY + 8, hutW - 16, 'glass_03');
  for (let x = hutX + 8; x < hutX + hutW - 8; x += 12) canvas.vLine(x, hutY + 8, 14, 'white_01');
  // Roof, overhanging.
  canvas.fillRect(hutX - 5, hutY - 6, hutW + 10, 6, 'white_01');
  canvas.hLine(hutX - 5, hutY - 6, hutW + 10, 'white_02');
  canvas.hLine(hutX - 5, hutY - 1, hutW + 10, 'neutral_04');
  // Railing along the deck, and the ramp to the sand.
  for (let x = hutX - 8; x < hutX + hutW + 8; x += 6) canvas.vLine(x, hutY + hutH - 12, 8, 'white_01');
  canvas.hLine(hutX - 8, hutY + hutH - 12, hutW + 16, 'white_02');
  const rampFrom = hutX + hutW + 6;
  canvas.line(rampFrom, hutY + hutH - 2, rampFrom + 46, groundY - 1, 'wood_02');
  canvas.line(rampFrom, hutY + hutH - 1, rampFrom + 46, groundY, 'wood_01');
  canvas.line(rampFrom, hutY + hutH - 10, rampFrom + 46, groundY - 9, 'white_01');
  // A flag.
  canvas.vLine(hutX + 4, hutY - 24, 18, 'metal_03');
  canvas.fillRect(hutX + 5, hutY - 24, 10, 6, rng.pick(['cloth_red_03', 'light_amber_02']));
  finish();
}

/** A volleyball net: two posts and a band of mesh with a white top tape. */
function volleyballNet(canvas: PixelCanvas, fromX: number, groundY: number): void {
  const width = 120;
  for (const x of [fromX, fromX + width]) canvas.fillRect(x, groundY - 44, 3, 44, 'metal_04');
  canvas.fillRect(fromX + 3, groundY - 42, width - 3, 3, 'white_02');
  for (let x = fromX + 3; x < fromX + width; x += 3) canvas.vLine(x, groundY - 39, 12, 'ink_04');
  for (let y = groundY - 39; y < groundY - 27; y += 3) canvas.hLine(fromX + 3, y, width - 3, 'ink_04');
}

/** A beach umbrella over a towel. */
function umbrella(canvas: PixelCanvas, rng: Rng, x: number, groundY: number): void {
  const stripes = rng.pick([['pastel_00', 'white_02'], ['pastel_02', 'white_02'], ['pastel_03', 'cloth_red_03'], ['pastel_01', 'cloth_navy_03']]);
  canvas.line(x, groundY, x + 4, groundY - 34, 'white_01');
  for (let row = 0; row < 10; row++) {
    const half = Math.round(8 + row * 2.2);
    for (let dx = -half; dx <= half; dx++) {
      canvas.plot(x + 4 + dx, groundY - 42 + row, Math.floor((dx + 40) / 6) % 2 === 0 ? (stripes[0] as string) : (stripes[1] as string));
    }
  }
  canvas.fillRect(x - 12, groundY - 2, 24, 3, rng.pick(['cloth_pink_03', 'cloth_teal_03', 'cloth_mustard_03']));
}

function forgeBeach(): PixelCanvas {
  const W = VENICE_BEACH_PX;
  const H = VENICE_BEACH_HEIGHT_PX;
  const canvas = new PixelCanvas(W, H);
  const rng = veniceStream('beach');
  const sandTop = (x: number): number => 340 + Math.round(tiledNoise(x, W, [[3, 4, 0.2], [8, 2, 1.4], [19, 1, 2.2]]));
  const pathTop = 382;

  // Objects first, back to front, and the sand over their feet last so they stand in it.
  const objects: { x: number; draw: () => void }[] = [];

  // Palm clusters.
  const clusters = [140, 620, 1060, 1500, 1880, 2380, 2760, 3230, 3690];
  for (const [index, cx] of clusters.entries()) {
    const count = 2 + (index % 3);
    for (let i = 0; i < count; i++) {
      const palmRng = createRng(`carstasy.venice.beach.palm.${index}.${i}`);
      const heightPx = palmRng.int(250, 350);
      const palm = forgePalmCanvas(palmRng, {
        widthPx: 150,
        heightPx,
        crownYPx: 26,
        leanPx: palmRng.int(-14, 14),
        frondCount: 12,
        reachPx: 58,
        detailScale: 0.42,
      });
      // Every cluster is placed clear of the seam, so no palm has to wrap.
      const px = cx + i * palmRng.int(26, 44) - 75;
      objects.push({ x: px, draw: () => stamp(canvas, palm, px, sandTop(px + 75) - heightPx + 4) });
    }
  }
  // Lifeguard towers, every half panel.
  const towerPaints = ['pastel_01', 'pastel_00', 'pastel_02'];
  for (const [index, x] of [820, 2920].entries()) {
    objects.push({ x, draw: () => lifeguardTower(canvas, rng, x, sandTop(x) + 6, towerPaints[index % towerPaints.length] as string) });
  }
  for (const x of [1290, 3440]) objects.push({ x, draw: () => volleyballNet(canvas, x, sandTop(x) + 10) });
  for (const x of [360, 470, 1700, 2150, 2250, 3060, 3900]) objects.push({ x, draw: () => umbrella(canvas, rng, x, sandTop(x) + 14) });

  for (const object of objects.sort((a, b) => a.x - b.x)) object.draw();

  // The sand.
  for (let x = 0; x < W; x++) {
    const top = sandTop(x);
    for (let y = top; y < pathTop; y++) {
      const t = (y - top) / Math.max(1, pathTop - top);
      canvas.plot(x, y, y === top ? 'beach_sand_04' : rng.chance(0.12) ? 'beach_sand_05' : rng.chance(0.08) ? 'beach_sand_02' : t < 0.5 ? 'beach_sand_04' : 'beach_sand_03');
    }
  }
  // People on the sand.
  for (let i = 0; i < 16; i++) {
    const x = rng.int(20, W - 20);
    figure(canvas, rng, x, sandTop(x) + rng.int(8, 30), rng.int(18, 26));
  }
  // The bike path: a strip of pale concrete with its dashed centre line, at the foot of
  // the beach where it meets the boardwalk.
  for (let x = 0; x < W; x++) {
    for (let y = pathTop; y < H; y++) {
      const t = (y - pathTop) / (H - pathTop);
      canvas.plot(x, y, y === pathTop ? 'pale_concrete_05' : t > 0.85 ? 'pale_concrete_02' : rng.chance(0.06) ? 'pale_concrete_03' : 'pale_concrete_04');
    }
    if (x % 48 < 26) canvas.hLine(x, pathTop + 8, 1, 'light_amber_02');
    // Sand blown across it.
    if (rng.chance(0.2)) canvas.plot(x, pathTop + rng.int(1, 5), 'beach_sand_04');
  }
  return canvas;
}

/** Every Venice parallax panel, keyed by its path under `environment/`. */
export function forgeVeniceParallax(): Map<string, PixelCanvas> {
  const panels = new Map<string, PixelCanvas>();
  const horizon = forgeHorizon();
  panels.set('venice/horizon_01.png', horizon.base);
  panels.set('venice/horizon_glow_01.png', horizon.glow);
  panels.set('venice/surf_01.png', forgeSurf());
  panels.set('venice/beach_01.png', forgeBeach());
  return panels;
}
