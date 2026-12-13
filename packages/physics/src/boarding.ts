/**
 * Getting in and out of a vehicle (P2-T7).
 *
 * The question this answers is "which car, and which seat" — and it is answered here,
 * once, because the client asks it to put a prompt on screen and the server asks it to
 * authorise the boarding, and a prompt that offers a seat the server then refuses is
 * worse than no prompt at all.
 *
 * Pure and headless like everything else in this package: vehicles and their current
 * occupancy in, an offer or `null` out. Ownership and permission are *inputs* —
 * resolved by whoever knows about the player's garage — because the sim has no
 * business reading a database and the answer must be the server's either way.
 */

import { AVATAR_VEHICLE_REACH_M, PIXELS_PER_METER } from '@carstasy/game-data';
import { Facing, SeatRole } from '@carstasy/shared-types';
import type { SeatOccupancy, VehicleId, VehicleSeats } from '@carstasy/shared-types';
import {
  AVATAR_BODY_WIDTH_M,
  AVATAR_LATERAL_EXTENT_M,
  VEHICLE_PEDESTRIAN_LATERAL_FAR_EXTENT_M,
  VEHICLE_PEDESTRIAN_LATERAL_NEAR_EXTENT_M,
  avatarCollisionBody,
  resolveGroundPlaneCollision,
} from './collision.js';
import type { CollisionBody } from './collision.js';

export type DriverSide = 'left' | 'right';

/** Seat index of the driver's seat. Passengers run upward from one. */
export const DRIVER_SEAT_INDEX = 0;

/**
 * Tight reach radius around a vehicle's door sprite for entering, metres (~54 px).
 *
 * Keeps boarding anchored to the actual door area (standing right beside the door on
 * either side) rather than letting the player board from the bumpers or an adjacent lane.
 */
export const VEHICLE_DOOR_BOARDING_REACH_M = 0.85;

/** A vehicle an avatar might be able to board. */
export interface BoardableVehicle {
  id: VehicleId;
  /** World position of the vehicle's ground-contact origin, metres. */
  positionM: number;
  /** Which lane the vehicle is in, in world y. */
  lateralM: number;
  /**
   * Right-facing longitudinal offset of the door from the vehicle's ground-contact
   * origin, metres. Mirrored by `facing` when facing left. Defaults to `0`.
   */
  doorOffsetM?: number;
  /** Direction the vehicle faces, used to mirror `doorOffsetM`. Defaults to `Facing.Right`. */
  facing?: Facing;
  seats: VehicleSeats;
  /** Who is already aboard. */
  occupancy: readonly SeatOccupancy[];
  /**
   * Whether this player may get in at all.
   *
   * An input rather than something worked out here. Ownership, clan permissions and a
   * friend's open door are all questions for the layer that holds the player's
   * profile, and the answer has to be the server's regardless.
   */
  locked?: boolean;
}

export interface BoardingOffer {
  vehicleId: VehicleId;
  seatIndex: number;
  role: SeatRole;
  /** How far the avatar is from the vehicle's origin, metres. */
  distanceM: number;
}

export interface AvatarPosition {
  positionM: number;
  lateralM: number;
}

/** Total seats a vehicle has, driver included. */
export function seatCount(seats: VehicleSeats): number {
  return seats.driver + seats.passenger;
}

/** Which role a seat index carries. */
export function roleForSeat(seatIndex: number): SeatRole {
  return seatIndex === DRIVER_SEAT_INDEX ? SeatRole.Driver : SeatRole.Passenger;
}

/**
 * The seat an arriving player should be put in, or `null` when the car is full.
 *
 * The driver's seat first when it is free. Anything else means walking up to your own
 * empty car and being seated in the back, which is not what anyone pressed the button
 * for; a car that already has a driver offers the lowest free passenger seat, so
 * boarding order is stable and a replay puts everyone in the same place.
 */
