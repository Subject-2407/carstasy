/**
 * Building the sky texture (P2 content pass).
 *
 * `@carstasy/game-data`'s `skyGradientTile` decides what colour every pixel of the sky
 * is; this turns that into a Phaser texture. The split is deliberate — the arithmetic
 * is pure and lives beside the palette it draws from, and this file is the only part
 * that needs a renderer.
 *
 * The texture is a full viewport wide and tall. The *gradient* in it is only
 * `SKY_DITHER_PX` wide — it is purely vertical and its dither repeats every four columns
 * — and this used to be a four-pixel texture for exactly that reason, tiled across the
 * frame by a tile sprite.
 *
 * **Stars are what widened it.** A star is the one thing in the sky that is not a
 * function of its row: put one in a four-column tile and it is not a star, it is a
 * vertical line of them every four pixels across the whole frame.
 *
 * It is built at full width in *every* state rather than only in the starry ones, and
 * that is deliberate. Switching widths would mean destroying and recreating the canvas
 * texture at the hour the stars come out, and the note on `buildSkyTexture` below is
 * about the last time this file did that: a live `TileSprite` holding the old frame, and
 * a sky stuck at whatever hour the scene started. A constant-size canvas repainted in
 * place has none of that, and the cost of the wider one is a 640x360 buffer written on a
 * time-state change — not per frame, and not per pixel of anything on screen.
 *
 * **This is generated at runtime, not forged to a file, and that is the invariant
 * rather than an optimisation.** A sky depends on the region's local time, so a baked
 * sky would be a dawn copy, a noon copy and a dusk copy of the same asset — precisely
 * what the architecture invariant exists to forbid.
 */

import Phaser from 'phaser';
import {
  SKY_DITHER_PX,
  getPaletteColour,
  skyGradientTile,
  skyStars,
  skyStopsFor,
} from '@carstasy/game-data';
import type { TimePhase } from '@carstasy/game-data';
import { surfaceHeight, surfaceWidth } from '../game/viewport.js';

/** Texture key the sky tile sprite is built from. */
export const SKY_TEXTURE_KEY = 'sky_gradient_runtime';

let zenithHex: string | null = null;

/**
 * The colour at the very top of the last sky painted, `#rrggbb`, or `null` before the
 * first. What fills above the texture when the camera zooms out past the top of it: the
 * zenith is a flat band of the gradient, so extending it upward is what the sky would
 * have painted there anyway.
 */
export function skyZenithHex(): string | null {
  return zenithHex;
}

export interface SkyTextureOptions {
  /**
   * Where the region's light is on the day ring.
   *
   * Two profiles and a blend rather than one state, because a sky that changes eight
   * times a day changes visibly eight times a day. `skyGradientTile` dithers between the
   * pair; see its `blendStops`.
   */
  phase: TimePhase;
  /** Row the brightest stop lands on — the area's own ridge line, not its ground row. */
  horizonPx: number;
  heightPx?: number;
}

/**
 * Paint the sky texture for a time state, creating it on first call, and return its key.
 *
 * **Repaints the existing canvas rather than replacing the texture**, and that is a
 * correctness requirement rather than an optimisation. The first version removed the
 * texture and created a new one under the same key, which looks equivalent and is not:
 * the sky's `TileSprite` was built in the parallax renderer's constructor and holds a
 * reference to the *frame object*, not to the key. Swapping the texture out from under
 * it left it drawing the destroyed one, so the sky stayed whatever hour the scene
 * happened to start at — forcing a time state changed the streetlights, the clouds and
 * the emissive panels, and left a blue sky behind all of them.
 *
 * Keeping one canvas and writing new pixels into it means every object already pointing
 * at that frame draws the new sky. The caller still has to tell the renderer to refresh
 * its tile (see `ParallaxRenderer.refreshLayerTexture`), because a `TileSprite` caches
 * its own tiling pattern from the frame it was given.
 */
