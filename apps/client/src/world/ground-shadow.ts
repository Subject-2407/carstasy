/**
 * How hard a ground shadow falls, shared by everything that casts one.
 *
 * A car and a person standing next to it are under the same sun, so their shadows must
 * agree about what time it is. Both views read their strength from here rather than
 * each keeping a copy of the curve: two copies are how a car ends up with a hard noon
 * shadow beside a person with a dusk one.
 */

import { PIXELS_PER_METER } from '@carstasy/game-data';
import { ambientLuma } from './ambient-light.js';

/**
 * How hard the ground shadow reads, from the ambient light already resolved for the
 * scene.
 *
 * Deliberately derived rather than plumbed. A shadow is the sun's doing, and the scene
 * has exactly one answer about the sun already — the ambient tint every other sprite is
 * multiplied by (The architecture invariant one world state drives everything). Taking the
 * shadow's strength from that tint's own brightness means midday casts a hard dark
 * shadow, dusk a faint one and midnight almost none, with no second daylight model to
 * disagree with the first.
 *
 * **Strength is the only thing the hour decides here**, because the shadow multiplies
 * the road rather than painting over it — see the blend mode where it is built. Its
 * colour comes out of whatever it is lying on, so there is nothing for an ambient tint
 * to correct and nothing to keep in step with the rest of the scene by hand.
 */
export function shadowAlphaFor(ambientTint: number): number {
  const brightness = ambientLuma(ambientTint);
  return SHADOW_MIN_ALPHA + (SHADOW_MAX_ALPHA - SHADOW_MIN_ALPHA) * brightness * brightness;
}

/**
 * Shadow opacity at midnight and at noon.
 *
 * Never zero at the bottom end: a car with no shadow at all detaches from the road and
 * reads as floating, even at night when the only light is a street lamp. The floor is
 * the contact patch that says "this thing is standing on the ground".
 *
 * Both were roughly half these values and the shadow read as a smudge — a ton and a half
 * of car standing on a grey suggestion. A cast shadow on a sunlit road is close to the
 * darkest thing in the frame, and the artwork is already drawn in the ink ramp, so the
 * honest place to spend the darkness is here rather than in a second, darker sprite.
 */
const SHADOW_MIN_ALPHA = 0.3;
const SHADOW_MAX_ALPHA = 0.82;

/**
 * How far a car has to leave the ground before its shadow has faded out, native pixels.
 *
 * The visible proof that the shadow is not part of the car. A real one would also
 * spread and soften; it does neither, because scaling a pixel sprite by a fraction
 * resamples it (invariant 8) and a blurred shadow is not worth breaking the grid for.
 * Fading alone carries the height perfectly well over the metre or so of air anything
 * in this game actually gets.
 */
const SHADOW_LIFT_FADE_PX = PIXELS_PER_METER * 1.5;

/**
 * How much of the shadow survives a car being `liftPx` above the road.
 *
 * Reads the height off the gap between where the car is drawn and where its ground row
 * is, rather than taking an altitude of its own — there is one answer to "how high is
 * this car" and the renderer already has it in the two y values it was handed.
 */
export function shadowLiftScale(liftPx: number): number {
  if (liftPx <= 0) return 1;
  const remaining = 1 - liftPx / SHADOW_LIFT_FADE_PX;
  return remaining < 0 ? 0 : remaining;
}
