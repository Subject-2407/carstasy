/**
 * Shared drawing shapes, reusable across generators.
 *
 * Before this file, every generator hand-rolled its own local composition helpers on
 * top of `PixelCanvas` with nothing shared beyond the canvas itself — `building-kit.ts`
 * had its own `window()`, `losangeles-parallax.ts` its own `drawTower()`, and neither
 * could see the other's. That was fine while there were three interchangeable building
 * styles and one skyline; it stops being fine the moment a building needs to look like
 * a specific landmark rather than a generic wall. This is where shape logic that more
 * than one generator wants to draw belongs from now on.
 */

import { getRamp, rampColour, rampToneId, rgbToHex } from '@carstasy/game-data';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from './canvas.js';

/**
 * A window: a flat block of the `glass` ramp with a frame around it.
 *
 * Flat on purpose. The runtime lights a window by remapping `glass` onto `glass_lit`,
 * so any pixel drawn in another ramp stays dark — and a window shaded with wall tones
 * along its sill would light everything except its sill, which reads as a hole.
 */
export function window(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  frameRamp: string,
): void {
  canvas.fillRect(x - 1, y - 1, width + 2, height + 2, rampToneId(frameRamp, 0.75));
  canvas.fillRect(x, y, width, height, 'glass_01');
  // A single lighter row across the top of the pane reads as sky reflected in it.
  canvas.hLine(x, y, width, 'glass_03');
  // The sill catches the light.
  canvas.hLine(x - 1, y + height, width + 2, rampToneId(frameRamp, 1));
}

/**
 * A roof cap shaped like a stack of discs, narrowing as it rises, with a thin spike
 * antenna on top.
 *
 * Capitol Records' whole identity is being a stack of records with a needle through
 * it — nothing else in the kit needs this shape, which is why it lives here rather
 * than as a generic "roof profile" option nothing else would ever pick.
 */
export function drawDiscStackCap(canvas: PixelCanvas, width: number, ramp: string): void {
  const centre = Math.floor(width / 2);
  // Three bands, each a little narrower than the one below — the "stack" read.
  const bands: readonly { y: number; height: number; inset: number }[] = [
    { y: canvas.height - 6, height: 6, inset: 0 },
    { y: canvas.height - 11, height: 5, inset: 2 },
    { y: canvas.height - 15, height: 4, inset: 4 },
  ];
  for (const band of bands) {
    const bandWidth = width - band.inset * 2;
    canvas.fillRect(band.inset, band.y, bandWidth, band.height, rampToneId(ramp, 0.5));
    canvas.hLine(band.inset, band.y, bandWidth, rampToneId(ramp, 0.85));
    canvas.vLine(band.inset, band.y, band.height, rampToneId(ramp, 0.7));
    canvas.vLine(band.inset + bandWidth - 1, band.y, band.height, rampToneId(ramp, 0.3));
  }
  // The needle spike, rising clear of the discs.
  canvas.vLine(centre, canvas.height - 16, 3, 'metal_04');
  canvas.plot(centre, canvas.height - 17, 'light_amber_00');
}

/**
 * A pagoda roof cap: two tiers, each flaring wider at its own base than at its top,
 * the way an upturned eave does — the shape Chinese Theatre's forecourt is known by.
 */
export function drawPagodaCap(canvas: PixelCanvas, width: number): void {
  const tier = (topY: number, height: number, baseWidth: number): void => {
    const topWidth = Math.max(2, baseWidth - 6);
    const baseInset = Math.floor((width - baseWidth) / 2);
    const topInset = Math.floor((width - topWidth) / 2);
    for (let row = 0; row < height; row++) {
      const through = row / Math.max(1, height - 1);
      const rowWidth = Math.round(baseWidth + (topWidth - baseWidth) * through);
      const inset = Math.round(baseInset + (topInset - baseInset) * through);
      canvas.hLine(inset, topY + row, rowWidth, 'foliage_02');
    }
    canvas.hLine(baseInset - 1, topY + height - 1, baseWidth + 2, 'foliage_00');
    // The upturned eave tips, one pixel flicked up at each end.
    canvas.plot(baseInset - 1, topY + height - 2, 'light_amber_02');
    canvas.plot(baseInset + baseWidth, topY + height - 2, 'light_amber_02');
  };

  tier(canvas.height - 6, 6, width);
  tier(canvas.height - 11, 5, width - 6);
  // A gold finial where the tiers meet the sky.
  canvas.plot(Math.floor(width / 2), canvas.height - 12, 'light_amber_03');
}

/**
 * A row of round columns along the base of a wall — a forecourt colonnade.
 *
 * Unlike a single unbroken landmark shape, a colonnade is architecturally *meant* to
 * repeat, which is exactly what a building wider than one module needs from a piece
 * that tiles.
 */
