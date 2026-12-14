/**
 * `vehicle_sedan_001` — the Touya Seiran, the launch vehicle.
 *
 * Homage to the 2019 Toyota Camry LE (XV70): a front-wheel-drive mid-size family sedan
 * powered by a 2.5L naturally aspirated inline-four (modeled on the A25A-FKS) paired with
 * an 8-speed torque-converter automatic featuring sequential +/- manual shift mode
 * (modeled on Toyota's Direct Shift-8AT UB80E).
 *
 * This TypeScript file is the **single source of truth** for the model. It is data,
 * not code — no logic lives here — and `assets/vehicles/touya/vehicle_sedan_001/metadata/`
 * is generated from it by `tools/asset-forge` rather than hand-written, so the
 * on-disk metadata the validator checks and the spec the physics runs cannot drift
 * apart. Being TypeScript rather than JSON also keeps it importable by the headless
 * physics package, which cannot read files.
 */

import type { VehicleModel } from '@carstasy/shared-types';
import { getVehicleSpriteContract } from '../../constants.js';
import { createCarstasySpec } from '../../carstasy.js';
import { classForTotalRating, computeVehicleRatings } from '../../ratings.js';
import { SEDAN_001_STOCK_PARTS } from '../../parts/stock-loadouts.js';

const SEDAN_CONTRACT = getVehicleSpriteContract('sedan');

/**
 * Wide-open-throttle torque, N*m.
 *
 * Modelled on the 2019 Camry LE's 2.5L A25A-FKS Dynamic Force four: long-stroke geometry
 * brings 83% of peak torque in by 2000 rpm, cresting at 250 N*m (184 lb-ft) at 5000 rpm
 * and holding strong through the top end to deliver 151.4 kW (203 hp) at 6600 rpm before
 * tapering into the 6800 rpm fuel cut.
 */
const TORQUE_CURVE = [
  // Starts below idle so no part of the usable range is an extrapolated endpoint.
  { rpm: 700, torqueNm: 132 },
  { rpm: 800, torqueNm: 144 },
  { rpm: 1200, torqueNm: 172 },
  { rpm: 1600, torqueNm: 192 },
  { rpm: 2000, torqueNm: 208 },
  { rpm: 2500, torqueNm: 221 },
  { rpm: 3000, torqueNm: 231 },
  { rpm: 3600, torqueNm: 240 },
  { rpm: 4200, torqueNm: 246 },
  { rpm: 4600, torqueNm: 249 },
  { rpm: 5000, torqueNm: 250 },
  { rpm: 5600, torqueNm: 244 },
  { rpm: 6000, torqueNm: 236 },
  { rpm: 6400, torqueNm: 225 },
  { rpm: 6600, torqueNm: 219 },
  { rpm: 6800, torqueNm: 194 },
] as const;

const chassis = {
  // 2019 Camry LE 2.5L FWD kerb weight: 3,296 lbs (1,495 kg).
  massKg: 1495,
  wheelbaseM: 2.82,
  // Transverse FWD TNGA-K layout: ~60% front / 40% rear static balance.
  drivenAxleWeightFraction: 0.6,
  centreOfGravityHeightM: 0.55,
  // Cd ~0.295 x ~2.24 m^2 frontal area (low-slung 1.84 m x 1.445 m TNGA-K body).
  dragAreaM2: 0.66,
  liftCoefficient: 0,
  /*
   * Sized so *grip* is the limit, not the brakes — which is how every road car is
   * designed, and it is what makes the pedal a skill input: standing on it locks the
   * wheels and costs grip, while modulating just short of lockup stops shorter.
   * At 4200 N*m the brakes themselves capped deceleration at 0.87 g and the car
   * could not reach the figure its own ratings claimed.
   */
  maxBrakeTorqueNm: 6200,
  handbrakeTorqueNm: 1800,
  bodyLengthM: 4.88,
  bodyHeightM: 1.45,
  bodyWidthM: 1.84,
  // A stock steel monocoque is the reference every other body is measured against.
  structuralToughness: 1,
} as const;

const transmission = {
  // Direct Shift-8AT (UB80E): 8-speed torque-converter automatic with sequential +/- select.
  type: 'automatic',
  hasSequentialMode: true,
  shiftDurationSeconds: 0.35,
  /*
   * Exact UB80E ratios: short 1st for crisp launches, close mid-gears so every upshift
   * lands squarely inside the 3700-5500 rpm torque band, direct 6th (1.000) for top
   * speed, and tall 7th/8th overdrives for relaxed highway cruising.
   */
  forwardRatios: [5.25, 3.028, 1.95, 1.456, 1.22, 1.0, 0.808, 0.673],
  reverseRatio: 4.014,
  finalDriveRatio: 2.802,
  // Lock-up torque converter clutch comfortably exceeds peak engine torque.
  clutchTorqueCapacityNm: 380,
  /*
   * Smooth hydraulic coupling traverse for launches and shift transitions.
   */
  clutchEngagementSeconds: 0.35,
  // Planetary torque-converter 8AT total crank-to-wheel efficiency (~87% including
  // hydraulic pump, multi-plate clutch drag, planetary meshes and CV halfshafts).
  drivetrainEfficiency: 0.87,
  drivelineInertiaKgM2: 1.2,
} as const;

