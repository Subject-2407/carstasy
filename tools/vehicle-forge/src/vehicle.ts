/**
 * Interviewing somebody about a car, and writing the car down.
 *
 * The output is a `packages/game-data/src/vehicles/<brand>/<model>.ts` module in the
 * same shape as the launch sedan, a prompt pack for every sprite and audio layer it
 * will need, and the asset folders for those files to land in. Nothing here touches
 * engine code, and nothing it writes requires any: adding a vehicle is meant to be a
 * data change (CLAUDE.md §7), and this is the tool that makes that true in practice
 * rather than in principle.
 *
 * ## Why the torque curve is derived
 *
 * Because asking somebody to type sixteen (rpm, N·m) pairs is asking them not to add a
 * vehicle. The curve is built from three things they *do* know — displacement, cylinder
 * count and whether it is boosted — using the same shape the launch car's hand-tuned
 * curve has: a broad plateau with a defined sweet spot, peaking around two thirds of the
 * way to the redline and falling away after it. It is a starting point that drives
 * correctly, and it is written into the generated file as ordinary data, so tuning it
 * afterwards is editing numbers rather than fighting a generator.
 */

import { getVehicleBrand, hasVehicleBrand } from '@carstasy/game-data';
import type {
  Aspiration,
  DriveType,
  EngineLayout,
  FuelType,
  VehicleCategory,
  VehicleSizeClass,
} from '@carstasy/shared-types';
import type { Interview } from './interview.js';
import { slugify } from './interview.js';

/** Everything the interview collects. Plain data, so a test can build one directly. */
export interface VehicleBlueprint {
  brandId: string;
  brandName: string;
  brandCountry: string;
  modelId: string;
  displayName: string;
  sizeClass: VehicleSizeClass;
  category: VehicleCategory;
  driveType: DriveType;
  fuelType: FuelType;
  layout: EngineLayout;
  cylinderCount: number;
  displacementLitres: number;
  aspiration: Aspiration;
  gearCount: number;
  massKg: number;
  redlineRpm: number;
  referenceImage: string;
  priceCredits: number;
}

const SIZE_CLASSES: readonly VehicleSizeClass[] = ['compact', 'sedan', 'suv', 'truck'];
const CATEGORIES: readonly VehicleCategory[] = [
  'sedan',
  'suv',
  'coupe',
  'sport',
  'hatchback',
  'truck',
  'van',
  'muscle',
];
const DRIVE_TYPES: readonly DriveType[] = ['fwd', 'rwd', 'awd'];
const FUEL_TYPES: readonly FuelType[] = ['petrol', 'diesel', 'electric'];
const LAYOUTS: readonly EngineLayout[] = ['inline', 'v', 'flat', 'rotary', 'motor'];
const ASPIRATIONS: readonly Aspiration[] = [
  'naturally_aspirated',
  'turbocharger',
  'twin_turbo',
  'supercharger',
];

/** The launch sedan, as the defaults every question starts from. */
const DEFAULTS: VehicleBlueprint = Object.freeze({
  brandId: 'touya',
  brandName: 'Touya',
  brandCountry: 'Japan',
  modelId: 'vehicle_sedan_002',
  displayName: 'New Model',
  sizeClass: 'sedan',
  category: 'sedan',
  driveType: 'fwd',
  fuelType: 'petrol',
  layout: 'inline',
  cylinderCount: 4,
  displacementLitres: 2.5,
  aspiration: 'naturally_aspirated',
  gearCount: 6,
  massKg: 1520,
  redlineRpm: 6800,
  referenceImage: 'docs/references/ref_vehicle_sedan_2019camry_side.png',
  priceCredits: 24000,
});

