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

/** Driving surfaces and their grip tiers. */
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

/** The eight region-local time states. */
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

/** Normalized weather conditions. Provider codes map onto these. */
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

/** Reverb/filter environments crossfaded by the audio system. */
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
// Road network
// ---------------------------------------------------------------------------

/**
 * What a stretch of road is for.
 *
 * Roads are structured gameplay data, not paint: this is the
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

/** What a pedestrian surface is. Vehicles are excluded from all of them. */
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
 * What a vehicle signal is showing (The design specification "traffic rules").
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
 * Which side of the boulevard a cross street runs off to.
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

/** How a lane relates to its neighbour (The design specification "connection to adjacent lanes"). */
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
 * What a piece of street furniture is.
 *
 * A label for grouping and for how a renderer treats it — a decal lies flat in the
 * pavement, everything else stands on it — and nothing more. A prop carries a position
 * and a picture and **no gameplay meaning**: no lane, no zone, no interaction, no
 * entrance, because nothing that carries meaning may come out of a generator
 *. Anything needing one of those is a `Road`, a `Zone` or a
 * `Building`, all of which stay authored.
 *
 * Lives here rather than in `region-schema` because two packages need it: the schema
 * defines the `Prop`, and `game-data`'s generation profiles declare which kinds a
 * district scatters. `region-schema` depends on `game-data`, so a copy in each would be
 * two representations of one concept.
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

/** How much of a building the player can reach. */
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
  /** Where a player arriving from another region appears. */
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
 *.
 */
