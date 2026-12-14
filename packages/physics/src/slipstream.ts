/**
 * Drafting.
 *
 * A vehicle punches a hole in the air and leaves a tube of slower-moving air behind
 * it. Sit in that tube and your own drag falls. That is the entire mechanic, and in a
 * side-view game it is unusually legible: "get right behind them and you close" is
 * something a player works out in one race without being told.
 *
 * ## Why this is not inside `stepVehicle`
 *
 * The sim runs one vehicle. It has no idea another exists, and giving it one would mean
 * handing every step the whole world — which is exactly the coupling that makes a
 * simulation impossible to replay in isolation. So the functions here are for the
 * **caller**, which does own the world: it works out the shelter each vehicle is
 * getting and puts the answer on that vehicle's `VehicleEnvironment`, the same way it
 * already resolves the surface and the lane. The sim reads a number and never asks
 * where it came from.
 *
 * ## Why it stays subtle
 *
 * Real slipstreaming at racing speed is worth more than the ceiling used here. A large
 * effect turns every race into a rubber band — the car behind always closes, and
 * position stops being something you earn. Big enough to reward a driver who holds a
 * line, small enough that it never overtakes for them.
 */

import {
  SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION,
  SLIPSTREAM_CHAIN_SECONDARY_WEIGHT,
  SLIPSTREAM_DRAG_AREA_SCALE_MAX,
  SLIPSTREAM_DRAG_AREA_SCALE_MIN,
  SLIPSTREAM_LATERAL_TOLERANCE_M,
  SLIPSTREAM_MAX_DRAG_REDUCTION,
  SLIPSTREAM_MIN_SPEED_MS,
  SLIPSTREAM_RANGE_BODY_LENGTHS,
  SLIPSTREAM_WAKE_FILL_MAX_DRAG_REDUCTION,
  SLIPSTREAM_WAKE_FILL_RANGE_BODY_LENGTHS,
} from '@carstasy/game-data';
import { clamp, clamp01 } from '@carstasy/utilities';

/**
 * What the caller has to know about a vehicle to work out shelter.
 *
 * Deliberately not a `VehicleSimState`: the leading vehicle might be an NPC, a remote
 * player interpolated from the network, or a static obstacle, and none of those has a
 * full sim state to offer.
 */
export interface SlipstreamCandidate {
  positionM: number;
  lateralM: number;
  velocityMs: number;
  /** How big a hole it leaves. A truck shelters far more than a hatchback. */
  bodyLengthM: number;
  /**
   * Optional aerodynamic drag area (`Cd * A`, m²). When present on both vehicles,
   * scales wake strength by `source / target` within canonical bounds so a boxy
   * truck shelters a sleek sedan more than a compact shelters a truck.
   */
  dragAreaM2?: number;
}

/**
 * Deterministic convex distance falloff (`0.5t + 0.5t²`), where `t = 1 - gap / range`.
 *
 * Pure multiply-add rather than `Math.pow` so results stay bit-identical across JS
 * engines. Matches `t^1.5` closely: strong right behind the bumper, tapering gently
 * toward the tail of the wake.
 */
function convexDistanceFactor(gapM: number, rangeM: number): number {
  const t = 1 - gapM / rangeM;
  return t * (0.5 + 0.5 * t);
}

/** Optional frontal-area ratio multiplier, clamped to canonical bounds. */
function dragAreaScale(sourceDragAreaM2: number | undefined, targetDragAreaM2: number | undefined): number {
  if (
    sourceDragAreaM2 === undefined ||
    targetDragAreaM2 === undefined ||
    sourceDragAreaM2 <= 0 ||
    targetDragAreaM2 <= 0
  ) {
    return 1;
  }
  return clamp(
    sourceDragAreaM2 / targetDragAreaM2,
    SLIPSTREAM_DRAG_AREA_SCALE_MIN,
    SLIPSTREAM_DRAG_AREA_SCALE_MAX,
  );
}

/**
 * How much of the follower's drag one leading vehicle removes, `0..1`.
 *
 * Zero unless all conditions hold: both moving the same way and fast enough for a
 * wake to form, the follower's front bumper genuinely behind the leader's rear bumper
 * (never side-by-side), within bumper-to-bumper wake range, and aligned laterally
 * within `SLIPSTREAM_LATERAL_TOLERANCE_M`.
 */
