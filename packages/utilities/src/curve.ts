/**
 * Piecewise-linear curve sampling.
 *
 * Used for the engine torque curve, grip-vs-slip, lighting ramps and anything else
 * authored as a handful of points in a data file. Linear interpolation is chosen
 * deliberately over splines: it uses only exact IEEE operations, so it is safe in
 * the deterministic sim, and an artist or designer editing a data file gets exactly
 * the shape they drew with no overshoot between points.
 */

export interface CurvePoint {
  x: number;
  y: number;
}

/**
 * Sample a curve defined by points sorted ascending by `x`.
 *
 * Outside the defined range the endpoint value is held (clamped, not extrapolated):
 * a torque curve must not invent power past the redline.
 */
export function sampleCurve(points: readonly CurvePoint[], x: number): number {
  return samplePiecewiseLinear(points, x, pointX, pointY);
}

const pointX = (p: CurvePoint): number => p.x;
const pointY = (p: CurvePoint): number => p.y;

/**
 * Sample a curve held in any shape of record, via accessors.
 *
 * Lets `TorqueCurvePoint { rpm, torqueNm }` be sampled without first copying it into
 * `{x, y}` pairs every tick.
 */
export function samplePiecewiseLinear<T>(
  points: readonly T[],
  x: number,
  getX: (point: T) => number,
  getY: (point: T) => number,
): number {
  const count = points.length;
  if (count === 0) return 0;

  const first = points[0] as T;
  if (count === 1 || x <= getX(first)) return getY(first);

  const last = points[count - 1] as T;
  if (x >= getX(last)) return getY(last);

  // Binary search for the segment containing x.
  let low = 0;
  let high = count - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (getX(points[mid] as T) <= x) low = mid;
    else high = mid;
  }

  const a = points[low] as T;
  const b = points[high] as T;
  const ax = getX(a);
  const bx = getX(b);
  if (bx === ax) return getY(b);

  const t = (x - ax) / (bx - ax);
  const ay = getY(a);
  return ay + (getY(b) - ay) * t;
}

/**
 * Validate that a curve is usable: at least one point, ascending `x`, all finite.
 * Returns a human-readable problem, or `null` when the curve is well formed.
 */
export function findCurveProblem<T>(points: readonly T[], getX: (point: T) => number, getY: (point: T) => number): string | null {
  if (points.length === 0) return 'curve has no points';
  let previousX = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < points.length; i++) {
    const point = points[i] as T;
    const x = getX(point);
    const y = getY(point);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return `point ${i} is not finite`;
    if (x <= previousX) return `point ${i} has x=${x}, which does not ascend past ${previousX}`;
    previousX = x;
  }
  return null;
}

/** Peak `y` on the curve and the `x` it occurs at. Points only, not between them. */
export function curvePeak<T>(
  points: readonly T[],
  getX: (point: T) => number,
  getY: (point: T) => number,
): { x: number; y: number } {
  let bestX = 0;
  let bestY = Number.NEGATIVE_INFINITY;
  for (const point of points) {
    const y = getY(point);
    if (y > bestY) {
      bestY = y;
      bestX = getX(point);
    }
  }
  return { x: bestX, y: bestY === Number.NEGATIVE_INFINITY ? 0 : bestY };
}
