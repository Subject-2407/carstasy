/**
 * Generalized, data-driven eligibility rules for working on a vehicle (fitting/removing
 * parts, tuning setup values, or applying roadside service items).
 *
 * One pure rule engine shared by the scene (authoritative enforcement) and the UI panels
 * (per-row hints and slider locks), so both always agree on *which* car is being worked
 * on and *why* an action is allowed or refused.
 */

import { AVATAR_VEHICLE_REACH_M, getPartSlotInfo } from '@carstasy/game-data';
import { isRiding, reachDistanceM } from '@carstasy/physics';
import { PartSlot, PartSlotGroup, PlayerState } from '@carstasy/shared-types';
import type { ItemId, VehicleSetup } from '@carstasy/shared-types';

/** Declarative requirements for performing a piece of work on a vehicle. */
export interface VehicleWorkPolicy {
  /** Must be standing outside the car within reach (`false` also allows seated inside while stopped). */
  readonly requireOutside: boolean;
  /** Target vehicle's engine must be off. */
  readonly requireEngineOff: boolean;
  /** Target vehicle must be stationary (`|velocityMs| <= STATIONARY_SPEED_MS`). */
  readonly requireStationary: boolean;
}

/** Standard policy presets. */
export const WORK_POLICY = Object.freeze({
  /** Heavy mechanical / engine-bay / wheel-off / fueling work: outside, stopped, engine off. */
  outsideEngineOff: Object.freeze<VehicleWorkPolicy>({
    requireOutside: true,
    requireEngineOff: true,
    requireStationary: true,
  }),
  /** Exterior bolt-ons, cosmetics, tyre pressure, repair/coolant: outside & stopped, engine may idle. */
  outsideAnyEngine: Object.freeze<VehicleWorkPolicy>({
    requireOutside: true,
    requireEngineOff: false,
    requireStationary: true,
  }),
  /** In-cabin work (ECU map / cabin accessories / interior): parked inside or standing right outside. */
  cabinOrOutside: Object.freeze<VehicleWorkPolicy>({
    requireOutside: false,
    requireEngineOff: false,
    requireStationary: true,
  }),
});

/** Speed ceiling (m/s) below which a vehicle counts as stopped for work. */
const STATIONARY_SPEED_MS = 0.25;

/** Slots that can be modified from inside the cabin (e.g. OBD ECU flasher, cabin accessories). */
const CABIN_SLOTS: ReadonlySet<PartSlot> = new Set<PartSlot>([
  PartSlot.Ecu,
  PartSlot.Accessory,
]);

/** Body-group slots that still require the engine off (structural or wheel-off work). */
const ENGINE_OFF_BODY_SLOTS: ReadonlySet<PartSlot> = new Set<PartSlot>([
  PartSlot.Chassis,
  PartSlot.Wheel,
  PartSlot.BrakeCaliper,
]);

/** Service items that require the engine off (fueling / high-voltage charging). */
const ENGINE_OFF_SERVICE_ITEMS: ReadonlySet<ItemId> = new Set<ItemId>([
  'item_fuel_can',
  'item_charge_pack',
]);

/** Tuning fields that can be adjusted outside with the engine idling. */
const ANY_ENGINE_TUNE_FIELDS: ReadonlySet<keyof VehicleSetup> = new Set<keyof VehicleSetup>([
  'tyrePressureBar',
]);

/** Resolve the work policy for fitting or removing a part in `slot`. */
export function policyForSlot(slot: PartSlot): VehicleWorkPolicy {
  if (CABIN_SLOTS.has(slot)) return WORK_POLICY.cabinOrOutside;
  if (ENGINE_OFF_BODY_SLOTS.has(slot)) return WORK_POLICY.outsideEngineOff;
  const info = getPartSlotInfo(slot);
  return info.group === PartSlotGroup.Performance
    ? WORK_POLICY.outsideEngineOff
    : WORK_POLICY.outsideAnyEngine;
}

/** Resolve the work policy for adjusting a single tuning field. */
export function policyForTuneField(field: keyof VehicleSetup): VehicleWorkPolicy {
  return ANY_ENGINE_TUNE_FIELDS.has(field)
    ? WORK_POLICY.outsideAnyEngine
    : WORK_POLICY.outsideEngineOff;
}

