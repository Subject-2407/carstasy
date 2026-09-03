/**
 * Roads and lanes (SRS §9.2–9.3).
 *
 * **Lanes are data, not paint** (CLAUDE.md invariant 5). Everything a lane means —
 * where it is, which way it runs, how fast, what may drive on it, what it connects to
 * — is declared here. Nothing infers navigation from graphics, and the road sprites
 * are only what gets drawn over this.
 *
 * A lane's world position is *derived*, never authored. Lanes carry an `index`; the
 * centreline comes from the road's baseline plus that index times `LANE_SPACING_M`.
 * Authoring a y per lane would be a second representation of the same fact, and the
 * two would eventually disagree by a pixel that nobody could explain.
 */

import { DEFAULT_LANE_WIDTH_M, LANE_SPACING_M } from '@carstasy/game-data';
import type {
  Facing,
  LaneId,
  LaneLinkKind,
  NodeId,
  RoadId,
  RoadKind,
  SurfaceType,
  VehicleCategory,
} from '@carstasy/shared-types';

/**
 * A connection from one lane to another (SRS §9.3).
 *
 * Adjacency is declared rather than computed from geometry. Two lanes can be a metre
 * apart with a kerb, a barrier or an oncoming carriageway between them, and only the
 * region author knows which — so a vehicle may only move between lanes that say they
 * are connected.
 */
export interface LaneLink {
  to: LaneId;
  kind: LaneLinkKind;
  /**
   * Junction this link passes through, when it is not a direct one.
   * Required for `junction` links and meaningless on `adjacent` ones.
   */
  viaNode?: NodeId;
  /**
   * Minimum vehicle handling rating, `0..100`, needed to take this link.
   *
   * The hook P2-T2 gates lane changes on. Absent means no requirement; a wide
   * boulevard lane change asks nothing, threading a merge at speed asks a lot.
   */
  minHandling?: number;
}

/** One lane of one road (SRS §9.3). */
export interface Lane {
  id: LaneId;
  /**
   * Position across the road, counting from the road's baseline.
   *
   * `0` is the baseline lane and higher indices are further down the screen, which in
   * a side view means *nearer the camera*. Indices need not start at zero and need
   * not be contiguous — a road with a central reservation simply skips one.
   */
  index: number;
  /** Which way traffic runs. `Facing.Right` is `+x`. Never assumed (invariant 4). */
  direction: Facing;
  /** Overrides the road's limit for this lane. */
  speedLimitKph?: number;
  /** Vertical extent of the lane's occupancy band, metres. Defaults to the spacing. */
  widthM?: number;
  /** Overrides the road's surface for this lane — a gravel shoulder, say. */
  surface?: SurfaceType;
  /**
   * Vehicle categories permitted here. Absent means all of them.
   * A bus lane or a truck-only ramp is expressed with this, not with new code.
   */
  allowedVehicleCategories?: readonly VehicleCategory[];
  /** Junctions this lane can be entered from. */
  entryNodes?: readonly NodeId[];
  /** Junctions this lane leaves through. */
  exitNodes?: readonly NodeId[];
  /** Lanes reachable from this one, and on what terms. */
  links?: readonly LaneLink[];
  /** Event ids that may not use this lane. Absent means no restriction. */
  excludedFromEventIds?: readonly string[];
}

/** A stretch of road carrying one or more lanes (SRS §9.2). */
export interface Road {
  id: RoadId;
  /** Human-readable, for tooling and debug overlays. Never shown as gameplay text. */
  name?: string;
  kind: RoadKind;
  /** World x where the road starts, metres. */
  startM: number;
  /** World x where the road ends, metres. Must be greater than `startM`. */
  endM: number;
  /**
   * World y of lane index 0's centreline, metres.
   *
   * The single anchor for the whole road: move this and every lane moves with it,
   * keeping their spacing exactly.
   */
  baselineY: number;
  /** Base driving surface. Weather conditions it at runtime via `SurfaceState`. */
  surface: SurfaceType;
  speedLimitKph: number;
  lanes: readonly Lane[];
}

/** A junction where lanes meet (SRS §9.3 "connection to intersections"). */
export interface RoadNode {
  id: NodeId;
  /** World position of the junction, metres. */
  xM: number;
  yM: number;
  /** Lanes that meet here. Traversal between them is by lane links, not by proximity. */
  laneIds: readonly LaneId[];
}

// ---------------------------------------------------------------------------
// Derived geometry — the only place lane positions are computed
// ---------------------------------------------------------------------------

/** World y of a lane's centreline, metres. */
export function laneCentreY(road: Road, lane: Lane): number {
  return road.baselineY + lane.index * LANE_SPACING_M;
}

/**
 * The lane whose centreline falls closest to a given world y.
 *
 * Unlike `laneAtPosition` (which answers "is this point *in* a lane", exactly, and can
 * say no), this always returns one of the road's own lanes — for callers that need a
 * best-effort placement rather than an exact-band test, such as remapping a vehicle's
 * lateral position onto a road with a different lane count when it crosses into
 * another area (SRS §6.1.2, P2A-T4/T14).
 */
export function nearestLane(road: Road, lateralM: number): Lane {
  return [...road.lanes].sort(
    (a, b) =>
      Math.abs(laneCentreY(road, a) - lateralM) - Math.abs(laneCentreY(road, b) - lateralM),
  )[0] as Lane;
}

/** Vertical extent of a lane's occupancy band, metres. */
export function laneWidth(lane: Lane): number {
  return lane.widthM ?? DEFAULT_LANE_WIDTH_M;
}

/** The band, in world metres, a vehicle must be within to count as in this lane. */
export function laneBand(road: Road, lane: Lane): { topY: number; bottomY: number } {
  const centre = laneCentreY(road, lane);
  const half = laneWidth(lane) / 2;
  return { topY: centre - half, bottomY: centre + half };
}

/** The lane's effective speed limit, falling back to the road's. */
export function laneSpeedLimitKph(road: Road, lane: Lane): number {
  return lane.speedLimitKph ?? road.speedLimitKph;
}

/** The lane's effective surface, falling back to the road's. */
export function laneSurface(road: Road, lane: Lane): SurfaceType {
  return lane.surface ?? road.surface;
}

/** Whether a vehicle category may use this lane. Absent restrictions permit all. */
export function laneAdmits(lane: Lane, category: VehicleCategory): boolean {
  return lane.allowedVehicleCategories === undefined
    ? true
    : lane.allowedVehicleCategories.includes(category);
}

/** Length of a road along x, metres. */
export function roadLength(road: Road): number {
  return road.endM - road.startM;
}

/** Whether a world x falls within a road's extent. */
export function roadContainsX(road: Road, xM: number): boolean {
  return xM >= road.startM && xM <= road.endM;
}
