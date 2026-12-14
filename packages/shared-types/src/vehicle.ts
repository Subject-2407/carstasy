/**
 * Vehicle model definitions and live vehicle state.
 *
 * Three distinct things live here and must not be conflated:
 *
 * - `VehicleModel` — the *design*, loaded from data (`metadata/vehicle.json`).
 *   Immutable, shared by every instance of that model, identical on client and server.
 * - `Vehicle` — an *owned instance*: paint, parts, damage, mileage, garage.
 * - `VehicleDynamicState` — the per-tick physics state produced by `@carstasy/physics`.
 */

import type {
  BrandId,
  GarageId,
  PartId,
  PlayerId,
  VehicleId,
  VehicleModelId,
} from './ids.js';
import type {
  Aspiration,
  BrandTier,
  DriveType,
  DrivelineState,
  DifferentialType,
  EngineLayout,
  EnginePlacement,
  Facing,
  FuelType,
  GearIndex,
  InjectionType,
  PartSlot,
  PartSlotGroup,
  SeatRole,
  SurfaceType,
  TransmissionType,
  TyreCompound,
  VehicleCategory,
  VehicleClass,
  VehicleMotionState,
  VehicleSizeClass,
} from './enums.js';
import type { PixelPoint } from './geometry.js';
import type { PartState } from './part.js';

// ---------------------------------------------------------------------------
// Model specification
// ---------------------------------------------------------------------------

/**
 * A point on the engine's torque curve.
 *
 * The curve is sampled by linear interpolation and defines *wide-open-throttle*
 * output. Partial throttle scales it; engine braking is a separate term. The curve
 * is the single source of engine character — do not add ad-hoc multipliers in the sim.
 */
export interface TorqueCurvePoint {
  rpm: number;
  /** Crankshaft torque in newton-metres at wide-open throttle. */
  torqueNm: number;
}

export interface EngineSpec {
  idleRpm: number;
  /** Fuel cut engages here. */
  redlineRpm: number;
  /** Hard ceiling the sim never lets RPM exceed, above the redline. */
  maxRpm: number;
  /** Below this the engine stalls unless the clutch is disengaged. */
  stallRpm: number;
  /** Rotational inertia of the crank assembly, kg*m^2. Low = revvy and eager. */
  inertiaKgM2: number;
  torqueCurve: readonly TorqueCurvePoint[];
  /** Closed-throttle retarding torque, N*m per 1000 rpm. */
  engineBrakingNmPer1000Rpm: number;
  /** Seconds for the throttle plate to track the pedal. Small = twitchy response. */
  throttleResponseSeconds: number;
  /** Torque the idle governor may add to hold `idleRpm`, N*m. */
  idleGovernorTorqueNm: number;
  /**
   * Optional factory electronic top-speed governor, km/h.
   *
   * `null` or `undefined` means ungoverned (limited only by drag or gearing).
   * ECU tunes can clear this via `PartEffects.removeSpeedLimiter`.
   */
  speedLimiterKph?: number | null;
  /**
   * Mechanical health of the engine, `0..1` (`1` = factory healthy, `0` = completely malfunctioned).
   *
   * Populated by `applyDamage()` in `@carstasy/physics` so the step function can model
   * hard starts, misfires and breakdown stalls without taking a separate `damage` parameter.
   * Omitted on stock specs (treated as `1`).
   */
  condition?: number;
}

export interface TransmissionSpec {
  type: TransmissionType;
  /** Forward gear ratios, index 0 = 1st. Length defines the gear count. */
  forwardRatios: readonly number[];
  reverseRatio: number;
  finalDriveRatio: number;
  /** Peak torque the clutch can transmit before slipping, N*m. */
  clutchTorqueCapacityNm: number;
  /**
   * Seconds of clutch travel between fully open and fully locked when the pedal is
   * released instantly. This is the main clutch-forgiveness dial.
   */
  clutchEngagementSeconds: number;
  /** Driveline efficiency, `0..1`. Applied to torque reaching the wheels. */
  drivetrainEfficiency: number;
  /** Rotational inertia of gearbox + shafts referred to the wheels, kg*m^2. */
  drivelineInertiaKgM2: number;
  /**
   * Whether an automatic or dual-clutch gearbox exposes manual sequential `+/-` gear
   * selection (e.g. a torque-converter 8AT with sequential shift mode).
   */
  hasSequentialMode?: boolean;
  /**
   * Mechanical shift actuation time in seconds for clutchless / automatic / DCT /
   * sequential gear changes (e.g. ~0.35 s torque-converter 8AT, ~0.10 s DCT, ~0.06 s
   * dog-box sequential).
   */
  shiftDurationSeconds?: number;
  /**
   * Mechanical health of the transmission/clutch, `0..1` (`1` = healthy, `0` = malfunctioned).
   * Populated by `applyDamage()` in `@carstasy/physics`; omitted on stock specs (`1`).
   */
  condition?: number;
}

