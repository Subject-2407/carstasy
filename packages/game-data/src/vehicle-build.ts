/**
 * Folding a fitted configuration into an effective vehicle.
 *
 * This is the single seam between "what is bolted to the car" and "what the car
 * does". Everything upstream of it is data — a catalogue of parts declaring what they
 * change — and everything downstream takes an ordinary `VehicleModel` and has no idea
 * a part system exists. `stepVehicle` never learns what a turbo is; the garage screen
 * never re-implements the physics to predict a number; the renderer is handed a list
 * of layers rather than a list of parts.
 *
 * That is what makes the feature data-driven in the sense the architecture contract means: a new
 * part is an entry in the catalogue, and nothing in this file, the physics package or
 * the client changes to accommodate it.
 *
 * ## Determinism
 *
 * `resolveVehicleBuild` is pure and order-independent. Replacements are applied in
 * `PART_SLOTS` order, scales are multiplied (commutative), deltas are summed
 * (commutative). Two clients handed the same `FittedParts` produce byte-identical
 * models, which matters because the resulting model is what the shared physics runs
 * on both ends of the network.
 *
 * ## Cost
 *
 * Resolving allocates a whole model, so it is a *build-time* operation, not a
 * per-tick one. Callers resolve when the configuration changes and hold the result;
 * running it inside the fixed step would allocate once per vehicle per tick at 60 Hz.
 */

import {
  PART_SLOTS,
  PartFitProblem,
  PartSlot,
  VEHICLE_AUDIO_FAMILIES,
  VehicleAudioFamily,
} from '@carstasy/shared-types';
import type {
  TintChannel,
  ChassisSpec,
  DifferentialSpec,
  DriveType,
  EnginePlacement,
  EngineSpec,
  FittedParts,
  InductionSpec,
  LicenseId,
  NitrousSpec,
  PartDefinition,
  PartFitIssue,
  PartId,
  PowertrainSpec,
  SetupRange,
  TransmissionSpec,
  TyreCompound,
  TyreSpec,
  VehicleModel,
  VehicleModelId,
  VehicleSeats,
  VehicleSetup,
  VehicleSetupLimits,
} from '@carstasy/shared-types';
import { clamp, clamp01 } from '@carstasy/utilities';
import { deriveMaxCarstasySlipRatio, deriveOptimalShiftFraction } from './carstasy.js';
import { getPart, hasPart } from './parts/index.js';
import { BODY_SPRITE_LAYER, getPartSlotInfo } from './parts/slots.js';
import { classForTotalRating, computeVehicleRatings, resolveFrontWeightFraction } from './ratings.js';
import { getVehicleBrand } from './brands.js';

// ---------------------------------------------------------------------------
// Result
// ---------------------------------------------------------------------------

/** One image in a vehicle's sprite stack, already ordered. */
export interface ResolvedSpriteLayer {
  /** The slot that contributed it, or `null` for the base body. */
  slot: PartSlot | null;
  assetId: string;
  /** Position in the stack, low behind high. */
  layer: number;
  /** Whether the vehicle's paint tint applies to it. */
  tintable: boolean;
  /**
   * The layer *is* light: drawn additively, exempt from the ambient darkening, and
   * absent entirely when it is off. Underglow, and nothing else so far.
   *
   * A lamp is **not** this. A headlight is a panel with a lens in it, so it is drawn
   * like any other panel and the renderer puts an additive copy of it on top while it
   * is lit — which is what keeps the car's silhouette whole at noon.
   */
  emissive: boolean;
  /** The tint channel that colours it when the paint does not. `null` for most layers. */
  tintChannel: TintChannel | null;
  /** The palette entry that channel multiplies by, when there is one. */
  tintPaletteId: string | null;
  /** How opaque it is drawn, `0..1`. One for everything that is not glass. */
  opacity: number;
}

/** One mixed audio family, after every contributing part has had its say. */
export interface ResolvedAudioFamily {
  family: VehicleAudioFamily;
  /** Composed identity token, e.g. `v8_50_v8_deep`. Selects the source material. */
  profile: string;
  /**
   * Every contributing part's individual audio profile token (e.g. `['titanium', 'equal_length']`
   * when both an exhaust and headers speak to `exhaust`), in `PART_SLOTS` order.
   */
  profiles: readonly string[];
  /**
   * Acoustic sample bank token for this family (e.g. `'i4_25'`, `'i4_20'`, `'v6_35'`, `'v8_50'`),
   * sourced directly from the fitted part's `audio.bankId` (or the fitted engine's bank for
   * gas-path families `engine`/`exhaust`/`intake`), never hardcoded to a car model.
   */
  bankId: string;
  gain: number;
  pitchScale: number;
  /**
   * Low-pass corner for the family, Hz.
   *
   * Combined by taking the **lowest** contribution, because the most restrictive
   * element in the path is what you actually hear: a straight-through pipe behind a
   * stock silencer still sounds like a stock silencer. Taking a minimum is also
   * commutative, which keeps the fold order-independent like every other phase.
   */
  brightnessHz: number;
}

/** Everything a fitted configuration produces. */
export interface ResolvedVehicle {
  /** The effective model. This is what `stepVehicle` is handed. */
  model: VehicleModel;
  /** Brand and model, e.g. `Touya Seiran`. */
  displayName: string;
  /**
   * The composed mechanical identity.
   *
   * Deliberately short — `5.0L Twin-Turbo V8`, not a dump of the part list. §5 is
   * explicit that the identity has to stay readable when four parts contribute to it.
   */
  identity: string;
  /** One line of headline specification for the garage and the shop. */
  specLine: string;
  fitted: FittedParts;
  /** Every fitted part, in `PART_SLOTS` order. */
  parts: readonly PartDefinition[];
  /** The setup actually in force, clamped into what the hardware allows. */
  setup: VehicleSetup;
  setupLimits: VehicleSetupLimits;
  spriteLayers: readonly ResolvedSpriteLayer[];
  /**
   * The palette id every `tintable` layer is multiplied by — what colour the car is.
   *
   * Resolved from the fitted `paint_colour` part rather than stored on the vehicle, so
   * there is exactly one answer to the question. It used to be a field on `Vehicle`
   * beside `fitted`, which meant a car could be carrying a colour part and wearing a
   * different colour, with nothing able to say which was right.
   */
  paintPaletteId: string;
  /**
   * Canonical palette id for the vehicle's emitted headlight colour (beam cone, lens halo,
   * and road reflection). Resolved from a fitted `headlight` part's `lightColourPaletteId`,
   * falling back to the vehicle model's `sprite.headlightColourPaletteId`, then `'light_head_03'`.
   */
  headlightColourPaletteId: string;
  audio: readonly ResolvedAudioFamily[];
  /** What the fitted parts are worth, excluding the vehicle itself. */
  partsValueCredits: number;
}

