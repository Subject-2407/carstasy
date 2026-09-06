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

/**
 * Which side of the road a region drives on.
 *
 * Data rather than an assumption, because it decides geometry: on the right, the kerb
 * to a driver's right is the near one when travelling `+x` and the far one when
 * travelling `-x`, and a signal head belongs on the kerb its traffic can see.
 */
export const DriveSide = {
  Left: 'left',
  Right: 'right',
} as const;
export type DriveSide = (typeof DriveSide)[keyof typeof DriveSide];
export const DRIVE_SIDES = values(DriveSide);

/**
 * One of the four ways into a junction, as seen by the traffic using it.
 *
 * A side view flattens a crossroads into two directions along the street and two into
 * the screen, and those are the four. Named by *where the traffic goes* rather than by
 * compass, because the boulevard does not run east-west everywhere and `Facing` already
 * means `+x`.
 *
 * The point of naming them at all is that each is separately answerable: an NPC on any
 * of the four asks what its own approach sees (`approachAspectAt`), rather than a
 * caller having to know that the boulevard and the cross street are complements.
 */
export const SignalApproach = {
  /** Boulevard traffic travelling `+x`. */
  Forward: 'forward',
  /** Boulevard traffic travelling `-x`. */
  Backward: 'backward',
  /** Cross-street traffic entering from the far arm. */
  Far: 'far',
  /** Cross-street traffic entering from the near arm. */
  Near: 'near',
} as const;
export type SignalApproach = (typeof SignalApproach)[keyof typeof SignalApproach];
export const SIGNAL_APPROACHES = values(SignalApproach);

/**
 * What a vehicle signal is showing (SRS §9.3 "traffic rules").
 *
 * The *vehicle* aspect only. A pedestrian head is the complement of it and is derived
 * rather than declared, because two independently authored programs at one junction is
 * how a green light and a walk signal end up on at the same time.
 */
export const SignalAspect = {
  Red: 'red',
  Amber: 'amber',
  Green: 'green',
} as const;
export type SignalAspect = (typeof SignalAspect)[keyof typeof SignalAspect];
export const SIGNAL_ASPECTS = values(SignalAspect);

/**
 * Which side of the boulevard a cross street runs off to (SRS §7.3.8).
 *
 * A side view sees a cross street end-on, so it is not a direction along x but a
 * direction *into or out of* the screen: `far` runs away from the camera between the
 * buildings, `near` comes toward it through the near pavement. A junction with both is
 * a four-way; with one, a T.
 */
export const IntersectionArm = {
  Far: 'far',
  Near: 'near',
} as const;
export type IntersectionArm = (typeof IntersectionArm)[keyof typeof IntersectionArm];
export const INTERSECTION_ARMS = values(IntersectionArm);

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
// Props
// ---------------------------------------------------------------------------

/**
 * What a piece of street furniture is (SRS §8A.2-8A.3).
 *
 * A label for grouping and for how a renderer treats it — a decal lies flat in the
 * pavement, everything else stands on it — and nothing more. A prop carries a position
 * and a picture and **no gameplay meaning**: no lane, no zone, no interaction, no
 * entrance, because nothing that carries meaning may come out of a generator
 * (CLAUDE.md invariant 15). Anything needing one of those is a `Road`, a `Zone` or a
 * `Building`, all of which stay authored.
 *
 * Lives here rather than in `region-schema` because two packages need it: the schema
 * defines the `Prop`, and `game-data`'s generation profiles declare which kinds a
 * district scatters. `region-schema` depends on `game-data`, so a copy in each would be
 * two representations of one concept (CLAUDE.md §7).
 */
export const PropKind = {
  Streetlight: 'streetlight',
  Sign: 'sign',
  Bench: 'bench',
  Bin: 'bin',
  Hydrant: 'hydrant',
  Pole: 'pole',
  Vegetation: 'vegetation',
  /** Lies flat in the ground plane: a terrazzo star, an oil stain, a manhole cover. */
  Decal: 'decal',
  /** Shelters, kiosks, phone boxes — furniture with a footprint rather than a post. */
  Structure: 'structure',
  /** Fences, walls, railings: furniture that runs along a line rather than standing at
   *  a point. Still positional — it is drawn as repeated sections, not as collision. */
  Barrier: 'barrier',
} as const;
export type PropKind = (typeof PropKind)[keyof typeof PropKind];
export const PROP_KINDS = values(PropKind);

/**
 * Which line along the street a scatter of props stands on.
 *
 * Named lines rather than a lateral offset in metres, because the lines themselves are
 * derived from the area's own road and path data at generation time. A profile saying
 * "streetlights on the far kerb" keeps working when the street's cross-section changes;
 * one saying "streetlights at y = -0.9" does not, and is the sort of number that ends
 * up two metres out after somebody widens a pavement.
 */
export const PropLine = {
  /** The pavement buildings' doors open onto. */
  FarWalk: 'far_walk',
  /** The kerb between that pavement and the carriageway. */
  FarKerb: 'far_kerb',
  NearKerb: 'near_kerb',
  NearWalk: 'near_walk',
  /** The road surface itself. Decals only — anything standing here would be hit. */
  Carriageway: 'carriageway',
} as const;
export type PropLine = (typeof PropLine)[keyof typeof PropLine];
export const PROP_LINES = values(PropLine);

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