export interface TyreSpec {
  /** Loaded rolling radius, metres. Sets the road-speed-to-RPM relationship. */
  radiusM: number;
  /** Rotational inertia of all driven wheels combined, kg*m^2. */
  inertiaKgM2: number;
  /** Peak longitudinal friction coefficient on dry asphalt. Surfaces scale this. */
  peakFrictionCoefficient: number;
  /** Slip ratio at which longitudinal force peaks. */
  peakSlipRatio: number;
  /**
   * How much grip is lost once past the peak, as a fraction of the peak.
   *
   * Note that *how much force survives a full slide* is a property of the surface,
   * not the tyre, and lives on `SurfaceProperties.slidingGripRatio`. This value only
   * controls how sharply the tyre falls away from its peak, which is a construction
   * property: a soft compound drops off abruptly, a hard one gently.
   */
  postPeakFalloffSharpness: number;
  /** Rolling resistance coefficient. */
  rollingResistanceCoefficient: number;
  /** Compound family governing surface affinity (wet evacuation, loose-surface bite). */
  compound?: TyreCompound;
  /** Standard tyre sidewall sizing designation, e.g. `'215/55R17'`. */
  size?: string;
  /**
   * Tread wear / damage (`0..1`, `0` = fresh tread, `1` = blown).
   *
   * Populated by `applyDamage()` in `@carstasy/physics` so wet/snowy surfaces can
   * apply realistic bald-tread hydroplaning penalties without passing `damage` into the step.
   */
  wear?: number;
}

export interface ChassisSpec {
  /** Kerb mass, kg. */
  massKg: number;
  wheelbaseM: number;
  /** Static fraction of weight on the driven axle, `0..1`. */
  drivenAxleWeightFraction: number;
  /**
   * Static fraction of weight on the front axle, `0..1` (`0.5` = 50/50 balanced,
   * `> 0.5` = nose-heavy, `< 0.5` = rear-biased).
   *
   * Optional on authored stock specs (inferred from `drivenAxleWeightFraction` and
   * `driveType` when omitted); always populated by `resolveVehicleBuild()` after folding
   * part masses and aero balance.
   */
  frontWeightFraction?: number;
  /** Height of the centre of gravity, metres. Drives load transfer. */
  centreOfGravityHeightM: number;
  /** Drag area: Cd * frontal area, m^2. */
  dragAreaM2: number;
  /** Downforce coefficient; `0` for a road car. */
  liftCoefficient: number;
  /** Peak braking torque at the wheels with the pedal floored, N*m. */
  maxBrakeTorqueNm: number;
  /** Handbrake torque on the rear axle, N*m. */
  handbrakeTorqueNm: number;
  /** Collision box in world metres. */
  bodyLengthM: number;
  bodyHeightM: number;
  /** Overall vehicle width in metres (for spec cards and frontal-area honesty). */
  bodyWidthM?: number;
  /**
   * How well the structure survives an impact. `1` is a stock steel monocoque.
   *
   * Its own number rather than a function of mass, because the two genuinely come
   * apart: a carbon panel is lighter *and* less forgiving, a roll cage is heavier
   * *and* stronger, and a system that inferred toughness from kerb weight could
   * express neither.
   */
  structuralToughness: number;
  /**
   * Alignment pull & steering wander severity from damaged suspension/tyres, `0..1`.
   *
   * Populated by `applyDamage()` in `@carstasy/physics`; omitted on healthy specs (`0`).
   */
  handlingInstability?: number;
}

/**
 * The "Carstasy!" state specification — the hidden peak-execution tier above an everyday
 * Perfect Shift.
 *
 * Everyday shift grades (`Bad` / `Normal` / `Good` / `Perfect`) are pure observational
 * feedback around the car's powerband. Entering the **Carstasy state** requires landing
 * a Perfect Shift under strict peak-execution constraints (unmarked RPM bullseye, snappy
 * clutch/shift timing, full throttle commitment, zero wheelspin past peak grip, clean
 * throttle lift on 3-pedal manuals, and a non-overheating engine).
 *
 * Every bound is a deterministic function of vehicle state, so the state is *learnable*
 * — identical inputs always produce an identical verdict, never a random QTE.
 */