export async function interviewVehicle(ask: Interview): Promise<VehicleBlueprint> {
  const brandId = slugify(await ask.text('Brand id', DEFAULTS.brandId));
  const known = hasVehicleBrand(brandId);
  const brand = known ? getVehicleBrand(brandId) : null;

  const brandName = brand?.displayName ?? (await ask.text('Brand display name', brandId));
  const brandCountry = brand?.countryOfOrigin ?? (await ask.text('Brand country of origin', 'Japan'));

  const displayName = await ask.text('Model name', DEFAULTS.displayName);
  const sizeClass = await ask.choice('Size class', SIZE_CLASSES, DEFAULTS.sizeClass);
  const modelId = slugify(await ask.text('Model id', `vehicle_${sizeClass}_002`));

  const category = await ask.choice('Category', CATEGORIES, sizeClass as VehicleCategory);
  const driveType = await ask.choice('Drive type', DRIVE_TYPES, DEFAULTS.driveType);
  const fuelType = await ask.choice('Fuel type', FUEL_TYPES, DEFAULTS.fuelType);

  const electric = fuelType === 'electric';
  const layout = electric ? 'motor' : await ask.choice('Engine layout', LAYOUTS, DEFAULTS.layout);
  const cylinderCount = electric ? 0 : await ask.number('Cylinders', DEFAULTS.cylinderCount);
  const displacementLitres = electric ? 0 : await ask.number('Displacement, litres (e.g. 4.2, 5)', DEFAULTS.displacementLitres);
  const aspiration = electric
    ? 'naturally_aspirated'
    : await ask.choice('Aspiration', ASPIRATIONS, DEFAULTS.aspiration);

  return {
    brandId,
    brandName,
    brandCountry,
    modelId,
    displayName,
    sizeClass,
    category,
    driveType,
    fuelType,
    layout,
    cylinderCount,
    displacementLitres,
    aspiration,
    gearCount: await ask.number('Forward gears', DEFAULTS.gearCount),
    massKg: await ask.number('Kerb mass, kg', DEFAULTS.massKg),
    redlineRpm: await ask.number('Redline, rpm', electric ? 12000 : DEFAULTS.redlineRpm),
    referenceImage: await ask.text('Reference image path', DEFAULTS.referenceImage),
    priceCredits: await ask.number('Showroom price, credits', DEFAULTS.priceCredits),
  };
}

// ---------------------------------------------------------------------------
// Deriving a car from the answers
// ---------------------------------------------------------------------------

/**
 * Peak torque, N·m.
 *
 * About 85 N·m per litre for a modern naturally aspirated petrol engine, which is where
 * the launch car's 255 N·m from 2.5 litres sits. Boost multiplies it, diesel makes more
 * of it lower down, and a motor is quoted directly because a torque-per-litre figure is
 * meaningless without litres.
 */
function peakTorqueNm(blueprint: VehicleBlueprint): number {
  if (blueprint.fuelType === 'electric') return Math.round(blueprint.massKg * 0.22);
  const perLitre = blueprint.fuelType === 'diesel' ? 118 : 85;
  const boost =
    blueprint.aspiration === 'twin_turbo'
      ? 1.9
      : blueprint.aspiration === 'turbocharger'
        ? 1.6
        : blueprint.aspiration === 'supercharger'
          ? 1.55
          : 1;
  return Math.round(blueprint.displacementLitres * perLitre * boost);
}

/**
 * A curve with the same shape as the launch car's, scaled to this engine.
 *
 * Fourteen points from below idle to past the redline. The fractions are lifted from the
 * hand-tuned 2.5's curve rather than invented, so a generated engine has the same
 * *character* — tractable low down, a clear plateau, a real fall-off at the top — which
 * is what makes gear choice matter and gives the perfect-shift window something worth
 * aiming at.
 */
function torqueCurve(blueprint: VehicleBlueprint): { rpm: number; torqueNm: number }[] {
  const peak = peakTorqueNm(blueprint);
  const redline = blueprint.redlineRpm;
  const shape: readonly [number, number][] = [
    [0.1, 0.5],
    [0.12, 0.55],
    [0.18, 0.66],
    [0.24, 0.73],
    [0.29, 0.78],
    [0.37, 0.85],
    [0.44, 0.91],
    [0.53, 0.97],
    [0.62, 1.0],
    [0.71, 0.985],
    [0.79, 0.94],
    [0.85, 0.905],
    [0.91, 0.82],
    [0.97, 0.74],
    [1.0, 0.69],
  ];
  return shape.map(([rpmFraction, torqueFraction]) => ({
    rpm: Math.round(redline * rpmFraction),
    torqueNm: Math.round(peak * torqueFraction),
  }));
}

/**
 * Gear ratios spread geometrically between a first and a top.
 *
 * Geometric rather than arbitrary because that is what keeps every upshift dropping the
 * engine by the same proportion — which is exactly the property the launch car's
 * hand-picked set was chosen for, and the reason its shifts all land back inside the
 * power band.
 */
function gearRatios(gearCount: number): number[] {
  const first = 3.54;
  const top = 0.9;
  const step = (top / first) ** (1 / Math.max(1, gearCount - 1));
  return Array.from({ length: gearCount }, (_, index) =>
    Number((first * step ** index).toFixed(3)),
  );
}

const literal = (value: unknown): string => JSON.stringify(value);

/**
 * The data module, as text.
 *
 * Written in the same order and with the same block structure as the launch car, so the
 * two read as the same kind of file — and so somebody comparing them can see at a glance
 * which numbers were derived and which were chosen.
 */
