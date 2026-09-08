/**
 * The item registry, and the arithmetic of a bag.
 *
 * Two kinds of thing end up in a player's inventory and only one of them is authored
 * here. **Parts** already exist in the catalogue with a name, a mass, a price and an
 * icon, so their item form is *derived* — asking an author to restate a turbo's mass
 * in a second table is asking for the two to disagree (CLAUDE.md §7). What is authored
 * here is everything that is only ever an item: a can of fuel, a repair kit, the socket
 * set you need before you can change a part at the roadside.
 *
 * The bag operations are here rather than in the client because they are rules, not
 * presentation: what stacks, what fits, what a load weighs. When the server arrives it
 * runs exactly these functions over exactly this data, and the client's optimistic
 * answer and the server's authoritative one agree by construction (SRS §46).
 */

import { ItemKind } from '@carstasy/shared-types';
import type {
  InventoryEntry,
  ItemDefinition,
  ItemId,
  PartDefinition,
  PartId,
} from '@carstasy/shared-types';
import { getPart, hasPart } from './parts/index.js';

// ---------------------------------------------------------------------------
// Authored items
// ---------------------------------------------------------------------------

/**
 * Things that are only ever items.
 *
 * Deliberately few, and every one of them exists to make a mechanic reachable without
 * driving back to a garage: fuel when the tank is dry, a repair when something has
 * broken, coolant when a build has cooked itself, tools so that a part can be changed
 * where it broke. An item that does not answer a problem the player is currently
 * having is inventory clutter.
 */
export const CONSUMABLE_ITEMS: readonly ItemDefinition[] = Object.freeze([
  {
    id: 'item_fuel_can',
    kind: ItemKind.Consumable,
    displayName: 'Jerry Can',
    description: 'Ten litres of petrol or diesel. Enough to reach a pump, not to race on.',
    massKg: 8.5,
    maxStack: 4,
    iconAssetId: 'ui_item_fuel_can',
    priceCredits: 90,
  },
  {
    id: 'item_charge_pack',
    kind: ItemKind.Consumable,
    displayName: 'Charge Pack',
    description: 'A portable battery worth about 8 kWh. Heavy, slow, and better than walking.',
    massKg: 24,
    maxStack: 2,
    iconAssetId: 'ui_item_charge_pack',
    priceCredits: 260,
  },
  {
    id: 'item_repair_kit',
    kind: ItemKind.Consumable,
    displayName: 'Repair Kit',
    description: 'Patches up the worst of the mechanical damage. Not a substitute for a garage.',
    massKg: 6,
    maxStack: 3,
    iconAssetId: 'ui_item_repair_kit',
    priceCredits: 340,
  },
  {
    id: 'item_coolant_bottle',
    kind: ItemKind.Consumable,
    displayName: 'Coolant',
    description: 'Drops a cooked engine back to something it can be driven on.',
    massKg: 2.2,
    maxStack: 4,
    iconAssetId: 'ui_item_coolant_bottle',
    priceCredits: 60,
  },
  {
    id: 'item_nitrous_refill',
    kind: ItemKind.Consumable,
    displayName: 'Nitrous Refill',
    description: 'Refills the bottle. Useless without a system to put it in.',
    massKg: 5.5,
    maxStack: 3,
    iconAssetId: 'ui_item_nitrous_refill',
    priceCredits: 180,
  },
  {
    id: 'item_tool_socket_set',
    kind: ItemKind.Tool,
    displayName: 'Socket Set',
    description: 'Lets you change parts at the roadside instead of driving back to a garage.',
    massKg: 4.5,
    // A tool, so one is all anybody needs.
    maxStack: 1,
    iconAssetId: 'ui_item_tool_socket_set',
    priceCredits: 750,
  },
  {
    id: 'item_tool_tyre_warmer',
    kind: ItemKind.Tool,
    displayName: 'Tyre Warmers',
    description: 'Brings the tyres up to temperature before you set off. Slicks need them.',
    massKg: 11,
    maxStack: 1,
    iconAssetId: 'ui_item_tool_tyre_warmer',
    priceCredits: 1400,
  },
]);

const authoredById = new Map<ItemId, ItemDefinition>(
  CONSUMABLE_ITEMS.map((item) => [item.id, item]),
);

// ---------------------------------------------------------------------------
// Parts as items
// ---------------------------------------------------------------------------

/**
 * A part's item form.
 *
 * Derived, never authored. `maxStack` is `1` for every part without exception: two
 * turbos are not interchangeable once one of them has been run, and the moment parts
 * carry their own wear a stack of them would have nowhere to keep it.
 */
export function itemForPart(part: PartDefinition): ItemDefinition {
  return {
    id: part.id,
    kind: ItemKind.Part,
    displayName: part.displayName,
    description: part.description,
    massKg: part.massKg,
    maxStack: 1,
    iconAssetId: part.iconAssetId,
    priceCredits: part.priceCredits,
  };
}

