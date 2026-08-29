/**
 * Lane occupancy and lane-change legality (P2-T2).
 *
 * The other half of "lanes are data, not paint": having declared the network, this is
 * how a running game *asks questions of it*. Which lane is this vehicle in. Is there a
 * lane that way. May this car go there.
 *
 * All of it is pure: region data and a vehicle's numbers in, an answer out. No
 * simulation state, no clock, no randomness — because the client asks these questions
 * to predict a lane change and the server asks the same ones to authorise it, and the
 * two have to reach the same answer (CLAUDE.md invariant 1).
 *
 * The *motion* of a lane change belongs to `@carstasy/physics`, which knows nothing
 * about roads. It is told a target y and a handling rating and integrates toward it.
 * That split is why physics needs no dependency on this package.
 */

import type { VehicleCategory } from '@carstasy/shared-types';
import type { RegionDefinition } from './definition.js';
import type { Lane, LaneLink, Road } from './road.js';
import { laneAdmits, laneBand, laneCentreY, roadContainsX } from './road.js';

/** A lane, and the road that owns it. */
export interface LanePlacement {
  road: Road;
  lane: Lane;
}

/** Why a requested lane change cannot happen. */
export type LaneChangeRefusal =
  /** Nothing lies that way on this road. */
  | 'no_such_lane'
  /**
   * A lane is there, but the data does not connect the two.
   *
   * Adjacency is authored, not inferred from distance: two lanes a metre apart may
   * have a kerb, a barrier or an oncoming carriageway between them, and only the
   * region knows which.
   */
  | 'not_linked'
  /** The target lane does not admit this vehicle's category. */
  | 'category_barred'
  /** The vehicle's handling rating is below what the link demands. */
  | 'insufficient_handling';

export interface LaneChangeAllowed {
  ok: true;
  target: LanePlacement;
  /** World y the vehicle is heading for. */
  targetY: number;
  /** The link taken, so a caller can report what it demanded. */
  link: LaneLink;
  /**
   * Whether the target runs against the vehicle's direction of travel.
   *
   * Not a refusal. Pulling out to overtake into oncoming traffic is a real driving
   * decision and the game should let a player make it — and regret it. Reported so
   * the HUD can warn and so traffic can react.
   */
  entersOncoming: boolean;
}

export interface LaneChangeRefused {
  ok: false;
  reason: LaneChangeRefusal;
  /** The lane that was refused, when there was one. */
  target?: LanePlacement;
  /** For `insufficient_handling`, what the link asked for. */
  requiredHandling?: number;
}

export type LaneChangeResult = LaneChangeAllowed | LaneChangeRefused;

export interface LaneChangeRequest {
  /** Where the vehicle is now. */
  from: LanePlacement;
  /**
   * `-1` moves up the screen — away from the camera, toward a lower lane index.
   * `+1` moves down the screen, toward the camera.
   */
  towards: -1 | 1;
  /** The vehicle's handling rating, `0..100`. */
  handling: number;
  category: VehicleCategory;
  /** Direction of travel, so the result can flag an oncoming lane. */
  travelDirection: -1 | 1;
}

// ---------------------------------------------------------------------------
// Occupancy
// ---------------------------------------------------------------------------

/**
 * The lane a world y falls in on a given road, or `null` between or beyond them.
 *
 * Bands meet without overlapping, so a y is in at most one lane — except exactly on a
 * boundary, where the lower index wins. Being off the road entirely is a real answer,
 * not an error: a spinning car crosses a kerb.
 */
export function laneAt(road: Road, yM: number): Lane | null {
  let best: Lane | null = null;
  for (const lane of road.lanes) {
    const band = laneBand(road, lane);
    if (yM < band.topY || yM > band.bottomY) continue;
    if (best === null || lane.index < best.index) best = lane;
  }
  return best;
}

/** The lane a world position falls in, searched across every road in the region. */
export function laneAtPosition(
  definition: RegionDefinition,
  xM: number,
  yM: number,
): LanePlacement | null {
  for (const road of definition.roads) {
    if (!roadContainsX(road, xM)) continue;
    const lane = laneAt(road, yM);
    if (lane !== null) return { road, lane };
  }
  return null;
}

/** How far a vehicle sits from its lane's centreline, metres. Signed, down-positive. */
export function laneOffset(placement: LanePlacement, yM: number): number {
  return yM - laneCentreY(placement.road, placement.lane);
}

/** Whether a vehicle at this y is within the lane's occupancy band. */
export function isInLane(placement: LanePlacement, yM: number): boolean {
  const band = laneBand(placement.road, placement.lane);
  return yM >= band.topY && yM <= band.bottomY;
}

/** Whether a vehicle travelling this way is going against its lane's direction. */
export function isWrongWay(placement: LanePlacement, travelDirection: -1 | 1): boolean {
  return placement.lane.direction !== travelDirection;
}

// ---------------------------------------------------------------------------
// Lane changes
// ---------------------------------------------------------------------------

/** The lane one step `towards` from this one on the same road, by index. */
export function neighbourLane(placement: LanePlacement, towards: -1 | 1): Lane | null {
  const wanted = placement.lane.index + towards;
  let best: Lane | null = null;
  for (const lane of placement.road.lanes) {
    if (lane.index === wanted) return lane;
    /*
     * A road may skip an index — a central reservation is expressed as a gap — so
     * fall back to the nearest lane in that direction rather than reporting nothing.
     */
    const delta = (lane.index - placement.lane.index) * towards;
    if (delta <= 0) continue;
    if (best === null || (lane.index - placement.lane.index) * towards < (best.index - placement.lane.index) * towards) {
      best = lane;
    }
  }
  return best;
}

/**
 * Decide whether a lane change may happen, and where it goes.
 *
 * The handling gate lives here, at the single point where a lane change is authorised,
 * so client prediction and server authority cannot apply it differently. Handling also
 * decides how *fast* the car crosses, but that is the physics package's business — a
 * car with the handling to be allowed into a lane still takes time to get there.
 */
export function resolveLaneChange(request: LaneChangeRequest): LaneChangeResult {
  const { from, towards, handling, category, travelDirection } = request;

  const lane = neighbourLane(from, towards);
  if (lane === null) return { ok: false, reason: 'no_such_lane' };

  const target: LanePlacement = { road: from.road, lane };

  const link = (from.lane.links ?? []).find(
    (candidate) => candidate.to === lane.id && candidate.kind !== 'junction',
  );
  if (link === undefined) {
    return { ok: false, reason: 'not_linked', target };
  }

  if (!laneAdmits(lane, category)) {
    return { ok: false, reason: 'category_barred', target };
  }

  const required = link.minHandling;
  if (required !== undefined && handling < required) {
    return { ok: false, reason: 'insufficient_handling', target, requiredHandling: required };
  }

  return {
    ok: true,
    target,
    targetY: laneCentreY(from.road, lane),
    link,
    entersOncoming: lane.direction !== travelDirection,
  };
}

/**
 * Both neighbours of a lane, resolved in one call.
 *
 * The shape the simulation wants: a vehicle's step is handed the y it would move to
 * in each direction, or `null`, and needs no further knowledge of the road network.
 */
export function laneChangeTargets(
  request: Omit<LaneChangeRequest, 'towards'>,
): { upY: number | null; downY: number | null } {
  const up = resolveLaneChange({ ...request, towards: -1 });
  const down = resolveLaneChange({ ...request, towards: 1 });
  return {
    upY: up.ok ? up.targetY : null,
    downY: down.ok ? down.targetY : null,
  };
}
