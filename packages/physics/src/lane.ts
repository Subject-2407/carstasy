/**
 * Lateral motion: crossing from one lane to the next (P2-T2).
 *
 * This module knows nothing about roads. It is told the world y the vehicle is
 * heading for and how well the car handles, and it moves the car there. Deciding
 * *whether* a lane change is allowed — that the lanes are linked, that the vehicle's
 * category is admitted, that its handling clears the link's bar — belongs to
 * `@carstasy/region-schema`, which owns the network.
 *
 * That split is deliberate and load-bearing: it is why `packages/physics` needs no
 * dependency on the region data model, and why the sim stays a pure function of
 * `(state, input, model, environment)` with the road arriving as three numbers in the
 * environment rather than as a graph to walk.
 *
 * Handling appears twice in a lane change and means something different each time.
 * In region-schema it decides *permission*: a link may demand a rating before it can
 * be taken at all. Here it decides *pace*: a car allowed into a lane still has to get
 * there, and a nimble one gets there sooner.
 */

import { clamp01 } from '@carstasy/utilities';

/**
 * Lateral speed, m/s, of a car with a handling rating of zero.
 *
 * 0.8 m/s crosses the 1.25 m between lanes in a little over a second and a half —
 * deliberate, ponderous, and exactly what the bottom of the rating scale should feel
 * like when a gap closes.
 */
export const LANE_CHANGE_MIN_SPEED_MS = 0.8;

/** Lateral speed, m/s, at a handling rating of 100. Crosses in about 0.57 s. */
export const LANE_CHANGE_MAX_SPEED_MS = 2.2;

/**
 * The most of its forward speed a car may translate sideways.
 *
 * A car cannot crab. Capping lateral speed at a fraction of forward speed makes that
 * true without a special case anywhere: a stationary car's cap is zero, so it simply
 * cannot change lanes, and a car crawling out of a junction eases across rather than
 * snapping. Above about 3.6 m/s the cap stops binding and handling alone sets the
 * pace, which is where all normal driving happens.
 */
export const MAX_LATERAL_TO_FORWARD_RATIO = 0.35;

/** Distance from the target, metres, at which the change is finished and snapped. */
export const LANE_ARRIVAL_EPSILON_M = 1e-4;

/**
 * Lateral speed a vehicle can manage right now, m/s.
 *
 * Three things scale it, in order of how much they matter: the handling rating, the
 * car's own forward speed, and the grip under it. The grip term is the one that could
 * be argued away, and it is here because a lane change is a demand on the tyres like
 * any other — placing the car precisely on ice ought to be slow and awkward, and this
 * is the cheapest honest way to say so. It comes from the already-resolved grip
 * (CLAUDE.md invariant 6), never from a weather condition read a second time.
 */
export function laneChangeSpeedMs(input: {
  /** Vehicle handling rating, `0..100`. */
  handling: number;
  /** Signed velocity along world x, m/s. */
  velocityMs: number;
  /** Peak friction available now, after surface and weather. */
  peakFrictionCoefficient: number;
  /** The tyre's own peak friction, as the dry-asphalt reference. */
  referenceFrictionCoefficient: number;
}): number {
  const rating = clamp01(input.handling / 100);
  const fromHandling =
    LANE_CHANGE_MIN_SPEED_MS + (LANE_CHANGE_MAX_SPEED_MS - LANE_CHANGE_MIN_SPEED_MS) * rating;

  const gripRatio =
    input.referenceFrictionCoefficient <= 0
      ? 1
      : clamp01(input.peakFrictionCoefficient / input.referenceFrictionCoefficient);

  const forwardCap = Math.abs(input.velocityMs) * MAX_LATERAL_TO_FORWARD_RATIO;
  return Math.min(fromHandling * gripRatio, forwardCap);
}

export interface LateralStepResult {
  /** World y after this tick. */
  lateralM: number;
  /** Whether the vehicle reached its target on this tick. */
  arrived: boolean;
}

/**
 * Move a vehicle toward its lane target by one tick.
 *
 * Constant-rate rather than eased. An ease-in-out would look marginally smoother, but
 * it needs the *start* of the change in the state to compute progress from, and every
 * extra field in the state is another thing a replay has to reproduce exactly. A
 * constant rate needs nothing but where the car is and where it is going.
 */
export function stepLateral(
  lateralM: number,
  targetLateralM: number,
  speedMs: number,
  deltaSeconds: number,
): LateralStepResult {
  const remaining = targetLateralM - lateralM;
  if (Math.abs(remaining) <= LANE_ARRIVAL_EPSILON_M) {
    return { lateralM: targetLateralM, arrived: true };
  }

  const step = speedMs * deltaSeconds;
  if (step >= Math.abs(remaining)) {
    return { lateralM: targetLateralM, arrived: true };
  }
  return { lateralM: lateralM + Math.sign(remaining) * step, arrived: false };
}

/**
 * The lane geometry a vehicle's tick needs, resolved by whoever owns the region.
 *
 * Three numbers, and the sim asks for nothing else. `laneUpY` and `laneDownY` are
 * already the answer to "may I, and if so where to" — a `null` covers every reason a
 * change is refused, from there being no lane to the car not handling well enough,
 * and the sim neither knows nor needs to know which.
 */
export interface LaneEnvironment {
  /** World y of the lane centreline the vehicle currently belongs to. */
  currentLaneY: number;
  /** Where a lane change up the screen would go, or `null` if it is refused. */
  laneUpY: number | null;
  /** Where a lane change down the screen would go, or `null` if it is refused. */
  laneDownY: number | null;
}

/** A vehicle on a single-lane test strip, which is the Phase 1 world. */
export const SINGLE_LANE_ENVIRONMENT: Readonly<LaneEnvironment> = Object.freeze({
  currentLaneY: 0,
  laneUpY: null,
  laneDownY: null,
});
