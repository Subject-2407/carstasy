/**
 * The avatar's ground shadow: one ellipse on its own sheet (`AVATAR_SHADOW_CONTRACT`).
 *
 * Drawn once for everybody. The figure itself is drawn at runtime by the rig, per look and
 * per frame, but a shadow is the ground's rather than the person's — the client lays it on
 * the road at the avatar's feet, multiplies it in and sets its strength from the hour, the
 * same way it treats a car's. Two tones like the car's: a dark core where the feet stand
 * and a lighter rim, so the edge reads as a falloff rather than a cut-out.
 *
 * A file rather than a runtime drawing so it stays swappable like every other asset: drop
 * a hand-drawn `avatars/shadow/ground.png` on the same canvas and it is used as is.
 */

import { AVATAR_SHADOW_CONTRACT } from '@carstasy/game-data';
import { PixelCanvas } from '../canvas.js';

/** Half-width and half-height of the footprint, px. About 0.65 m by the width of a stride. */
const RADIUS_X = 21;
const RADIUS_Y = 3.5;
/** Inside this fraction of the ellipse is the core. */
const CORE = 0.62;
const RIM_COLOUR = 'ink_02';
const CORE_COLOUR = 'ink_01';

export function forgeAvatarShadow(): PixelCanvas {
  const { width, height, originX, originY } = AVATAR_SHADOW_CONTRACT;
  const canvas = new PixelCanvas(width, height);
  // Centred on the feet, a row and a half above the contact line: it recedes behind them.
  const cx = originX;
  const cy = originY - 1.5;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x + 0.5 - cx) / RADIUS_X;
      const dy = (y + 0.5 - cy) / RADIUS_Y;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      canvas.plot(x, y, d < CORE * CORE ? CORE_COLOUR : RIM_COLOUR);
    }
  }
  return canvas;
}

/** Every avatar file the forge writes, by path under `assets/avatars/`. */
export function forgeAvatarSet(): Map<string, PixelCanvas> {
  return new Map([['shadow/ground.png', forgeAvatarShadow()]]);
}
