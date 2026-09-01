/**
 * Player, avatar and the live player state broadcast by a region room.
 */

import type {
  AreaId,
  AvatarId,
  AccountId,
  ClanId,
  CosmeticId,
  GarageId,
  ItemId,
  LicenseId,
  PlayerId,
  RegionId,
  VehicleId,
} from './ids.js';
import type { Facing, PlayerState, SeatRole } from './enums.js';

/** Modular avatar composition. Slots reference cosmetic asset ids. */
export interface AvatarAppearance {
  /** Base body sprite variant. */
  body: string;
  hair: string;
  top: string;
  bottom: string;
  shoes: string;
  /** Runtime tints keyed by slot — colour variation is never a duplicate asset. */
  tints: Readonly<Record<string, string>>;
}

export interface Avatar {
  id: AvatarId;
  displayName: string;
  appearance: AvatarAppearance;
}

/** Lifetime statistics. Server-authoritative. */
export interface PlayerStatistics {
  distanceDrivenM: number;
  eventsEntered: number;
  eventsWon: number;
  perfectShifts: number;
  collisions: number;
  topSpeedMs: number;
}

export interface InventoryEntry {
  itemId: ItemId;
  quantity: number;
}

/** A persisted player profile. */
export interface Player {
  id: PlayerId;
  accountId: AccountId;
  avatarId: AvatarId;
  displayName: string;
  /** In-game currency. Server-authoritative without exception. */
  money: number;
  reputation: number;
  licenses: readonly LicenseId[];
  inventory: readonly InventoryEntry[];
  vehicleIds: readonly VehicleId[];
  garageIds: readonly GarageId[];
  cosmetics: readonly CosmeticId[];
  clanId: ClanId | null;
  statistics: PlayerStatistics;
  /** Region and area the player was last in, used when resuming a session. */
  lastRegionId: RegionId | null;
  lastAreaId: AreaId | null;
  /** Area-local, meaningless without `lastAreaId` alongside it. */
  lastPositionM: number;
}

/** A seat occupancy record on a vehicle. */
export interface SeatOccupancy {
  seatIndex: number;
  role: SeatRole;
  playerId: PlayerId;
}

/**
 * The live, per-tick state of a player in a region instance.
 *
 * Position is in world metres and is always ordinary world space — parallax never
 * redefines it.
 */
export interface PlayerDynamicState {
  playerId: PlayerId;
  state: PlayerState;
  positionM: number;
  /**
   * Position across the scene, metres, in world y. Down-positive, toward the camera.
   *
   * The same axis a vehicle's `lateralM` uses. It is which pavement or lane the player
   * is on, and it is why an avatar can walk behind a parked car rather than through it.
   */
  lateralM: number;
  velocityMs: number;
  facing: Facing;
  /** Set while driving or riding; `null` on foot. */
  vehicleId: VehicleId | null;
  seatRole: SeatRole | null;
  /** Interior sub-map the player is inside, if any. */
  interiorId: string | null;
}