// ---------------------------------------------------------------------------
// Accumulators
// ---------------------------------------------------------------------------

/**
 * The multiplicative and additive halves of the fold, gathered before anything is
 * applied.
 *
 * Gathered first rather than applied part by part so that the arithmetic order is a
 * property of this file rather than of whatever order a map happened to iterate in.
 */
interface Accumulated {
  scale: Map<string, number>;
  delta: Map<string, number>;
  replacements: {
    engine?: EngineSpec;
    powertrain?: PowertrainSpec;
    transmission?: TransmissionSpec;
    tyres?: TyreSpec;
    induction?: InductionSpec;
    differential?: DifferentialSpec;
    nitrous?: NitrousSpec;
    driveType?: DriveType;
  };
  limits: {
    rideHeightM?: SetupRange;
    tyrePressureBar?: SetupRange;
    aeroBalance?: SetupRange;
    finalDriveTrim?: SetupRange;
  };
  tyreCompound?: TyreCompound;
  removeSpeedLimiter: boolean;
}

const scaleOf = (acc: Accumulated, key: string): number => acc.scale.get(key) ?? 1;
const deltaOf = (acc: Accumulated, key: string): number => acc.delta.get(key) ?? 0;

function accumulate(parts: readonly PartDefinition[]): Accumulated {
  const acc: Accumulated = {
    scale: new Map(),
    delta: new Map(),
    replacements: {},
    limits: {},
    removeSpeedLimiter: false,
  };

  for (const part of parts) {
    const { replace, scale, delta, setupLimits, removeSpeedLimiter } = part.effects;
    if (replace !== undefined) Object.assign(acc.replacements, replace);
    if (removeSpeedLimiter === true) acc.removeSpeedLimiter = true;
    if (scale !== undefined) {
      for (const [key, value] of Object.entries(scale)) {
        if (typeof value === 'number') acc.scale.set(key, scaleOf(acc, key) * value);
      }
    }
    if (delta !== undefined) {
      for (const [key, value] of Object.entries(delta)) {
        if (typeof value === 'number') acc.delta.set(key, deltaOf(acc, key) + value);
      }
    }
    if (setupLimits !== undefined) {
      for (const [key, range] of Object.entries(setupLimits) as [
        keyof Accumulated['limits'],
        SetupRange | undefined,
      ][]) {
        if (range === undefined) continue;
        const existing = acc.limits[key];
        acc.limits[key] =
          existing === undefined
            ? range
            : { min: Math.min(existing.min, range.min), max: Math.max(existing.max, range.max) };
      }
    }
    if (part.tyreCompound !== undefined) acc.tyreCompound = part.tyreCompound;
  }

  return acc;
}

// ---------------------------------------------------------------------------
// Spec application
// ---------------------------------------------------------------------------

function applyEngine(base: EngineSpec, acc: Accumulated): EngineSpec {
  const torqueScale = scaleOf(acc, 'engineTorque');
  const redlineRpm = base.redlineRpm + deltaOf(acc, 'redlineRpm');
  const maxRpm = Math.max(redlineRpm + 100, base.maxRpm + deltaOf(acc, 'maxRpm'));
  return {
    idleRpm: base.idleRpm + deltaOf(acc, 'idleRpm'),
    redlineRpm,
    maxRpm,
    stallRpm: base.stallRpm,
    inertiaKgM2: base.inertiaKgM2 * scaleOf(acc, 'engineInertia'),
    /*
     * The curve is scaled, never reshaped. A bolt-on that moved the peak around would
     * be inventing engine character that no part actually has — an intake makes the
     * same engine breathe a little better everywhere, and a part that genuinely has a
     * different character is a different engine and replaces the block outright.
     *
     * The curve is extended to the new redline when a part raised it, because
     * `samplePiecewiseLinear` holds its last value past the end and an engine that
     * made peak torque flat to 9000 rpm would be a free win.
     */
    torqueCurve: extendCurve(base.torqueCurve, redlineRpm).map((point) => ({
      rpm: point.rpm,
      torqueNm: point.torqueNm * torqueScale,
    })),
    engineBrakingNmPer1000Rpm:
      base.engineBrakingNmPer1000Rpm * scaleOf(acc, 'engineBraking'),
    throttleResponseSeconds:
      base.throttleResponseSeconds * scaleOf(acc, 'throttleResponseTime'),
    idleGovernorTorqueNm: base.idleGovernorTorqueNm,
    ...(acc.removeSpeedLimiter
      ? { speedLimiterKph: null }
      : base.speedLimiterKph !== undefined
        ? { speedLimiterKph: base.speedLimiterKph }
        : {}),
  };
}

/**
 * Continue a torque curve to a raised redline instead of letting it flatten.
 *
 * The last two authored points give the slope the engine is already falling on, and
 * the curve is carried on down that line. Two consequences, both wanted: raising the
 * limiter buys progressively less, and a part that raises it far enough eventually
 * buys nothing at all — which is exactly the trade a real rev-limit raise is.
 */
function extendCurve(
  curve: EngineSpec['torqueCurve'],
  redlineRpm: number,
): EngineSpec['torqueCurve'] {
  const last = curve[curve.length - 1];
  const previous = curve[curve.length - 2];
  if (last === undefined || previous === undefined || redlineRpm <= last.rpm) return curve;

  const slope = (last.torqueNm - previous.torqueNm) / (last.rpm - previous.rpm);
  const extendedTorque = Math.max(0, last.torqueNm + slope * (redlineRpm - last.rpm));
  return [...curve, { rpm: redlineRpm, torqueNm: extendedTorque }];
}

function applyTransmission(base: TransmissionSpec, acc: Accumulated): TransmissionSpec {
  const ratioScale = scaleOf(acc, 'gearRatios');
  return {
    type: base.type,
    forwardRatios: base.forwardRatios.map((ratio) => ratio * ratioScale),
    reverseRatio: base.reverseRatio * ratioScale,
    finalDriveRatio: base.finalDriveRatio * scaleOf(acc, 'finalDrive'),
    clutchTorqueCapacityNm:
      base.clutchTorqueCapacityNm * scaleOf(acc, 'clutchTorqueCapacity'),
    clutchEngagementSeconds:
      base.clutchEngagementSeconds * scaleOf(acc, 'clutchEngagementTime'),
    // Efficiency is a fraction and must stay one, however many parts multiply it.
    drivetrainEfficiency: clamp01(
      base.drivetrainEfficiency * scaleOf(acc, 'drivetrainEfficiency'),
    ),
    drivelineInertiaKgM2: base.drivelineInertiaKgM2 * scaleOf(acc, 'drivelineInertia'),
    ...(base.hasSequentialMode !== undefined ? { hasSequentialMode: base.hasSequentialMode } : {}),
    ...(base.shiftDurationSeconds !== undefined
      ? { shiftDurationSeconds: base.shiftDurationSeconds }
      : {}),
  };
}

