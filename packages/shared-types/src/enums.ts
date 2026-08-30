/**
 * Closed vocabularies.
 *
 * Declared as frozen `as const` maps plus a derived union type rather than TS
 * `enum`s: the union is structurally a string, so these values cross the network,
 * land in JSON data files and index into lookup tables without conversion.
 */

const values = <T extends Record<string, string>>(o: T): readonly T[keyof T][] =>
  Object.freeze(Object.values(o)) as readonly T[keyof T][];

// ---------------------------------------------------------------------------
// World / environment
// ---------------------------------------------------------------------------

/** Driving surfaces and their grip tiers (SRS §15.1). */
export const SurfaceType = {
  Asphalt: 'asphalt',
  WetAsphalt: 'wet_asphalt',
  Dirt: 'dirt',
  Grass: 'grass',
  Mud: 'mud',
  Ice: 'ice',
} as const;
export type SurfaceType = (typeof SurfaceType)[keyof typeof SurfaceType];
export const SURFACE_TYPES = values(SurfaceType);

/** The eight region-local time states (SRS §18.2). */
export const TimeState = {
  Dawn: 'dawn',
  Morning: 'morning',
  Noon: 'noon',
  Afternoon: 'afternoon',
  Sunset: 'sunset',
  Evening: 'evening',
  Night: 'night',
  Midnight: 'midnight',
} as const;
export type TimeState = (typeof TimeState)[keyof typeof TimeState];
export const TIME_STATES = values(TimeState);

/** Normalized weather conditions (SRS §19). Provider codes map onto these. */
export const WeatherCondition = {
  Clear: 'clear',
  PartlyCloudy: 'partly_cloudy',
  Cloudy: 'cloudy',
  Overcast: 'overcast',
  Fog: 'fog',
  Drizzle: 'drizzle',
  Rain: 'rain',
  HeavyRain: 'heavy_rain',
  Thunderstorm: 'thunderstorm',
  Snow: 'snow',
  Sleet: 'sleet',
} as const;
export type WeatherCondition = (typeof WeatherCondition)[keyof typeof WeatherCondition];
export const WEATHER_CONDITIONS = values(WeatherCondition);

export const PrecipitationType = {
  None: 'none',
  Rain: 'rain',
  Snow: 'snow',
  Sleet: 'sleet',
  Hail: 'hail',
} as const;
export type PrecipitationType = (typeof PrecipitationType)[keyof typeof PrecipitationType];

/** Reverb/filter environments crossfaded by the audio system (SRS §21.6). */
export const AcousticZone = {
  OpenStreet: 'open_street',
  Tunnel: 'tunnel',
  Underpass: 'underpass',
  Garage: 'garage',
  Interior: 'interior',
  Alley: 'alley',
} as const;
export type AcousticZone = (typeof AcousticZone)[keyof typeof AcousticZone];

// ---------------------------------------------------------------------------
// Road network (SRS §9)
// ---------------------------------------------------------------------------

/**
 * What a stretch of road is for.
 *
 * Roads are structured gameplay data, not paint (CLAUDE.md invariant 5): this is the
 * road's *semantics*, and nothing may infer it from which sprite happens to be drawn
 * over it.
 */
export const RoadKind = {
  Street: 'street',
  Boulevard: 'boulevard',
  Highway: 'highway',
  Ramp: 'ramp',
  Alley: 'alley',
  /** Inside a car park, garage or forecourt. Low limit, no through traffic. */
  Service: 'service',
  /** Unsurfaced. Grip comes from the road's own surface type, not from this.  */
  Track: 'track',
} as const;
export type RoadKind = (typeof RoadKind)[keyof typeof RoadKind];
export const ROAD_KINDS = values(RoadKind);

