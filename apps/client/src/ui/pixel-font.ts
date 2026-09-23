/**
 * A 4x6 pixel font, generated at runtime.
 *
 * Canvas-rendered text is anti-aliased, which is exactly what the pixel-art contract
 * forbids (CLAUDE.md invariant 8) — and the debug HUD is on screen constantly while
 * the car is being tuned, so soft text there would be the most-seen violation in the
 * game. Generating a bitmap font instead keeps every glyph crisp at any integer zoom
 * and costs one small texture.
 *
 * Glyphs are authored as strings so a shape can be read and edited directly in the
 * source. The font is uppercase-only; `drawable` folds lowercase input up rather
 * than carrying a second set of shapes.
 */

import Phaser from 'phaser';
import {
  GLYPH_ADVANCE,
  GLYPH_HEIGHT,
  GLYPH_SCALE,
  GLYPH_WIDTH,
  LINE_ADVANCE,
} from './pixel-font-metrics.js';

// Re-exported so everything that already reads the font's metrics from here still can.
export { GLYPH_ADVANCE, GLYPH_HEIGHT, GLYPH_SCALE, GLYPH_WIDTH, LINE_ADVANCE };

const GLYPHS: Readonly<Record<string, readonly string[]>> = {
  ' ': ['    ', '    ', '    ', '    ', '    ', '    '],
  '0': [' ## ', '#  #', '#  #', '#  #', '#  #', ' ## '],
  '1': ['  # ', ' ## ', '  # ', '  # ', '  # ', ' ###'],
  '2': [' ## ', '#  #', '   #', '  # ', ' #  ', '####'],
  '3': ['### ', '   #', ' ## ', '   #', '   #', '### '],
  '4': ['#  #', '#  #', '####', '   #', '   #', '   #'],
  '5': ['####', '#   ', '### ', '   #', '   #', '### '],
  '6': [' ## ', '#   ', '### ', '#  #', '#  #', ' ## '],
  '7': ['####', '   #', '  # ', '  # ', ' #  ', ' #  '],
  '8': [' ## ', '#  #', ' ## ', '#  #', '#  #', ' ## '],
  '9': [' ## ', '#  #', '#  #', ' ###', '   #', ' ## '],
  A: [' ## ', '#  #', '#  #', '####', '#  #', '#  #'],
  B: ['### ', '#  #', '### ', '#  #', '#  #', '### '],
  C: [' ## ', '#  #', '#   ', '#   ', '#  #', ' ## '],
  D: ['### ', '#  #', '#  #', '#  #', '#  #', '### '],
  E: ['####', '#   ', '### ', '#   ', '#   ', '####'],
  F: ['####', '#   ', '### ', '#   ', '#   ', '#   '],
  G: [' ## ', '#  #', '#   ', '# ##', '#  #', ' ## '],
  H: ['#  #', '#  #', '####', '#  #', '#  #', '#  #'],
  I: ['### ', ' #  ', ' #  ', ' #  ', ' #  ', '### '],
  J: ['  ##', '   #', '   #', '   #', '#  #', ' ## '],
  K: ['#  #', '# # ', '##  ', '##  ', '# # ', '#  #'],
  L: ['#   ', '#   ', '#   ', '#   ', '#   ', '####'],
  M: ['#  #', '####', '####', '#  #', '#  #', '#  #'],
  N: ['#  #', '## #', '####', '# ##', '#  #', '#  #'],
  O: [' ## ', '#  #', '#  #', '#  #', '#  #', ' ## '],
  P: ['### ', '#  #', '#  #', '### ', '#   ', '#   '],
  Q: [' ## ', '#  #', '#  #', '#  #', '# # ', ' # #'],
  R: ['### ', '#  #', '#  #', '### ', '# # ', '#  #'],
  S: [' ###', '#   ', ' ## ', '   #', '   #', '### '],
  T: ['####', ' #  ', ' #  ', ' #  ', ' #  ', ' #  '],
  U: ['#  #', '#  #', '#  #', '#  #', '#  #', ' ## '],
  V: ['#  #', '#  #', '#  #', '#  #', ' ## ', ' ## '],
  W: ['#  #', '#  #', '#  #', '####', '####', '#  #'],
  X: ['#  #', '#  #', ' ## ', ' ## ', '#  #', '#  #'],
  Y: ['#  #', '#  #', ' ## ', ' #  ', ' #  ', ' #  '],
  Z: ['####', '   #', '  # ', ' #  ', '#   ', '####'],
  '.': ['    ', '    ', '    ', '    ', ' ## ', ' ## '],
  ',': ['    ', '    ', '    ', ' ## ', ' ## ', ' #  '],
  ':': ['    ', ' ## ', ' ## ', '    ', ' ## ', ' ## '],
  '-': ['    ', '    ', '    ', '####', '    ', '    '],
  '+': ['    ', ' #  ', ' #  ', '####', ' #  ', ' #  '],
  '/': ['   #', '   #', '  # ', ' #  ', '#   ', '#   '],
  '%': ['#  #', '   #', '  # ', ' #  ', '#   ', '#  #'],
  "'": [' #  ', ' #  ', '    ', '    ', '    ', '    '],
  '!': [' #  ', ' #  ', ' #  ', ' #  ', '    ', ' #  '],
  '?': ['### ', '   #', '  # ', ' #  ', '    ', ' #  '],
  '(': ['  # ', ' #  ', ' #  ', ' #  ', ' #  ', '  # '],
  ')': [' #  ', '  # ', '  # ', '  # ', '  # ', ' #  '],
  '=': ['    ', '    ', '####', '    ', '####', '    '],
  '<': ['  # ', ' #  ', '#   ', '#   ', ' #  ', '  # '],
  '>': ['#   ', ' #  ', '  # ', '  # ', ' #  ', '#   '],
  '*': ['    ', '# # ', ' #  ', '# # ', '    ', '    '],
  '#': [' # #', '####', ' # #', '####', ' # #', '    '],
  '°': [' ## ', ' ## ', '    ', '    ', '    ', '    '],
  _: ['    ', '    ', '    ', '    ', '    ', '####'],
  '|': [' #  ', ' #  ', ' #  ', ' #  ', ' #  ', ' #  '],
};

