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
import { deterministicSimRoll } from './engine.js';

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
 * The most of its forward speed a car may translate sideways, at ordinary driving pace.
 *
 * A car cannot crab: capping lateral speed at a fraction of forward speed makes that
 * true without a special case anywhere, since a stationary car's cap is zero however
 * generous the multiplier gets (see `lowSpeedAgility` below, which does get generous).
 * This is the ratio that behaviour settles back to once a car is going fast enough that
 * agility has faded out — everything from ordinary urban speed upward, which is most of
 * driving and is unchanged by any of this.
 */
export const MAX_LATERAL_TO_FORWARD_RATIO = 0.35;

/**
 * Extra lateral allowance at a crawl, on top of the ratio above, at `velocityMs = 0`.
 *
 * A car pulling out of a junction or a parking bay swings across in a tight arc — real
 * steering has far more authority at parking pace than it does doing sixty, because
 * cornering forces at a crawl are trivial next to the tyre's limit. Modelled as a bonus
 * that fades with speed rather than a second flat ratio, so there is one continuous
 * curve rather than a seam to feel between "slow" and "normal".
 */
const LOW_SPEED_AGILITY_BONUS = 5;

/**
 * Speed constant the low-speed bonus decays over, m/s.
 *
 * Chosen so the bonus has mostly burned off by ordinary urban speed: at 2 m/s (about
 * 7 km/h, a parking-lot crawl) the allowance alone already clears the fastest a car can
 * turn on handling and grip alone, and by 15 m/s (54 km/h) it has decayed to a fraction
 * of a percent — indistinguishable from `MAX_LATERAL_TO_FORWARD_RATIO` on its own. Nothing
 * about normal driving speed changes; only the crawl does.
 */
const LOW_SPEED_AGILITY_REFERENCE_MS = 2.5;

/**
 * How hard braking or accelerating already eats into what is left for a lane change.
 *
 * Cornering and driving/braking share one tyre friction budget — the classic "friction
 * circle" — so traction spent one way is not there to spend the other. `0.6` leaves a
 * floor of 40% of the usual lateral rate even with the tyres right at their longitudinal
 * limit: enough that a hard launch or a stab of the brakes visibly blunts a lane change
 * in progress, without a driver who is merely accelerating briskly finding the car
 * refuses to move across at all.
 */
const TRACTION_COUPLING_RATIO = 0.6;

/** Distance from the target, metres, at which the change is finished and snapped. */
export const LANE_ARRIVAL_EPSILON_M = 1e-4;

/** Steering beyond this counts as a deliberate lane change rather than a twitch. */
export const LANE_INTENT_STEER_THRESHOLD = 0.5;

/**
 * Forward speed, m/s, below which the steering axis does nothing at all.
 *
 * A car essentially standing still cannot meaningfully "change lane" — there is no
 * lateral authority to speak of at a dead stop, and `laneChangeSpeedMs`'s own
 * `forwardCap` already tapers toward zero as speed does. This is a hard floor under
 * that taper rather than a boundary shared with anything else: turning the car around
 * is its own deliberate action now (`direction.ts`'s `turnaroundModifier`), not
 * something this axis falls back to below some speed.
 */
export const LANE_INTENT_MIN_SPEED_MS = 0.8;

/**
 * How hard the steering axis is asking to move across the road, `-1..1`.
 *
 * **Relative to the car's own facing**, like a real steering wheel: turning it toward
 * yourself always means the same thing to the driver, whichever way the chassis happens
 * to be pointing. A wheel does not know or care which way the car is oriented in the
 * world, so "steer right" always fetches the same lane relative to the driver's seat —
 * which necessarily means it fetches the *opposite screen-space lane* once the car has
 * turned around. That is not a bug to iron out; it is the entire point of the driver's
 * seat staying put while the world outside the windshield flips.
 *
 * `-1` is up the screen, away from the camera; `+1` is down, toward it — both **before**
 * the facing multiply. `facing` is `Facing.Right` (`1`) or `Facing.Left` (`-1`), so
 * multiplying by it is the whole adjustment: pressing the same key throws the car the
 * same way relative to the driver, and the opposite way on screen, after a turnaround.
 *
 * Analog rather than a direction, so a part-pressed stick eases across and a held key
 * crosses at full pace — the position between lanes is a real place to be, not a
 * transient on the way to the next centreline.
 */
export function lateralIntentFromSteer(steer: number, velocityMs: number, facing: number): number {
  if (Math.abs(steer) < LANE_INTENT_STEER_THRESHOLD) return 0;
  if (Math.abs(velocityMs) < LANE_INTENT_MIN_SPEED_MS) return 0;
  return Math.max(-1, Math.min(1, steer)) * facing;
}

/**
 * Deterministic lateral steering pull and road-bump wander caused by badly damaged
 * suspension or tyres (`handlingInstability` in `0..1`).
 *
 * - Returns `0` for healthy/lightly worn cars (`instability <= 0`) or near standstill.
 * - Scales smoothly with speed so a bent alignment or blown tyre pulls harder at road
 *   speed and adds periodic tramlining tugs when severe, while staying clamped within
 *   `±0.65` so full counter-steer (`±1.0`) can always hold the car in its lane.
 */
