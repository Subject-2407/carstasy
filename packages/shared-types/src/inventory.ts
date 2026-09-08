/**
 * Things a player can own, carry, drop and pick up (SRS §27.1, §52).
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
 * Inventory is server-authoritative without exception (SRS §46, CLAUDE.md invariant 1).
 * Nothing here is a place the client may decide something is true; these are the shapes
 * the answer travels in.
 */

import type { AreaId, ItemId, Tick, WorldItemId } from './ids.js';
import type { ItemKind } from './enums.js';

/**
 * What one kind of item *is*.
 *
 * Parts do not get authored entries here — `@carstasy/game-data` derives an
 * `ItemDefinition` from each `PartDefinition`, so a part's mass, price, name and icon
 * are stated once and the bag and the garage read the same numbers (CLAUDE.md §7).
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
}

/**
 * A part or item lying in the world (Vehicle Feature Design §2 label **I**).
 *
 * Live state, not region data. A dropped bumper is not part of the map — the map is
 * baked, deterministic and identical for everyone, and a thing one player put down two
 * minutes ago is none of those. It is also explicitly **not** a `Prop`: props carry no
 * gameplay meaning and are procedurally scattered, and a generator that could scatter
 * turbos would break that guarantee (CLAUDE.md invariant 15).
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
}

/**
 * How close an avatar must be to pick something up, metres.
 *
 * Generous enough that a player never has to fight the exact pixel, tight enough that
 * two items dropped a stride apart are still separately reachable.
 */
export const ITEM_PICKUP_RADIUS_M = 1.2;
