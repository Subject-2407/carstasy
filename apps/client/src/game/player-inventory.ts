/**
 * What the player is carrying.
 *
 * A thin observable wrapper around the pure bag arithmetic in `@carstasy/game-data`.
 * Every rule about what stacks, what fits and what a load weighs lives there, shared
 * with the server that will one day be the authority; what lives here is the
 * *current value* and a way for the UI to hear that it changed.
 *
 * Deliberately not a Phaser object and deliberately not on the scene. The bag survives
 * an area crossing, and `WorldScene.create()` re-runs on every one of those — anything
 * holding the player's belongings inside the scene would empty them at the boundary.
 */

import {
  addToInventory,
  coolInventoryEntries,
  getItem,
  inventoryCount,
  inventoryMassKg,
  openPartKit,
  removeFromInventory,
} from '@carstasy/game-data';
import type {
  InventoryEntry,
  ItemDefinition,
  ItemId,
  PartId,
  PartState,
  Tick,
  VehicleModelId,
} from '@carstasy/shared-types';

/**
 * What a starting player can carry, kg.
 *
 * Enough for a spare set of wheels and the tools to fit them, and not enough for a
 * gearbox as well. The limit is what makes "what do I take with me" a question at all;
 * progression raising it is the reward for a scrapyard run going well.
 */
export const DEFAULT_CARRY_CAPACITY_KG = 500;

export type InventoryListener = () => void;

export class PlayerInventory {
  private entries: readonly InventoryEntry[] = [];
  private readonly listeners = new Set<InventoryListener>();

  constructor(public capacityKg: number = DEFAULT_CARRY_CAPACITY_KG) {}

  get lines(): readonly InventoryEntry[] {
    return this.entries;
  }

  get massKg(): number {
    return inventoryMassKg(this.entries);
  }

  get freeKg(): number {
    return Math.max(0, this.capacityKg - this.massKg);
  }

  count(itemId: ItemId): number {
    return inventoryCount(this.entries, itemId);
  }

  has(itemId: ItemId): boolean {
    return this.count(itemId) > 0;
  }

  /** Resolve an entry to its definition. `null` for an id this build does not know. */
  define(itemId: ItemId): ItemDefinition | null {
    return getItem(itemId);
  }

  /**
   * Take something in. Reports what would not fit rather than silently dropping it, so
   * the caller can leave the remainder on the ground instead of destroying it.
   */
  add(
    itemId: ItemId,
    quantity = 1,
    sourceVehicleModelId?: VehicleModelId,
    partState?: PartState,
  ): { added: number; overflow: number } {
    const result = addToInventory(
      this.entries,
      itemId,
      quantity,
      this.capacityKg,
      sourceVehicleModelId,
      partState,
    );
    if (result.added > 0) {
      this.entries = result.entries;
      this.emit();
    }
    return { added: result.added, overflow: result.overflow };
  }

  /** Take something out. Returns how many were actually there to take. */
  remove(
    itemId: ItemId,
    quantity = 1,
    sourceVehicleModelId?: VehicleModelId,
    entryIndex?: number,
  ): number {
    return this.take(itemId, quantity, sourceVehicleModelId, entryIndex).removed;
  }

  /**
   * Take something out and also return the exact removed line (including its `partState`
   * and `sourceVehicleModelId`) so callers can move it onto a vehicle or the ground.
   */
  take(
    itemId: ItemId,
    quantity = 1,
    sourceVehicleModelId?: VehicleModelId,
    entryIndex?: number,
  ): { removed: number; removedEntry?: InventoryEntry } {
    const result = removeFromInventory(
      this.entries,
      itemId,
      quantity,
      sourceVehicleModelId,
      entryIndex,
    );
    if (result.removed > 0) {
      this.entries = result.entries;
      this.emit();
    }
    return {
      removed: result.removed,
      ...(result.removedEntry !== undefined ? { removedEntry: result.removedEntry } : {}),
    };
  }

  /**
   * Passively cool hot carried parts toward `ambientTemperatureC` on deterministic ticks.
   * Only notifies subscribers when at least one part's temperature actually changed.
   */
  coolParts(ambientTemperatureC: number, currentTick: Tick): void {
    const result = coolInventoryEntries(this.entries, ambientTemperatureC, currentTick);
    if (result.changed) {
      this.entries = result.entries;
      this.emit();
    }
  }

  /**
   * Open one parts kit in the bag, unpacking its parts into inventory and returning any
   * overflow parts that exceeded carry capacity so the caller can drop them on the ground.
   */
  openKit(kitId: ItemId): {
    opened: boolean;
    added: readonly PartId[];
    overflow: readonly PartId[];
  } {
    const result = openPartKit(this.entries, kitId, this.capacityKg);
    if (result.opened) {
      this.entries = result.entries;
      this.emit();
    }
    return { opened: result.opened, added: result.added, overflow: result.overflow };
  }

  /**
   * Replace the whole bag.
   *
   * The shape a server correction will arrive in: authority overwrites rather than
   * merges, because a merge would need a shared idea of which of the two is newer and
   * the client does not have one.
   */
  replace(entries: readonly InventoryEntry[]): void {
    this.entries = entries;
    this.emit();
  }

  subscribe(listener: InventoryListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }
}