export const ZoneKind = {
  /** Swaps the reverb and low-pass profile: tunnel, garage, alley. */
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
 * Sprite size class. This selects the **canvas and origin contract**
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

/** Gameplay category. */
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

/** Performance tier S (best) through D. */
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
 * A brand's market position. Independent of `VehicleClass`:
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

/**
 * Physical transmission hardware fitted to a vehicle.
 *
 * Distinct from the player's Auto/Manual assist setting: this describes what the car
 * actually has bolted behind its engine (clutch pedal, stall behaviour, shift style).
 */
export const TransmissionType = {
  /** 3-pedal H-pattern manual: clutch pedal required, stallable, full Carstasy skill ceiling. */
  Manual: 'manual',
  /** Torque-converter automatic (with manual +/- select): no clutch pedal, cannot stall. */
  Automatic: 'automatic',
  /** Dual-clutch (DCT / DSG / PDK): rapid clutchless paddle shifts, cannot stall. */
  DualClutch: 'dual_clutch',
  /** Race dog-box sequential: clutchless shifts in motion, clutch used for launch/standstill. */
  Sequential: 'sequential',
  /** Continuously variable transmission: stepless ratio control, no discrete shifts. */
  Cvt: 'cvt',
  /** Single-speed reduction drive (electric vehicles): one forward ratio, no shifting. */
  SingleSpeed: 'single_speed',
} as const;
export type TransmissionType = (typeof TransmissionType)[keyof typeof TransmissionType];
export const TRANSMISSION_TYPES = values(TransmissionType);

/**
 * Which way the vehicle *faces*. Never assume `Right`.
 * `-1 | 1` matches the sign of the facing unit vector used by the physics sim.
 */
export const Facing = {
  Left: -1,
  Right: 1,
} as const;
export type Facing = (typeof Facing)[keyof typeof Facing];

/** High-level motion state, driven by the physics sim. */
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
// Powertrain and energy
// ---------------------------------------------------------------------------

/**
 * What a vehicle burns or stores.
 *
 * This is the master compatibility key: §48's matrix is entirely a function of it,
 * so a diesel never sees a petrol fuel system and an EV never sees an exhaust. It
 * lives on the model's `PowertrainSpec` rather than on the engine part, because a
 * powertrain conversion is a different kind of change from a rebuild.
 */
export const FuelType = {
  Petrol: 'petrol',
  Diesel: 'diesel',
  Electric: 'electric',
} as const;
export type FuelType = (typeof FuelType)[keyof typeof FuelType];
export const FUEL_TYPES = values(FuelType);

/** Cylinder arrangement, or the absence of cylinders. */
export const EngineLayout = {
  Inline: 'inline',
  V: 'v',
  Flat: 'flat',
  Rotary: 'rotary',
  /** An electric motor. `cylinderCount` is `0` and firing frequency is meaningless. */
  Motor: 'motor',
} as const;
export type EngineLayout = (typeof EngineLayout)[keyof typeof EngineLayout];
export const ENGINE_LAYOUTS = values(EngineLayout);

/** Longitudinal bay where the engine/motor is mounted (governs crash exposure & layout). */
export const EnginePlacement = {
  Front: 'front',
  Mid: 'mid',
  Rear: 'rear',
} as const;
export type EnginePlacement = (typeof EnginePlacement)[keyof typeof EnginePlacement];
export const ENGINE_PLACEMENTS = values(EnginePlacement);

/**
 * How air gets into the engine.
 *
 * Named separately from the forced-induction *part* because it is the resulting
 * state of the vehicle: a car with a turbo fitted **is** turbocharged, and the audio
 * identity, the heat model and the intercooler's own compatibility all read this
 * rather than each inspecting which part happens to be in the slot.
 */
export const Aspiration = {
  NaturallyAspirated: 'naturally_aspirated',
  Turbocharger: 'turbocharger',
  TwinTurbo: 'twin_turbo',
  Supercharger: 'supercharger',
} as const;
export type Aspiration = (typeof Aspiration)[keyof typeof Aspiration];
export const ASPIRATIONS = values(Aspiration);

/** Fuel delivery architecture for descriptive spec sheets and future tuning hooks. */
export const InjectionType = {
  Carburettor: 'carburettor',
  Port: 'port',
  Direct: 'direct',
  /** Dual port + direct injection (e.g. Toyota D-4S). */
  DirectPort: 'direct_port',
  /** High-pressure common-rail diesel injection. */
  CommonRail: 'common_rail',
  /** Electric powertrain — no fuel injection. */
  None: 'none',
} as const;
export type InjectionType = (typeof InjectionType)[keyof typeof InjectionType];
export const INJECTION_TYPES = values(InjectionType);

// ---------------------------------------------------------------------------
// Parts
// ---------------------------------------------------------------------------

/**
 * Every place a part can be bolted.
 *
 * One flat vocabulary rather than a body/performance split, because that split is
 * not a property of the *slot*: a spoiler is a body panel that makes downforce, and
 * a set of tyres is a performance item you can see. `PartCategory` carries that
 * dimension separately, so a part can be honestly hybrid without needing to exist in
 * two places.
 *
 * A slot holds at most one part. That is what makes a fitted configuration a plain
 * map from slot to part id (`Vehicle.fitted`), and what makes "is this build legal"
 * answerable without walking a graph.
 */
export const PartSlot = {
  // Structure and panels
  Chassis: 'chassis',
  FrontBumper: 'front_bumper',
  RearBumper: 'rear_bumper',
  SideSkirt: 'side_skirt',
  Hood: 'hood',
  Roof: 'roof',
  Fender: 'fender',
  Door: 'door',
  /**
   * The three panels a side view has that the first pass forgot.
   *
   * They exist because a car is now *assembled* from its panels rather than drawn as
   * one body with parts laid over it. That only works if the panels tile the whole
   * silhouette, and with no boot lid, rear quarter or rocker there were three holes
   * in the car that nothing owned.
   *
   * The Seiran has none of them: its flank is one `Widebody` pressing and its rear deck
   * belongs to the roof. They stay in the vocabulary because a vehicle declares which
   * slots it *has* — a three-box saloon with a separate boot lid is a different cut of
   * the same car — and removing a slot from the enum would be removing it from every
   * future vehicle as well.
   */
  RearQuarter: 'rear_quarter',
  Boot: 'boot',
  Rocker: 'rocker',
  /**
   * The flank at both ends, arch lips included: front wing, rear quarter and the lip
   * round both wheel openings, as one pressing.
   *
   * Named for what it is *for* rather than what it is. There is no shut line on a car
   * between a wing and the arch it wraps into, so cutting them apart would have drawn a
   * seam the car does not have; what a flare replaces is the whole flank.
   */
  Widebody: 'widebody',
  /** The front intake. Black moulding, and it stays black on a red car. */
  Grille: 'grille',
  /**
   * The uprights and window frames, gloss black.
   *
   * Not the *surround*: the drip rail and the beltline moulding are pressed steel and
   * take the paint. What is in here is only what is black on every car whatever colour
   * the car is.
   */
  Pillar: 'pillar',
  /** An all-in-one visual package that resolves into panel parts (§12.2). */
  BodyKit: 'body_kit',
  Spoiler: 'spoiler',
  FrontSplitter: 'front_splitter',
  RearDiffuser: 'rear_diffuser',
  Mirror: 'mirror',
  Seat: 'seat',
  Window: 'window',
  /**
   * The film over the glass, not the glass itself.
   *
   * Its own slot because a film and a window are two purchases. Folding the tint into
   * the `window` slot — which is where it started — made "bronze tint" and
   * "polycarbonate" mutually exclusive for no reason anybody could defend, and meant the
   * catalogue had to carry a part for every material times every colour times every
   * darkness. A film is something you have applied to whatever glass is already there.
   */
  WindowTint: 'window_tint',
  Headlight: 'headlight',
  Taillight: 'taillight',
  Decal: 'decal',
  Neon: 'neon',
  /** Cosmetic only. The disc itself comes from the `Brakes` slot (§16). */
  BrakeCaliper: 'brake_caliper',
  Accessory: 'accessory',
  /** Stripping the interior out. An item you fit, not a value you tune (§18). */
  InteriorGutting: 'interior_gutting',
  /** The **finish**: gloss, matte, metallic, pearl, chrome. Not the colour. */
  Paint: 'paint',
  /**
   * The colour, which is a different purchase from the finish.
   *
   * Two slots rather than one because they are two decisions at a body shop and because
   * multiplying them is the whole point: thirty-two colours and five finishes is a
   * hundred and sixty looks out of thirty-seven catalogue entries, where one slot would
   * have needed a hundred and sixty.
   *
   * The colour reaches the car as a runtime tint on the neutral `bodybase` ramp and
   * never as a second copy of the artwork.
   */
  PaintColour: 'paint_colour',
  Wheel: 'wheel',

  // Powertrain and running gear
  Engine: 'engine',
  Intake: 'intake',
  Exhaust: 'exhaust',
  Headers: 'headers',
  Ecu: 'ecu',
  ForcedInduction: 'forced_induction',
  Intercooler: 'intercooler',
  FuelSystem: 'fuel_system',
  EngineInternals: 'engine_internals',
  Clutch: 'clutch',
  Gearbox: 'gearbox',
  Differential: 'differential',
  Drivetrain: 'drivetrain',
  Suspension: 'suspension',
  Brakes: 'brakes',
  Tyre: 'tyre',
  Nitrous: 'nitrous',
} as const;
export type PartSlot = (typeof PartSlot)[keyof typeof PartSlot];
export const PART_SLOTS = values(PartSlot);

/**
 * Which garage menu a slot appears under.
 *
 * Here rather than in `game-data`'s slot table because `VehicleModel` names it: a
 * vehicle declares which groups it will accept a change in, and the type of that field
 * has to live where the model does.
 */
export const PartSlotGroup = {
  Body: 'body',
  Performance: 'performance',
} as const;
export type PartSlotGroup = (typeof PartSlotGroup)[keyof typeof PartSlotGroup];
export const PART_SLOT_GROUPS = values(PartSlotGroup);

/** What a part is for. A hybrid part changes both look and behaviour. */
export const PartCategory = {
  Cosmetic: 'cosmetic',
  Performance: 'performance',
  Hybrid: 'hybrid',
} as const;
export type PartCategory = (typeof PartCategory)[keyof typeof PartCategory];
export const PART_CATEGORIES = values(PartCategory);

/**
 * What asset and system representation a part has.
 *
 * `Sprite` means it draws as its own layer on the shared vehicle canvas; `Audio`
 * means it contributes or reshapes a sound layer; `Inventory` means it has an item
 * form for shops, the garage and the player's bag. A label is a statement about the
 * *asset*, not about whether the part is sold separately.
 */
export const PartLabel = {
  Sprite: 'S',
  Audio: 'A',
  Inventory: 'I',
} as const;
export type PartLabel = (typeof PartLabel)[keyof typeof PartLabel];
export const PART_LABELS = values(PartLabel);

/**
 * Part tier, `1..5`.
 *
 * Numeric rather than a string union so that "at least T3" is a comparison instead
 * of a table lookup — shop stock, event entry requirements and compatibility minimums
 * all need exactly that. The display names live in `PART_TIER_NAMES`.
 *
 * A higher tier means a *different envelope*, not a strictly better part (§7A). The
 * type cannot enforce that; only the catalogue's trade-offs can.
 */
export type PartTier = 1 | 2 | 3 | 4 | 5;
export const PART_TIERS: readonly PartTier[] = Object.freeze([1, 2, 3, 4, 5] as const);

/**
 * Tyre construction.
 *
 * Compound rather than tier, deliberately: a racing slick is not "better tyres than"
 * a wet, it is a different answer to a different question, and the surface and
 * weather models are what decide which was right.
 */
export const TyreCompound = {
  Economy: 'economy',
  Street: 'street',
  Sport: 'sport',
  SemiSlick: 'semi_slick',
  RacingSlick: 'racing_slick',
  Wet: 'wet',
  Drift: 'drift',
  OffRoad: 'off_road',
} as const;
export type TyreCompound = (typeof TyreCompound)[keyof typeof TyreCompound];
export const TYRE_COMPOUNDS = values(TyreCompound);

/** How hard a differential fights wheelspin. */
export const DifferentialType = {
  Open: 'open',
  StreetLsd: 'street_lsd',
  SportLsd: 'sport_lsd',
  RaceLsd: 'race_lsd',
  AdjustableLsd: 'adjustable_lsd',
} as const;
export type DifferentialType = (typeof DifferentialType)[keyof typeof DifferentialType];
export const DIFFERENTIAL_TYPES = values(DifferentialType);

/**
 * What a panel is made of.
 *
 * Material is the honest trade-off behind every lightweight panel: carbon fibre is
 * lighter *and* less forgiving in an impact, and the catalogue expresses that through
 * mass and toughness rather than through a flat "better" rating.
 */
export const PanelMaterial = {
  Steel: 'steel',
  Aluminium: 'aluminium',
  Fiberglass: 'fiberglass',
  CarbonFiber: 'carbon_fiber',
  /**
   * Mouldings rather than panels: a grille, a valance, a window frame.
   *
   * They are in the panel vocabulary because on a cut-from-one-drawing body they *are*
   * panels — every pixel of the car belongs to a part — but they are not pressed steel
   * and they never take the paint.
   */
  Plastic: 'plastic',
} as const;
export type PanelMaterial = (typeof PanelMaterial)[keyof typeof PanelMaterial];
export const PANEL_MATERIALS = values(PanelMaterial);

/**
 * The layer families a vehicle's sound is mixed from.
 *
 * A vehicle never has "a sound". It has an engine under the bonnet, an exhaust behind
 * it, tyres on the road and a gearbox between them, and each is a family with its own
 * source material and its own reason to get louder. Naming them here rather than in
 * the client is what lets a *part* declare which family it speaks through
 * (`PartAudioSpec`) without the catalogue knowing anything about Web Audio.
 */
export const VehicleAudioFamily = {
  Engine: 'engine',
  Intake: 'intake',
  Exhaust: 'exhaust',
  /** Turbo spool, wastegate and blow-off, or supercharger whine. */
  Turbo: 'turbo',
  Transmission: 'transmission',
  Tyre: 'tyre',
  Brake: 'brake',
  Suspension: 'suspension',
  /** Knocks, rattles and misfires from a car in poor condition. */
  Damage: 'damage',
  Nitrous: 'nitrous',
  Collision: 'collision',
} as const;
export type VehicleAudioFamily = (typeof VehicleAudioFamily)[keyof typeof VehicleAudioFamily];
export const VEHICLE_AUDIO_FAMILIES = values(VehicleAudioFamily);

// ---------------------------------------------------------------------------
// Condition and thermal
// ---------------------------------------------------------------------------

/**
 * How healthy a vehicle is overall.
 *
 * A label *derived* from the numeric `VehicleDamage` values, never stored beside
 * them: two representations of one condition is exactly how a HUD ends up saying
 * "healthy" about a car that will not start.
 */
export const ConditionState = {
  Healthy: 'healthy',
  Worn: 'worn',
  Damaged: 'damaged',
  Critical: 'critical',
  Malfunction: 'malfunction',
} as const;
export type ConditionState = (typeof ConditionState)[keyof typeof ConditionState];
/** Ordered best-first, so index doubles as severity. */
export const CONDITION_STATES = values(ConditionState);

/**
 * How hot a subsystem has got.
 *
 * Also derived — from a temperature and the vehicle's own thresholds, so a race brake
 * package still reads `Normal` at a temperature that would have a stock one fading.
 */
export const ThermalBand = {
  Cold: 'cold',
  Normal: 'normal',
  Warm: 'warm',
  Hot: 'hot',
  HeatSoak: 'heat_soak',
} as const;
export type ThermalBand = (typeof ThermalBand)[keyof typeof ThermalBand];
export const THERMAL_BANDS = values(ThermalBand);

// ---------------------------------------------------------------------------
// Inventory
// ---------------------------------------------------------------------------

/**
 * What an inventory entry actually is.
 *
 * The bag holds more than parts — fuel cans, repair kits, tools — and the UI needs to
 * know which tab an entry belongs on without consulting a second registry. A `Part`
 * entry carries a `PartId` as its `itemId`, which is what lets a part travel from the
 * world, through the bag, onto the car without ever changing identity.
 */
export const ItemKind = {
  Part: 'part',
  Kit: 'kit',
  Consumable: 'consumable',
  Tool: 'tool',
  Material: 'material',
} as const;
export type ItemKind = (typeof ItemKind)[keyof typeof ItemKind];
export const ITEM_KINDS = values(ItemKind);

// ---------------------------------------------------------------------------
// Player
// ---------------------------------------------------------------------------

/** Avatar/player states. */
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