function applyTyres(
  base: TyreSpec,
  acc: Accumulated,
  setup: VehicleSetup,
  defaultSetup: VehicleSetup,
): TyreSpec {
  /*
   * Tyre pressure, as the one setup value with a genuinely two-sided trade. Above the
   * model's showroom pressure it rolls easier and grips less; below it grips more and
   * drags. Measured against `defaultSetup.tyrePressureBar` (just like ride height uses
   * `defaultSetup.rideHeightM`) so every car's stock tyre spec is honoured at its own
   * door-jamb inflation spec without silent drift.
   */
  const pressureOffset = setup.tyrePressureBar - defaultSetup.tyrePressureBar;
  const pressureGrip = 1 - pressureOffset * TYRE_PRESSURE_GRIP_PER_BAR;
  const pressureRolling = 1 - pressureOffset * TYRE_PRESSURE_ROLLING_PER_BAR;

  const compound = acc.tyreCompound ?? base.compound;
  return {
    radiusM: base.radiusM,
    inertiaKgM2: base.inertiaKgM2 * scaleOf(acc, 'wheelInertia'),
    peakFrictionCoefficient:
      base.peakFrictionCoefficient * scaleOf(acc, 'tyreGrip') * pressureGrip,
    peakSlipRatio: base.peakSlipRatio * scaleOf(acc, 'tyrePeakSlip'),
    postPeakFalloffSharpness:
      base.postPeakFalloffSharpness * scaleOf(acc, 'tyreFalloffSharpness'),
    rollingResistanceCoefficient:
      base.rollingResistanceCoefficient * scaleOf(acc, 'rollingResistance') * pressureRolling,
    ...(compound !== undefined ? { compound } : {}),
    ...(base.size !== undefined ? { size: base.size } : {}),
  };
}

/** Reference pressure the tyre spec's own numbers are quoted at, bar. */
export const TYRE_REFERENCE_PRESSURE_BAR = 2.3;
/** Grip lost per bar above the reference. */
const TYRE_PRESSURE_GRIP_PER_BAR = 0.06;
/** Rolling resistance lost per bar above the reference. */
const TYRE_PRESSURE_ROLLING_PER_BAR = 0.14;
/** How far ride height can shift the centre of gravity, as a fraction of the change. */
const RIDE_HEIGHT_CG_FRACTION = 0.55;
/** Ground-effect downforce multiplier per metre of ride-height drop when aero is fitted. */
const RIDE_HEIGHT_DOWNFORCE_GAIN_PER_M = 2.5;
/** Weight shift onto the driven axle at full aero bias, per unit of downforce. */
const AERO_BALANCE_WEIGHT_AUTHORITY = 0.12;

function applyChassis(
  base: ChassisSpec,
  acc: Accumulated,
  setup: VehicleSetup,
  defaultSetup: VehicleSetup,
  driveType: DriveType,
  massKg: number,
  frontWeightFractionFromMass: number,
): ChassisSpec {
  /*
   * Lowering the car drops its centre of gravity by rather less than the drop itself:
   * the sprung mass comes down, the wheels and hubs do not. It also cleans the air
   * under the body (lower drag) and seals ground-effect aero tighter (more downforce
   * when downforce-generating parts are fitted).
   */
  const rideDrop = defaultSetup.rideHeightM - setup.rideHeightM;
  const baseDownforce = Math.max(0, base.liftCoefficient + deltaOf(acc, 'downforceCoefficient'));
  const groundEffectScale = Math.max(0.5, 1 + rideDrop * RIDE_HEIGHT_DOWNFORCE_GAIN_PER_M);
  const downforce = baseDownforce * groundEffectScale;
  const centreOfGravityHeightM = Math.max(
    0.2,
    base.centreOfGravityHeightM - rideDrop * RIDE_HEIGHT_CG_FRACTION + deltaOf(acc, 'centreOfGravityHeightM'),
  );

  /*
   * Aero balance moves downforce between the axles, so on a car making any it moves
   * load onto or off the driven one. On a stock car `downforce` is zero and the whole
   * term vanishes, which is why the slider is greyed out until something is fitted.
   */
  const balanceFromCentre = setup.aeroBalance - 0.5;
  const drivenIsRear = driveType !== 'fwd';
  const aeroFrontShift = -downforce * AERO_BALANCE_WEIGHT_AUTHORITY * balanceFromCentre;
  const partBalanceDelta = deltaOf(acc, 'drivenAxleWeightFraction');
  const frontDeltaFromParts = drivenIsRear ? -partBalanceDelta : partBalanceDelta;
  const frontWeightFraction = clamp(
    frontWeightFractionFromMass + frontDeltaFromParts + aeroFrontShift,
    0.2,
    0.8,
  );
  const drivenAxleWeightFraction =
    driveType === 'rwd' ? clamp(1 - frontWeightFraction, 0.2, 0.8) : frontWeightFraction;

  return {
    massKg,
    wheelbaseM: base.wheelbaseM,
    drivenAxleWeightFraction,
    frontWeightFraction,
    centreOfGravityHeightM,
    dragAreaM2: Math.max(
      0.1,
      base.dragAreaM2 * scaleOf(acc, 'dragArea') + deltaOf(acc, 'dragAreaM2') - rideDrop * 0.12,
    ),
    liftCoefficient: downforce,
    maxBrakeTorqueNm: base.maxBrakeTorqueNm * scaleOf(acc, 'brakeTorque'),
    handbrakeTorqueNm: base.handbrakeTorqueNm * scaleOf(acc, 'handbrakeTorque'),
    bodyLengthM: base.bodyLengthM,
    bodyHeightM: base.bodyHeightM,
    ...(base.bodyWidthM !== undefined ? { bodyWidthM: base.bodyWidthM } : {}),
    structuralToughness: base.structuralToughness * scaleOf(acc, 'toughness'),
  };
}

function applyEnergy(base: VehicleModel['energy'], acc: Accumulated): VehicleModel['energy'] {
  const efficiency = scaleOf(acc, 'efficiency');
  return {
    capacityMj: base.capacityMj * scaleOf(acc, 'energyCapacity'),
    reserveFraction: base.reserveFraction,
    limpFraction: base.limpFraction,
    limpPowerFraction: base.limpPowerFraction,
    // Efficiency is a fraction; a stack of tunes must not push it past unity.
    peakEfficiency: clamp01(base.peakEfficiency * efficiency),
    lightLoadEfficiency: clamp01(base.lightLoadEfficiency * efficiency),
    idleDrawMjPerSecond: base.idleDrawMjPerSecond * scaleOf(acc, 'idleDraw'),
    regenerativeBrakingFraction: base.regenerativeBrakingFraction,
  };
}

