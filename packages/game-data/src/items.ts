/**
 * The item registry, and the arithmetic of a bag.
 *
 * Two kinds of thing end up in a player's inventory and only one of them is authored
 * here. **Parts** already exist in the catalogue with a name, a mass, a price and an
 * icon, so their item form is *derived* — asking an author to restate a turbo's mass
 * in a second table is asking for the two to disagree. What is authored
 * here is everything that is only ever an item: a can of fuel, a repair kit, the socket
 * set you need before you can change a part at the roadside.
 *
 * The bag operations are here rather than in the client because they are rules, not
 * presentation: what stacks, what fits, what a load weighs. When the server arrives it
 * runs exactly these functions over exactly this data, and the client's optimistic
 * answer and the server's authoritative one agree by construction.
 */

import { ItemKind } from '@carstasy/shared-types';
import type {
  InventoryEntry,
  ItemDefinition,
  ItemId,
  PartDefinition,
  PartId,
  PartKitDefinition,
  PartKitEntry,
  PartState,
  PartTier,
  Tick,
  VehicleModelId,
} from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS } from './constants.js';
import { coolPartState, hasNotablePartState } from './part-state.js';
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

// ---------------------------------------------------------------------------
// Openable parts kits
// ---------------------------------------------------------------------------

/**
 * Build a `PartKitDefinition` whose mass and bundled price are derived directly from its
 * constituent catalogue parts (with a 10% kit discount), so kit numbers never drift when
 * individual part data is updated.
 */
function definePartKit(spec: {
  id: ItemId;
  displayName: string;
  description: string;
  tier: PartTier;
  kitCategory: string;
  iconAssetId: string | null;
  contents: readonly PartKitEntry[];
}): PartKitDefinition {
  let massKg = 0;
  let totalCredits = 0;
  for (const entry of spec.contents) {
    const qty = entry.quantity ?? 1;
    const part = getPart(entry.partId);
    massKg += part.massKg * qty;
    totalCredits += part.priceCredits * qty;
  }
  return Object.freeze({
    id: spec.id,
    kind: ItemKind.Kit,
    displayName: spec.displayName,
    description: spec.description,
    tier: spec.tier,
    kitCategory: spec.kitCategory,
    massKg: Number(massKg.toFixed(1)),
    maxStack: 1,
    iconAssetId: spec.iconAssetId,
    priceCredits: Math.round(totalCredits * 0.9),
    contents: Object.freeze(spec.contents.map((entry) => Object.freeze({ ...entry }))),
  });
}

/**
 * Curated openable parts kits.
 *
 * Adding a new kit (e.g. a suspension, brake, or body kit) is purely additive data here;
 * pickup, world crate rendering, inventory `Open` action, and overflow-to-ground handling
 * all read this registry generically.
 */
export const PART_KITS: readonly PartKitDefinition[] = Object.freeze([
  definePartKit({
    id: 'kit_performance_street',
    displayName: 'Street Performance Engine Kit',
    description:
      'Matched bolt-on breathing and fuelling bundle: cold-air intake, sport exhaust, shorty headers, street ECU tune, and uprated fuel pump.',
    tier: 3,
    kitCategory: 'performance',
    iconAssetId: null,
    contents: [
      { partId: 'part_intake_cold_air' },
      { partId: 'part_exhaust_sport' },
      { partId: 'part_headers_shorty' },
      { partId: 'part_ecu_street_tune' },
      { partId: 'part_fuel_system_uprated_pump' },
    ],
  }),
  definePartKit({
    id: 'kit_performance_track',
    displayName: 'Track Performance Engine Kit',
    description:
      'Complete forged turbo engine bundle: cold-air intake, straight-through exhaust, long-tube headers, sport ECU, sport injectors, forged internals, small turbo, and street intercooler.',
    tier: 4,
    kitCategory: 'performance',
    iconAssetId: null,
    contents: [
      { partId: 'part_intake_cold_air' },
      { partId: 'part_exhaust_straight_through' },
      { partId: 'part_headers_long_tube' },
      { partId: 'part_ecu_sport_tune' },
      { partId: 'part_fuel_system_sport_injectors' },
      { partId: 'part_engine_internals_forged' },
      { partId: 'part_forced_induction_turbo_small' },
      { partId: 'part_intercooler_street' },
    ],
  }),
  definePartKit({
    id: 'kit_performance_race',
    displayName: 'Race Performance Engine Kit',
    description:
      'Full competition twin-turbo engine package: velocity stacks, titanium exhaust, equal-length race headers, race ECU, race fuel system, race forged internals, twin turbos, and front-mount race intercooler.',
    tier: 5,
    kitCategory: 'performance',
    iconAssetId: null,
    contents: [
      { partId: 'part_intake_velocity_stack' },
      { partId: 'part_exhaust_titanium' },
      { partId: 'part_headers_equal_length_race' },
      { partId: 'part_ecu_race_tune' },
      { partId: 'part_fuel_system_race' },
      { partId: 'part_engine_internals_race_forged' },
      { partId: 'part_forced_induction_twin_turbo' },
      { partId: 'part_intercooler_race' },
    ],
  }),
]);