export interface CarstasySpec {
  /**
   * Centre of the ideal pre-shift RPM band, as a fraction of the redline.
   * Shifting with engine RPM here maximises area under the torque curve across the
   * ratio change.
   */
  optimalRpmFraction: number;
  /** Half-width of the unmarked Carstasy RPM bullseye, as a fraction of the redline. */
  rpmToleranceFraction: number;
  /** Maximum seconds the clutch may be open for the shift to still trigger Carstasy. */
  maxClutchOpenSeconds: number;
  /** Throttle must be at least this much when the clutch re-engages. */
  minThrottleOnEngage: number;
  /** Driven-wheel slip ratio must stay under this: no Carstasy while spinning. */
  maxSlipRatio: number;
  /** Reward: fraction of the shift's torque interruption that is recovered, `0..1`. */
  torqueRecoveryFraction: number;
  /** Seconds the Carstasy torque-recovery state lasts. */
  rewardDurationSeconds: number;
}

/**
 * What kind of machine this is, mechanically.
 *
 * Identity data with real consequences, not flavour text. `fuelType` gates the whole
 * part catalogue through §48's compatibility matrix; `cylinderCount` sets the engine's
 * firing frequency and therefore what it sounds like; `layout` and `displacementLitres`
 * are what compose into a readable name — "5.0L Twin-Turbo V8" — instead of the UI
 * dumping the fitted part list at the player.
 *
 * An electric powertrain sets `layout: 'motor'` and `cylinderCount: 0`. Anything
 * deriving a firing frequency must check for that rather than dividing by it.
 */
export interface PowertrainSpec {
  fuelType: FuelType;
  layout: EngineLayout;
  /** `0` for an electric motor. */
  cylinderCount: number;
  /** Swept volume in litres. `0` for an electric motor. */
  displacementLitres: number;
  aspiration: Aspiration;
  /** Valvetrain layout, e.g. `'DOHC 16V VVT-iE'`. */
  valvetrain?: string;
  /** Geometric compression ratio, e.g. `13.0`. */
  compressionRatio?: number;
  /** Fuel delivery architecture, e.g. `'direct_port'`. */
  injectionType?: InjectionType;
  /** Longitudinal bay where the engine is mounted (`'front'`, `'mid'`, `'rear'`). Defaults to `'front'`. */
  placement?: EnginePlacement;
}

/** Descriptive front/rear suspension architecture for dealership and garage spec sheets. */
export interface SuspensionLayoutSpec {
  front: string;
  rear: string;
}

/**
 * Factory driver-assistance electronics fitted to a vehicle.
 *
 * Kept explicit on the model so older/raw cars without ABS or traction control lock up
 * and spin freely under heavy inputs, while modern road cars modulate lockup and
 * excessive wheelspin unless deliberately overridden (e.g. pulling the handbrake).
 */
export interface ElectronicsSpec {
  /** Anti-lock braking system — modulates foot-brake torque to avoid full lockup. */
  abs: boolean;
  /** Traction control — trims drive torque when driven-wheel slip exceeds peak grip. */
  tractionControl: boolean;
}

/**
 * The onboard energy store.
 *
 * Measured in **megajoules**, not litres or kilowatt-hours, and that is the whole
 * point: one number covers a petrol tank, a diesel tank and a battery, so the sim has
 * a single depletion model instead of three. Litres and kWh are a *display* concern —
 * `@carstasy/game-data` converts using the fuel type's energy density, and the HUD
 * shows a diesel driver litres and an EV driver kWh without the physics knowing.
 *
 * A full 60-litre petrol tank is about 2050 MJ; a 75 kWh battery is 270 MJ. The
 * enormous difference is real — an EV converts far more of it into motion — and it is
 * `peakEfficiency` that expresses that rather than a fudge on the capacity.
 */
export interface EnergySpec {
  /** Usable energy on board when full, megajoules. */
  capacityMj: number;
  /** Fraction of capacity at which the low-energy warning lights. */
  reserveFraction: number;
  /**
   * Fraction below which the powertrain derates to a limp mode.
   *
   * Deliberately not zero. Running a tank to nothing at speed with no warning is the
   * least fun failure a driving game can produce, so the last few percent buy the
   * player a slow crawl to a pump instead of a dead stop in a lane.
   */
  limpFraction: number;
  /** Power ceiling while limping, as a fraction of normal. */
  limpPowerFraction: number;
  /** Brake thermal efficiency at best load, `0..1` — fuel energy reaching the crank. */
  peakEfficiency: number;
  /**
   * Efficiency at light load, `0..1`.
   *
   * Lower than peak for anything with a throttle plate: a petrol engine ambling along
   * at 15% load is fighting its own intake vacuum. Diesels and motors barely care,
   * which is why the two numbers sit close together for them and far apart for petrol.
   */
  lightLoadEfficiency: number;
  /** Energy consumed per second at idle doing no work, megajoules. */
  idleDrawMjPerSecond: number;
  /** Fraction of braking energy returned to the store. `0` for anything but an EV. */
  regenerativeBrakingFraction: number;
}

