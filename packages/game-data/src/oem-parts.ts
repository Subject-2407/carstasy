/**
 * Factory / OEM part identification and vehicle-specific naming.
 *
 * Every vehicle's stock components share canonical `part_<slot>_stock` catalogue entries
 * rather than duplicating 30+ identical rows per car. When a factory part is fitted to
 * or removed from a specific car, this module gives it that vehicle's unique OEM identity
 * (e.g. `"Touya Seiran Front Bumper"` instead of generic `"Factory Front Bumper"`), and
 * keeps factory parts out of aftermarket part shops and spawn menus so OEM replacements
 * belong exclusively to manufacturer dealerships and the cars themselves.
 */

import type { PartDefinition, VehicleModelId } from '@carstasy/shared-types';
import { getVehicleBrand } from './brands.js';
import { getVehicleModel, hasVehicleModel } from './vehicles/index.js';

/** Whether a catalogue part is a factory/OEM stock component (not sold in aftermarket part shops). */
export function isFactoryPart(part: Pick<PartDefinition, 'id'>): boolean {
  return part.id.endsWith('_stock');
}

/** Whether a catalogue part is an aftermarket component available in part shops. */
export function isAftermarketPart(part: Pick<PartDefinition, 'id'>): boolean {
  return !isFactoryPart(part);
}

/**
 * Resolve the human-facing display name for a part, stamping factory/OEM parts with their
 * origin vehicle's brand + model identity whenever known.
 *
 * Examples on `vehicle_sedan_001` (Touya Seiran):
 * - `part_front_bumper_stock` ("Factory Front Bumper") -> `"Touya Seiran Front Bumper"`
 * - `part_engine_stock` ("Factory Engine") -> `"Touya Seiran Engine"`
 * - `part_headers_stock` ("Cast Exhaust Manifold") -> `"Touya Seiran Cast Exhaust Manifold"`
 * - Any aftermarket part -> unchanged (`part.displayName`).
 */
export function resolvePartDisplayName(
  part: Pick<PartDefinition, 'id' | 'displayName'>,
  vehicleModelId?: VehicleModelId,
): string {
  if (!isFactoryPart(part) || vehicleModelId === undefined || !hasVehicleModel(vehicleModelId)) {
    return part.displayName;
  }
  const model = getVehicleModel(vehicleModelId);
  const brand = getVehicleBrand(model.manufacturer);
  const baseName = part.displayName.replace(/^Factory\s+/i, '');
  return `${brand.displayName} ${model.displayName} ${baseName}`;
}
