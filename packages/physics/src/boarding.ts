/**
 * Getting in and out of a vehicle (P2-T7, SRS §10.4).
 *
 * The question this answers is "which car, and which seat" — and it is answered here,
 * once, because the client asks it to put a prompt on screen and the server asks it to
 * authorise the boarding, and a prompt that offers a seat the server then refuses is
 * worse than no prompt at all (CLAUDE.md invariant 1).
 *
 * Pure and headless like everything else in this package: vehicles and their current
 * occupancy in, an offer or `null` out. Ownership and permission are *inputs* —
 * resolved by whoever knows about the player's garage — because the sim has no
 * business reading a database and the answer must be the server's either way.
 */

import { AVATAR_VEHICLE_REACH_M } from '@carstasy/game-data';
import { SeatRole } from '@carstasy/shared-types';
import type { SeatOccupancy, VehicleId, VehicleSeats } from '@carstasy/shared-types';

/** Seat index of the driver's seat. Passengers run upward from one. */
export const DRIVER_SEAT_INDEX = 0;

/** A vehicle an avatar might be able to board. */
export interface BoardableVehicle {
  id: VehicleId;
  /** World position of the vehicle's ground-contact origin, metres. */
  positionM: number;
  /** Which lane the vehicle is in, in world y. */
  lateralM: number;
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
export function reachDistanceM(avatar: AvatarPosition, vehicle: BoardableVehicle): number {
  const dx = vehicle.positionM - avatar.positionM;
  const dy = vehicle.lateralM - avatar.lateralM;
  return Math.sqrt(dx * dx + dy * dy);
}

export interface BoardingOptions {
  /** Override the reach radius, metres. */
  reachM?: number;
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
    const distanceM = reachDistanceM(avatar, vehicle);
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