/** What a pedestrian surface is (SRS §9.4). Vehicles are excluded from all of them. */
export const PedestrianPathKind = {
  Sidewalk: 'sidewalk',
  /** Crosses a road. The one place vehicles and pedestrians legitimately meet. */
  Crossing: 'crossing',
  Plaza: 'plaza',
  Stairs: 'stairs',
  /** A path leading off the street into a building entrance. */
  Entrance: 'entrance',
} as const;
export type PedestrianPathKind = (typeof PedestrianPathKind)[keyof typeof PedestrianPathKind];
export const PEDESTRIAN_PATH_KINDS = values(PedestrianPathKind);

/** How a lane relates to its neighbour (SRS §9.3 "connection to adjacent lanes"). */
export const LaneLinkKind = {
  /** A lane change: sideways, at speed, gated by the vehicle's handling rating. */
  Adjacent: 'adjacent',
  /** Carries on into the next lane along the route. Free. */
  Continues: 'continues',
  /** Meets at a junction node. Passable only through that node. */
  Junction: 'junction',
  /** Joins or leaves a faster road. */
  Merge: 'merge',
} as const;
export type LaneLinkKind = (typeof LaneLinkKind)[keyof typeof LaneLinkKind];
export const LANE_LINK_KINDS = values(LaneLinkKind);

// ---------------------------------------------------------------------------
// Buildings, spawns and zones
// ---------------------------------------------------------------------------

/** How much of a building the player can reach (SRS §23, §9.5). */
export const BuildingKind = {
  /** Scenery. No entrance, no interaction. */
  Decorative: 'decorative',
  /** Has an entrance leading to an interior sub-map. */
  Enterable: 'enterable',
  /** Enterable, and its interior carries a service: garage, shop, event venue. */
  Special: 'special',
} as const;
export type BuildingKind = (typeof BuildingKind)[keyof typeof BuildingKind];
export const BUILDING_KINDS = values(BuildingKind);

export const SpawnPointKind = {
  /** Where a player with no saved position arrives. */
  PlayerDefault: 'player_default',
  /** Where a player arriving from another region appears (SRS §63). */
  TravelArrival: 'travel_arrival',
  /** A parking space a player's vehicle can be placed in. */
  VehicleParking: 'vehicle_parking',
  /** A starting grid position for an event. */
  EventStart: 'event_start',
  /** Where a player emerges after leaving an interior. */
  InteriorExit: 'interior_exit',
} as const;
export type SpawnPointKind = (typeof SpawnPointKind)[keyof typeof SpawnPointKind];
export const SPAWN_POINT_KINDS = values(SpawnPointKind);

/**
 * What a zone overrides.
 *
 * Zones are how a region says "here, things are different" without any system going
 * and guessing for itself — the same single-state discipline as `RegionState`
 * (CLAUDE.md invariant 6).
 */
export const ZoneKind = {
  /** Swaps the reverb and low-pass profile: tunnel, garage, alley (SRS §21.6). */
  Acoustic: 'acoustic',
  /** Overrides the driving surface: a dirt lot, a flooded underpass. */
  Surface: 'surface',
  /** Where an event's rules apply. */
  Event: 'event',
  /** Vehicles may not enter. Walking only. */
  NoVehicles: 'no_vehicles',
  /** Fires a trigger when a player crosses in. */
  Trigger: 'trigger',
} as const;
export type ZoneKind = (typeof ZoneKind)[keyof typeof ZoneKind];
export const ZONE_KINDS = values(ZoneKind);

// ---------------------------------------------------------------------------
// Vehicle
// ---------------------------------------------------------------------------

/**
 * Sprite size class. This selects the **canvas and origin contract** (CLAUDE.md §3)
 * that a vehicle and every one of its modular parts must share. It is deliberately
 * separate from `VehicleCategory`, which is a gameplay/marketing label.
 */
export const VehicleSizeClass = {
  Compact: 'compact',
  Sedan: 'sedan',
  Suv: 'suv',
  Truck: 'truck',
} as const;
export type VehicleSizeClass = (typeof VehicleSizeClass)[keyof typeof VehicleSizeClass];
export const VEHICLE_SIZE_CLASSES = values(VehicleSizeClass);

