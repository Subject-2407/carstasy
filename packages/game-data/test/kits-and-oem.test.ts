import { describe, expect, it } from 'vitest';
import { ItemKind } from '@carstasy/shared-types';
import {
  PART_CATALOGUE,
  PART_KITS,
  VEHICLE_SEDAN_001,
  addToInventory,
  getItem,
  getPart,
  getPartKit,
  hasPart,
  isAftermarketPart,
  isFactoryPart,
  isPartKit,
  openPartKit,
  removeFromInventory,
  resolvePartDisplayName,
} from '../src/index.js';

describe('openable parts kits', () => {
  it('derives mass and bundled price from valid catalogue parts for every kit', () => {
    expect(PART_KITS.length).toBeGreaterThanOrEqual(3);
    for (const kit of PART_KITS) {
      expect(kit.kind).toBe(ItemKind.Kit);
      expect(isPartKit(kit.id)).toBe(true);
      expect(getPartKit(kit.id)).toBe(kit);
      expect(getItem(kit.id)).toBe(kit);
      expect(kit.contents.length).toBeGreaterThan(0);

      let expectedMass = 0;
      let expectedRawPrice = 0;
      for (const entry of kit.contents) {
        expect(hasPart(entry.partId)).toBe(true);
        const part = getPart(entry.partId);
        const qty = entry.quantity ?? 1;
        expectedMass += part.massKg * qty;
        expectedRawPrice += part.priceCredits * qty;
      }
      expect(kit.massKg).toBeCloseTo(expectedMass, 1);
      expect(kit.priceCredits).toBe(Math.round(expectedRawPrice * 0.9));
    }
  });

  it('unpacks all kit parts into inventory and consumes the kit', () => {
    const kit = PART_KITS[0]!;
    const added = addToInventory([], kit.id, 1, 500);
    expect(added.added).toBe(1);

    const opened = openPartKit(added.entries, kit.id, 500);
    expect(opened.opened).toBe(true);
    expect(opened.overflow).toEqual([]);
    expect(opened.added.length).toBe(kit.contents.length);
    expect(opened.entries.some((e) => e.itemId === kit.id)).toBe(false);
    for (const item of kit.contents) {
      expect(opened.entries.some((e) => e.itemId === item.partId)).toBe(true);
    }
  });

  it('returns overflow parts when carry capacity is too small to hold the unpacked bundle', () => {
    const kit = PART_KITS[0]!;
    const added = addToInventory([], kit.id, 1, 500);
    // Open with a tiny capacity so at least some parts overflow onto the ground.
    const opened = openPartKit(added.entries, kit.id, 10);
    expect(opened.opened).toBe(true);
    expect(opened.overflow.length).toBeGreaterThan(0);
    expect(opened.added.length + opened.overflow.length).toBe(kit.contents.length);
  });
});

describe('factory/OEM part identity and shop filtering', () => {
  it('separates factory stock parts from aftermarket shop parts', () => {
    const stockBumper = getPart('part_front_bumper_stock');
    const coldAir = getPart('part_intake_cold_air');
    expect(isFactoryPart(stockBumper)).toBe(true);
    expect(isAftermarketPart(stockBumper)).toBe(false);
    expect(isFactoryPart(coldAir)).toBe(false);
    expect(isAftermarketPart(coldAir)).toBe(true);

    const aftermarket = PART_CATALOGUE.filter(isAftermarketPart);
    expect(aftermarket.every((p) => !p.id.endsWith('_stock'))).toBe(true);
  });

  it('stamps factory parts with the origin vehicle brand and model name', () => {
    expect(
      resolvePartDisplayName(getPart('part_front_bumper_stock'), VEHICLE_SEDAN_001.id),
    ).toBe('Touya Seiran Front Bumper');
    expect(resolvePartDisplayName(getPart('part_engine_stock'), VEHICLE_SEDAN_001.id)).toBe(
      'Touya Seiran 2.5L Four',
    );
    expect(resolvePartDisplayName(getPart('part_gearbox_stock'), VEHICLE_SEDAN_001.id)).toBe(
      'Touya Seiran Gearbox',
    );
    // Aftermarket parts keep their own brand/model name unchanged.
    expect(resolvePartDisplayName(getPart('part_intake_cold_air'), VEHICLE_SEDAN_001.id)).toBe(
      getPart('part_intake_cold_air').displayName,
    );
  });

  it('preserves sourceVehicleModelId through inventory add and remove', () => {
    const added = addToInventory([], 'part_front_bumper_stock', 1, 500, VEHICLE_SEDAN_001.id);
    expect(added.entries[0]?.sourceVehicleModelId).toBe(VEHICLE_SEDAN_001.id);

    const removed = removeFromInventory(
      added.entries,
      'part_front_bumper_stock',
      1,
      VEHICLE_SEDAN_001.id,
    );
    expect(removed.removed).toBe(1);
    expect(removed.entries).toEqual([]);
  });
});