export function freeSeat(vehicle: BoardableVehicle): { seatIndex: number; role: SeatRole } | null {
  const taken = new Set(vehicle.occupancy.map((seat) => seat.seatIndex));
  const total = seatCount(vehicle.seats);
  for (let index = 0; index < total; index++) {
    if (!taken.has(index)) return { seatIndex: index, role: roleForSeat(index) };
  }
  return null;
}

/**
 * Distance from an avatar to a vehicle, metres.
 *
 * Measured across both axes together. In a side view a car one lane over is only
 * 1.25 m away and should be reachable; a car three lanes over is 3.75 m and should
 * not be, and treating the two axes separately would make the second reachable too.
 */
export function reachDistanceM(avatar: AvatarPosition, vehicle: AvatarPosition): number {
  const dx = vehicle.positionM - avatar.positionM;
  const dy = vehicle.lateralM - avatar.lateralM;
  return Math.sqrt(dx * dx + dy * dy);
}

export interface BoardingOptions {
  /** Override the reach radius, metres. */
  reachM?: number;
}

/**
 * Derive a vehicle's right-facing seat offset from its sprite metadata, metres.
 *
 * Reads `seatPoints[role]` first (the occupant's actual seat position), falling back to
 * `attachmentPoints.door`, or `0` if neither is declared.
 */
export function vehicleSeatOffsetM(
  sprite: {
    readonly origin: { readonly x: number };
    readonly attachmentPoints: Partial<Record<string, { readonly x: number }>>;
    readonly seatPoints?: Readonly<Partial<Record<SeatRole, { readonly x: number }>>>;
  },
  role: SeatRole = SeatRole.Driver,
): number {
  const anchor = sprite.seatPoints?.[role] ?? sprite.attachmentPoints.door;
  if (anchor === undefined) return 0;
  return (anchor.x - sprite.origin.x) / PIXELS_PER_METER;
}

/**
 * Derive a vehicle's right-facing door offset from its sprite metadata, metres.
 *
 * Uses the `door` attachment point (the centroid of the cut door panel) when present,
 * falling back to the driver seat point, or `0` if neither is declared.
 */
export function vehicleDoorOffsetM(sprite: {
  readonly origin: { readonly x: number };
  readonly attachmentPoints: Partial<Record<string, { readonly x: number }>>;
  readonly seatPoints?: { readonly driver?: { readonly x: number } };
}): number {
  const anchor = sprite.attachmentPoints.door ?? sprite.seatPoints?.driver;
  if (anchor === undefined) return 0;
  return (anchor.x - sprite.origin.x) / PIXELS_PER_METER;
}

/** World-space position of a vehicle's door on the ground plane, mirroring with `facing`. */
export function doorWorldPosition(vehicle: {
  readonly positionM: number;
  readonly lateralM: number;
  readonly doorOffsetM?: number;
  readonly facing?: Facing;
}): AvatarPosition {
  const dir = vehicle.facing === Facing.Left ? -1 : 1;
  return {
    positionM: vehicle.positionM + (vehicle.doorOffsetM ?? 0) * dir,
    lateralM: vehicle.lateralM,
  };
}

/**
 * The vehicle and seat an avatar would board right now, or `null`.
 *
 * Nearest first, and a full or locked vehicle is skipped rather than being offered and
 * refused — so a player standing between their own car and a stranger's full one is
 * offered the one they can actually get into.
 */
export function resolveBoarding(
  avatar: AvatarPosition,
  vehicles: readonly BoardableVehicle[],
  options: BoardingOptions = {},
): BoardingOffer | null {
  const reach = options.reachM ?? AVATAR_VEHICLE_REACH_M;

  let best: BoardingOffer | null = null;
  for (const vehicle of vehicles) {
    if (vehicle.locked === true) continue;
    const distanceM = reachDistanceM(avatar, doorWorldPosition(vehicle));
    if (distanceM > reach) continue;
    const seat = freeSeat(vehicle);
    if (seat === null) continue;
    if (best !== null && distanceM >= best.distanceM) continue;
    best = { vehicleId: vehicle.id, seatIndex: seat.seatIndex, role: seat.role, distanceM };
  }
  return best;
}