export function drawColonnade(canvas: PixelCanvas, width: number, baseY: number, height: number): void {
  const columnWidth = 4;
  const spacing = 10;
  for (let x = 3; x + columnWidth <= width; x += spacing) {
    canvas.fillRect(x, baseY - height, columnWidth, height, 'brick_02');
    canvas.vLine(x, baseY - height, height, 'brick_03');
    canvas.vLine(x + columnWidth - 1, baseY - height, height, 'brick_00');
    // A gold capital and base ring on each column.
    canvas.hLine(x - 1, baseY - height, columnWidth + 2, 'light_amber_02');
    canvas.hLine(x - 1, baseY - 1, columnWidth + 2, 'light_amber_02');
  }
}

/**
 * A marquee: a lamp-studded canopy strip with a vertical blade sign rising above it.
 *
 * No lettering — the shape reads as "cinema marquee" on its own, and baking text into
 * pixel art this small is illegible at best and a maintenance trap at worst (a new
 * feature would need a new file rather than new data). The bulbs are drawn in the
 * unlit step of `light_amber`, lit at runtime the same way a headlight is.
 */
export function drawMarqueeCanopy(canvas: PixelCanvas, width: number, canopyY: number): void {
  canvas.fillRect(0, canopyY, width, 4, 'ui_accent_00');
  canvas.hLine(0, canopyY, width, 'ui_accent_02');
  canvas.hLine(0, canopyY + 3, width, 'ui_00');
  // Bulbs along the canopy's leading edge.
  for (let x = 1; x < width - 1; x += 3) canvas.plot(x, canopyY + 4, 'light_amber_00');

  // The blade sign: a narrow vertical panel centred on the module, rising above roof
  // height so it reads over the building next to it.
  const bladeWidth = 6;
  const bladeX = Math.floor((width - bladeWidth) / 2);
  canvas.fillRect(bladeX, 0, bladeWidth, canopyY, 'ui_accent_01');
  canvas.vLine(bladeX, 0, canopyY, 'ui_accent_03');
  canvas.vLine(bladeX + bladeWidth - 1, 0, canopyY, 'ui_accent_00');
  for (let y = 1; y < canopyY; y += 3) {
    canvas.plot(bladeX - 1, y, 'light_amber_00');
    canvas.plot(bladeX + bladeWidth, y, 'light_amber_00');
  }
}

/**
 * A terrazzo star: the Hollywood Walk of Fame's sidewalk decal.
 *
 * Flat, small, and meant to be scattered by the generator along a pavement
 * (`packages/region-schema/src/generation.ts`) rather than placed by hand — one asset,
 * stamped many times, the same discipline as every other reusable prop.
 */
export function drawStarDecal(): PixelCanvas {
  const size = 12;
  const canvas = new PixelCanvas(size, size);
  const centre = size / 2 - 0.5;

  canvas.fillCircle(Math.round(centre), Math.round(centre), 5, 'ink_04');
  canvas.strokeCircle(Math.round(centre), Math.round(centre), 5, 'light_amber_02');

  const points = 5;
  const outer = 4;
  const inner = 1.6;
  for (let i = 0; i < points * 2; i++) {
    const radius = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI / points) * i - Math.PI / 2;
    const x = Math.round(centre + Math.cos(angle) * radius);
    const y = Math.round(centre + Math.sin(angle) * radius);
    canvas.plot(x, y, 'chrome_03');
  }
  canvas.plot(Math.round(centre), Math.round(centre), 'chrome_03');
  return canvas;
}

/**
 * A tiny 3x5 block-letter glyph, for spelling HOLLYWOOD across a hillside silhouette
 * (`environment/hollywood-parallax.ts`). Only the six letters that word needs.
 *
 * Hand-encoded rather than an imported font: the real sign is exactly this — plain
 * sans-serif capitals, entirely legible from a distance at low resolution — and there
 * is no existing pixel-font table shared with the Node-side forge to reuse
 * (`apps/client/src/ui/pixel-font.ts` is a client-side Phaser text renderer).
 */
const GLYPHS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  H: ['1 1', '1 1', '111', '1 1', '1 1'],
  O: ['111', '1 1', '1 1', '1 1', '111'],
  L: ['1  ', '1  ', '1  ', '1  ', '111'],
  Y: ['1 1', '1 1', '111', ' 1 ', ' 1 '],
  W: ['1 1', '1 1', '1 1', '111', '1 1'],
  D: ['11 ', '1 1', '1 1', '1 1', '11 '],
});

/**
 * Draw one glyph's top-left corner at `(x, y)`. Each glyph is 3 wide and 5 tall, times
 * `scale`.
 *
 * `scale` multiplies whole cells into whole squares of pixels, so a scaled glyph is
 * still hard-edged and still lands on the pixel grid — this is nearest-neighbour
 * upscaling done at generation time, not a resampled bitmap (CLAUDE.md invariant 8).
 * The sign on Hollywood's ridge is drawn at 2, which is roughly the angular size the
 * real one subtends from the boulevard; at 1 it was legible only if you knew it was
 * there.
 */