export function renderVehicleModule(blueprint: VehicleBlueprint): string {
  const curve = torqueCurve(blueprint);
  const ratios = gearRatios(blueprint.gearCount);
  const electric = blueprint.fuelType === 'electric';
  const idleRpm = electric ? 0 : 750;
  // Petrol's 34.2 MJ/l against a 60 litre tank; a battery is quoted in kWh at 3.6 MJ.
  const capacityMj = electric ? Math.round(75 * 3.6) : Math.round(60 * 34.2);

  return `/**
 * \`${blueprint.modelId}\` — the ${blueprint.brandName} ${blueprint.displayName}.
 *
 * Generated by \`pnpm vehicle:new\` and then tuned by hand. Everything below is ordinary
 * data: the torque curve, the ratios and the thermal figures were derived from the
 * displacement, cylinder count and mass that were typed in, and every one of them is a
 * number you can change without touching a line of engine code.
 *
 * The prompt pack for this vehicle's artwork and audio is in
 * \`docs/generated/${blueprint.modelId}/prompts.md\`.
 */

import type { VehicleModel } from '@carstasy/shared-types';
import { getVehicleSpriteContract } from '../../constants.js';
import { classForTotalRating, computeVehicleRatings } from '../../ratings.js';
import { SEDAN_001_STOCK_PARTS } from '../../parts/stock-loadouts.js';

const CONTRACT = getVehicleSpriteContract('${blueprint.sizeClass}');

/** Wide-open-throttle torque, N*m. Peak is ${peakTorqueNm(blueprint)} N*m. */
const TORQUE_CURVE = ${literal(curve)} as const;

const chassis = {
  massKg: ${blueprint.massKg},
  wheelbaseM: 2.82,
  drivenAxleWeightFraction: ${blueprint.driveType === 'fwd' ? 0.61 : blueprint.driveType === 'rwd' ? 0.46 : 0.5},
  centreOfGravityHeightM: 0.55,
  dragAreaM2: 0.72,
  liftCoefficient: 0,
  maxBrakeTorqueNm: ${Math.round(blueprint.massKg * 4.08)},
  handbrakeTorqueNm: 1800,
  bodyLengthM: ${CONTRACT_LENGTH[blueprint.sizeClass]},
  bodyHeightM: 1.45,
  structuralToughness: 1,
} as const;

const transmission = {
  type: '${electric ? 'automatic' : 'manual'}',
  forwardRatios: ${literal(ratios)},
  reverseRatio: 3.17,
  finalDriveRatio: 4.06,
  clutchTorqueCapacityNm: ${Math.round(peakTorqueNm(blueprint) * 1.5)},
  clutchEngagementSeconds: 0.35,
  drivetrainEfficiency: 0.92,
  drivelineInertiaKgM2: 1.2,
} as const;

const engine = {
  idleRpm: ${idleRpm},
  redlineRpm: ${blueprint.redlineRpm},
  maxRpm: ${blueprint.redlineRpm + 300},
  stallRpm: ${electric ? 0 : 350},
  inertiaKgM2: 0.35,
  torqueCurve: TORQUE_CURVE,
  engineBrakingNmPer1000Rpm: ${electric ? 6 : 22},
  throttleResponseSeconds: ${electric ? 0.02 : 0.08},
  idleGovernorTorqueNm: ${electric ? 0 : 45},
} as const;

const tyres = {
  radiusM: 0.325,
  inertiaKgM2: 2.2,
  peakFrictionCoefficient: 1.05,
  peakSlipRatio: 0.12,
  postPeakFalloffSharpness: 0.5,
  rollingResistanceCoefficient: 0.012,
} as const;

const perfectShift = {
  optimalRpmFraction: 0.958,
  rpmToleranceFraction: 0.04,
  maxClutchOpenSeconds: 0.25,
  minThrottleOnEngage: 0.6,
  maxSlipRatio: 0.2,
  torqueRecoveryFraction: 0.7,
  rewardDurationSeconds: 0.8,
} as const;

const powertrain = {
  fuelType: '${blueprint.fuelType}',
  layout: '${blueprint.layout}',
  cylinderCount: ${blueprint.cylinderCount},
  displacementLitres: ${blueprint.displacementLitres},
  aspiration: '${blueprint.aspiration}',
} as const;

const induction = {
  peakBoostBar: ${blueprint.aspiration === 'naturally_aspirated' ? 0 : 0.8},
  spoolSeconds: ${blueprint.aspiration === 'supercharger' ? 0.05 : 0.8},
  bleedSeconds: 0.35,
  spoolThresholdRpm: ${blueprint.aspiration === 'supercharger' ? 0 : 2600},
  peakTorqueScale: 1,
  peakHeatKw: ${blueprint.aspiration === 'naturally_aspirated' ? 0 : 34},
  blowOff: ${blueprint.aspiration !== 'naturally_aspirated' && blueprint.aspiration !== 'supercharger'},
} as const;

const differential = {
  type: 'open',
  tractionFraction: 0.86,
  slideStabilityScale: 1,
  lockRange: { min: 0, max: 0 },
} as const;

const energy = {
  capacityMj: ${capacityMj},
  reserveFraction: 0.15,
  limpFraction: 0.03,
  limpPowerFraction: 0.35,
  peakEfficiency: ${electric ? 0.9 : blueprint.fuelType === 'diesel' ? 0.4 : 0.34},
  lightLoadEfficiency: ${electric ? 0.86 : blueprint.fuelType === 'diesel' ? 0.28 : 0.17},
  idleDrawMjPerSecond: ${electric ? 0.0005 : 0.00665},
  regenerativeBrakingFraction: ${electric ? 0.45 : 0},
} as const;

const thermal = {
  engineHeatCapacityKjPerK: 110,
  engineCoolingKwPerK: 0.55,
  engineCoolingRamKwPerKPerMs: 0.03,
  engineOperatingC: 92,
  engineDerateStartC: 112,
  engineDerateFullC: 128,
  engineMaxDerate: 0.3,
  brakeHeatCapacityKjPerK: 14,
  brakeCoolingKwPerK: 0.05,
  brakeCoolingRamKwPerKPerMs: 0.006,
  brakeFadeStartC: 320,
  brakeFadeFullC: 560,
  brakeMaxFade: 0.5,
  tyreHeatCapacityKjPerK: 60,
  tyreCoolingKwPerK: 0.35,
  tyreCoolingRamKwPerKPerMs: 0.02,
  tyreOptimalC: 75,
  tyreWindowC: 45,
  tyreEdgeGripFraction: 0.95,
} as const;

const defaultSetup = {
  rideHeightM: 0.14,
  tyrePressureBar: 2.3,
  differentialLock: 0,
  aeroBalance: 0.5,
  finalDriveTrim: 1,
} as const;

const sprite = {
  sizeClass: '${blueprint.sizeClass}',
  canvasWidth: CONTRACT.canvasWidth,
  canvasHeight: CONTRACT.canvasHeight,
  origin: { x: CONTRACT.originX, y: CONTRACT.originY },
  wheelCentres: [
    { x: 87, y: 51 },
    { x: 42, y: 51 },
  ],
  attachmentPoints: {
    front_bumper: { x: 99, y: 50 },
    rear_bumper: { x: 26, y: 50 },
    side_skirt: { x: 64, y: 52 },
    hood: { x: 90, y: 42 },
    spoiler: { x: 30, y: 39 },
    roof: { x: 58, y: 33 },
    headlight: { x: 96, y: 45 },
    taillight: { x: 26, y: 41 },
    exhaust: { x: 27, y: 52 },
    mirror: { x: 77, y: 39 },
    front_splitter: { x: 101, y: 53 },
    rear_diffuser: { x: 25, y: 53 },
    fender: { x: 87, y: 45 },
    door: { x: 62, y: 44 },
    window: { x: 62, y: 37 },
    wheel: { x: 87, y: 51 },
    brake_caliper: { x: 87, y: 51 },
    neon: { x: 64, y: 55 },
    decal: { x: 62, y: 45 },
    accessory: { x: 58, y: 32 },
    brakes: { x: 87, y: 51 },
    forced_induction: { x: 90, y: 40 },
    body_kit: { x: 64, y: 47 },
  },
  bodyBaselineY: 53,
} as const;

const ratings = computeVehicleRatings({
  chassis,
  engine,
  transmission,
  tyres,
  driveType: '${blueprint.driveType}',
  differential,
});

export const ${blueprint.modelId.toUpperCase()}: VehicleModel = Object.freeze({
  id: '${blueprint.modelId}',
  displayName: '${blueprint.displayName}',
  manufacturer: '${blueprint.brandId}',
  category: '${blueprint.category}',
  vehicleClass: classForTotalRating(ratings.total),
  driveType: '${blueprint.driveType}',
  chassis,
  engine,
  transmission,
  tyres,
  perfectShift,
  powertrain,
  induction,
  differential,
  nitrous: null,
  energy,
  thermal,
  sprite,
  ratings,
  seats: { driver: 1, passenger: 3 },
  defaultSetup,
  /*
   * Sharing the launch sedan's loadout, which is correct while every vehicle in the game
   * is a sedan and will not be for long. When this car wants its own parts, give it its
   * own loadout in \`parts/stock-loadouts.ts\` — the catalogue validator checks that every
   * required slot is filled with a T1 part, so a half-finished one fails loudly.
   */
  stockParts: SEDAN_001_STOCK_PARTS,
  priceCredits: ${blueprint.priceCredits},
});
`;
}

/** Typical body length per size class, matching the sprite contract's own figures. */
const CONTRACT_LENGTH: Readonly<Record<VehicleSizeClass, number>> = Object.freeze({
  compact: 4.2,
  sedan: 4.88,
  suv: 4.9,
  truck: 7.5,
});
