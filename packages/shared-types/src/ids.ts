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
/** Id of a vehicle manufacturer. e.g. `touya`. */
export type BrandId = string;
/**
 * A catalogue part. e.g. `part_exhaust_sport_001`.
 *
 * There is deliberately no separate `UpgradeId`. A performance upgrade and a cosmetic
 * bumper are the same kind of thing — an entry in one catalogue, fitted to one slot,
 * carried in one inventory — and giving them two id types meant every consumer
 * handling both had to handle them twice.
 */
export type PartId = string;
export type GarageId = string;
export type RegionId = string;
/** A playable map inside a region. e.g. `hollywood`. */
export type AreaId = string;
/** A single running simulation instance of an area. */
export type AreaInstanceId = string;

/** A road in a region's network. e.g. `road_losangeles_042`. */
export type RoadId = string;
/** One lane of one road. e.g. `road_losangeles_042_1`. */
export type LaneId = string;
/** A pedestrian navigation surface — a separate surface, not a lane. */
export type PedestrianPathId = string;
/** An intersection or junction node that lanes enter and leave through. */
export type NodeId = string;
/** A junction where a cross street meets the road. */
export type IntersectionId = string;
/** A traffic signal controlling one intersection. */
export type SignalId = string;
export type BuildingId = string;
/** An interior sub-map, loaded separately from the region that links to it. */
export type InteriorId = string;
export type SpawnPointId = string;
/** A region area that overrides acoustics, surface or access. */
export type ZoneId = string;
/** One parallax depth layer of a region. */
export type ParallaxLayerId = string;
/** A generated or authored piece of visual dressing — a streetlight, a palm, a decal. */
export type PropId = string;
export type EventId = string;
export type EventInstanceId = string;
export type LicenseId = string;
export type CosmeticId = string;
export type ItemId = string;
/**
 * One pile of something lying in the world, waiting to be picked up.
 *
 * Distinct from `ItemId`, which says *what* it is. Two identical bumpers dropped on
 * the same street are one `ItemId` and two `WorldItemId`s, and picking one up must
 * not remove the other.
 */
export type WorldItemId = string;
export type ClanId = string;

/** Monotonic client input sequence number, used for prediction/reconciliation. */
export type InputSequence = number;
/** Fixed-timestep tick index. Ticks are the physics clock; never wall-clock. */
export type Tick = number;