/** Resolve the combined (strictest) policy for a partial tuning update. */
export function policyForTuneSetup(setup: Partial<VehicleSetup>): VehicleWorkPolicy {
  const keys = Object.keys(setup) as (keyof VehicleSetup)[];
  if (keys.length === 0) return WORK_POLICY.outsideEngineOff;
  let combined: VehicleWorkPolicy = WORK_POLICY.cabinOrOutside;
  for (const key of keys) {
    combined = combinePolicies(combined, policyForTuneField(key));
  }
  return combined;
}

/** Resolve the work policy for applying a consumable/tool item to a vehicle. */
export function policyForServiceItem(itemId: ItemId): VehicleWorkPolicy {
  return ENGINE_OFF_SERVICE_ITEMS.has(itemId)
    ? WORK_POLICY.outsideEngineOff
    : WORK_POLICY.outsideAnyEngine;
}

/** Merge two policies by taking the strictest requirement on every axis. */
export function combinePolicies(a: VehicleWorkPolicy, b: VehicleWorkPolicy): VehicleWorkPolicy {
  return {
    requireOutside: a.requireOutside || b.requireOutside,
    requireEngineOff: a.requireEngineOff || b.requireEngineOff,
    requireStationary: a.requireStationary || b.requireStationary,
  };
}

export interface ServiceableVehicle {
  readonly id: string;
  readonly positionM: number;
  readonly lateralM: number;
  readonly velocityMs: number;
  readonly engineRunning: boolean;
}

export interface ServiceAvatarPose {
  readonly positionM: number;
  readonly lateralM: number;
  readonly state: PlayerState;
  readonly vehicleId: string | null;
}

export type VehicleWorkCheck<T = ServiceableVehicle> =
  | { readonly ok: true; readonly vehicle: T }
  | { readonly ok: false; readonly reason: string };

/** Nearest vehicle within arm's reach of an on-foot avatar, or `null`. */
export function findNearestVehicleInReach<T extends ServiceableVehicle>(
  avatar: { readonly positionM: number; readonly lateralM: number },
  vehicles: readonly T[],
  reachM = AVATAR_VEHICLE_REACH_M,
): T | null {
  let best: T | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const vehicle of vehicles) {
    const dist = reachDistanceM(avatar, vehicle);
    if (dist <= reachM && dist < bestDist) {
      best = vehicle;
      bestDist = dist;
    }
  }
  return best;
}

/**
 * Resolve which vehicle the player may work on right now under `policy`, or the exact
 * reason why the action is refused.
 */
export function checkVehicleWork<T extends ServiceableVehicle>(
  avatar: ServiceAvatarPose,
  vehicles: readonly T[],
  policy: VehicleWorkPolicy,
  reachM = AVATAR_VEHICLE_REACH_M,
): VehicleWorkCheck<T> {
  const transitioning =
    avatar.state === PlayerState.Entering || avatar.state === PlayerState.Exiting;
  const riding = isRiding(avatar.state);

  if (transitioning) {
    return {
      ok: false,
      reason: policy.requireOutside ? 'Step out of the car first.' : 'Wait until you are settled.',
    };
  }

  let target: T | null;
  if (riding) {
    if (policy.requireOutside) {
      return { ok: false, reason: 'Step out of the car first.' };
    }
    target = vehicles.find((v) => v.id === avatar.vehicleId) ?? null;
    if (target === null) {
      return { ok: false, reason: 'No car in range.' };
    }
  } else {
    target = findNearestVehicleInReach(avatar, vehicles, reachM);
    if (target === null) {
      return { ok: false, reason: 'Stand right next to a car.' };
    }
  }

  if (policy.requireStationary && Math.abs(target.velocityMs) > STATIONARY_SPEED_MS) {
    return {
      ok: false,
      reason: riding ? 'Come to a full stop first.' : 'Wait for the car to stop first.',
    };
  }
  if (policy.requireEngineOff && target.engineRunning) {
    return { ok: false, reason: 'Turn off the engine first.' };
  }
  return { ok: true, vehicle: target };
}