/**
 * The thermal model.
 *
 * Heat exists here for one design reason: without it, a big-power build has no
 * natural downside and §7A's "no best build" rule has nothing to bite on. A stock car
 * driven normally should never see any of these thresholds; a 600 hp build on its
 * fourth consecutive full-throttle pull absolutely should.
 *
 * Every capacity is in kilojoules per kelvin and every cooling rate in kilowatts per
 * kelvin of excess over ambient, so the whole model is one linear ODE per subsystem
 * that a fixed 60 Hz step integrates exactly. Ram-air terms scale that cooling with
 * road speed, which is what makes sitting still in traffic the hot case and why a
 * cool-down lap works.
 */
export interface ThermalSpec {
  /** Engine plus coolant mass, kJ/K. Large means slow to warm and slow to cook. */
  engineHeatCapacityKjPerK: number;
  /** Radiator and block losses at rest, kW per kelvin above ambient. */
  engineCoolingKwPerK: number;
  /** Extra cooling per m/s of road speed, kW/K/(m/s). Air through the radiator. */
  engineCoolingRamKwPerKPerMs: number;
  /** Where the thermostat holds a healthy engine, °C. Peak efficiency lives here. */
  engineOperatingC: number;
  /** Power starts being pulled above this, °C. */
  engineDerateStartC: number;
  /** Full derate reached here, °C. */
  engineDerateFullC: number;
  /** Fraction of engine torque lost at full derate, `0..1`. */
  engineMaxDerate: number;

  brakeHeatCapacityKjPerK: number;
  brakeCoolingKwPerK: number;
  brakeCoolingRamKwPerKPerMs: number;
  /** Fade begins above this, °C. */
  brakeFadeStartC: number;
  brakeFadeFullC: number;
  /** Fraction of brake torque lost at full fade, `0..1`. */
  brakeMaxFade: number;

  tyreHeatCapacityKjPerK: number;
  tyreCoolingKwPerK: number;
  tyreCoolingRamKwPerKPerMs: number;
  /** Where this compound grips best, °C. */
  tyreOptimalC: number;
  /**
   * Half-width of the usable temperature window, kelvin.
   *
   * A road tyre has a wide, forgiving window and a slick has a narrow one — which is
   * exactly why slicks are not simply the best tyre (§7A), and why the first lap on
   * them is slower than the third.
   */
  tyreWindowC: number;
  /** Grip multiplier at the edges of that window, `0..1`. */
  tyreEdgeGripFraction: number;
}

/**
 * An inclusive range a tunable value may take.
 *
 * One shape for every bound in the vehicle system — what the suspension allows, what
 * the differential allows, what the resolved build allows — so a garage slider reads
 * `min` and `max` off whatever it was handed without caring which produced it.
 */
export interface SetupRange {
  min: number;
  max: number;
}

/**
 * Forced induction as a *system*, not a torque bonus.
 *
 * A turbo that simply multiplied the curve would be a strictly better engine, which
 * §7A forbids. What makes it a trade-off is that the boost has to arrive: below
 * `spoolThresholdRpm` there is none, and above it there is a wait. So a big turbo is
 * genuinely worse out of a slow corner than a small one and genuinely better down a
 * straight, and the player feels which they chose rather than reading it.
 *
 * A naturally aspirated engine sets `peakBoostBar: 0` and `peakTorqueScale: 1`, and
 * the whole model collapses to a multiply by one.
 */
