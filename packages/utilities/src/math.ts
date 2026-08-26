/**
 * Scalar maths helpers.
 *
 * **Determinism note.** Everything in the deterministic physics path must stick to
 * IEEE-754 exact operations: `+ - * /`, `Math.abs`, `Math.min`, `Math.max`,
 * `Math.sqrt`, `Math.round`, `Math.floor`. Transcendental functions (`exp`, `pow`,
 * `sin`, `cos`) are *not* specified to be bit-identical across JavaScript engines,
 * so functions here that use them are marked **presentation-only** and must not be
 * called from `@carstasy/physics`.
 */

/** Constrain `value` to `[min, max]`. */
export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

/** Constrain `value` to `[0, 1]`. */
export function clamp01(value: number): number {
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

/** Constrain `value` to `[-1, 1]`. */
export function clampSigned(value: number): number {
  return value < -1 ? -1 : value > 1 ? 1 : value;
}

/** Linear interpolation. `t` is not clamped. */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Inverse of {@link lerp}: where does `value` sit between `a` and `b`? */
export function invLerp(a: number, b: number, value: number): number {
  if (a === b) return 0;
  return (value - a) / (b - a);
}

/** Map `value` from one range to another, clamping to the destination range. */
export function remapClamped(
  value: number,
  inMin: number,
  inMax: number,
  outMin: number,
  outMax: number,
): number {
  return lerp(outMin, outMax, clamp01(invLerp(inMin, inMax, value)));
}

/**
 * Step `current` toward `target` by at most `maxDelta`.
 *
 * This is the deterministic way to rate-limit a value over a fixed timestep — use it
 * in the sim instead of exponential smoothing.
 */
export function moveTowards(current: number, target: number, maxDelta: number): number {
  const difference = target - current;
  if (difference > maxDelta) return current + maxDelta;
  if (difference < -maxDelta) return current - maxDelta;
  return target;
}

/**
 * Frame-rate-independent exponential smoothing.
 *
 * **Presentation-only** — uses `Math.exp`. Camera smoothing and UI easing, never the sim.
 */
export function expDamp(current: number, target: number, rate: number, deltaSeconds: number): number {
  return lerp(target, current, Math.exp(-rate * deltaSeconds));
}

/** Hermite smoothstep over `[edge0, edge1]`. */
export function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01(invLerp(edge0, edge1, value));
  return t * t * (3 - 2 * t);
}

/**
 * Collapse negative zero to positive zero.
 *
 * `-0` arises naturally wherever a force is a product with a negative coefficient
 * that reaches zero — drag at rest is `-0.5 * k * 0 * 0`. It behaves like zero
 * arithmetically but compares unequal under `Object.is`, so it leaks into state
 * comparisons, reconciliation equality checks and test assertions as a phantom
 * difference. Simulation outputs are normalised at the point of production.
 */
export function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

/** `-1`, `0` or `1`. Note `sign(0) === 0`. */
export function sign(value: number): number {
  return value > 0 ? 1 : value < 0 ? -1 : 0;
}

/** `-1` or `1`; zero resolves to `1`. Use when a direction must never be zero. */
export function signNonZero(value: number): number {
  return value < 0 ? -1 : 1;
}

/** Absolute difference within `epsilon`. */
export function approxEqual(a: number, b: number, epsilon = 1e-9): boolean {
  return Math.abs(a - b) <= epsilon;
}

/** Wrap `value` into `[0, range)`. Handles negatives correctly. */
export function wrap(value: number, range: number): number {
  const wrapped = value % range;
  return wrapped < 0 ? wrapped + range : wrapped;
}

/**
 * Snap to whole native pixels.
 *
 * Every final draw position goes through this: sub-pixel positions break the
 * nearest-neighbour contract and make pixel art shimmer (CLAUDE.md invariant 8).
 * Smoothing happens on the *pre-snap* target, never on the snapped result.
 */
export function snapToPixel(value: number): number {
  return Math.round(value);
}

// --- Unit conversions -------------------------------------------------------

export const metresPerSecondToKph = (v: number): number => v * 3.6;
export const kphToMetresPerSecond = (v: number): number => v / 3.6;
export const metresPerSecondToMph = (v: number): number => v * 2.2369362920544025;

/** Revolutions per minute to radians per second. */
export const rpmToRadPerSecond = (rpm: number): number => (rpm * Math.PI) / 30;
/** Radians per second to revolutions per minute. */
export const radPerSecondToRpm = (rad: number): number => (rad * 30) / Math.PI;
