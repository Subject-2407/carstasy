/**
 * Reading the world's light off the one number that carries it.
 *
 * The scene resolves the hour into a single packed ambient tint and every sprite is
 * multiplied by it. Several things then want to know not what
 * colour that light is but *how much of it there is* — how hard a shadow falls, how far
 * a lit window can be pushed before it clips. Each of them was computing the same luma
 * from the same number, which is three chances to weight the channels differently and
 * have a lamp and a shadow disagree about what time it is.
 *
 * So the derivation lives here once. Nothing in this module knows what a building or a
 * car is; it only turns a light into a number between nought and one.
 */

/**
 * Perceived brightness of a packed ambient tint, `0..1`.
 *
 * Rec. 601 weights, because the thing being judged is how bright the light *looks*
 * rather than how much energy is in it — green carries most of the apparent brightness
 * and blue almost none, which is exactly why a midnight ambient that is numerically far
 * from black still reads as dark.
 */
export function ambientLuma(tint: number): number {
  const r = (tint >> 16) & 0xff;
  const g = (tint >> 8) & 0xff;
  const b = tint & 0xff;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

/**
 * Below this the composite never clips and a glow is left entirely alone.
 *
 * Deliberately low. "Lights on" is not the same as "properly dark" — the artificial
 * light comes up at dawn and stays until midnight, and dawn's ambient is barely dimmer
 * than an overcast afternoon.
 */
const GLOW_KNEE = 0.32;

/**
 * How much of a glow survives full daylight.
 *
 * Never zero. A brake light at noon is genuinely harder to see than one at midnight, and
 * it is also the single most important thing a car can say to the player behind it, so
 * the floor is set where it still reads as a lit red lens rather than where it would
 * disappear into the bodywork.
 */
const GLOW_MIN_ALPHA = 0.45;

/**
 * How far an additive glow may be pushed against this ambient, `0..1`.
 *
 * Emissive artwork is drawn additively and untinted — a lamp is what pushes back against
 * the dark, not something the dark dims — so its own alpha is the only thing that can be
 * turned down, and this is what turns it down. Add a full-strength glow to a surface that
 * is already daylit and two of the three channels clip: the lens stops reading as a
 * colour and starts reading as a blown-out white rectangle. That is the "windows turn
 * white" report this was first written for, and a headlight lit at noon is the same
 * arithmetic on a smaller sprite.
 *
 * It only ever turns a glow *down*, never up, so night is untouched — which is the
 * property that lets one curve serve a window, a street lamp and a tail light without
 * any of them needing a dial of its own.
 */
export function emissiveGlowAlphaFor(ambientTint: number): number {
  const luma = ambientLuma(ambientTint);
  const t = Math.max(0, Math.min(1, (luma - GLOW_KNEE) / (1 - GLOW_KNEE)));
  return 1 - t * (1 - GLOW_MIN_ALPHA);
}

/**
 * How strongly cast light pools and headlamp cones illuminate the road surface, `0..1`.
 *
 * Unlike lens blooms (which still need to read as lit red/white at noon), a beam cast
 * onto sunlit asphalt should nearly vanish in bright daylight and ramp up smoothly
 * through golden hour and dusk to full strength at night.
 */
export function roadLightAlphaFor(ambientTint: number): number {
  const luma = ambientLuma(ambientTint);
  const darkStart = 0.25;
  const brightEnd = 0.92;
  const t = Math.max(0, Math.min(1, (luma - darkStart) / (brightEnd - darkStart)));
  // Quadratic falloff keeps twilight & dusk atmospheric while staying subtle at midday.
  const darkness = 1 - t;
  return 0.06 + darkness * darkness * 0.94;
}