function applyThermal(base: VehicleModel['thermal'], acc: Accumulated): VehicleModel['thermal'] {
  const fadeScale = scaleOf(acc, 'brakeFadeThreshold');
  const tyreWindow = scaleOf(acc, 'tyreWindow');
  return {
    engineHeatCapacityKjPerK: base.engineHeatCapacityKjPerK * scaleOf(acc, 'engineHeatCapacity'),
    engineCoolingKwPerK: base.engineCoolingKwPerK * scaleOf(acc, 'engineCooling'),
    engineCoolingRamKwPerKPerMs:
      base.engineCoolingRamKwPerKPerMs * scaleOf(acc, 'engineCooling'),
    engineOperatingC: base.engineOperatingC,
    engineDerateStartC: base.engineDerateStartC,
    engineDerateFullC: base.engineDerateFullC,
    engineMaxDerate: base.engineMaxDerate,

    brakeHeatCapacityKjPerK: base.brakeHeatCapacityKjPerK * scaleOf(acc, 'brakeHeatCapacity'),
    brakeCoolingKwPerK: base.brakeCoolingKwPerK * scaleOf(acc, 'brakeCooling'),
    brakeCoolingRamKwPerKPerMs: base.brakeCoolingRamKwPerKPerMs * scaleOf(acc, 'brakeCooling'),
    brakeFadeStartC: base.brakeFadeStartC * fadeScale,
    brakeFadeFullC: base.brakeFadeFullC * fadeScale,
    brakeMaxFade: base.brakeMaxFade,

    tyreHeatCapacityKjPerK: base.tyreHeatCapacityKjPerK * scaleOf(acc, 'tyreHeatCapacity'),
    tyreCoolingKwPerK: base.tyreCoolingKwPerK * scaleOf(acc, 'tyreCooling'),
    tyreCoolingRamKwPerKPerMs: base.tyreCoolingRamKwPerKPerMs * scaleOf(acc, 'tyreCooling'),
    tyreOptimalC: compoundOptimalC(acc.tyreCompound, base.tyreOptimalC),
    tyreWindowC: base.tyreWindowC * tyreWindow,
    tyreEdgeGripFraction: compoundEdgeGrip(acc.tyreCompound, base.tyreEdgeGripFraction),
  };
}

/** Working temperature optimum by compound; keeps factory value for road tyres. */
function compoundOptimalC(compound: TyreCompound | undefined, fallbackC: number): number {
  switch (compound) {
    case 'racing_slick':
      return 90;
    case 'semi_slick':
      return 82;
    case 'wet':
      return 45;
    default:
      return fallbackC;
  }
}

/** Out-of-window grip falloff by compound; race rubber punishes running cold or cooked. */
function compoundEdgeGrip(compound: TyreCompound | undefined, fallback: number): number {
  switch (compound) {
    case 'racing_slick':
      return 0.86;
    case 'semi_slick':
      return 0.91;
    case 'wet':
      return 0.88;
    default:
      return fallback;
  }
}

// ---------------------------------------------------------------------------
// Identity
// ---------------------------------------------------------------------------

const LAYOUT_ABBREVIATION: Readonly<Record<string, string>> = Object.freeze({
  inline: 'I',
  v: 'V',
  flat: 'F',
});

const ASPIRATION_WORD: Readonly<Record<string, string>> = Object.freeze({
  naturally_aspirated: '',
  turbocharger: 'Turbo',
  twin_turbo: 'Twin-Turbo',
  supercharger: 'Supercharged',
});

/**
 * Compose the engine's name from what is actually fitted.
 *
 * `5.0L V8` plus a twin-turbo in the induction slot becomes `5.0L Twin-Turbo V8` —
 * one string, derived, never stored. Storing it would mean a car whose name stopped
 * matching its engine the first time somebody changed the turbo.
 */
export function composeEngineIdentity(powertrain: PowertrainSpec): string {
  if (powertrain.layout === 'motor') {
    return powertrain.cylinderCount > 1 ? 'Dual Motor' : 'Electric Motor';
  }

  const displacement = `${powertrain.displacementLitres.toFixed(1)}L`;
  const aspiration = ASPIRATION_WORD[powertrain.aspiration] ?? '';
  const configuration =
    powertrain.layout === 'rotary'
      ? `${powertrain.cylinderCount}-Rotor`
      : `${LAYOUT_ABBREVIATION[powertrain.layout] ?? 'I'}${powertrain.cylinderCount}`;

  return [displacement, aspiration, configuration].filter((token) => token !== '').join(' ');
}

const DRIVE_TYPE_LABEL: Readonly<Record<DriveType, string>> = Object.freeze({
  fwd: 'FWD',
  rwd: 'RWD',
  awd: 'AWD',
});

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

/** What the setup sliders may do on a car with nothing special fitted. */
const STOCK_SETUP_LIMITS: VehicleSetupLimits = Object.freeze({
  rideHeightM: { min: 0.12, max: 0.16 },
  tyrePressureBar: { min: 1.8, max: 2.8 },
  differentialLock: { min: 0, max: 0 },
  aeroBalance: { min: 0.5, max: 0.5 },
  finalDriveTrim: { min: 1, max: 1 },
});

/**
 * What the fitted hardware allows.
 *
 * Ranges come from parts, never from the UI. A garage slider that could go lower than
 * the springs allow would be a lie the physics then had to honour.
 */
export function resolveSetupLimits(model: VehicleModel, fitted: FittedParts): VehicleSetupLimits {
  const acc = accumulate(fittedPartsOf(fitted));
  const differential = acc.replacements.differential ?? model.differential;
  return {
    rideHeightM: acc.limits.rideHeightM ?? STOCK_SETUP_LIMITS.rideHeightM,
    tyrePressureBar: acc.limits.tyrePressureBar ?? STOCK_SETUP_LIMITS.tyrePressureBar,
    differentialLock: differential.lockRange,
    aeroBalance: acc.limits.aeroBalance ?? STOCK_SETUP_LIMITS.aeroBalance,
    finalDriveTrim: acc.limits.finalDriveTrim ?? STOCK_SETUP_LIMITS.finalDriveTrim,
  };
}

/** Pull a setup into what the hardware allows. Silent, because a slider cannot fail. */
export function clampSetup(setup: VehicleSetup, limits: VehicleSetupLimits): VehicleSetup {
  return {
    rideHeightM: clamp(setup.rideHeightM, limits.rideHeightM.min, limits.rideHeightM.max),
    tyrePressureBar: clamp(
      setup.tyrePressureBar,
      limits.tyrePressureBar.min,
      limits.tyrePressureBar.max,
    ),
    differentialLock: clamp(
      setup.differentialLock,
      limits.differentialLock.min,
      limits.differentialLock.max,
    ),
    aeroBalance: clamp(setup.aeroBalance, limits.aeroBalance.min, limits.aeroBalance.max),
    finalDriveTrim: clamp(
      setup.finalDriveTrim,
      limits.finalDriveTrim.min,
      limits.finalDriveTrim.max,
    ),
  };
}