const engine = {
  idleRpm: 750,
  redlineRpm: 6800,
  maxRpm: 7100,
  stallRpm: 350,
  /*
   * Crank, flywheel and coupling assembly. Sized so the engine sweeps cleanly through
   * the shift band without feeling twitchy like a lightweight race motor.
   */
  inertiaKgM2: 0.35,
  torqueCurve: TORQUE_CURVE,
  /*
   * Overrun braking. At 9 N*m per 1000 rpm, lifting off in third slowed the car by
   * 0.34 m/s^2 — barely perceptible, and a free-revving engine took nine seconds to
   * settle back to idle. At 22 it is about 0.8 m/s^2 and roughly three seconds, so
   * lifting off is something the player can actually drive with.
   */
  engineBrakingNmPer1000Rpm: 22,
  throttleResponseSeconds: 0.08,
  idleGovernorTorqueNm: 45,
  // Electronic factory governor (~140 mph / 225 km/h); aftermarket ECU tunes remove it.
  speedLimiterKph: 225,
} as const;

const tyres = {
  // Loaded rolling radius for 215/55R17 touring tyres (~334 mm unloaded, ~325 mm loaded).
  radiusM: 0.325,
  // Both driven wheels combined.
  inertiaKgM2: 2.2,
  // Baseline economy-tier grip on Carstasy's tyre ladder (street 1.16, sport 1.30).
  peakFrictionCoefficient: 1.05,
  peakSlipRatio: 0.12,
  postPeakFalloffSharpness: 0.5,
  // Modern low-rolling-resistance OEM touring rubber.
  rollingResistanceCoefficient: 0.01,
  compound: 'economy',
  size: '215/55R17',
} as const;

/**
 * Derived from the global `DEFAULT_CARSTASY_SPEC` balance and this car's own
 * torque curve, 8-speed UB80E ratios, and tyres so global Carstasy tuning applies automatically.
 */
const carstasy = createCarstasySpec(engine, transmission, tyres);

/**
 * What kind of machine this is.
 *
 * A 2.5 litre naturally aspirated four, which is the whole reason the car feels the
 * way it does: four cylinders set the firing frequency the engine audio is built
 * from, and no compressor means the torque curve above is all there is — what you
 * hear at 3000 rpm is what you get.
 */
const powertrain = {
  fuelType: 'petrol',
  layout: 'inline',
  cylinderCount: 4,
  displacementLitres: 2.5,
  aspiration: 'naturally_aspirated',
  valvetrain: 'DOHC 16V VVT-iE',
  compressionRatio: 13.0,
  injectionType: 'direct_port',
  placement: 'front',
} as const;

/** No compressor. Every term collapses to "leave the engine alone". */
const induction = {
  peakBoostBar: 0,
  spoolSeconds: 0,
  bleedSeconds: 0,
  spoolThresholdRpm: 0,
  peakTorqueScale: 1,
  peakHeatKw: 0,
  blowOff: false,
  aspiration: 'naturally_aspirated',
} as const;

/**
 * An open differential, as every family sedan has.
 *
 * `tractionFraction` of 0.86 is the honest cost: with nothing locking the axle, the
 * lighter driven wheel gives up first and takes the other with it, so the car cannot
 * use all the grip under it. It is also the single most satisfying thing to upgrade,
 * because the difference shows up on the very first launch.
 */
const differential = {
  type: 'open',
  tractionFraction: 0.86,
  slideStabilityScale: 1,
  lockRange: { min: 0, max: 0 },
} as const;

/**
 * A 60.6-litre (16.0 US gal) petrol tank feeding a 40% peak-BTE engine.
 *
 * 2071 MJ is 60.57 litres at petrol's 34.2 MJ/l. The A25A-FKS Dynamic Force engine's
 * 13.0:1 compression ratio and VVT-iE Atkinson-cycle cruise achieve 40% peak thermal
 * efficiency and ~21% at light motorway load — giving the car realistic long-legged
 * highway range while still drinking hard during full-throttle pulls.
 *
 * The reserve is deliberately generous. `limpFraction` leaves 3% of the tank as a
 * crawl rather than a dead stop, because running out at speed in a lane, with no
 * warning and no way to move, is the least fun failure a driving game has available.
 */