/** Gameplay category (SRS §11 additional). */
export const VehicleCategory = {
  Sedan: 'sedan',
  Suv: 'suv',
  Coupe: 'coupe',
  Sport: 'sport',
  Hatchback: 'hatchback',
  Truck: 'truck',
  Van: 'van',
  Muscle: 'muscle',
} as const;
export type VehicleCategory = (typeof VehicleCategory)[keyof typeof VehicleCategory];

/** Performance tier S (best) through D (SRS §11 additional). */
export const VehicleClass = {
  S: 'S',
  A: 'A',
  B: 'B',
  C: 'C',
  D: 'D',
} as const;
export type VehicleClass = (typeof VehicleClass)[keyof typeof VehicleClass];
/** Ordered best-first, so index doubles as rank. */
export const VEHICLE_CLASSES = Object.freeze(['S', 'A', 'B', 'C', 'D'] as const);

/**
 * A brand's market position (SRS §11.1 Identity). Independent of `VehicleClass`:
 * a premium marque can still sell a C-class model, the way a real luxury brand's
 * base trim is not its flagship.
 */
export const BrandTier = {
  Economy: 'economy',
  Mainstream: 'mainstream',
  Premium: 'premium',
  Exotic: 'exotic',
} as const;
export type BrandTier = (typeof BrandTier)[keyof typeof BrandTier];

export const DriveType = {
  Fwd: 'fwd',
  Rwd: 'rwd',
  Awd: 'awd',
} as const;
export type DriveType = (typeof DriveType)[keyof typeof DriveType];

export const TransmissionType = {
  Manual: 'manual',
  Automatic: 'automatic',
} as const;
export type TransmissionType = (typeof TransmissionType)[keyof typeof TransmissionType];

/**
 * Which way the vehicle *faces*. Never assume `Right` (CLAUDE.md invariant 4).
 * `-1 | 1` matches the sign of the facing unit vector used by the physics sim.
 */
export const Facing = {
  Left: -1,
  Right: 1,
} as const;
export type Facing = (typeof Facing)[keyof typeof Facing];

/** High-level motion state, driven by the physics sim (SRS §11.3). */
export const VehicleMotionState = {
  Parked: 'parked',
  Forward: 'forward',
  Reverse: 'reverse',
  Braking: 'braking',
  Coasting: 'coasting',
  Turnaround: 'turnaround',
  Drift: 'drift',
  Spin: 'spin',
  Stalled: 'stalled',
} as const;
export type VehicleMotionState = (typeof VehicleMotionState)[keyof typeof VehicleMotionState];

/** Clutch/driveline coupling state. Exposed so the HUD and audio can react. */
export const DrivelineState = {
  /** Clutch fully open, or gearbox in neutral: engine and wheels are independent. */
  Open: 'open',
  /** Clutch transmitting torque while surfaces move at different speeds. */
  Slipping: 'slipping',
  /** Clutch locked: engine speed is rigidly tied to wheel speed by the gear ratio. */
  Locked: 'locked',
} as const;
export type DrivelineState = (typeof DrivelineState)[keyof typeof DrivelineState];

/** Neutral is `0`; reverse is `-1`. Forward gears are `1..gearCount`. */
export type GearIndex = number;
export const NEUTRAL_GEAR = 0;
export const REVERSE_GEAR = -1;

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

/** Avatar/player states (SRS §10.2). */
export const PlayerState = {
  Idle: 'idle',
  Walking: 'walking',
  Entering: 'entering',
  Exiting: 'exiting',
  Driving: 'driving',
  Passenger: 'passenger',
  Interacting: 'interacting',
  InInterior: 'in_interior',
} as const;
export type PlayerState = (typeof PlayerState)[keyof typeof PlayerState];

export const SeatRole = {
  Driver: 'driver',
  Passenger: 'passenger',
} as const;
export type SeatRole = (typeof SeatRole)[keyof typeof SeatRole];