/**
 * Where an avatar is put down when they get out, metres.
 *
 * Beside the car on the pavement side, which is the side away from the camera — the
 * near side is where the road is. Offsetting *behind* the vehicle's origin as well
 * keeps the avatar out of the way of a car that is about to be driven off by someone
 * else.
 */
export function disembarkPosition(
  vehicle: { positionM: number; lateralM: number },
  options: { sideOffsetM?: number; behindOffsetM?: number } = {},
): { positionM: number; lateralM: number } {
  return {
    positionM: vehicle.positionM - (options.behindOffsetM ?? 2),
    lateralM: vehicle.lateralM - (options.sideOffsetM ?? 1.5),
  };
}

/** Whether a seat is currently taken. */
export function isSeatTaken(vehicle: BoardableVehicle, seatIndex: number): boolean {
  return vehicle.occupancy.some((seat) => seat.seatIndex === seatIndex);
}

/** Whether every seat is taken. */
export function isFull(vehicle: BoardableVehicle): boolean {
  return freeSeat(vehicle) === null;
}

export interface DisembarkVehicleInfo {
  readonly positionM: number;
  readonly lateralM: number;
  readonly altitudeM: number;
  readonly facing: Facing;
  readonly bodyLengthM: number;
  /** Right-facing longitudinal offset of the driver's seat from origin, metres. */
  readonly driverSeatOffsetM: number;
  /** `'left'` (LHD) or `'right'` (RHD). Defaults to `'left'`. */
  readonly driverSide?: DriverSide;
}

export interface DisembarkBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minLateral: number;
  readonly maxLateral: number;
}

/** Extra clearance beyond the exact collision boundary so the avatar never spawns touching. */
const DISEMBARK_MARGIN_M = 0.08;

/**
 * Lateral sign (`-1` = far/up, `+1` = near/down) for the driver's side of the car,
 * accounting for both `driverSide` (LHD/RHD) and the car's current `facing`.
 */
export function driverLateralSign(driverSide: DriverSide, facing: Facing): -1 | 1 {
  const rightFacingSign = driverSide === 'right' ? 1 : -1;
  return (facing === Facing.Left ? -rightFacingSign : rightFacingSign) as -1 | 1;
}

function lateralClearanceForSign(sign: -1 | 1): number {
  const vehicleExtent =
    sign < 0 ? VEHICLE_PEDESTRIAN_LATERAL_FAR_EXTENT_M : VEHICLE_PEDESTRIAN_LATERAL_NEAR_EXTENT_M;
  return vehicleExtent + AVATAR_LATERAL_EXTENT_M / 2 + DISEMBARK_MARGIN_M;
}

function isSpotClear(
  candidate: AvatarPosition,
  altitudeM: number,
  facing: Facing,
  obstacles: readonly CollisionBody[],
  bounds?: DisembarkBounds,
): boolean {
  if (bounds !== undefined) {
    if (
      candidate.positionM < bounds.minX ||
      candidate.positionM > bounds.maxX ||
      candidate.lateralM < bounds.minLateral ||
      candidate.lateralM > bounds.maxLateral
    ) {
      return false;
    }
  }
  const probe = avatarCollisionBody({
    positionM: candidate.positionM,
    lateralM: candidate.lateralM,
    altitudeM,
    velocityMs: 0,
    facing,
  });
  for (const obstacle of obstacles) {
    if (resolveGroundPlaneCollision(probe, obstacle).collided) return false;
  }
  return true;
}