const energy = {
  capacityMj: 2071,
  reserveFraction: 0.15,
  limpFraction: 0.03,
  limpPowerFraction: 0.35,
  peakEfficiency: 0.4,
  lightLoadEfficiency: 0.21,
  // 0.7 l/h at idle.
  idleDrawMjPerSecond: 0.00665,
  regenerativeBrakingFraction: 0,
} as const;

/**
 * The thermal model.
 *
 * Sized so that a stock car driven normally never sees a threshold, and a stock car
 * held flat out on a hot day creeps toward 110 °C and starts pulling a little power —
 * present, not punishing. The same numbers under a 400 kW build cook properly, which
 * is the point: heat is what stops "more power" from being free (§7A).
 *
 * Every cooling figure is per kelvin of excess over ambient, with a ram-air term per
 * m/s of road speed. That is why sitting in traffic is the hot case and why backing
 * off actually recovers — both of which a player works out without being told.
 */
const thermal = {
  // Block, head and eight litres of coolant.
  engineHeatCapacityKjPerK: 110,
  engineCoolingKwPerK: 0.55,
  engineCoolingRamKwPerKPerMs: 0.03,
  engineOperatingC: 92,
  engineDerateStartC: 112,
  engineDerateFullC: 128,
  engineMaxDerate: 0.3,

  // Four cast-iron discs, about 7 kg each.
  brakeHeatCapacityKjPerK: 14,
  brakeCoolingKwPerK: 0.05,
  brakeCoolingRamKwPerKPerMs: 0.006,
  /*
   * Organic street pads. One stop from 108 km/h puts 684 kJ into 14 kJ/K of disc,
   * which is a 49 K rise — so fade is about six or seven hard stops back to back, and
   * a single enthusiastic one is free. Race pads move both thresholds up by more than
   * half, which is what a track-day player is actually buying.
   */
  brakeFadeStartC: 320,
  brakeFadeFullC: 560,
  brakeMaxFade: 0.5,

  tyreHeatCapacityKjPerK: 60,
  tyreCoolingKwPerK: 0.35,
  tyreCoolingRamKwPerKPerMs: 0.02,
  tyreOptimalC: 75,
  /*
   * A wide, forgiving window, which is what makes a road tyre a road tyre: cold on a
   * 20 °C morning it still has 94% of its grip, and it is up to temperature within a
   * minute of ordinary driving. A slick narrows this to a third of the width and is
   * genuinely dangerous on its first lap — the trade §7A is built on.
   */
  tyreWindowC: 45,
  tyreEdgeGripFraction: 0.95,
} as const;

/** Where the setup sliders sit on a car straight off the showroom floor. */
const defaultSetup = {
  // 2019 Camry LE ground clearance: 5.7 in (145 mm).
  rideHeightM: 0.145,
  // Door-jamb cold inflation spec: 35 psi (~2.4 bar).
  tyrePressureBar: 2.4,
  differentialLock: 0,
  aeroBalance: 0.5,
  finalDriveTrim: 1,
} as const;

const suspensionLayout = {
  front: 'MacPherson strut',
  rear: 'Multi-link',
} as const;

const electronics = {
  abs: true,
  tractionControl: true,
} as const;

/**
 * Sprite geometry, on the shared `sedan` canvas contract.
 *
 * Wheel centres and attachment points are declared here and validated against the
 * generated artwork; every modular part for this vehicle aligns to them.
 */