const kitsById = new Map<ItemId, PartKitDefinition>(PART_KITS.map((kit) => [kit.id, kit]));

/** Look up an openable parts kit by id, or `null` if not a kit. */
export function getPartKit(id: ItemId): PartKitDefinition | null {
  return kitsById.get(id) ?? null;
}

/** Whether an item id refers to an openable parts kit. */
export function isPartKit(id: ItemId): boolean {
  return kitsById.has(id);
}

const authoredById = new Map<ItemId, ItemDefinition>([
  ...CONSUMABLE_ITEMS.map((item): [ItemId, ItemDefinition] => [item.id, item]),
  ...PART_KITS.map((kit): [ItemId, ItemDefinition] => [kit.id, kit]),
]);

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
  sourceVehicleModelId?: VehicleModelId,
  partState?: PartState,
): { entries: readonly InventoryEntry[]; added: number; overflow: number } {
  const item = getItem(itemId);
  if (item === null || quantity <= 0) return { entries, added: 0, overflow: quantity };

  const spareKg = capacityKg - inventoryMassKg(entries);
  const byWeight = item.massKg > 0 ? Math.floor(spareKg / item.massKg) : quantity;
  let remaining = Math.max(0, Math.min(quantity, byWeight));
  const overflow = quantity - remaining;
  if (remaining === 0) return { entries, added: 0, overflow };

  const preservedState =
    item.kind === ItemKind.Part && hasNotablePartState(partState) ? { ...partState! } : undefined;
  const next = entries.map((entry) => ({ ...entry }));
  // Items carrying individual part state never stack into existing lines (parts already have maxStack=1).
  if (preservedState === undefined) {
    for (const entry of next) {
      if (
        entry.itemId !== itemId ||
        entry.sourceVehicleModelId !== sourceVehicleModelId ||
        entry.partState !== undefined ||
        remaining === 0
      ) {
        continue;
      }
      const room = item.maxStack - entry.quantity;
      if (room <= 0) continue;
      const moved = Math.min(room, remaining);
      entry.quantity += moved;
      remaining -= moved;
    }
  }
  while (remaining > 0) {
    const moved = Math.min(item.maxStack, remaining);
    const created: InventoryEntry = {
      itemId,
      kind: item.kind,
      quantity: moved,
      ...(sourceVehicleModelId !== undefined ? { sourceVehicleModelId } : {}),
      ...(preservedState !== undefined ? { partState: { ...preservedState } } : {}),
    };
    next.push(created);
    remaining -= moved;
  }

  return { entries: next, added: quantity - overflow, overflow };
}

/**
 * Take something out of the bag.
 *
 * When `entryIndex` is provided and matches `itemId`, removes from that exact line so
 * players carrying multiple copies of the same part with different wear/temperature can
 * pick the specific one they want to fit or drop.
 *
 * Empty stacks are dropped rather than left at zero: a bag full of invisible
 * zero-quantity lines is the sort of thing that only shows up as a UI that scrolls
 * past the end of itself.
 */