/**
 * Look up any item, part or consumable.
 *
 * Returns `null` rather than throwing, unlike the part and vehicle registries. An
 * inventory can legitimately hold an id this build does not know — a part added by a
 * newer server, a save from a later version — and losing the whole bag over one
 * unrecognised line would be far worse than showing it greyed out.
 */
export function getItem(id: ItemId): ItemDefinition | null {
  const authored = authoredById.get(id);
  if (authored !== undefined) return authored;
  if (hasPart(id as PartId)) return itemForPart(getPart(id as PartId));
  return null;
}

// ---------------------------------------------------------------------------
// The bag
// ---------------------------------------------------------------------------

/** What a set of entries weighs. Unknown items weigh nothing rather than crashing. */
export function inventoryMassKg(entries: readonly InventoryEntry[]): number {
  let total = 0;
  for (const entry of entries) {
    const item = getItem(entry.itemId);
    if (item !== null) total += item.massKg * entry.quantity;
  }
  return total;
}

/** Whether one more of something would fit in the weight the player can carry. */
export function canCarry(
  entries: readonly InventoryEntry[],
  itemId: ItemId,
  quantity: number,
  capacityKg: number,
): boolean {
  const item = getItem(itemId);
  if (item === null) return false;
  return inventoryMassKg(entries) + item.massKg * quantity <= capacityKg;
}

/**
 * Put something in the bag, respecting stack limits.
 *
 * Returns a new array — the caller owns the state, and on the client that state is
 * predicted rather than authoritative. Anything that will not fit comes back as
 * `overflow` so the caller can decide what to do with it: drop it, refuse the pickup,
 * or tell the player their bag is full.
 */
export function addToInventory(
  entries: readonly InventoryEntry[],
  itemId: ItemId,
  quantity: number,
  capacityKg: number,
): { entries: readonly InventoryEntry[]; added: number; overflow: number } {
  const item = getItem(itemId);
  if (item === null || quantity <= 0) return { entries, added: 0, overflow: quantity };

  const spareKg = capacityKg - inventoryMassKg(entries);
  const byWeight = item.massKg > 0 ? Math.floor(spareKg / item.massKg) : quantity;
  let remaining = Math.max(0, Math.min(quantity, byWeight));
  const overflow = quantity - remaining;
  if (remaining === 0) return { entries, added: 0, overflow };

  const next = entries.map((entry) => ({ ...entry }));
  for (const entry of next) {
    if (entry.itemId !== itemId || remaining === 0) continue;
    const room = item.maxStack - entry.quantity;
    if (room <= 0) continue;
    const moved = Math.min(room, remaining);
    entry.quantity += moved;
    remaining -= moved;
  }
  while (remaining > 0) {
    const moved = Math.min(item.maxStack, remaining);
    next.push({ itemId, kind: item.kind, quantity: moved });
    remaining -= moved;
  }

  return { entries: next, added: quantity - overflow, overflow };
}

/**
 * Take something out of the bag.
 *
 * Empty stacks are dropped rather than left at zero: a bag full of invisible
 * zero-quantity lines is the sort of thing that only shows up as a UI that scrolls
 * past the end of itself.
 */
export function removeFromInventory(
  entries: readonly InventoryEntry[],
  itemId: ItemId,
  quantity: number,
): { entries: readonly InventoryEntry[]; removed: number } {
  let remaining = quantity;
  const next: InventoryEntry[] = [];

  for (const entry of entries) {
    if (entry.itemId !== itemId || remaining === 0) {
      next.push(entry);
      continue;
    }
    const taken = Math.min(entry.quantity, remaining);
    remaining -= taken;
    if (entry.quantity - taken > 0) next.push({ ...entry, quantity: entry.quantity - taken });
  }

  return { entries: next, removed: quantity - remaining };
}

/** How many of something the bag holds. */
export function inventoryCount(entries: readonly InventoryEntry[], itemId: ItemId): number {
  let total = 0;
  for (const entry of entries) if (entry.itemId === itemId) total += entry.quantity;
  return total;
}

/** How much a jerry can or a charge pack puts back, megajoules. */
export const REFUEL_ITEM_ENERGY_MJ: Readonly<Record<string, number>> = Object.freeze({
  // Ten litres of petrol. A diesel gets slightly more out of the same can.
  item_fuel_can: 342,
  // Roughly 8 kWh.
  item_charge_pack: 28.8,
});

/** How much mechanical damage one repair kit takes off each subsystem, `0..1`. */
export const REPAIR_KIT_STRENGTH = 0.3;

/** How far below its operating temperature a bottle of coolant drops the engine, K. */
export const COOLANT_BOTTLE_DROP_C = 45;