const sprite = {
  sizeClass: 'sedan',
  canvasWidth: SEDAN_CONTRACT.canvasWidth,
  canvasHeight: SEDAN_CONTRACT.canvasHeight,
  origin: { x: SEDAN_CONTRACT.originX, y: SEDAN_CONTRACT.originY },
  /*
   * Every number below is measured off the cut artwork rather than chosen, because the
   * artwork is a reduction of the reference artwork onto this grid: 4.88 m
   * of car at 64 px/m is 312 px, the 2.82 m wheelbase is 180 px, and the reference's own
   * wheelbase came out 4% long and was corrected by a monotone warp before anything was
   * measured. The car spans columns 100..411 and rows 130..213, with the tyres reaching
   * the contact line at 224.
   */
  wheelCentres: [
    { x: 348, y: 203 },
    { x: 168, y: 203 },
  ],
  /*
   * Attachment points, one per slot this car has.
   *
   * These used to be hand-measured off a reference image. They are now the **centroid of
   * the part's own pixels** in the cut, which is both derived and stable: a part that
   * gets recut moves its own anchor with it, and there is no second set of numbers that
   * can drift away from the artwork. The handful of slots with no stock part — a brake
   * disc is only visible once it is oversized, a blower only exists on a car somebody has
   * built — keep their measured position, doubled with the rest of the contract.
   *
   * Keyed by `PartSlot`, so a part declaring `anchor: 'front_bumper'` is checked against
   * the point of that name and a typo cannot compile.
   */
  attachmentPoints: {
    front_bumper: { x: 387, y: 195 },
    grille: { x: 403, y: 196 },
    rear_bumper: { x: 123, y: 191 },
    rear_diffuser: { x: 109, y: 200 },
    side_skirt: { x: 258, y: 209 },
    widebody: { x: 226, y: 173 },
    door: { x: 250, y: 182 },
    hood: { x: 369, y: 167 },
    roof: { x: 216, y: 142 },
    pillar: { x: 224, y: 148 },
    window: { x: 240, y: 149 },
    mirror: { x: 300, y: 161 },
    spoiler: { x: 116, y: 156 },
    taillight: { x: 117, y: 166 },
    headlight: { x: 385, y: 176 },
    /*
     * `wheel`, `brake_caliper` and `brakes` share the front axle deliberately: the wheel
     * sprite is authored on its own square canvas with the axle at the centre and drawn
     * twice, and a caliper and a disc live inside the same rim.
     */
    wheel: { x: 348, y: 203 },
    brake_caliper: { x: 348, y: 203 },
    brakes: { x: 348, y: 203 },
    exhaust: { x: 108, y: 208 },
    front_splitter: { x: 404, y: 212 },
    neon: { x: 256, y: 220 },
    decal: { x: 248, y: 180 },
    accessory: { x: 232, y: 128 },
    forced_induction: { x: 360, y: 160 },
    body_kit: { x: 256, y: 188 },
  },
  /*
   * The body's own lower edge, which is not the contact line: the bumpers reach row 213
   * and the tyres carry on to 224. Eleven pixels of ground clearance, which is 0.17 m.
   */
  bodyBaselineY: 213,
  /*
   * Hip points of the two seats the glass shows, placed so each head lands in the middle
   * of its pane rather than behind a pillar: the driver in the front door glass, behind
   * the wheel, and one passenger in the rear door glass. Both sit about half a metre off
   * the road, a saloon's seat height, which puts a 1.75 m driver's crown just under the
   * roof lining.
   */
  seatPoints: {
    driver: { x: 264, y: 191 },
    passenger: { x: 216, y: 191 },
  },
} as const;

/**
 * Front-facing is to the **right** in the base artwork, but nothing may assume it:
 * the left-facing sprite is the mirrored base plus a transition animation
 *.
 */
const ratings = computeVehicleRatings({
  chassis,
  engine,
  transmission,
  tyres,
  driveType: 'fwd',
  differential,
  powertrain,
});

export const VEHICLE_SEDAN_001: VehicleModel = Object.freeze({
  id: 'vehicle_sedan_001',
  displayName: 'Seiran',
  modelYear: 2019,
  driverSide: 'left',
  manufacturer: 'touya',
  category: 'sedan',
  vehicleClass: classForTotalRating(ratings.total),
  driveType: 'fwd',
  chassis,
  engine,
  transmission,
  tyres,
  carstasy,
  powertrain,
  induction,
  differential,
  nitrous: null,
  energy,
  thermal,
  suspensionLayout,
  electronics,
  sprite,
  ratings,
  // 5-seater mid-size sedan: driver + front passenger + 3-across rear bench.
  seats: { driver: 1, passenger: 4 },
  defaultSetup,
  /*
   * The *drawn panels* are shut. Every one on this car is cut from one drawing, so an
   * aftermarket panel is not a shape laid over a finished car — it has to fill the same
   * region of the same silhouette, and none of them has been drawn for this cut yet.
   * Fitting one would leave a hole where the factory panel used to be. Only stock
   * artwork exists so far for every body slot with a sprite of its own: bumpers,
   * bonnet, roof, spoiler, lights, mirrors, the wheel and the glass.
   *
   * This does not touch the body-group slots that draw nothing — paint colour, window
   * tint, the finish, the chassis, the seats, the interior — `checkPartFit` never
   * applies the lock to them at all, because there is no panel for them to be missing.
   * A Seiran can already be repainted, retinted and lightened; it just cannot wear
   * somebody else's bumper yet.
   *
   * The performance side is untouched by any of that: it changes numbers, not pixels.
   */
  modifiableGroups: ['performance'] as const,
  stockParts: SEDAN_001_STOCK_PARTS,
  priceCredits: 24000,
});