export interface InductionSpec {
  /** Peak gauge pressure, bar. `0` when naturally aspirated. */
  peakBoostBar: number;
  /** Seconds to climb from no boost to peak at full throttle above the threshold. */
  spoolSeconds: number;
  /** Seconds for boost to bleed away once the throttle closes. */
  bleedSeconds: number;
  /**
   * Engine speed below which the compressor makes nothing useful.
   *
   * A belt-driven supercharger sets this near idle and `spoolSeconds` near zero,
   * which is exactly the difference a player is buying when they choose one.
   */
  spoolThresholdRpm: number;
  /** Crank torque multiplier at full boost. `1` when there is no boost to make. */
  peakTorqueScale: number;
  /** Heat added to the engine at full boost, kW. */
  peakHeatKw: number;
  /** Whether a wastegate flutter or blow-off should fire when the throttle shuts. */
  blowOff: boolean;
  /**
   * What kind of induction this is.
   *
   * Here rather than only on `PowertrainSpec`, and that is the whole point. A turbo kit
   * replaces this block and nothing else — it must not restate the powertrain, or fitting
   * one to a V8 would quietly assert a 2.5 litre four. But `PowertrainSpec.aspiration` is
   * what names the car "Twin-Turbo" and what decides whether an intercooler is allowed on
   * it, so with the kind declared only there, a turbocharged car went on calling itself
   * naturally aspirated and went on refusing intercoolers.
   *
   * Declaring it on the part that provides the induction, and having `resolveVehicleBuild`
   * copy it onto the resolved powertrain, is what closes that gap — one fact, stated where
   * the thing that determines it lives.
   */
  aspiration: Aspiration;
}

/**
 * The differential.
 *
 * The sim carries one driven-wheel rotation rather than four, so a differential is
 * expressed as what it does to the *axle*: how much of the load under it can actually
 * be turned into forward force, and how predictable the axle is once it lets go. An
 * open diff wastes grip through whichever wheel is lightest; a plate LSD does not,
 * which is why a locked car launches harder and holds a slide more calmly.
 */
export interface DifferentialSpec {
  type: DifferentialType;
  /**
   * Fraction of the driven axle's grip that reaches the road, `0..1`.
   *
   * The whole traction story in one number. Open sits near `0.85`; a race plate is
   * `1.0`. It multiplies the traction limit, so it changes launches and corner exits
   * without touching top speed — which is exactly the shape of a real diff upgrade.
   */
  tractionFraction: number;
  /**
   * Multiplier on how much grip survives a full slide.
   *
   * Above `1` a locked axle slides together and stays catchable; that is what makes a
   * drift diff a drift diff rather than simply a grippier one.
   */
  slideStabilityScale: number;
  /**
   * Adjustable range for `VehicleSetup.differentialLock`, `0..1`.
   *
   * A fixed diff reports `min === max`, and the garage greys the slider out rather
   * than the UI needing to know which types are adjustable.
   */
  lockRange: SetupRange;
}

/**
 * A nitrous system.
 *
 * Deliberately a *consumable* rather than a permanent gain: it is the one part in the
 * catalogue whose benefit runs out, which makes when to use it a decision rather than
 * a purchase. `null` on any vehicle with no bottle fitted.
 */
export interface NitrousSpec {
  /** Seconds of continuous delivery from a full bottle. */
  durationSeconds: number;
  /** Extra crank torque while active, N*m. Added, not multiplied — a shot is a shot. */
  torqueGainNm: number;
  /** Heat added to the engine while active, kW. */
  heatKw: number;
  /** Below this the system will not arm, because the engine cannot take it. */
  minRpm: number;
  /** Extra energy burned while active, MJ/s. The engine is drinking harder too. */
  extraDrawMjPerSecond: number;
}

/**
 * Player-adjustable setup values.
 *
 * Distinct from parts on purpose: these are free to change, change back, and change
 * again, so they belong on the owned vehicle rather than in a slot. What bounds them
 * is the hardware — ride height range comes from the fitted suspension, differential
 * lock from the fitted diff — which is what `VehicleSetupLimits` resolves.
 */
export interface VehicleSetup {
  /** Ride height, metres, measured at the sill. Lower drops the centre of gravity. */
  rideHeightM: number;
  /**
   * Tyre pressure, bar.
   *
   * Higher rolls with less resistance and heats up more slowly, and grips less. There
   * is no correct answer, only an answer for a surface and a session length.
   */
  tyrePressureBar: number;
  /** Differential lock, `0..1`. `0` is fully open. */
  differentialLock: number;
  /**
   * Aero balance, `0..1`. `0` is all downforce at the front, `1` all at the rear.
   *
   * Only meaningful once something is making downforce; a stock car ignores it.
   */
  aeroBalance: number;
  /**
   * Final drive trim, as a multiplier on the gearbox's own final drive.
   *
   * Shorter accelerates harder and runs out of road speed; taller does the reverse.
   * The single most legible tuning decision in the game, which is why it is exposed
   * as one number rather than as six editable ratios.
   */
  finalDriveTrim: number;
}

