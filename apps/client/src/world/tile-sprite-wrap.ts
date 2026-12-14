/**
 * WebGL `TileSprite` texture wrap & filter helpers.
 *
 * Phaser's `TileSprite` creates a private `fillPattern` WebGL texture with `GL_REPEAT` on
 * **both** S (horizontal) and T (vertical) axes. Every road band, lane marking, kerb,
 * building storey, cloud bank, and parallax skyline in Carstasy tiles horizontally only;
 * leaving `TEXTURE_WRAP_T` as `GL_REPEAT` causes sub-pixel sampling at `zoom < 1.0` to
 * wrap top-edge pixels (such as yellow road centre lines) onto the bottom edge and
 * bottom-edge pixels onto the top edge.
 *
 * Clamping `TEXTURE_WRAP_T` to `GL_CLAMP_TO_EDGE` (whenever the tile is not vertically
 * taller than its source frame) eliminates all vertical wrap-bleed while keeping infinite
 * horizontal tiling intact.
 */

import Phaser from 'phaser';

interface TileSpriteWithFillPattern {
  fillPattern?: Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper | null;
  displayFrame?: { height: number } | null;
}

/**
 * Set `TEXTURE_WRAP_T = CLAMP_TO_EDGE` on a `TileSprite`'s WebGL `fillPattern` whenever
 * it does not tile vertically (`tile.height <= frame.height`). Restores `TEXTURE_BINDING_2D`.
 */
export function clampTileSpriteVerticalWrap(tile: Phaser.GameObjects.TileSprite): void {
  const renderer = tile.scene?.renderer;
  if (renderer === undefined || renderer.type !== Phaser.WEBGL) return;
  const internal = tile as unknown as TileSpriteWithFillPattern;
  const fill = internal.fillPattern;
  if (fill === null || fill === undefined || fill.webGLTexture === null) return;

  const frameHeight = internal.displayFrame?.height ?? tile.height;
  // Only clamp when the tile does not intentionally repeat vertically (e.g. tall side-arm kerbs).
  if (tile.height > frameHeight) return;

  const gl = (renderer as Phaser.Renderer.WebGL.WebGLRenderer).gl;
  const prev = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.bindTexture(gl.TEXTURE_2D, fill.webGLTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  fill.wrapT = gl.CLAMP_TO_EDGE;
  gl.bindTexture(gl.TEXTURE_2D, prev);
}

/**
 * Apply `NEAREST` or `LINEAR` filter to a `TileSprite`'s WebGL `fillPattern` texture
 * while restoring `TEXTURE_BINDING_2D`.
 */
export function setTileSpriteFilter(
  tile: Phaser.GameObjects.TileSprite,
  mode: Phaser.Textures.FilterMode,
): void {
  const renderer = tile.scene?.renderer;
  if (renderer === undefined || renderer.type !== Phaser.WEBGL) return;
  const fill = (tile as unknown as TileSpriteWithFillPattern).fillPattern;
  if (fill === null || fill === undefined || fill.webGLTexture === null) return;

  const gl = (renderer as Phaser.Renderer.WebGL.WebGLRenderer).gl;
  const glFilter = mode === Phaser.Textures.FilterMode.LINEAR ? gl.LINEAR : gl.NEAREST;
  if (fill.minFilter === glFilter && fill.magFilter === glFilter) return;

  const prev = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.bindTexture(gl.TEXTURE_2D, fill.webGLTexture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, glFilter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, glFilter);
  fill.minFilter = glFilter;
  fill.magFilter = glFilter;
  gl.bindTexture(gl.TEXTURE_2D, prev);
}
