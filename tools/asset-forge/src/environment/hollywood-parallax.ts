/**
 * Hollywood's own parallax set (P2A content pass, `docs/regions/losangeles.md` §3.2).
 *
 * Hollywood reused DTLA's downtown skyline verbatim until now — the same towers behind
 * every area in the ring. That is wrong for the one area the design doc gives its own
 * background: a hillside with the Hollywood Sign on it [bg, never reachable], not a
 * cluster of office towers. The mid layer reuses `losangeles-parallax.ts`'s own
 * low-rise generator (`forgeSkylineMid`, parametrised by seed label) rather than a
 * second copy of that algorithm — Hollywood Boulevard's actual low-rise sprawl, just a
 * different deterministic roll of it.
 *
 * Same neutral-base, no-baked-lighting discipline as the rest of the parallax set
 * (CLAUDE.md invariant 7): the sign is drawn in the `white` ramp, which reads as
 * sun-bleached paint in daylight and desaturates like everything else at dusk, never a
 * lit/unlit pair of assets.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { drawGlyph, drawStarDecal, glyphWordWidth, grain } from '../shapes.js';
import { PANEL_PX, SKYLINE_FAR_PX, forgeSkylineMid } from './losangeles-parallax.js';

const HOLLYWOOD_SEED = 'carstasy.hollywood.parallax.v1';

function streamFor(label: string): Rng {
  return createRng(HOLLYWOOD_SEED).fork(label);
}

/**
 * The hillside ridge line, one continuous curve rather than DTLA's hand-placed towers
 * — Hollywood's background is a hill, not a cluster of buildings. `t` runs one full
 * period across the panel width by construction, so the height at `x = 0` and
 * `x = PANEL_PX` is identical and the panel tiles with no step (the same contract
 * `losangeles-parallax.ts`'s towers keep by placing matching heights at both ends).
 */
function ridgeHeight(x: number): number {
  const t = (x / PANEL_PX) * Math.PI * 2;
  const height = 42 + 24 * Math.sin(t * 2 + 0.6) + 13 * Math.sin(t * 5 + 1.3) + 6 * Math.sin(t * 9);
  return Math.max(18, Math.round(height));
}

/** The far layer: the hillside, and the sign on it. */
function forgeSkylineFar(): PixelCanvas {
  const canvas = new PixelCanvas(PANEL_PX, SKYLINE_FAR_PX);
  const rng = streamFor('skyline_far');
  const groundY = SKYLINE_FAR_PX;

  canvas.fillProfile(0, PANEL_PX - 1, (x) => groundY - ridgeHeight(x), () => groundY - 1, 'neutral_02');
  // A lighter crest line, one pixel down from the true ridge, and dry-grass scrub
  // scattered across the slope below it.
  for (let x = 0; x < PANEL_PX; x++) {
    const top = groundY - ridgeHeight(x);
    canvas.plot(x, top, 'neutral_04');
    canvas.plot(x, top + 1, 'neutral_03');
  }
  grain(canvas, rng, 'dry_grass', 0.06);

  // Haze along the bottom, the same distance cue every layer in the set uses.
  for (let y = groundY - 6; y < groundY; y++) {
    for (let x = 0; x < PANEL_PX; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (rng.chance((y - (groundY - 6)) / 6)) canvas.plot(x, y, 'neutral_05');
    }
  }

  // The sign, on the tallest stretch of the ridge, small the way the real one reads
  // from a distance — legible, never dominant.
  const word = 'HOLLYWOOD';
  const wordWidth = glyphWordWidth(word);
  const signX = Math.round(PANEL_PX * 0.34);
  const signTop = groundY - ridgeHeight(signX) - 7;
  let cursor = signX - Math.floor(wordWidth / 2);
  for (const letter of word) {
    drawGlyph(canvas, letter, cursor, signTop, 'white_02');
    cursor += 4;
  }

  return canvas;
}

/** Everything this generator produces, keyed by path under `assets/environment/`. */
export function forgeHollywoodParallax(): Map<string, PixelCanvas> {
  return new Map<string, PixelCanvas>([
    ['hollywood/skyline_far_01.png', forgeSkylineFar()],
    ['hollywood/skyline_mid_01.png', forgeSkylineMid('hollywood_skyline_mid')],
    ['hollywood/terrazzo_star_01.png', drawStarDecal()],
  ]);
}
