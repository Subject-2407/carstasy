/**
 * The vehicle registry.
 *
 * Adding a vehicle means adding a data module under `<brand_id>/` here and nothing
 * else. If a new vehicle ever requires touching engine code, the system design is
 * wrong and should be flagged (CLAUDE.md §7). The brand-folder nesting mirrors
 * `assets/vehicles/<brand_id>/<model_id>/` — the two trees group the same lineup
 * the same way, so a new manufacturer means one new folder in each.
 */

import type { VehicleModel, VehicleModelId } from '@carstasy/shared-types';
import { VEHICLE_SEDAN_001 } from './meridian/sedan-001.js';

export { VEHICLE_SEDAN_001 };

export const VEHICLE_MODELS: readonly VehicleModel[] = Object.freeze([VEHICLE_SEDAN_001]);

const byId = new Map<VehicleModelId, VehicleModel>(
  VEHICLE_MODELS.map((model) => [model.id, model]),
);

/** Look up a model. Throws rather than returning undefined: a missing model is a bug. */
export function getVehicleModel(id: VehicleModelId): VehicleModel {
  const model = byId.get(id);
  if (model === undefined) {
    throw new Error(
      `Unknown vehicle model "${id}". Known models: ${[...byId.keys()].join(', ')}`,
    );
  }
  return model;
}

export function hasVehicleModel(id: VehicleModelId): boolean {
  return byId.has(id);
}
