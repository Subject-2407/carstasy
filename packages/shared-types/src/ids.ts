/**
 * Identifier aliases.
 *
 * These are plain strings at runtime; the aliases exist so that signatures read
 * unambiguously and so a future move to branded/opaque ids is a single-file change.
 */

export type AccountId = string;
export type PlayerId = string;
export type AvatarId = string;
export type VehicleId = string;
/** Id of a vehicle *model* (the design), not an owned instance. e.g. `vehicle_sedan_001`. */
export type VehicleModelId = string;
export type PartId = string;
export type UpgradeId = string;
export type GarageId = string;
export type RegionId = string;
/** A single running simulation instance of a region (SRS §6.2). */
export type RegionInstanceId = string;
export type EventId = string;
export type EventInstanceId = string;
export type LicenseId = string;
export type CosmeticId = string;
export type ItemId = string;
export type ClanId = string;

/** Monotonic client input sequence number, used for prediction/reconciliation (SRS §6.4). */
export type InputSequence = number;
/** Fixed-timestep tick index. Ticks are the physics clock; never wall-clock. */
export type Tick = number;