export function computeDamagedSteeringDrift(input: {
  instability: number;
  velocityMs: number;
  tick: number;
}): number {
  const instability = clamp01(input.instability);
  const absSpeed = Math.abs(input.velocityMs);
  if (instability <= 0 || absSpeed < LANE_INTENT_MIN_SPEED_MS) return 0;

  const speedFactor = clamp01((absSpeed - LANE_INTENT_MIN_SPEED_MS) / 16);
  // Consistent alignment pull bias (bent suspension / flat tyre leans to one side).
  const pullSign = Math.round(instability * 100) % 2 === 0 ? 1 : -1;
  const steadyPull = pullSign * 0.26 * instability * speedFactor;

  // Periodic road-bump tramlining / wander jerks once damage is severe (> 0.35 instability).
  let wander = 0;
  if (instability > 0.35) {
    const windowIdx = Math.floor(input.tick / 30);
    const triggerRoll = deterministicSimRoll(windowIdx, 0x57414e44);
    const severeFrac = clamp01((instability - 0.35) / 0.65);
    if (triggerRoll < 0.22 + severeFrac * 0.45) {
      const dirRoll = deterministicSimRoll(windowIdx, 0x57444952);
      const wanderSign = dirRoll < 0.5 ? -1 : 1;
      const magRoll = deterministicSimRoll(windowIdx, 0x574d4147);
      wander = wanderSign * (0.18 + magRoll * 0.26) * instability * speedFactor;
    }
  }

  const total = steadyPull + wander;
  return total > 0.65 ? 0.65 : total < -0.65 ? -0.65 : total;
}

/**
 * Lateral speed a vehicle can manage right now, m/s.
 *
 * Four things scale it, in order of how much they matter:
 *
 *  1. **Handling** sets the ceiling a fully-committed lane change can reach at all —
 *     the car's own rating, unconditional on anything else.
 *  2. **Forward speed** decides how much of that ceiling is actually reachable, through
 *     `lowSpeedAgility` below: generous at a crawl, settling to the flat
 *     `MAX_LATERAL_TO_FORWARD_RATIO` by ordinary driving speed, and always zero at an
 *     exact standstill — a car cannot crab, whatever its other numbers say.
 *  3. **Grip** — road surface and weather, already resolved,
 *     never read a second time — scales the ceiling itself: placing the car precisely
 *     on ice ought to be slow and awkward.
 *  4. **Traction already spent** going forward or slowing down draws from the same tyre
 *     budget as a lane change, so a car near its longitudinal limit has less left over
 *     for one.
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
  /**
   * How much of the tyre's longitudinal grip budget is already in use, `0..1+` — the
   * same figure the HUD's tachometer gauge shades, from the same tick's driveline solve.
   * Above `1` the tyres are already sliding lengthwise and get no lateral credit at all.
   */
  longitudinalGripUtilisation: number;
  /**
   * Aerodynamic downforce divided by static vehicle weight (`aeroLoadN / (m * g)`).
   * Zero on stock road cars; sharpens high-speed lateral authority when wings/diffusers
   * press the tyres harder into the road.
   */
  aeroLoadFraction?: number;
}): number {
  const rating = clamp01(input.handling / 100);
  const fromHandling =
    LANE_CHANGE_MIN_SPEED_MS + (LANE_CHANGE_MAX_SPEED_MS - LANE_CHANGE_MIN_SPEED_MS) * rating;
  const aeroGripBoost = 1 + Math.min(0.45, Math.max(0, input.aeroLoadFraction ?? 0) * 0.5);

  const gripRatio =
    input.referenceFrictionCoefficient <= 0
      ? 1
      : clamp01(input.peakFrictionCoefficient / input.referenceFrictionCoefficient);

  const speed = Math.abs(input.velocityMs);
  // Rational Taylor decay matching e^(-x) for x >= 0 without Math.exp, keeping lateral
  // integration bit-identical across JavaScript engines.
  const x = speed / LOW_SPEED_AGILITY_REFERENCE_MS;
  const x2 = x * x;
  const decay = 1 / (1 + x + 0.5 * x2 + (x2 * x) / 6 + (x2 * x2) / 24);
  const lowSpeedAgility = 1 + LOW_SPEED_AGILITY_BONUS * decay;
  const forwardCap = speed * MAX_LATERAL_TO_FORWARD_RATIO * lowSpeedAgility;

  const tractionHeadroom = 1 - TRACTION_COUPLING_RATIO * clamp01(input.longitudinalGripUtilisation);

  return Math.min(fromHandling * aeroGripBoost * gripRatio, forwardCap) * tractionHeadroom;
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
 * A *band*, not a pair of destinations. A car may sit anywhere across the carriageway,
 * including straddling two lanes, so the sim is told how far it may go either way and
 * moves freely inside that — the same shape the avatar's walkable band has, for the
 * same reason. Which lane the car then counts as being in, and what that lane permits,
 * is `@carstasy/region-schema`'s business and is re-resolved from the position it ends
 * up at, not decided in advance.
 *
 * `currentLaneY` is still here because the *renderer* and the audio want to know which
 * lane the car belongs to; the sim itself no longer steers toward it.
 */
export interface LaneEnvironment {
  /** World y of the lane centreline the vehicle currently belongs to. */
  currentLaneY: number;
  /** Furthest up the screen the vehicle may go, or `null` to pin it where it is. */
  lateralMinY: number | null;
  /** Furthest down the screen the vehicle may go, or `null`. */
  lateralMaxY: number | null;
}

/** A vehicle on a single-lane test strip, which is the Phase 1 world. */
export const SINGLE_LANE_ENVIRONMENT: Readonly<LaneEnvironment> = Object.freeze({
  currentLaneY: 0,
  lateralMinY: null,
  lateralMaxY: null,
});