/** Characters in atlas order. Also the font's supported set. */
const CHARSET = Object.keys(GLYPHS).join('');

export const PIXEL_FONT_KEY = 'carstasy-pixel-font';
const TEXTURE_KEY = 'carstasy-pixel-font-texture';

/**
 * Fold a string into something the font can draw.
 *
 * Unsupported characters become `?` rather than blanks, so a missing glyph is
 * visible and gets fixed instead of silently eating part of a readout.
 */
export function drawable(text: string): string {
  let out = '';
  for (const character of text.toUpperCase()) {
    out += GLYPHS[character] === undefined ? '?' : character;
  }
  return out;
}

/** Width in native pixels a string will occupy, excluding the trailing spacing. */
export function measureText(text: string): number {
  return text.length === 0 ? 0 : text.length * GLYPH_ADVANCE - GLYPH_SCALE;
}

/**
 * Build the font texture and register it, once per game.
 *
 * Glyphs are drawn in white so a `BitmapText` can be tinted to any palette colour;
 * one texture serves every readout in the game rather than one per colour.
 */
export function ensurePixelFont(scene: Phaser.Scene): string {
  if (scene.cache.bitmapFont.has(PIXEL_FONT_KEY)) return PIXEL_FONT_KEY;

  const characters = [...CHARSET];
  const texture = scene.textures.createCanvas(
    TEXTURE_KEY,
    characters.length * GLYPH_WIDTH,
    GLYPH_HEIGHT,
  );
  if (texture === null) {
    throw new Error('Could not create the pixel font texture');
  }

  const context = texture.getContext();
  context.clearRect(0, 0, texture.width, texture.height);
  context.fillStyle = '#ffffff';

  characters.forEach((character, index) => {
    const rows = GLYPHS[character] as readonly string[];
    const originX = index * GLYPH_WIDTH;
    rows.forEach((row, y) => {
      for (let x = 0; x < row.length; x++) {
        // One design pixel is a `GLYPH_SCALE` square of native pixels, so the face reads
        // at the same apparent size it did before native doubled, and every edge still
        // lands on the pixel grid.
        if (row[x] !== ' ') {
          context.fillRect(
            originX + x * GLYPH_SCALE,
            y * GLYPH_SCALE,
            GLYPH_SCALE,
            GLYPH_SCALE,
          );
        }
      }
    });
  });

  texture.refresh();

  const fontData = Phaser.GameObjects.RetroFont.Parse(scene, {
    image: TEXTURE_KEY,
    width: GLYPH_WIDTH,
    height: GLYPH_HEIGHT,
    chars: CHARSET,
    charsPerRow: characters.length,
    // Phaser's RetroFontConfig typedef flattens nested keys into dotted names.
    'offset.x': 0,
    'offset.y': 0,
    'spacing.x': 0,
    'spacing.y': 0,
    lineSpacing: LINE_ADVANCE - GLYPH_HEIGHT,
  });

  scene.cache.bitmapFont.add(PIXEL_FONT_KEY, fontData);
  return PIXEL_FONT_KEY;
}

/** Create a crisp, integer-positioned text object using the pixel font. */
export function createPixelText(
  scene: Phaser.Scene,
  x: number,
  y: number,
  text: string,
  tintHex: string,
): Phaser.GameObjects.BitmapText {
  ensurePixelFont(scene);
  const bitmapText = scene.add.bitmapText(
    Math.round(x),
    Math.round(y),
    PIXEL_FONT_KEY,
    drawable(text),
  );
  bitmapText.setLetterSpacing(GLYPH_ADVANCE - GLYPH_WIDTH);
  bitmapText.setTint(Number.parseInt(tintHex.slice(1), 16));
  return bitmapText;
}
