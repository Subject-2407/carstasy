/**
 * The vehicle brand registry (SRS §11.1 Identity).
 *
 * Fictional marques only — Carstasy stylizes real cities but does not use real car
 * brands. Adding a manufacturer means adding an entry here; a `VehicleModel` refers
 * to one by `BrandId` rather than embedding a display string, so a typo or a rename
 * is a single-file fix instead of a silent drift between the showroom and the data.
 *
 * `focusCategories` is descriptive flavor for whoever authors the next vehicle
 * (P10-T5), not a constraint the loader enforces — a brand can still branch out.
 */

import type { BrandId, VehicleBrand } from '@carstasy/shared-types';

export const VEHICLE_BRANDS: readonly VehicleBrand[] = Object.freeze([
  {
    id: 'meridian',
    displayName: 'Meridian',
    countryOfOrigin: 'United States',
    tier: 'mainstream',
    tagline: 'Wherever the road goes.',
    focusCategories: ['sedan', 'suv', 'hatchback'],
  },
  {
    id: 'kestrel',
    displayName: 'Kestrel',
    countryOfOrigin: 'United Kingdom',
    tier: 'premium',
    tagline: 'Built to carve corners.',
    focusCategories: ['coupe', 'sport'],
  },
  {
    id: 'doryu',
    displayName: 'Doryu',
    countryOfOrigin: 'Japan',
    tier: 'mainstream',
    tagline: 'Precision, obsessively.',
    focusCategories: ['hatchback', 'coupe'],
  },
  {
    id: 'wolfsberg',
    displayName: 'Wolfsberg',
    countryOfOrigin: 'Germany',
    tier: 'premium',
    tagline: 'Engineered ambition.',
    focusCategories: ['sedan', 'suv'],
  },
  {
    id: 'ferrotta',
    displayName: 'Ferrotta',
    countryOfOrigin: 'Italy',
    tier: 'exotic',
    tagline: 'La corsa è tutto.',
    focusCategories: ['sport'],
  },
  {
    id: 'redline',
    displayName: 'Redline',
    countryOfOrigin: 'United States',
    tier: 'mainstream',
    tagline: 'American thunder, since forever.',
    focusCategories: ['muscle'],
  },
  {
    id: 'haulmark',
    displayName: 'Haulmark',
    countryOfOrigin: 'United States',
    tier: 'economy',
    tagline: 'Built to haul.',
    focusCategories: ['truck', 'van'],
  },
  {
    id: 'solheim',
    displayName: 'Solheim',
    countryOfOrigin: 'Sweden',
    tier: 'mainstream',
    tagline: 'Safe. Simple. Sure.',
    focusCategories: ['hatchback', 'suv'],
  },
]);

const byId = new Map<BrandId, VehicleBrand>(VEHICLE_BRANDS.map((brand) => [brand.id, brand]));

/** Look up a brand. Throws rather than returning undefined: a missing brand is a bug. */
export function getVehicleBrand(id: BrandId): VehicleBrand {
  const brand = byId.get(id);
  if (brand === undefined) {
    throw new Error(`Unknown vehicle brand "${id}". Known brands: ${[...byId.keys()].join(', ')}`);
  }
  return brand;
}

export function hasVehicleBrand(id: BrandId): boolean {
  return byId.has(id);
}
