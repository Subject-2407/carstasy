import { describe, expect, it } from 'vitest';
import { VEHICLE_BRANDS, getVehicleBrand, hasVehicleBrand } from '../src/brands.js';
import { VEHICLE_MODELS } from '../src/vehicles/index.js';

describe('brand registry', () => {
  it('resolves brands by id and reports unknown ones loudly', () => {
    const meridian = getVehicleBrand('meridian');
    expect(meridian.displayName).toBe('Meridian');
    expect(hasVehicleBrand('meridian')).toBe(true);
    expect(hasVehicleBrand('brand_nope')).toBe(false);
    expect(() => getVehicleBrand('brand_nope')).toThrow(/Unknown vehicle brand/);
  });

  it('gives every brand a unique id and at least one focus category', () => {
    const ids = VEHICLE_BRANDS.map((brand) => brand.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const brand of VEHICLE_BRANDS) {
      expect(brand.focusCategories.length, brand.id).toBeGreaterThan(0);
    }
  });

  it('uses only the four documented tiers', () => {
    const validTiers = ['economy', 'mainstream', 'premium', 'exotic'];
    for (const brand of VEHICLE_BRANDS) {
      expect(validTiers, brand.id).toContain(brand.tier);
    }
  });

  it("never lets a model's manufacturer reference a brand that doesn't exist", () => {
    // The same drift a hand-authored vehicleClass risked (see classForTotalRating):
    // a renamed or removed brand must not leave a vehicle pointing at nothing.
    for (const model of VEHICLE_MODELS) {
      expect(hasVehicleBrand(model.manufacturer), `${model.id} -> ${model.manufacturer}`).toBe(
        true,
      );
    }
  });
});