/** The range each setup value may take, given what is currently bolted on. */
export interface VehicleSetupLimits {
  rideHeightM: SetupRange;
  tyrePressureBar: SetupRange;
  differentialLock: SetupRange;
  aeroBalance: SetupRange;
  finalDriveTrim: SetupRange;
}

/** Per-aspect ratings, `0..100`. Derived, never hand-authored. */
/**
 * How many people a vehicle carries.
 *
 * Named rather than inline because seat assignment reads it: seat index 0
 * is the driver and passengers run upward from one, so the total is what bounds the
 * search for a free one.
 */
export interface VehicleSeats {
  driver: number;
  passenger: number;
}

export interface VehicleRatings {
  topSpeed: number;
  acceleration: number;
  /** Governs how quickly the vehicle can move between lanes. */
  handling: number;
  braking: number;
  /** Weighted aggregate of the above. */
  total: number;
}

/** The sprite canvas/origin contract. */
export interface VehicleSpriteSpec {
  sizeClass: VehicleSizeClass;
  canvasWidth: number;
  canvasHeight: number;
  /** Ground-contact centreline: canvas centre x, tyre contact line y. */
  origin: PixelPoint;
  /** Wheel centres in canvas pixels, front first. */
  wheelCentres: readonly PixelPoint[];
  /**
   * Mount points every modular part aligns to, keyed by the slot that mounts there.
   *
   * Keyed by `PartSlot` rather than by free-form strings so the artwork, the
   * catalogue and the validator share one vocabulary: a part declaring
   * `anchor: 'front_bumper'` is checked against the point of the same name, and a
   * typo is a type error rather than a sprite that lands two pixels out.
   *
   * `Partial` because a vehicle need not offer every mount — nothing bolts to the
   * roof of a convertible.
   */
  attachmentPoints: Readonly<Partial<Record<PartSlot, PixelPoint>>>;
  /** Baseline y of the body panel, for skirt and bodykit alignment. */
  bodyBaselineY: number;
  /**
   * Where an occupant sits, in canvas pixels: the **hip point** of each seat the artwork
   * shows through the glass, keyed by the seat role.
   *
   * Data rather than a guess from the window outline, because where a driver's hip is in
   * a saloon and in a van has nothing to do with where their glass is. A seat that is not
   * listed is not drawn: the occupant is inside, just not visible.
   */
  seatPoints?: Readonly<Partial<Record<SeatRole, PixelPoint>>>;
  /**
   * Optional factory headlight colour palette id (e.g. warm halogen `'light_head_02'` vs
   * crisp LED `'light_head_03'`). Overridden if a fitted `headlight` part declares its own
   * `lightColourPaletteId`.
   */
  headlightColourPaletteId?: string;
}

/**
 * A vehicle manufacturer, loaded from data. Fictional — Carstasy
 * stylizes real places but does not use real car brands (the architecture contract "Real places,
 * stylized worlds" extends to marques).
 */
export interface VehicleBrand {
  id: BrandId;
  displayName: string;
  /** Flavor text: the real-world country the brand's identity draws from. */
  countryOfOrigin: string;
  tier: BrandTier;
  tagline: string;
  /** Categories this brand is expected to produce. Descriptive, not enforced. */
  focusCategories: readonly VehicleCategory[];
}