export function computeSlipstreamFraction(
  follower: SlipstreamCandidate,
  leader: SlipstreamCandidate,
): number {
  const followerSpeedMs = Math.abs(follower.velocityMs);
  const leaderSpeedMs = Math.abs(leader.velocityMs);
  const effectiveSpeedMs = Math.min(followerSpeedMs, leaderSpeedMs);
  if (effectiveSpeedMs < SLIPSTREAM_MIN_SPEED_MS) return 0;

  // Travelling the same way. A car coming the other way leaves no usable wake.
  const direction = follower.velocityMs > 0 ? 1 : -1;
  if (leader.velocityMs * direction <= 0) return 0;

  // Bumper-to-bumper gap in the direction of travel. Side-by-side cars (`gapM < 0`)
  // are beside each other, not in each other's wake.
  const centreAheadM = (leader.positionM - follower.positionM) * direction;
  const gapM = centreAheadM - (leader.bodyLengthM + follower.bodyLengthM) / 2;
  if (gapM < 0) return 0;

  const rangeM = leader.bodyLengthM * SLIPSTREAM_RANGE_BODY_LENGTHS;
  if (gapM >= rangeM) return 0;

  const lateralGapM = Math.abs(leader.lateralM - follower.lateralM);
  if (lateralGapM >= SLIPSTREAM_LATERAL_TOLERANCE_M) return 0;

  const distanceFactor = convexDistanceFactor(gapM, rangeM);
  const alignmentFactor = 1 - lateralGapM / SLIPSTREAM_LATERAL_TOLERANCE_M;
  const speedFactor = clamp01(
    (effectiveSpeedMs - SLIPSTREAM_MIN_SPEED_MS) / SLIPSTREAM_MIN_SPEED_MS,
  );
  const sizeScale = dragAreaScale(leader.dragAreaM2, follower.dragAreaM2);

  return Math.min(
    SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION,
    SLIPSTREAM_MAX_DRAG_REDUCTION * sizeScale * distanceFactor * alignmentFactor * speedFactor,
  );
}

/**
 * How much of the leading vehicle's base drag a closely tucked follower removes by
 * filling its low-pressure rear wake ("wake fill" / tandem draft), `0..1`.
 *
 * Much shorter reach and smaller ceiling than forward drafting, so a pair or train
 * running nose-to-tail moves slightly quicker than a solo car without turning loose
 * traffic into a speed boost.
 */
export function computeWakeFillFraction(
  leader: SlipstreamCandidate,
  follower: SlipstreamCandidate,
): number {
  const leaderSpeedMs = Math.abs(leader.velocityMs);
  const followerSpeedMs = Math.abs(follower.velocityMs);
  const effectiveSpeedMs = Math.min(leaderSpeedMs, followerSpeedMs);
  if (effectiveSpeedMs < SLIPSTREAM_MIN_SPEED_MS) return 0;

  const direction = leader.velocityMs > 0 ? 1 : -1;
  if (follower.velocityMs * direction <= 0) return 0;

  // Bumper-to-bumper gap behind the leader.
  const centreBehindM = (leader.positionM - follower.positionM) * direction;
  const gapM = centreBehindM - (leader.bodyLengthM + follower.bodyLengthM) / 2;
  if (gapM < 0) return 0;

  const rangeM = leader.bodyLengthM * SLIPSTREAM_WAKE_FILL_RANGE_BODY_LENGTHS;
  if (gapM >= rangeM) return 0;

  const lateralGapM = Math.abs(leader.lateralM - follower.lateralM);
  if (lateralGapM >= SLIPSTREAM_LATERAL_TOLERANCE_M) return 0;

  const distanceFactor = convexDistanceFactor(gapM, rangeM);
  const alignmentFactor = 1 - lateralGapM / SLIPSTREAM_LATERAL_TOLERANCE_M;
  const speedFactor = clamp01(
    (effectiveSpeedMs - SLIPSTREAM_MIN_SPEED_MS) / SLIPSTREAM_MIN_SPEED_MS,
  );
  const sizeScale = dragAreaScale(follower.dragAreaM2, leader.dragAreaM2);

  return Math.min(
    SLIPSTREAM_WAKE_FILL_MAX_DRAG_REDUCTION * SLIPSTREAM_DRAG_AREA_SCALE_MAX,
    SLIPSTREAM_WAKE_FILL_MAX_DRAG_REDUCTION * sizeScale * distanceFactor * alignmentFactor * speedFactor,
  );
}

/**
 * Total drag shelter available to `subject` from a field of surrounding vehicles.
 *
 * Supports multi-car drafting trains ("chain slipstream") with diminishing returns:
 * forward wakes are sorted strongest-first and blended geometrically (`1, w, w², ...`)
 * rather than summed linearly, and the single closest aligned follower behind the
 * subject can contribute rear wake-fill. The combined total is capped at
 * `SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION`.
 */
export function bestSlipstreamFraction(
  subject: SlipstreamCandidate,
  others: readonly SlipstreamCandidate[],
): number {
  const forwardWakes: number[] = [];
  let bestWakeFill = 0;

  for (const other of others) {
    const forward = computeSlipstreamFraction(subject, other);
    if (forward > 0) {
      forwardWakes.push(forward);
    } else {
      const wakeFill = computeWakeFillFraction(subject, other);
      if (wakeFill > bestWakeFill) bestWakeFill = wakeFill;
    }
  }

  let forwardTotal = 0;
  if (forwardWakes.length === 1) {
    forwardTotal = forwardWakes[0]!;
  } else if (forwardWakes.length > 1) {
    forwardWakes.sort((a, b) => b - a);
    let weight = 1;
    for (const wake of forwardWakes) {
      forwardTotal += wake * weight;
      weight *= SLIPSTREAM_CHAIN_SECONDARY_WEIGHT;
    }
  }

  return Math.min(SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION, forwardTotal + bestWakeFill);
}
