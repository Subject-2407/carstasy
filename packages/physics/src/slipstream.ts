/**
 * Drafting (Vehicle Feature Design §38).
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
 * where it came from (CLAUDE.md invariant 6).
 *
 * ## Why it stays subtle
 *
 * Real slipstreaming at racing speed is worth more than the ceiling used here. A large
 * effect turns every race into a rubber band — the car behind always closes, and
 * position stops being something you earn. Big enough to reward a driver who holds a
 * line, small enough that it never overtakes for them.
 */

import {
  SLIPSTREAM_LATERAL_TOLERANCE_M,
  SLIPSTREAM_MAX_DRAG_REDUCTION,
  SLIPSTREAM_MIN_SPEED_MS,
  SLIPSTREAM_RANGE_BODY_LENGTHS,
} from '@carstasy/game-data';
import { clamp01 } from '@carstasy/utilities';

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
}

/**
 * How much of the follower's drag one leading vehicle removes, `0..1`.
 *
 * Zero unless all four conditions hold: both moving the same way, both moving fast
 * enough for drag to matter at all, the leader genuinely ahead, and the two roughly in
 * line across the road. Two cars in adjacent lanes are side by side, and neither is in
 * the other's wake.
 */
export function computeSlipstreamFraction(
  follower: SlipstreamCandidate,
  leader: SlipstreamCandidate,
): number {
  const speedMs = Math.abs(follower.velocityMs);
  if (speedMs < SLIPSTREAM_MIN_SPEED_MS) return 0;

  // Travelling the same way. A car coming the other way leaves no usable wake.
  const direction = follower.velocityMs > 0 ? 1 : -1;
  if (leader.velocityMs * direction <= 0) return 0;

  // Ahead, measured in the direction of travel.
  const aheadM = (leader.positionM - follower.positionM) * direction;
  if (aheadM <= 0) return 0;

  const rangeM = leader.bodyLengthM * SLIPSTREAM_RANGE_BODY_LENGTHS;
  if (aheadM >= rangeM) return 0;

  const lateralGapM = Math.abs(leader.lateralM - follower.lateralM);
  if (lateralGapM >= SLIPSTREAM_LATERAL_TOLERANCE_M) return 0;

  /*
   * Three independent falloffs, multiplied.
   *
   * Distance is the obvious one. Lateral alignment is what makes "tuck in behind them"
   * a skill rather than "be nearby". The speed term exists because drag scales with the
   * square of speed, so at town pace there is nothing worth sheltering from — without
   * it, a queue of cars crawling in traffic would quietly hand the back of the queue a
   * physics advantage.
   */
  const distanceFactor = 1 - aheadM / rangeM;
  const alignmentFactor = 1 - lateralGapM / SLIPSTREAM_LATERAL_TOLERANCE_M;
  const speedFactor = clamp01((speedMs - SLIPSTREAM_MIN_SPEED_MS) / SLIPSTREAM_MIN_SPEED_MS);

  return SLIPSTREAM_MAX_DRAG_REDUCTION * distanceFactor * alignmentFactor * speedFactor;
}

/**
 * The best shelter available from a field of vehicles.
 *
 * The best, not the sum. Wakes do not stack — a car sitting in a train of three is in
 * one hole in the air, not three — and adding them would make a queue of traffic
 * accelerate itself.
 */
export function bestSlipstreamFraction(
  follower: SlipstreamCandidate,
  others: readonly SlipstreamCandidate[],
): number {
  let best = 0;
  for (const leader of others) {
    const fraction = computeSlipstreamFraction(follower, leader);
    if (fraction > best) best = fraction;
  }
  return best;
}