/** The immutable design of a vehicle, loaded from data. */
export interface VehicleModel {
  id: VehicleModelId;
  displayName: string;
  /** Production model year this vehicle's specification represents, e.g. `2019`. */
  modelYear?: number;
  /** Which side of the cabin the driver's seat sits on (`'left'` = LHD, `'right'` = RHD). Defaults to `'left'`. */
  driverSide?: 'left' | 'right';
  manufacturer: BrandId;
  category: VehicleCategory;
  vehicleClass: VehicleClass;
  driveType: DriveType;
  chassis: ChassisSpec;
  engine: EngineSpec;
  transmission: TransmissionSpec;
  tyres: TyreSpec;
  carstasy: CarstasySpec;
  powertrain: PowertrainSpec;
  induction: InductionSpec;
  differential: DifferentialSpec;
  /** `null` when no bottle is fitted, which is every stock car. */
  nitrous: NitrousSpec | null;
  energy: EnergySpec;
  thermal: ThermalSpec;
  /** Descriptive front/rear suspension layout (e.g. MacPherson strut / Multi-link). */
  suspensionLayout?: SuspensionLayoutSpec;
  /** Factory driver-assistance electronics (ABS, traction control). */
  electronics?: ElectronicsSpec;
  sprite: VehicleSpriteSpec;
  ratings: VehicleRatings;
  seats: VehicleSeats;
  /** Where every setup value sits on a car straight off the showroom floor. */
  defaultSetup: VehicleSetup;
  /**
   * What this vehicle ships with in every slot.
   *
   * Every entry is a T1 part with **no effects**, and that is not an oversight: the
   * spec blocks above already describe the stock car, so a stock part that also
   * modified them would count the same bumper twice. Stock entries exist so the
   * player can take the factory bumper off and hold it, so the garage can show what
   * is currently fitted, and so "restore stock" is a lookup rather than a special
   * case.
   */
  stockParts: FittedParts;
  /**
   * Which garage groups this vehicle will accept a change in. Absent means all of them.
   *
   * A car whose body is *cut from one drawing* cannot take an aftermarket panel until
   * that panel has been drawn for it: a spoiler authored for a different cut does not
   * meet this car's boot lid, and fitting it would open a hole in the silhouette rather
   * than replace a panel. So bodywork is declared shut until each replacement exists,
   * and the performance side — which changes numbers and not pixels — stays open.
   *
   * **Only reaches slots that draw a per-vehicle sprite.** The restriction is about
   * *artwork*, not about the group label, so `checkPartFit` skips it entirely for a slot
   * with no sprite layer of its own — paint colour, window tint, the finish, the
   * chassis, the seats, the interior. None of them can be the missing panel this rule
   * exists to catch, and locking them anyway would have made "body" mean "cosmetic"
   * rather than "drawn", closing off things that were fully working.
   *
   * On the model rather than in the garage UI because it is a fact about the *car*: the
   * shop, the inventory and `checkPartFit` all have to agree about it, and a rule that
   * lives in one screen is a rule the other two will contradict.
   */
  modifiableGroups?: readonly PartSlotGroup[];
  /** Showroom price in game currency. */
  priceCredits: number;
}

// ---------------------------------------------------------------------------
// Owned instance
// ---------------------------------------------------------------------------

/** Cosmetic and functional damage. Server-authoritative. */
export interface VehicleDamage {
  /** `0..1` aggregate cosmetic damage; drives overlay selection. */
  cosmetic: number;
  /** `0..1` multiplicative penalties applied to the physics spec. */
  engine: number;
  transmission: number;
  brakes: number;
  suspension: number;
  tyres: number;
  /** Broken light flags, keyed by the sprite's light slot name. */
  brokenLights: readonly string[];
}

/**
 * What is currently bolted to a vehicle, keyed by slot.
 *
 * One map, not a cosmetic map and a performance map. The split those two would encode
 * is a property of the *part* (`PartCategory`) and not of the socket it sits in — a
 * spoiler makes downforce and a set of tyres is visible — so splitting the storage put
 * hybrid parts in an arbitrary half and forced every consumer to look in two places
 * for one answer.
 *
 * `Partial` because an empty slot is normal: not every car has a spoiler, and a car
 * whose bumper is in the player's inventory has none fitted at all.
 */
export type FittedParts = Readonly<Partial<Record<PartSlot, PartId>>>;

/** Per-slot physical condition and thermal state for every fitted part on a vehicle. */
export type FittedPartStates = Readonly<Partial<Record<PartSlot, PartState>>>;

/** An owned vehicle instance. */
export interface Vehicle {
  id: VehicleId;
  ownerId: PlayerId;
  modelId: VehicleModelId;
  /*
   * There is no `paint` here, deliberately.
   *
   * The colour used to be a palette id stored beside `fitted`, which meant a car could
   * be wearing one colour and carrying a `paint_colour` part that said another, with
   * nothing able to arbitrate. It is now resolved from the fitted part —
   * `resolveVehicleBuild` returns it as `paintPaletteId` — so repainting a car is fitting
   * a part like every other change to how it looks.
   */
  fitted: FittedParts;
  /**
   * Individual condition & thermal state of each fitted part, keyed by slot.
   * `damage` below is derived directly from these states so swapping a broken part
   * immediately updates the vehicle's condition.
   */
  partStates?: FittedPartStates;
  /** Free-to-change tuning values, bounded by what is fitted. */
  setup: VehicleSetup;
  damage: VehicleDamage;
  /** `0..1` long-term mechanical wear. */
  wear: number;
  mileageM: number;
  /**
   * Energy left in the tank or battery, megajoules — the *persisted* level.
   *
   * The live level lives on `VehicleDynamicState` and is what the sim burns down; this
   * is what it is restored from when the car is spawned or a session resumes, the same
   * relationship `Player.lastPositionM` has with `PlayerDynamicState.positionM`.
   */
  energyMj: number;
  garageId: GarageId | null;
}