// ---------------------------------------------------------------------------
// The fold
// ---------------------------------------------------------------------------

/** Fitted parts in `PART_SLOTS` order, skipping ids the catalogue does not know. */
function fittedPartsOf(fitted: FittedParts): readonly PartDefinition[] {
  const parts: PartDefinition[] = [];
  for (const slot of PART_SLOTS) {
    const id = fitted[slot];
    if (id !== undefined && hasPart(id)) parts.push(getPart(id));
  }
  return parts;
}

/**
 * Mass of the assembled car (see `part.ts`, "Mass is not an effect").
 *
 * Kerb mass already includes everything the factory fitted, so the sum is the kerb
 * figure plus, for every slot, what is there now minus what came with it. A slot the
 * factory left empty contributes the whole of whatever was added to it, and a slot
 * emptied by the player gives back exactly what the factory put there.
 */
/** Longitudinal front-axle lever (`0..1`, `1` = nose, `0` = tail) for a part slot. */
function slotFrontLever(slot: PartSlot, enginePlacement: EnginePlacement): number {
  const zone = getPartSlotInfo(slot).impactZone;
  if (zone === 'front') return 0.85;
  if (zone === 'rear') return 0.15;
  if (zone === 'engine') {
    if (enginePlacement === 'front') return 0.68;
    if (enginePlacement === 'rear') return 0.25;
    return 0.46;
  }
  return 0.5;
}

/**
 * Resolve total kerb mass and static front-axle weight fraction by folding every fitted
 * part's mass delta at its physical longitudinal zone (`front`, `middle`, `rear`, `engine`).
 *
 * A stock car (`deltaMass === 0` on every slot) reproduces its factory mass and balance
 * identically; fitting a carbon hood shifts weight rearward, while swapping a heavier
 * engine shifts weight according to `powertrain.placement`.
 */
function resolveMassAndBalance(
  model: VehicleModel,
  fitted: FittedParts,
  enginePlacement: EnginePlacement,
): { massKg: number; frontWeightFraction: number } {
  const baseMassKg = model.chassis.massKg;
  const baseFront = resolveFrontWeightFraction(model.chassis, model.driveType, enginePlacement);
  let massKg = baseMassKg;
  let frontMoment = baseMassKg * baseFront;

  for (const slot of PART_SLOTS) {
    const fittedId = fitted[slot];
    const stockId = model.stockParts[slot];
    const fittedMass = fittedId !== undefined && hasPart(fittedId) ? getPart(fittedId).massKg : 0;
    const stockMass = stockId !== undefined && hasPart(stockId) ? getPart(stockId).massKg : 0;
    const deltaMass = fittedMass - stockMass;
    if (deltaMass === 0) continue;
    massKg += deltaMass;
    frontMoment += deltaMass * slotFrontLever(slot, enginePlacement);
  }

  // A car cannot weigh nothing however much of it you unbolt.
  const clampedMassKg = Math.max(baseMassKg * 0.4, massKg);
  const frontWeightFraction =
    clampedMassKg > 0 ? clamp(frontMoment / clampedMassKg, 0.2, 0.8) : baseFront;
  return { massKg: clampedMassKg, frontWeightFraction };
}

function resolveSeats(base: VehicleSeats, acc: Accumulated): VehicleSeats {
  return {
    driver: base.driver,
    passenger: Math.max(0, base.passenger + Math.round(deltaOf(acc, 'passengerSeats'))),
  };
}

function resolveInduction(model: VehicleModel, acc: Accumulated): InductionSpec {
  const base = acc.replacements.induction ?? model.induction;
  const boost = Math.max(0, base.peakBoostBar + deltaOf(acc, 'boostBar'));
  if (boost === 0) return base;

  /*
   * A tune turning the boost up buys torque roughly in proportion to the pressure
   * ratio, which is why the gain is expressed against the part's own peak rather than
   * as a flat percentage: adding 0.2 bar to a 0.5 bar turbo is a large change and
   * adding it to a 1.8 bar one is not.
   */
  const boostRatio = base.peakBoostBar > 0 ? boost / base.peakBoostBar : 1;
  return {
    peakBoostBar: boost,
    spoolSeconds: Math.max(0, base.spoolSeconds + deltaOf(acc, 'boostSpoolSeconds')),
    bleedSeconds: base.bleedSeconds,
    spoolThresholdRpm: base.spoolThresholdRpm,
    peakTorqueScale: 1 + (base.peakTorqueScale - 1) * boostRatio,
    peakHeatKw: base.peakHeatKw * boostRatio,
    blowOff: base.blowOff,
    aspiration: base.aspiration,
  };
}

function resolveDifferential(
  model: VehicleModel,
  acc: Accumulated,
  setup: VehicleSetup,
): DifferentialSpec {
  const base = acc.replacements.differential ?? model.differential;
  if (base.lockRange.max <= base.lockRange.min) return base;

  /*
   * An adjustable diff's traction is the slider, not the part. Winding it in buys
   * launch and corner exit; winding it out buys a car that turns more willingly and
   * is easier to unstick deliberately — which is why a drifter and a drag racer set
   * the same part to opposite ends.
   */
  const locked = clamp01(setup.differentialLock);
  const openTraction = base.tractionFraction - (base.tractionFraction - 0.86) * (1 - locked);
  return {
    type: base.type,
    tractionFraction: openTraction,
    slideStabilityScale: 1 + (base.slideStabilityScale - 1) * locked,
    lockRange: base.lockRange,
  };
}

/** Human-readable gearbox label for vehicle cards and HUD spec lines. */
export function formatTransmissionLabel(transmission: TransmissionSpec): string {
  const speeds = transmission.forwardRatios.length;
  switch (transmission.type) {
    case 'manual':
      return `${speeds}-Speed Manual`;
    case 'automatic':
      return transmission.hasSequentialMode === true
        ? `${speeds}-Speed Auto (Sequential)`
        : `${speeds}-Speed Auto`;
    case 'dual_clutch':
      return `${speeds}-Speed DCT`;
    case 'sequential':
      return `${speeds}-Speed Sequential`;
    case 'cvt':
      return 'CVT';
    case 'single_speed':
      return 'Single-Speed';
  }
}

/**
 * Fold a fitted configuration into the vehicle it actually is.
 *
 * `setup` is optional: omit it and the model's factory settings are used, which is
 * what every parked and NPC vehicle wants.
 */