export function buildSkyTexture(scene: Phaser.Scene, options: SkyTextureOptions): string {
  const heightPx = options.heightPx ?? surfaceHeight();
  const tile = skyGradientTile({
    stops: skyStopsFor(options.phase.from),
    blendStops: skyStopsFor(options.phase.to),
    blend: options.phase.blend,
    heightPx,
    horizonPx: options.horizonPx,
  });

  const top = tile[0];
  zenithHex = top === undefined || top[0] === undefined ? null : getPaletteColour(top[0]).hex;

  const widthPx = surfaceWidth();
  const stars = skyStars({ phase: options.phase, widthPx, horizonPx: options.horizonPx });

  const existing = scene.textures.exists(SKY_TEXTURE_KEY)
    ? (scene.textures.get(SKY_TEXTURE_KEY) as Phaser.Textures.CanvasTexture)
    : null;
  /*
   * Only recreated when the *size* changes — an area with a different viewport height,
   * or a window the player just resized. Repainting cannot resize a canvas texture, and at that point
   * nothing holding the old frame is still on screen anyway — the renderer is rebuilt
   * with the area. Never on a time-state change: see the note at the top of the file.
   */
  if (existing !== null && (existing.width !== widthPx || existing.height !== heightPx)) {
    scene.textures.remove(SKY_TEXTURE_KEY);
  }
  const texture =
    scene.textures.exists(SKY_TEXTURE_KEY)
      ? (scene.textures.get(SKY_TEXTURE_KEY) as Phaser.Textures.CanvasTexture)
      : scene.textures.createCanvas(SKY_TEXTURE_KEY, widthPx, heightPx);
  if (texture === null || texture === undefined) {
    throw new Error('sky: could not create canvas texture');
  }

  const context = texture.getContext();
  const image = context.createImageData(widthPx, heightPx);
  /*
   * Written through `ImageData` rather than as a `fillRect` per pixel. It is the same
   * result and roughly three orders of magnitude fewer calls — and a `fillRect` per
   * pixel is also where a canvas implementation would be free to antialias, which
   * this must never do.
   *
   * **One dither period per row, then doubled across the frame.** The gradient is
   * `SKY_DITHER_PX` wide whatever the canvas is, so a row holds four distinct colours
   * repeated a hundred and sixty times, and the obvious loop looked those four up two
   * hundred and thirty thousand times a repaint. Measured, that was 41 ms — two and a
   * half frames, on every hour change, which is a stall you can feel and which made a
   * *continuous* sky impossible before it was written. Painting the period once and
   * letting `copyWithin` double it out is the same pixels in 0.5 ms.
   */
  const periodBytes = SKY_DITHER_PX * 4;
  const rowBytes = widthPx * 4;
  for (let y = 0; y < heightPx; y++) {
    const row = tile[y] as readonly string[];
    const base = y * rowBytes;
    for (let x = 0; x < SKY_DITHER_PX; x++) {
      const colour = getPaletteColour(row[x] as string);
      const offset = base + x * 4;
      image.data[offset] = colour.r;
      image.data[offset + 1] = colour.g;
      image.data[offset + 2] = colour.b;
      image.data[offset + 3] = 255;
    }
    // Repeated doubling: 4px becomes 8, 16, 32 ... and the last copy is clipped to
    // whatever is left, so a width that is not a power of two comes out right.
    for (let filled = periodBytes; filled < rowBytes; filled *= 2) {
      image.data.copyWithin(base + filled, base, base + Math.min(filled, rowBytes - filled));
    }
  }

  // Stars over the finished gradient, single pixels, opaque. Painted into the same
  // `ImageData` rather than drawn afterwards, so there is still exactly one upload.
  for (const star of stars) {
    if (star.x < 0 || star.x >= widthPx || star.y < 0 || star.y >= heightPx) continue;
    const colour = getPaletteColour(star.colourId);
    const offset = (star.y * widthPx + star.x) * 4;
    image.data[offset] = colour.r;
    image.data[offset + 1] = colour.g;
    image.data[offset + 2] = colour.b;
    image.data[offset + 3] = 255;
  }

  context.putImageData(image, 0, 0);
  texture.refresh();

  return SKY_TEXTURE_KEY;
}