// ---------------------------------------------------------------------------
// Live physics state
// ---------------------------------------------------------------------------

/**
 * The complete per-tick physics state of a vehicle.
 *
 * This is the state the determinism tests hash (P1-T7): two runs of the same input
 * stream must produce identical values here, field for field. It is also what the
 * server broadcasts and what the debug HUD reads — one representation, not three.
 */
export interface VehicleDynamicState {
  /** World position of the ground-contact origin along x, metres. */
  positionM: number;
  /**
   * Elevation above the ground plane, metres. Up-positive.
   *
   * Distinct from `lateralM` even though both end up as screen y. This is *height* —
   * a ramp, a bridge, a jump — and it moves the sprite up the screen.
   */
  altitudeM: number;
  /**
   * Position across the road, metres, in world y. Down-positive, toward the camera.
   *
   * A lane's centreline is a value on this axis. In a side view the two vertical
   * quantities a vehicle has are genuinely different: a car on a flyover in the near
   * lane has both an altitude and a lateral offset, and collapsing them into one
   * number would make "which lane am I in" unanswerable the moment the road climbed.
   */
  lateralM: number;
  /** Signed velocity along world x, m/s. Sign is direction of travel, not facing. */
  velocityMs: number;
  facing: Facing;

  engineRpm: number;
  /** Angular velocity of the driven wheels, rad/s. Signed. */
  wheelAngularVelocity: number;
  gear: GearIndex;
  /** `0..1` clutch *engagement*: `1` is fully locked. Inverse of pedal travel. */
  clutchEngagement: number;
  drivelineState: DrivelineState;
  /** Throttle actually reaching the engine after response lag, `0..1`. */
  effectiveThrottle: number;

  /** Longitudinal slip ratio of the driven wheels. */
  slipRatio: number;
  /** Longitudinal tyre force, newtons. */
  tractionForceN: number;
  /** Grip coefficient currently available, after surface and weather. */
  gripCoefficient: number;
  surface: SurfaceType;

  motionState: VehicleMotionState;
  engineRunning: boolean;
  /**
   * Whether the key is in `run` — whether the car has power at all.
   *
   * Distinct from `engineRunning`, and the distinction is the whole reason it exists: a
   * *stalled* car still has its key in run and still has its lamps, its wipers and its
   * brake lights on the battery, while a car somebody switched off has none of them. One
   * bit cannot say both, and collapsing them means either a stall drops you into
   * darkness at a junction or a parked, empty car blazes its headlights all night.
   *
   * Broadcast rather than kept private to the sim because it is the most visible thing
   * about a car after its paint: every other player sees whether its lamps are lit, and
   * a client that guessed from `engineRunning` would disagree with the one that owns it.
   */
  electricalOn: boolean;
  /** Seconds remaining of an active "Carstasy!" state; `0` when inactive. */
  carstasyRewardSeconds: number;
  /** Incremented every time the Carstasy state triggers. Purely for feedback. */
  carstasyCount: number;

  /**
   * Energy left on board, megajoules. Counts down; never negative.
   *
   * Broadcast rather than kept private to the sim because the HUD, the audio layer
   * and eventually a fuel-station prompt all need it, and three systems each
   * estimating consumption from throttle history is precisely the disagreement
   * The architecture invariant exists to prevent.
   */
  energyMj: number;
  /**
   * Manifold pressure above atmospheric, bar. `0` on anything without a compressor.
   *
   * Broadcast rather than kept private because a boost gauge is a real instrument a
   * player reads, the audio layer needs it for spool and blow-off, and the wastegate
   * VFX needs it too — three consumers, one number.
   */
  boostBar: number;
  /** Coolant temperature, °C. Starts at ambient on a cold car. */
  engineTemperatureC: number;
  /** Brake disc temperature, °C. What fade is computed from. */
  brakeTemperatureC: number;
  /** Tyre carcass temperature, °C. What the grip window is measured against. */
  tyreTemperatureC: number;
  /**
   * Nitrous left, `0..1` of the fitted bottle. `0` when no bottle is fitted.
   *
   * A fraction rather than a mass because the bottle's size is a property of the part,
   * and the only questions the sim and the HUD ask are "is there any left" and "how
   * much of the bar is full".
   */
  nitrousCharge: number;
  /** Whether nitrous is being delivered right now. Drives audio, VFX and heat. */
  nitrousActive: boolean;
}
