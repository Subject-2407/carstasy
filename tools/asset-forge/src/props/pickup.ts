/**
 * Things lying in the street waiting to be picked up.
 *
 * Two sprites and a glow, and that is the whole set. A dropped turbo is not drawn as a
 * turbo — at sixteen pixels to the metre a turbo is four pixels and would be
 * unrecognisable — it is drawn as a crate with a coloured band, and the band is tinted
 * at runtime by the part's tier. One drawing, every part in the catalogue, no new art
 * when a part is added (CLAUDE.md invariant 10).
 *
 * The glow is a separate additive sprite rather than a brighter crate, for the same
 * reason a streetlight is: something that emits light must not be multiplied by the
 * darkness it is supposed to be visible in. It is also what makes a part dropped at
 * midnight findable at all.
 *
 * These are `props/` rather than `UI/` because they are in the world, on the ground, at
 * world scale — the icons in the bag are a different asset for a different surface, and
 * conflating them would mean one of the two ended up the wrong size.
 */

import { PixelCanvas } from '../canvas.js';

/** Twelve pixels is three quarters of a metre: small enough to step over, big enough to see. */
const SIZE = 12;

/** A crate, for a part. The band across it is what the tier tint recolours. */
function forgeCrate(): PixelCanvas {
  const canvas = new PixelCanvas(SIZE, SIZE);
  canvas.fillRect(1, 4, 10, 7, 'wood_02');
  canvas.hLine(1, 4, 10, 'wood_03');
  canvas.hLine(1, 10, 10, 'wood_00');
  canvas.vLine(1, 4, 7, 'wood_01');
  canvas.vLine(10, 4, 7, 'wood_01');
  // The band. Left in the neutral body ramp so a runtime tint lands cleanly on it.
  canvas.fillRect(2, 6, 8, 2, 'bodybase_04');
  return canvas;
}

/** A canister, for a consumable or a tool. Metal, so it reads as different at a glance. */
function forgeCanister(): PixelCanvas {
  const canvas = new PixelCanvas(SIZE, SIZE);
  canvas.fillRect(3, 3, 6, 8, 'metal_02');
  canvas.hLine(3, 3, 6, 'metal_04');
  canvas.hLine(3, 10, 6, 'metal_00');
  canvas.fillRect(5, 1, 2, 2, 'metal_03');
  canvas.fillRect(4, 6, 4, 2, 'bodybase_04');
  return canvas;
}

/**
 * The glow, drawn additively underneath.
 *
 * A diamond rather than a disc: a soft round blob at this size is four pixels and reads
 * as a smudge, where a diamond keeps a shape at every brightness.
 */
function forgeGlow(): PixelCanvas {
  const canvas = new PixelCanvas(SIZE, SIZE);
  const centre = SIZE / 2;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const distance = Math.abs(x - centre) + Math.abs(y - centre);
      if (distance <= 2) canvas.plot(x, y, 'ui_accent_02');
      else if (distance <= 4) canvas.plot(x, y, 'ui_accent_00');
    }
  }
  return canvas;
}

/** Everything this generator produces, keyed by path under `assets/props/`. */
export function forgePickupSet(): Map<string, PixelCanvas> {
  return new Map<string, PixelCanvas>([
    ['pickup/part_01.png', forgeCrate()],
    ['pickup/item_01.png', forgeCanister()],
    ['pickup/glow_01.png', forgeGlow()],
  ]);
}