/**
 * Find the best unblocked spot for an avatar stepping out of a vehicle:
 * 1. Right beside the driver's seat on the driver's side (`driverSide` + `facing`).
 * 2. Opposite side of the car, aligned with the driver's seat.
 * 3. Near diagonal corners (front/rear × driver/opposite side, then bumper ends).
 * 4. Nearest empty space via an expanding radial search if completely boxed in.
 */
export function resolveDisembarkPosition(
  vehicle: DisembarkVehicleInfo,
  obstacles: readonly CollisionBody[],
  bounds?: DisembarkBounds,
): AvatarPosition {
  const dir = vehicle.facing === Facing.Left ? -1 : 1;
  const seatX = vehicle.positionM + vehicle.driverSeatOffsetM * dir;
  const primarySign = driverLateralSign(vehicle.driverSide ?? 'left', vehicle.facing);
  const oppositeSign: -1 | 1 = primarySign === -1 ? 1 : -1;

  const primaryLat = vehicle.lateralM + primarySign * lateralClearanceForSign(primarySign);
  const oppositeLat = vehicle.lateralM + oppositeSign * lateralClearanceForSign(oppositeSign);

  const halfSpanX = vehicle.bodyLengthM / 2 + AVATAR_BODY_WIDTH_M / 2 + DISEMBARK_MARGIN_M;
  const frontX = vehicle.positionM + dir * halfSpanX;
  const rearX = vehicle.positionM - dir * halfSpanX;

  const candidates: AvatarPosition[] = [
    // 1. Driver seat side
    { positionM: seatX, lateralM: primaryLat },
    // 2. Opposite side
    { positionM: seatX, lateralM: oppositeLat },
    // 3. Near diagonal sides (preferring driver side, then opposite, then bumper ends)
    { positionM: frontX, lateralM: primaryLat },
    { positionM: rearX, lateralM: primaryLat },
    { positionM: frontX, lateralM: oppositeLat },
    { positionM: rearX, lateralM: oppositeLat },
    { positionM: frontX, lateralM: vehicle.lateralM },
    { positionM: rearX, lateralM: vehicle.lateralM },
  ];

  for (const candidate of candidates) {
    if (isSpotClear(candidate, vehicle.altitudeM, vehicle.facing, obstacles, bounds)) {
      return candidate;
    }
  }

  // 4. Completely boxed in: search outward in rings for the nearest empty space.
  const origin: AvatarPosition = { positionM: seatX, lateralM: vehicle.lateralM };
  const directions: readonly (readonly [number, number])[] = [
    [0, primarySign],
    [0, oppositeSign],
    [dir, primarySign],
    [-dir, primarySign],
    [dir, oppositeSign],
    [-dir, oppositeSign],
    [dir, 0],
    [-dir, 0],
  ];
  const radii = [1, 1.5, 2, 2.75, 3.5, 4.5, 6, 8];
  let bestFallback: AvatarPosition | null = null;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const radius of radii) {
    for (const [dx, dy] of directions) {
      const len = Math.sqrt(dx * dx + dy * dy);
      const candidate: AvatarPosition = {
        positionM: seatX + (dx / len) * (radius + (dx !== 0 ? vehicle.bodyLengthM / 2 : 0)),
        lateralM: vehicle.lateralM + (dy / len) * radius,
      };
      if (!isSpotClear(candidate, vehicle.altitudeM, vehicle.facing, obstacles, bounds)) continue;
      const dist = reachDistanceM(origin, candidate);
      if (dist < bestDist) {
        bestDist = dist;
        bestFallback = candidate;
      }
    }
    if (bestFallback !== null) return bestFallback;
  }

  // Absolute last resort: clamp primary spot to bounds so the avatar stays inside the world.
  if (bounds !== undefined) {
    return {
      positionM: Math.min(Math.max(seatX, bounds.minX), bounds.maxX),
      lateralM: Math.min(Math.max(primaryLat, bounds.minLateral), bounds.maxLateral),
    };
  }
  return { positionM: seatX, lateralM: primaryLat };
}
