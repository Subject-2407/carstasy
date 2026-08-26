/**
 * Integer-only viewport scaling.
 *
 * The game renders at exactly 640x360 native pixels and the canvas is scaled to the
 * window by a whole number. Phaser's `FIT` mode would scale by a fraction, which
 * makes a one-pixel line land on 1.4 device pixels and shimmer as the camera moves
 * — precisely what the design specification forbids. Letterboxing is the correct trade: the world
 * always occupies a whole number of device pixels per native pixel.
 */

import { NATIVE_HEIGHT, NATIVE_WIDTH } from '@carstasy/game-data';

/**
 * Largest whole-number scale that fits the viewport.
 *
 * Never returns less than 1. On a viewport smaller than 640x360 the canvas overflows
 * rather than blurring; a downscaled pixel grid is worse than a cropped one, and the
 * CSS frame keeps it centred.
 */
export function computeIntegerScale(
  viewportWidth: number,
  viewportHeight: number,
  nativeWidth: number = NATIVE_WIDTH,
  nativeHeight: number = NATIVE_HEIGHT,
): number {
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight)) return 1;
  const scale = Math.floor(Math.min(viewportWidth / nativeWidth, viewportHeight / nativeHeight));
  return scale < 1 ? 1 : scale;
}

/**
 * Keep a Phaser game's zoom at the largest integer that fits, and re-evaluate on
 * resize. Returns a disposer so the listener can be removed on teardown.
 */
export function attachIntegerScaling(game: Phaser.Game): () => void {
  const apply = (): void => {
    const scale = computeIntegerScale(window.innerWidth, window.innerHeight);
    if (game.scale.zoom !== scale) game.scale.setZoom(scale);
  };

  apply();
  window.addEventListener('resize', apply);
  // Moving between displays can change devicePixelRatio without a resize event.
  const media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  media.addEventListener('change', apply);

  return () => {
    window.removeEventListener('resize', apply);
    media.removeEventListener('change', apply);
  };
}
