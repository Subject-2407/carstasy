/**
 * The pixel font's measurements, on their own.
 *
 * Split out of `pixel-font.ts` because the font itself imports Phaser to build its
 * texture, and these four numbers are needed by things that lay out *around* text
 * without drawing any — `hud-layout.ts` sizes the bottom HUD from the line height, and
 * `world-geometry.ts` fits the world above that HUD. Pulling Phaser (and a `window`) in
 * behind a constant is how a headless module stops being headless.
 */

/** Glyph cell size in native pixels. One column of spacing is added when drawing. */
export const GLYPH_WIDTH = 4;
export const GLYPH_HEIGHT = 6;
/** Horizontal advance per character, including spacing. */
export const GLYPH_ADVANCE = GLYPH_WIDTH + 1;
/** Vertical advance per line, including spacing. */
export const LINE_ADVANCE = GLYPH_HEIGHT + 2;