export function resolveVehicleBuild(
  model: VehicleModel,
  fitted: FittedParts = model.stockParts,
  requestedSetup: VehicleSetup = model.defaultSetup,
): ResolvedVehicle {
  const parts = fittedPartsOf(fitted);
  const acc = accumulate(parts);

  const setupLimits = resolveSetupLimits(model, fitted);
  const setup = clampSetup(requestedSetup, setupLimits);

  const driveType = acc.replacements.driveType ?? model.driveType;
  const induction = resolveInduction(model, acc);

  /*
   * Aspiration comes off the *induction*, not off the powertrain block.
   *
   * A forced-induction part replaces `induction` and deliberately nothing else — a turbo
   * kit that restated `PowertrainSpec` would be asserting a displacement and a cylinder
   * count it was never told, and would turn a V8 into a 2.5 litre four the moment somebody
   * fitted one. But two things read `powertrain.aspiration`: `composeEngineIdentity`, which
   * names the car, and `checkPartFit`, which decides whether an intercooler is allowed on.
   *
   * With nothing reconciling the two, a Seiran with a twin-turbo bolted to it went on
   * calling itself a plain 2.5L I4 and went on refusing every intercooler in the
   * catalogue — the shop declining to sell a part on the grounds that the car lacked
   * something it was visibly wearing. Deriving it here, once, in the same place the
   * identity string is already composed, is the fix the induction module's own header
   * asked for.
   */
  const basePowertrain = acc.replacements.powertrain ?? model.powertrain;
  const powertrain: PowertrainSpec =
    basePowertrain.aspiration === induction.aspiration
      ? basePowertrain
      : { ...basePowertrain, aspiration: induction.aspiration };
  const differential = resolveDifferential(model, acc, setup);

  const engine = applyEngine(acc.replacements.engine ?? model.engine, acc);
  const geared = applyTransmission(acc.replacements.transmission ?? model.transmission, acc);
  /*
   * The final-drive trim is applied after the parts rather than folded in with them:
   * it is a setting the player can move back, and a part is not. Keeping them apart is
   * what lets the garage say "the gearbox gives you this, your trim gives you that".
   */
  const transmission = {
    ...geared,
    finalDriveRatio: geared.finalDriveRatio * setup.finalDriveTrim,
  };
  const tyres = applyTyres(
    acc.replacements.tyres ?? model.tyres,
    acc,
    setup,
    model.defaultSetup,
  );
  const enginePlacement = powertrain.placement ?? 'front';
  const massAndBalance = resolveMassAndBalance(model, fitted, enginePlacement);
  const chassis = applyChassis(
    model.chassis,
    acc,
    setup,
    model.defaultSetup,
    driveType,
    massAndBalance.massKg,
    massAndBalance.frontWeightFraction,
  );

  const rpmToleranceFraction =
    model.carstasy.rpmToleranceFraction * scaleOf(acc, 'shiftWindow');
  const powertrainChanged =
    acc.replacements.engine !== undefined ||
    acc.replacements.transmission !== undefined ||
    scaleOf(acc, 'redlineRpm') !== 1 ||
    scaleOf(acc, 'gearRatios') !== 1;
  const optimalRpmFraction = powertrainChanged
    ? deriveOptimalShiftFraction(engine, transmission, rpmToleranceFraction)
    : model.carstasy.optimalRpmFraction;

  const tyresChanged =
    acc.replacements.tyres !== undefined || scaleOf(acc, 'tyrePeakSlip') !== 1;
  const maxSlipRatio = tyresChanged
    ? deriveMaxCarstasySlipRatio(tyres)
    : model.carstasy.maxSlipRatio;

  const carstasy = {
    ...model.carstasy,
    /*
     * A part may only make the window easier to *find*, never more rewarding to hit.
     * Buying a wider window is buying a more forgiving gearbox; buying a larger payout
     * would be buying skill, and the mechanic would stop meaning anything.
     */
    optimalRpmFraction,
    rpmToleranceFraction,
    maxSlipRatio,
    maxClutchOpenSeconds: model.carstasy.maxClutchOpenSeconds * scaleOf(acc, 'shiftWindow'),
  };

  const ratings = computeVehicleRatings({
    chassis,
    engine,
    transmission,
    tyres,
    driveType,
    differential,
    induction,
    powertrain,
  });

  const effective: VehicleModel = {
    ...model,
    driveType,
    chassis,
    engine,
    transmission,
    tyres,
    carstasy,
    powertrain,
    induction,
    differential,
    nitrous: acc.replacements.nitrous ?? model.nitrous,
    energy: applyEnergy(model.energy, acc),
    thermal: applyThermal(model.thermal, acc),
    ratings,
    vehicleClass: classForTotalRating(ratings.total),
    seats: resolveSeats(model.seats, acc),
    defaultSetup: model.defaultSetup,
    stockParts: model.stockParts,
  };

  const identity = composeEngineIdentity(powertrain);
  const brand = getVehicleBrand(model.manufacturer);

  return {
    model: effective,
    displayName: `${brand.displayName} ${model.displayName}`,
    identity,
    specLine: [
      identity,
      DRIVE_TYPE_LABEL[driveType],
      formatTransmissionLabel(transmission),
    ].join(' · '),
    fitted,
    parts,
    setup,
    setupLimits,
    spriteLayers: resolveSpriteLayers(model, parts),
    paintPaletteId: resolvePaintPaletteId(parts),
    headlightColourPaletteId: resolveHeadlightPaletteId(model, parts),
    audio: resolveAudio(powertrain, parts),
    partsValueCredits: parts.reduce((total, part) => total + part.priceCredits, 0),
  };
}

// ---------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------

/**
 * The asset id of one part's artwork on one vehicle.
 *
 * Composed rather than stored, so the same catalogue entry resolves to whichever car's
 * artwork it is currently bolted to. The shape matches what `tools/asset-validator`
 * derives from `vehicles/<brand>/<model>/sprites/components/<slot>/<variant>.png`,
 * because that derivation is the contract — a mismatch here would 404 at runtime with
 * nothing failing at build time.
 */
export function partSpriteAssetId(
  modelId: VehicleModelId,
  slot: PartSlot,
  variant: string,
): string {
  return `${modelId}_${slot}_${variant}`;
}

/**
 * The images to draw, back to front.
 *
 * **There is no base body.** A vehicle is its panels: the bumpers, wings, doors, roof,
 * boot and rocker tile the whole silhouette between them, and fitting a part replaces a
 * panel rather than laying a shape over a finished car. That is the difference between a
 * car you can rebuild and a car with stickers on it, and it is why this list starts empty.
 *
 * Everything else — a diffuser, a splitter, underglow, a spoiler — sorts into the same
 * list by its own layer number, so nothing in the renderer needs a special case for what
 * sits in front of or behind the bodywork.
 */