export function removeFromInventory(
  entries: readonly InventoryEntry[],
  itemId: ItemId,
  quantity: number,
  sourceVehicleModelId?: VehicleModelId,
  entryIndex?: number,
): { entries: readonly InventoryEntry[]; removed: number; removedEntry?: InventoryEntry } {
  let remaining = quantity;
  const next: InventoryEntry[] = [];
  let removedEntry: InventoryEntry | undefined;

  // Prefer the targeted line when an explicit index was requested (e.g. clicking a specific part row).
  if (
    entryIndex !== undefined &&
    entryIndex >= 0 &&
    entryIndex < entries.length &&
    entries[entryIndex]?.itemId === itemId
  ) {
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (i !== entryIndex || remaining === 0) {
        next.push(entry);
        continue;
      }
      const taken = Math.min(entry.quantity, remaining);
      remaining -= taken;
      removedEntry = { ...entry, quantity: taken };
      if (entry.quantity - taken > 0) next.push({ ...entry, quantity: entry.quantity - taken });
    }
    return {
      entries: next,
      removed: quantity - remaining,
      ...(removedEntry !== undefined ? { removedEntry } : {}),
    };
  }

  for (const entry of entries) {
    const matchesOrigin =
      sourceVehicleModelId === undefined || entry.sourceVehicleModelId === sourceVehicleModelId;
    if (entry.itemId !== itemId || !matchesOrigin || remaining === 0) {
      next.push(entry);
      continue;
    }
    const taken = Math.min(entry.quantity, remaining);
    remaining -= taken;
    if (removedEntry === undefined) removedEntry = { ...entry, quantity: taken };
    if (entry.quantity - taken > 0) next.push({ ...entry, quantity: entry.quantity - taken });
  }

  return {
    entries: next,
    removed: quantity - remaining,
    ...(removedEntry !== undefined ? { removedEntry } : {}),
  };
}

/**
 * Passively cool any hot carried parts toward `ambientTemperatureC` on deterministic ticks.
 *
 * Returns the original array reference when nothing cooled, avoiding unnecessary UI renders.
 */
export function coolInventoryEntries(
  entries: readonly InventoryEntry[],
  ambientTemperatureC: number,
  currentTick: Tick,
  tickDurationSeconds = FIXED_TIMESTEP_SECONDS,
): { entries: readonly InventoryEntry[]; changed: boolean } {
  let changed = false;
  let next: InventoryEntry[] | null = null;

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    if (entry.partState?.temperatureC === undefined || !hasPart(entry.itemId)) continue;
    const slot = getPart(entry.itemId).slot;
    const cooled = coolPartState(
      entry.partState,
      slot,
      ambientTemperatureC,
      currentTick,
      tickDurationSeconds,
    );
    if (cooled === entry.partState) continue;

    if (next === null) next = entries.slice();
    const keepState = hasNotablePartState(cooled, ambientTemperatureC) ? cooled : undefined;
    if (keepState !== undefined) {
      next[i] = { ...entry, partState: keepState };
    } else {
      const stripped: InventoryEntry = {
        itemId: entry.itemId,
        kind: entry.kind,
        quantity: entry.quantity,
        ...(entry.sourceVehicleModelId !== undefined
          ? { sourceVehicleModelId: entry.sourceVehicleModelId }
          : {}),
      };
      next[i] = stripped;
    }
    changed = true;
  }

  return { entries: next ?? entries, changed };
}

/**
 * Open one parts kit from the bag and unpack its constituent parts into inventory.
 *
 * Pure bag arithmetic shared by client prediction and future server authority. Any part
 * that would exceed `capacityKg` is returned in `overflow` so the caller can drop it on
 * the ground rather than silently losing it.
 */
export function openPartKit(
  entries: readonly InventoryEntry[],
  kitId: ItemId,
  capacityKg: number,
): {
  entries: readonly InventoryEntry[];
  opened: boolean;
  added: readonly PartId[];
  overflow: readonly PartId[];
} {
  const kit = getPartKit(kitId);
  if (kit === null) return { entries, opened: false, added: [], overflow: [] };

  const removed = removeFromInventory(entries, kitId, 1);
  if (removed.removed === 0) return { entries, opened: false, added: [], overflow: [] };

  let current = removed.entries;
  const added: PartId[] = [];
  const overflow: PartId[] = [];

  for (const item of kit.contents) {
    const qty = item.quantity ?? 1;
    const res = addToInventory(current, item.partId, qty, capacityKg);
    current = res.entries;
    for (let i = 0; i < res.added; i++) added.push(item.partId);
    for (let i = 0; i < res.overflow; i++) overflow.push(item.partId);
  }

  return { entries: current, opened: true, added, overflow };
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
