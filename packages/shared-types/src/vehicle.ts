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
  UpgradeId,
  VehicleId,
  VehicleModelId,
} from './ids.js';
import type {
  BrandTier,
  DriveType,
  DrivelineState,
  Facing,
  GearIndex,
  SurfaceType,
  TransmissionType,
  VehicleCategory,
  VehicleClass,
  VehicleMotionState,
  VehicleSizeClass,
} from './enums.js';
import type { PixelPoint } from './geometry.js';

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
}

export interface ChassisSpec {
  /** Kerb mass, kg. */
  massKg: number;
  wheelbaseM: number;
  /** Static fraction of weight on the driven axle, `0..1`. */
  drivenAxleWeightFraction: number;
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
}

/**
 * The "Carstasy!" perfect-shift window (SRS §12.5).
 *
 * Every bound is a deterministic function of vehicle state, so the window is
 * *learnable* — the same inputs always produce the same verdict. This is explicitly
 * not a random QTE. Different models tune these differently.
 */
export interface PerfectShiftSpec {
  /**
   * Centre of the ideal pre-shift RPM band, as a fraction of the redline.
   * Shifting with engine RPM here maximises area under the torque curve across the
   * ratio change.
   */
  optimalRpmFraction: number;
  /** Half-width of the RPM band, as a fraction of the redline. */
  rpmToleranceFraction: number;
  /** Maximum seconds the clutch may be open for the shift to still count. */
  maxClutchOpenSeconds: number;
  /** Throttle must be at least this much when the clutch re-engages. */
  minThrottleOnEngage: number;
  /** Driven-wheel slip ratio must stay under this: no perfect shift while spinning. */
  maxSlipRatio: number;
  /** Reward: fraction of the shift's torque interruption that is recovered, `0..1`. */
  torqueRecoveryFraction: number;
  /** Seconds the recovery boost is applied over. */
  rewardDurationSeconds: number;
}

/** Per-aspect ratings, `0..100` (SRS §11 additional). Derived, never hand-authored. */
/**
 * How many people a vehicle carries.
 *
 * Named rather than inline because seat assignment reads it (SRS §10.4): seat index 0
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
  /** Governs how quickly the vehicle can move between lanes (SRS §11 additional). */
  handling: number;
  braking: number;
  /** Weighted aggregate of the above. */
  total: number;
}

/** The sprite canvas/origin contract (CLAUDE.md §3, SRS §42). */
export interface VehicleSpriteSpec {
  sizeClass: VehicleSizeClass;
  canvasWidth: number;
  canvasHeight: number;
  /** Ground-contact centreline: canvas centre x, tyre contact line y. */
  origin: PixelPoint;
  /** Wheel centres in canvas pixels, front first. */
  wheelCentres: readonly PixelPoint[];
  /** Named mount points every modular part must align to. */
  attachmentPoints: Readonly<Record<string, PixelPoint>>;
  /** Baseline y of the body panel, for skirt and bodykit alignment. */
  bodyBaselineY: number;
}

/**
 * A vehicle manufacturer (SRS §11.1 Identity), loaded from data. Fictional — Carstasy
 * stylizes real places but does not use real car brands (CLAUDE.md §7 "Real places,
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
  manufacturer: BrandId;
  category: VehicleCategory;
  vehicleClass: VehicleClass;
  driveType: DriveType;
  chassis: ChassisSpec;
  engine: EngineSpec;
  transmission: TransmissionSpec;
  tyres: TyreSpec;
  perfectShift: PerfectShiftSpec;
  sprite: VehicleSpriteSpec;
  ratings: VehicleRatings;
  seats: VehicleSeats;
  /** Showroom price in game currency. */
  priceCredits: number;
}

// ---------------------------------------------------------------------------
// Owned instance
// ---------------------------------------------------------------------------

/** Cosmetic and functional damage (SRS §14). Server-authoritative. */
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

/** An owned vehicle instance (SRS §27.2). */
export interface Vehicle {
  id: VehicleId;
  ownerId: PlayerId;
  modelId: VehicleModelId;
  /** Palette id applied as a runtime tint — never a duplicate asset (SRS §43.1). */
  paint: string;
  /** Fitted cosmetic and hybrid parts, keyed by slot. */
  parts: Readonly<Record<string, PartId>>;
  /** Fitted performance upgrades, keyed by slot. */
  upgrades: Readonly<Record<string, UpgradeId>>;
  damage: VehicleDamage;
  /** `0..1` long-term mechanical wear. */
  wear: number;
  mileageM: number;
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
  /** Seconds remaining of an active "Carstasy!" reward; `0` when inactive. */
  perfectShiftRewardSeconds: number;
  /** Incremented every time a perfect shift lands. Purely for feedback. */
  perfectShiftCount: number;
}