function resolveSpriteLayers(
  model: VehicleModel,
  parts: readonly PartDefinition[],
): readonly ResolvedSpriteLayer[] {
  const layers: ResolvedSpriteLayer[] = [];

  for (const part of parts) {
    if (part.sprite === null) continue;
    layers.push({
      slot: part.slot,
      assetId: partSpriteAssetId(model.id, part.slot, part.sprite.variant),
      layer: getPartSlotInfo(part.slot).spriteLayer ?? BODY_SPRITE_LAYER,
      tintable: part.sprite.tintable,
      emissive: part.sprite.emissive,
      tintChannel: part.sprite.tintChannel ?? null,
      tintPaletteId: part.sprite.tintPaletteId ?? null,
      opacity: part.sprite.opacity ?? 1,
    });
  }

  /*
   * Then the parts that draw nothing and recolour something that is already there.
   *
   * A window film is applied *over* the glass rather than instead of it, so it edits the
   * layer the glass part contributed rather than adding one of its own. That is the
   * whole reason it is a separate slot: one film suits laminated glass, polycarbonate
   * and whatever material turns up next, instead of the catalogue carrying a part for
   * every combination.
   *
   * The body channel is not applied here. It reaches every `tintable` layer at once and
   * is the same number for all of them, so it is resolved once onto the build
   * (`paintPaletteId`) instead of being copied onto fifteen panels that would then have
   * to be kept in agreement.
   */
  for (const part of parts) {
    if (part.tint === undefined || part.tint.channel !== 'glass') continue;
    for (const layer of layers) {
      if (layer.tintChannel !== 'glass') continue;
      layer.tintPaletteId = part.tint.paletteId;
      if (part.tint.opacity !== undefined) layer.opacity = part.tint.opacity;
    }
  }

  return Object.freeze(layers.sort((a, b) => a.layer - b.layer));
}

/**
 * The colour the fitted parts say the car is.
 *
 * The `paint_colour` slot is required, so in a valid build the search always finds one.
 * The fallback is for the moment before a build is resolved and for fixtures that do not
 * care — never a normal path, and deliberately a *neutral* colour rather than a striking
 * one so that a car wearing it reads as "something did not resolve" rather than as a
 * deliberate choice.
 */
function resolvePaintPaletteId(parts: readonly PartDefinition[]): string {
  for (const part of parts) {
    if (part.tint?.channel === 'body') return part.tint.paletteId;
  }
  return DEFAULT_PAINT_PALETTE_ID;
}

const DEFAULT_HEADLIGHT_PALETTE_ID = 'light_head_03';

function resolveHeadlightPaletteId(
  model: VehicleModel,
  parts: readonly PartDefinition[],
): string {
  for (const part of parts) {
    if (part.slot === 'headlight' && part.lightColourPaletteId !== undefined) {
      return part.lightColourPaletteId;
    }
  }
  return model.sprite.headlightColourPaletteId ?? DEFAULT_HEADLIGHT_PALETTE_ID;
}

/** Silver. What a car is when nothing has said otherwise. */
export const DEFAULT_PAINT_PALETTE_ID = 'paint_mono_02';

/** Base gain, pitch and brightness for a family before any part has spoken. */
const AUDIO_FAMILY_DEFAULTS: Readonly<Record<VehicleAudioFamily, { gain: number; brightnessHz: number }>> =
  Object.freeze({
    engine: { gain: 1, brightnessHz: 5200 },
    intake: { gain: 0.45, brightnessHz: 3800 },
    exhaust: { gain: 0.8, brightnessHz: 2600 },
    turbo: { gain: 0, brightnessHz: 9000 },
    transmission: { gain: 0.35, brightnessHz: 6000 },
    tyre: { gain: 0.7, brightnessHz: 7000 },
    brake: { gain: 0.5, brightnessHz: 8000 },
    suspension: { gain: 0.4, brightnessHz: 3000 },
    damage: { gain: 0, brightnessHz: 4000 },
    nitrous: { gain: 0, brightnessHz: 9000 },
    collision: { gain: 1, brightnessHz: 6000 },
  });

/**
 * Mix the families a vehicle's sound is built from.
 *
 * The powertrain seeds every family's profile so that all of them describe the *same*
 * engine — §42's rule that a vehicle's layers must share one identity rather than
 * being generated independently. A part then colours the family it speaks through,
 * and the ones nothing speaks to keep the vehicle's own character.
 */
function resolveAudio(
  powertrain: PowertrainSpec,
  parts: readonly PartDefinition[],
): readonly ResolvedAudioFamily[] {
  // Primary acoustic bank comes from the fitted engine part itself (never the car chassis),
  // falling back to `powertrainAudioToken(powertrain)` when an engine part omits `bankId`.
  const enginePartBank = parts.find(
    (part) => part.audio?.family === VehicleAudioFamily.Engine && part.audio.bankId !== undefined,
  )?.audio?.bankId;
  const base = enginePartBank ?? powertrainAudioToken(powertrain);

  const resolved = new Map<VehicleAudioFamily, ResolvedAudioFamily>();
  for (const family of VEHICLE_AUDIO_FAMILIES) {
    const defaults = AUDIO_FAMILY_DEFAULTS[family];
    resolved.set(family, {
      family,
      profile: base,
      profiles: Object.freeze([]),
      bankId: base,
      gain: defaults.gain,
      pitchScale: 1,
      brightnessHz: defaults.brightnessHz,
    });
  }

  const touched = new Set<VehicleAudioFamily>();

  for (const part of parts) {
    if (part.audio === null) continue;
    const current = resolved.get(part.audio.family);
    if (current === undefined) continue;
    const firstTouch = !touched.has(part.audio.family);
    touched.add(part.audio.family);

    // Optional add-on families (turbo, nitrous, damage) default to gain 0 when no
    // hardware is fitted. The first contributing part activates the family at its own
    // gain instead of multiplying by zero, and any further part multiplies on top.
    // Similarly, `AUDIO_FAMILY_DEFAULTS.brightnessHz` is the fallback only when no
    // part speaks to a family — once parts are fitted, the path's corner is the
    // minimum across the fitted parts (still commutative and order-independent).
    const startsSilent = AUDIO_FAMILY_DEFAULTS[part.audio.family].gain === 0;
    const baseGain = startsSilent && firstTouch ? 1 : current.gain;
    const nextBrightnessHz = firstTouch
      ? part.audio.brightnessHz
      : Math.min(current.brightnessHz, part.audio.brightnessHz);
    const nextProfiles = Object.freeze([...current.profiles, part.audio.profile]);

    resolved.set(part.audio.family, {
      family: part.audio.family,
      profile: `${base}_${part.audio.profile}`,
      profiles: nextProfiles,
      bankId: part.audio.bankId ?? current.bankId,
      gain: baseGain * part.audio.gain,
      pitchScale: current.pitchScale * part.audio.pitchScale,
      brightnessHz: nextBrightnessHz,
    });
  }

  return Object.freeze([...resolved.values()]);
}