export function drawGlyph(
  canvas: PixelCanvas,
  letter: string,
  x: number,
  y: number,
  colourId: string,
  scale = 1,
): void {
  const rows = GLYPHS[letter];
  if (rows === undefined) throw new Error(`drawGlyph: no glyph for "${letter}"`);
  rows.forEach((row, rowIndex) => {
    [...row].forEach((cell, columnIndex) => {
      if (cell !== '1') return;
      canvas.fillRect(x + columnIndex * scale, y + rowIndex * scale, scale, scale, colourId);
    });
  });
}

/** Total pixel width of a word drawn with `drawGlyph`, one cell of spacing between letters. */
export function glyphWordWidth(word: string, scale = 1): number {
  return (word.length * 3 + (word.length - 1) * 1) * scale;
}

/**
 * A speckle pass so a flat fill does not read as plastic.
 *
 * Shared because both the building kit and the skyline generator want the same
 * "grain a wall" step and previously each had its own copy.
 */
export function grain(canvas: PixelCanvas, rng: Rng, ramp: string, density = 0.05): void {
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (!rng.chance(density)) continue;
      canvas.plot(x, y, rng.chance(0.5) ? rampToneId(ramp, 0.25) : rampToneId(ramp, 0.75));
    }
  }
}

// ---------------------------------------------------------------------------
// Emissive companions
// ---------------------------------------------------------------------------

/**
 * Turn a finished panel into its emissive companion by lighting the pixels that are
 * *already* the lit-able parts of it.
 *
 * The obvious way to build a night panel is to run the generator again in a "glow mode"
 * that draws only the bright bits. That requires every random draw in the generator to
 * happen identically in both modes, so a lit window lands on a window rather than on a
 * wall — which couples the two passes through the RNG stream and breaks quietly the
 * next time anyone adds a `chance` call.
 *
 * This reads the base panel instead. A window is drawn in the `glass` ramp and a lamp in
 * the unlit end of `light_head`/`light_amber`, throughout the whole asset pipeline and
 * by convention rather than by accident (it is the same convention that lets the
 * building kit light a window by ramp remap). So the emissive panel is a *recolour of
 * those pixels*: perfectly registered by construction, with no shared stream at all.
 *
 * The result is drawn additively over the base at an alpha the region clock drives, so
 * there is still exactly one hillside asset and one city asset — no day/night pair of
 * either (invariant 7).
 */
/**
 * Tones a lit window is drawn in, picked uniformly.
 *
 * Repeats are the weighting: two thirds `glass_lit_01` to one third `glass_lit_02`
 * keeps a scatter of brighter panes among the rest without any of them being the same
 * flat colour.
 */
const DEFAULT_WINDOW_TONES: readonly string[] = Object.freeze([
  'glass_lit_01',
  'glass_lit_01',
  'glass_lit_02',
]);

export function forgeEmissiveFrom(
  base: PixelCanvas,
  rng: Rng,
  options: { litWindowChance: number; windowTones?: readonly string[] },
): PixelCanvas {
  const canvas = new PixelCanvas(base.width, base.height);

  const GLASS = new Set(getRamp('glass').colours.map((colour) => colour.hex));
  const LAMPS = new Set([
    rampColour('light_head', 0).hex,
    rampColour('light_amber', 0).hex,
  ]);

  for (let y = 0; y < base.height; y++) {
    for (let x = 0; x < base.width; x++) {
      const pixel = base.get(x, y);
      if (pixel === null) continue;
      const hex = rgbToHex(pixel);

      if (LAMPS.has(hex)) {
        // A lamp is on whenever the lights are on; no coin flip.
        canvas.plot(x, y, 'light_amber_03');
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          if (canvas.isOpaque(x + dx, y + dy)) continue;
          canvas.plot(x + dx, y + dy, 'light_amber_01');
        }
        continue;
      }

      if (!GLASS.has(hex)) continue;
      /*
       * Windows light sparsely. A building at nine in the evening is mostly dark, and a
       * fully lit grid reads as graph paper — the same reason the base panel scatters
       * its windows rather than drawing every one.
       *
       * Sparseness is also the only control there is over *brightness*. The overlay is
       * composited additively, so a lit pixel saturates toward white whatever tone it
       * is drawn in; what decides how bright a window reads is how much of it is lit.
       * A pane dithered at 40% reads as a lit window with structure in it, and the same
       * pane at 72% reads as a solid yellow rectangle — which is what a street frontage
       * looked like on the first pass, because its shopfront panes are twenty-four
       * pixels across where a distance panel's window is one.
       */
      if (!rng.chance(options.litWindowChance)) continue;
      canvas.plot(x, y, rng.pick(options.windowTones ?? DEFAULT_WINDOW_TONES));
    }
  }

  return canvas;
}
