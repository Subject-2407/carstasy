/**
 * Things a player can own, carry, drop and pick up.
 *
 * Its own module rather than a corner of `player.ts`, because the same three shapes
 * are read by four systems that have nothing else in common: the bag UI, the garage,
 * the world (a part lying on the pavement) and eventually the shop. Keeping them
 * together is what stops "a turbo in the player's hands" and "a turbo on the ground"
 * from becoming two unrelated types that happen to carry the same id.
 *
 * ## One identity, three places
 *
 * A part has exactly one id for its whole life. It is a `PartId` in the catalogue, the
 * same string as an `ItemId` in the bag, and the same string again in `Vehicle.fitted`
 * once it is bolted on. Nothing is converted, minted or re-keyed as it moves, which is
 * why "take the bumper off the car and put it in the boot" is a data move rather than
 * a translation with somewhere to go wrong.
 *
 * ## Authority
 *
 * Inventory is server-authoritative without exception.
 * Nothing here is a place the client may decide something is true; these are the shapes
 * the answer travels in.
 */

import type { AreaId, ItemId, PartId, Tick, VehicleModelId, WorldItemId } from './ids.js';
import type { ItemKind, PartTier } from './enums.js';
import type { PartState } from './part.js';

/**
 * What one kind of item *is*.
 *
 * Parts do not get authored entries here — `@carstasy/game-data` derives an
 * `ItemDefinition` from each `PartDefinition`, so a part's mass, price, name and icon
 * are stated once and the bag and the garage read the same numbers.
 * Authored entries are for the things that are only ever items: a fuel can, a repair
 * kit, a tyre-pressure gauge.
 */
export interface ItemDefinition {
  id: ItemId;
  kind: ItemKind;
  displayName: string;
  description: string;
  /** What one of them weighs, kg. */
  massKg: number;
  /**
   * How many fit in one entry.
   *
   * `1` for anything with its own condition or history — you cannot stack two turbos,
   * because they are not interchangeable once one of them has been run hot.
   */
  maxStack: number;
  iconAssetId: string | null;
  priceCredits: number;
}

/** One part line contained inside an openable parts kit. */
export interface PartKitEntry {
  partId: PartId;
  /** Number of this part unpacked from the kit (defaults to 1). */
  quantity?: number;
}

/**
 * An openable bundle of parts (e.g. a Street, Track, or Race Engine Performance Kit).
 *
 * Carried and dropped like any other item, then unpacked from inventory into its
 * constituent parts. Any parts that exceed bag weight capacity overflow onto the ground.
 */
export interface PartKitDefinition extends ItemDefinition {
  kind: typeof ItemKind.Kit;
  /** Kit tier (`1..5`), used for UI badges and world-crate tinting. */
  tier: PartTier;
  /** Logical kit family (e.g. `'performance'`, `'body'`, `'suspension'`). */
  kitCategory: string;
  /** Parts unpacked when this kit is opened. */
  contents: readonly PartKitEntry[];
}

/** One line in a player's bag. */
export interface InventoryEntry {
  itemId: ItemId;
  /**
   * Which tab this belongs on.
   *
   * Carried on the entry rather than looked up, so the bag can be grouped and sorted
   * without a catalogue round-trip per line — and so an entry for an item the client
   * has no definition for still lands somewhere sensible instead of vanishing.
   */
  kind: ItemKind;
  quantity: number;
  /**
   * Origin vehicle model for factory/OEM parts removed from a specific car (e.g.
   * `'vehicle_sedan_001'` so a removed stock bumper keeps its `"Touya Seiran"` identity).
   */
  sourceVehicleModelId?: VehicleModelId;
  /**
   * Individual wear/damage and temperature carried by this part instance (`maxStack: 1`).
   * Omitted on brand-new ambient parts and on non-part items.
   */
  partState?: PartState;
}

/**
 * A part or item lying in the world (The vehicle design label **I**).
 *
 * Live state, not region data. A dropped bumper is not part of the map — the map is
 * baked, deterministic and identical for everyone, and a thing one player put down two
 * minutes ago is none of those. It is also explicitly **not** a `Prop`: props carry no
 * gameplay meaning and are procedurally scattered, and a generator that could scatter
 * turbos would break that guarantee.
 */
export interface WorldItem {
  id: WorldItemId;
  itemId: ItemId;
  kind: ItemKind;
  quantity: number;
  /** Which area it is lying in. Position below is area-local, as all x is. */
  areaId: AreaId;
  positionM: number;
  /** Across the road, world y. Down-positive — the same axis avatars walk on. */
  lateralM: number;
  /** The tick it was dropped, for despawn ordering. Never a wall clock. */
  droppedAtTick: Tick;
  /** Origin vehicle model for dropped factory/OEM parts, preserving car identity on pickup. */
  sourceVehicleModelId?: VehicleModelId;
  /** Individual wear/damage and temperature carried by a dropped part. */
  partState?: PartState;
}

/**
 * How close an avatar must be to pick something up, metres.
 *
 * Generous enough that a player never has to fight the exact pixel, tight enough that
 * two items dropped a stride apart are still separately reachable.
 */
export const ITEM_PICKUP_RADIUS_M = 1.2;
