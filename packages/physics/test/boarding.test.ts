import { describe, expect, it } from 'vitest';
import { AVATAR_VEHICLE_REACH_M, LANE_SPACING_M, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { SeatRole } from '@carstasy/shared-types';
import type { SeatOccupancy } from '@carstasy/shared-types';
import {
  DRIVER_SEAT_INDEX,
  disembarkPosition,
  freeSeat,
  isFull,
  isSeatTaken,
  reachDistanceM,
  resolveBoarding,
  roleForSeat,
  seatCount,
} from '../src/boarding.js';
import type { BoardableVehicle } from '../src/boarding.js';

const seats = VEHICLE_SEDAN_001.seats;

const occupant = (seatIndex: number, playerId: string): SeatOccupancy => ({
  seatIndex,
  role: roleForSeat(seatIndex),
  playerId,
});

const car = (overrides: Partial<BoardableVehicle> = {}): BoardableVehicle => ({
  id: 'vehicle_1',
  positionM: 0,
  lateralM: 0,
  seats,
  occupancy: [],
  ...overrides,
});

describe('seats', () => {
  it('counts the driver among them', () => {
    expect(seatCount(seats)).toBe(5);
    expect(roleForSeat(DRIVER_SEAT_INDEX)).toBe(SeatRole.Driver);
    expect(roleForSeat(1)).toBe(SeatRole.Passenger);
  });

  it('offers the driver seat first when it is free', () => {
    // Walking up to your own empty car and being seated in the back is not what
    // anyone pressed the button for.
    expect(freeSeat(car())).toEqual({ seatIndex: 0, role: SeatRole.Driver });
  });

  it('offers the lowest free passenger seat once someone is driving', () => {
    // Lowest, so boarding order is stable and a replay seats everyone identically.
    const driven = car({ occupancy: [occupant(0, 'p1'), occupant(2, 'p2')] });
    expect(freeSeat(driven)).toEqual({ seatIndex: 1, role: SeatRole.Passenger });
  });

  it('reports a full car rather than inventing a seat', () => {
    const full = car({
      occupancy: [
        occupant(0, 'a'),
        occupant(1, 'b'),
        occupant(2, 'c'),
        occupant(3, 'd'),
        occupant(4, 'e'),
      ],
    });
    expect(freeSeat(full)).toBeNull();
    expect(isFull(full)).toBe(true);
    expect(isSeatTaken(full, 2)).toBe(true);
    expect(isSeatTaken(car(), 2)).toBe(false);
  });
});

describe('reach', () => {
  it('measures across both axes together', () => {
    /*
     * In a side view a car one lane over is 1.25 m away and should be reachable; three
     * lanes over is 3.75 m and should not be. Treating the axes separately would make
     * the second reachable too.
     */
    expect(reachDistanceM({ positionM: 0, lateralM: 0 }, car({ lateralM: LANE_SPACING_M }))).toBe(
      LANE_SPACING_M,
    );
    expect(
      reachDistanceM({ positionM: 3, lateralM: 4 }, car({ positionM: 0, lateralM: 0 })),
    ).toBe(5);
  });

  it('offers a car one lane over and not one three lanes over', () => {
    const avatar = { positionM: 0, lateralM: 0 };
    expect(resolveBoarding(avatar, [car({ lateralM: LANE_SPACING_M })])).not.toBeNull();
    expect(resolveBoarding(avatar, [car({ lateralM: LANE_SPACING_M * 3 })])).toBeNull();
    expect(AVATAR_VEHICLE_REACH_M).toBe(3);
  });

  it('offers nothing when the nearest car is out of reach', () => {
    expect(resolveBoarding({ positionM: 0, lateralM: 0 }, [car({ positionM: 8 })])).toBeNull();
  });
});

describe('resolveBoarding', () => {
  const avatar = { positionM: 0, lateralM: 0 };

  it('takes the nearest car that can actually be got into', () => {
    /*
     * Skipping a full or locked car rather than offering and then refusing it. A
     * prompt that names a seat the server will not grant is worse than no prompt at
     * all, and this is the one place both ends ask the question.
     */
    const full = car({
      id: 'vehicle_full',
      positionM: 0.5,
      occupancy: [
        occupant(0, 'a'),
        occupant(1, 'b'),
        occupant(2, 'c'),
        occupant(3, 'd'),
        occupant(4, 'e'),
      ],
    });
    const mine = car({ id: 'vehicle_mine', positionM: 2 });
    const offer = resolveBoarding(avatar, [full, mine]);
    expect(offer?.vehicleId).toBe('vehicle_mine');
    expect(offer?.role).toBe(SeatRole.Driver);
  });

  it('skips a locked car', () => {
    const locked = car({ id: 'vehicle_locked', positionM: 0.5, locked: true });
    const open = car({ id: 'vehicle_open', positionM: 2.5 });
    expect(resolveBoarding(avatar, [locked, open])?.vehicleId).toBe('vehicle_open');
    expect(resolveBoarding(avatar, [locked])).toBeNull();
  });

  it('prefers the nearer of two equally boardable cars', () => {
    const near = car({ id: 'near', positionM: 1 });
    const far = car({ id: 'far', positionM: 2.5 });
    expect(resolveBoarding(avatar, [far, near])?.vehicleId).toBe('near');
    expect(resolveBoarding(avatar, [near, far])?.vehicleId).toBe('near');
  });

  it('offers a passenger seat in a car that already has a driver', () => {
    const driven = car({ positionM: 1, occupancy: [occupant(0, 'p1')] });
    const offer = resolveBoarding(avatar, [driven]);
    expect(offer?.role).toBe(SeatRole.Passenger);
    expect(offer?.seatIndex).toBe(1);
  });

  it('honours an overridden reach', () => {
    expect(resolveBoarding(avatar, [car({ positionM: 5 })], { reachM: 6 })).not.toBeNull();
  });

  it('offers nothing when there are no vehicles at all', () => {
    expect(resolveBoarding(avatar, [])).toBeNull();
  });
});

describe('disembarking', () => {
  it('puts the player down beside the car, away from the road', () => {
    // The pavement side, and behind the origin, so the avatar is not standing where a
    // car about to be driven off by someone else is going.
    const spot = disembarkPosition({ positionM: 100, lateralM: 1.25 });
    expect(spot.positionM).toBeLessThan(100);
    expect(spot.lateralM).toBeLessThan(1.25);
  });

  it('takes overrides, for a door on the other side', () => {
    expect(disembarkPosition({ positionM: 0, lateralM: 0 }, { sideOffsetM: -2, behindOffsetM: 0 })).toEqual(
      { positionM: 0, lateralM: 2 },
    );
  });
});