/** The identity token every one of a vehicle's audio families is built from. */
export function powertrainAudioToken(powertrain: PowertrainSpec): string {
  if (powertrain.layout === 'motor') return 'motor';
  const configuration =
    powertrain.layout === 'rotary'
      ? `rotary${powertrain.cylinderCount}`
      : `${(LAYOUT_ABBREVIATION[powertrain.layout] ?? 'I').toLowerCase()}${powertrain.cylinderCount}`;
  return `${configuration}_${Math.round(powertrain.displacementLitres * 10)}`;
}

// ---------------------------------------------------------------------------
// Fitting
// ---------------------------------------------------------------------------

/**
 * Whether a part can go on this car, and why not.
 *
 * Returns every reason rather than the first, because "this needs a T3 fuel system
 * *and* a forged bottom end" is a far more useful thing to be told than one of the
 * two at a time. An empty array means it fits.
 *
 * Checked before purchase and before install (§7), and — once there is a server —
 * checked again there, because a client saying a part fits is not evidence.
 */
export function checkPartFit(
  model: VehicleModel,
  fitted: FittedParts,
  part: PartDefinition,
  licenses: readonly LicenseId[] = [],
): readonly PartFitIssue[] {
  const issues: PartFitIssue[] = [];
  const { compatibility: rules } = part;
  const build = resolveVehicleBuild(model, fitted);

  /*
   * Groups the car does not accept a change in. Checked before anything else, because
   * it is the most specific answer available: a player looking at an aftermarket bumper
   * for a car whose body is locked wants to be told that, not told about drive types.
   *
   * The factory part itself is exempt. It is what is already on the car, and "restore
   * stock" has to keep working while the group is shut.
   *
   * **Only slots that actually draw a per-vehicle sprite are gated.** The lock exists
   * because a bumper cut for one car's silhouette does not meet another's — it is an
   * *artwork* problem, and a slot with `spriteLayer: null` has no artwork to be missing.
   * Paint colour, window tint, the paint finish, the chassis, the seats and the interior
   * all recolour or resolve into numbers without drawing anything, so none of them can
   * be the thing this rule is protecting against. Gating them anyway shut every one of
   * those off as a side effect of sharing a garage menu with the panels — a colour a
   * player had fully bought and fitted refusing to appear because a bumper it has
   * nothing to do with had not been drawn yet.
   */
  const groups = model.modifiableGroups;
  const info = getPartSlotInfo(part.slot);
  if (
    groups !== undefined &&
    info.spriteLayer !== null &&
    !groups.includes(info.group) &&
    model.stockParts[part.slot] !== part.id
  ) {
    issues.push({
      problem: PartFitProblem.GroupNotModifiable,
      message:
        info.group === 'body'
          ? `${model.displayName}'s bodywork is not modifiable yet — each panel has to be drawn for this car first.`
          : `${model.displayName} does not accept changes to its ${info.group} yet.`,
      relatedSlot: part.slot,
    });
  }

  if (getPartSlotInfo(part.slot).spriteLayer !== null && model.sprite.attachmentPoints[part.slot] === undefined && part.sprite !== null) {
    issues.push({
      problem: PartFitProblem.WrongSlotForVehicle,
      message: `${model.displayName} has no ${getPartSlotInfo(part.slot).displayName.toLowerCase()} mount.`,
      relatedSlot: part.slot,
    });
  }

  if (rules.fuelTypes !== undefined && !rules.fuelTypes.includes(build.model.powertrain.fuelType)) {
    issues.push({
      problem: PartFitProblem.IncompatibleFuelType,
      message: `Not made for a ${build.model.powertrain.fuelType} powertrain.`,
    });
  }

  if (rules.sizeClasses !== undefined && !rules.sizeClasses.includes(model.sprite.sizeClass)) {
    issues.push({
      problem: PartFitProblem.IncompatibleSizeClass,
      message: `Does not fit a ${model.sprite.sizeClass}.`,
    });
  }

  if (rules.modelIds !== undefined && !rules.modelIds.includes(model.id)) {
    issues.push({
      problem: PartFitProblem.IncompatibleModel,
      message: `Made for a different car.`,
    });
  }

  if (rules.driveTypes !== undefined && !rules.driveTypes.includes(build.model.driveType)) {
    issues.push({
      problem: PartFitProblem.IncompatibleDriveType,
      message: `Needs ${rules.driveTypes.map((type) => DRIVE_TYPE_LABEL[type]).join(' or ')}.`,
    });
  }

  if (rules.aspirations !== undefined && !rules.aspirations.includes(build.model.powertrain.aspiration)) {
    issues.push({
      problem: PartFitProblem.IncompatibleAspiration,
      message: `Needs forced induction fitted first.`,
    });
  }

  for (const requirement of rules.requires ?? []) {
    const installedId = fitted[requirement.slot];
    const installed = installedId !== undefined && hasPart(installedId) ? getPart(installedId) : null;
    if (installed === null || installed.tier < requirement.minTier) {
      issues.push({
        problem: PartFitProblem.MissingRequirement,
        message: `Needs at least a T${requirement.minTier} ${getPartSlotInfo(requirement.slot).displayName.toLowerCase()}.`,
        relatedSlot: requirement.slot,
      });
    }
  }

  for (const conflictId of rules.conflictsWith ?? []) {
    for (const slot of PART_SLOTS) {
      if (fitted[slot] === conflictId) {
        issues.push({
          problem: PartFitProblem.Conflict,
          message: `Will not run alongside ${hasPart(conflictId) ? getPart(conflictId).displayName : conflictId}.`,
          relatedSlot: slot,
          relatedPartId: conflictId,
        });
      }
    }
  }

  if (rules.requiresLicense !== undefined && !licenses.includes(rules.requiresLicense)) {
    issues.push({
      problem: PartFitProblem.MissingLicense,
      message: `Requires the ${rules.requiresLicense} licence.`,
    });
  }

  return issues;
}

/** Fit a part, returning a new configuration. Pure — the caller owns the state. */
export function fitPart(fitted: FittedParts, part: PartDefinition): FittedParts {
  return Object.freeze({ ...fitted, [part.slot]: part.id });
}

/**
 * Take a part off, returning the new configuration and what came off.
 *
 * Refuses to empty a required slot: a car with no gearbox is not a build. The caller
 * gets `removed: null` and an unchanged configuration, which is what the garage shows
 * as a greyed-out remove button.
 */
export function removePart(
  fitted: FittedParts,
  slot: PartSlot,
): { fitted: FittedParts; removed: PartId | null } {
  const removed = fitted[slot];
  if (removed === undefined || getPartSlotInfo(slot).required) {
    return { fitted, removed: null };
  }
  const next: Record<string, PartId> = { ...fitted };
  delete next[slot];
  return { fitted: Object.freeze(next), removed };
}
