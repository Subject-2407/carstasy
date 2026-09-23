/**
 * The pixel font's measurements, on their own.
 *
 * Split out of `pixel-font.ts` because the font itself imports Phaser to build its
 * texture, and these four numbers are needed by things that lay out *around* text
 * without drawing any — `hud-layout.ts` sizes the bottom HUD from the line height, and
 * `world-geometry.ts` fits the world above that HUD. Pulling Phaser (and a `window`) in
 * behind a constant is how a headless module stops being headless.
 */

/**
 * How many native pixels one pixel of the glyph design occupies.
 *
 * The face is a 4 x 6 cell — the smallest a legible readout gets — and it was designed
 * when native was 1280 x 720. Native is 1920 x 1080 now, and a glyph that stayed 6 px
 * tall would be two thirds of the apparent size it was: a speed readout most players
 * would have to lean in to read.
 *
 * So the *design* is unchanged and the texture is built at this scale. Whole-number, so
 * every glyph pixel is still a square block of native pixels and the font is as crisp as
 * the world it sits over. It is deliberately not `AUTHORED_ART_SCALE`: the HUD is not
 * world art, and if the world's scale changes again the question of whether the text
 * should follow is a separate one with a different answer.
 */
export const GLYPH_SCALE = 2;

/** Glyph cell size in the design's own pixels. */
export const GLYPH_DESIGN_WIDTH = 4;
export const GLYPH_DESIGN_HEIGHT = 6;

/** Glyph cell size in native pixels. One column of spacing is added when drawing. */
export const GLYPH_WIDTH = GLYPH_DESIGN_WIDTH * GLYPH_SCALE;
export const GLYPH_HEIGHT = GLYPH_DESIGN_HEIGHT * GLYPH_SCALE;
/** Horizontal advance per character, including spacing. */
export const GLYPH_ADVANCE = GLYPH_WIDTH + GLYPH_SCALE;
/** Vertical advance per line, including spacing. */
export const LINE_ADVANCE = GLYPH_HEIGHT + 2 * GLYPH_SCALE;
