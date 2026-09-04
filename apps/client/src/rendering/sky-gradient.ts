/**
 * Building the sky texture (P2 content pass).
 *
 * `@carstasy/game-data`'s `skyGradientTile` decides what colour every pixel of the sky
 * is; this turns that into a Phaser texture. The split is deliberate — the arithmetic
 * is pure and lives beside the palette it draws from, and this file is the only part
 * that needs a renderer.
 *
 * The texture is `SKY_DITHER_PX` wide and a full viewport tall, repeated horizontally
 * by a tile sprite. The gradient is purely vertical and its dither pattern repeats
 * every four columns, so a four-pixel-wide texture holds every distinct pixel the sky
 * contains; a 640-wide one would be the same four written out a hundred and sixty times.
 *
 * **This is generated at runtime, not forged to a file, and that is the invariant
 * rather than an optimisation.** A sky depends on the region's local time, so a baked
 * sky would be a dawn copy, a noon copy and a dusk copy of the same asset — precisely
 * what the architecture invariant exists to forbid.
 */

import Phaser from 'phaser';
import {
  NATIVE_HEIGHT,
  SKY_DITHER_PX,
  getPaletteColour,
  skyGradientTile,
  skyStopsFor,
} from '@carstasy/game-data';
import type { TimeState } from '@carstasy/shared-types';

/** Texture key the sky tile sprite is built from. */
export const SKY_TEXTURE_KEY = 'sky_gradient_runtime';

export interface SkyTextureOptions {
  /** The region's local time state, which picks the sky profile. */
  state: TimeState;
  /** Row the brightest stop lands on — the area's own ridge line, not its ground row. */
  horizonPx: number;
  heightPx?: number;
}

/**
 * Create (or replace) the sky texture and return its key.
 *
 * Replaces rather than reuses, because both inputs change: the profile changes with the
 * hour and the horizon changes between areas, and a stale texture would leave a band of
 * the wrong sky above the skyline. Rebuilding is a few thousand `ImageData` writes on a
 * 4 x 360 buffer, which is cheap enough to do on a time change and far simpler than
 * caching one texture per state.
 */
export function buildSkyTexture(scene: Phaser.Scene, options: SkyTextureOptions): string {
  const heightPx = options.heightPx ?? NATIVE_HEIGHT;
  const tile = skyGradientTile({
    stops: skyStopsFor(options.state),
    heightPx,
    horizonPx: options.horizonPx,
  });

  if (scene.textures.exists(SKY_TEXTURE_KEY)) scene.textures.remove(SKY_TEXTURE_KEY);
  const texture = scene.textures.createCanvas(SKY_TEXTURE_KEY, SKY_DITHER_PX, heightPx);
  if (texture === null) throw new Error('sky: could not create canvas texture');

  const context = texture.getContext();
  const image = context.createImageData(SKY_DITHER_PX, heightPx);
  /*
   * Written through `ImageData` rather than as a `fillRect` per pixel. It is the same
   * result and roughly three orders of magnitude fewer calls — and a `fillRect` per
   * pixel is also where a canvas implementation would be free to antialias, which
   * this must never do.
   */
  for (let y = 0; y < heightPx; y++) {
    const row = tile[y] as readonly string[];
    for (let x = 0; x < SKY_DITHER_PX; x++) {
      const colour = getPaletteColour(row[x] as string);
      const offset = (y * SKY_DITHER_PX + x) * 4;
      image.data[offset] = colour.r;
      image.data[offset + 1] = colour.g;
      image.data[offset + 2] = colour.b;
      image.data[offset + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  texture.refresh();

  return SKY_TEXTURE_KEY;
}
