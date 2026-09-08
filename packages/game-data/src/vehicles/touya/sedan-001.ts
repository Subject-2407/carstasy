/**
 * `vehicle_sedan_001` — the Touya Seiran, the launch vehicle.
 *
 * Modelled on `docs/references/ref_vehicle_sedan_2019camry_side.png`: a front-wheel
 * drive family sedan, given a six-speed manual because manual transmission is the
 * core skill mechanic (SRS §12).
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
import { classForTotalRating, computeVehicleRatings } from '../../ratings.js';
import { SEDAN_001_STOCK_PARTS } from '../../parts/stock-loadouts.js';

const SEDAN_CONTRACT = getVehicleSpriteContract('sedan');

/**
 * Wide-open-throttle torque, N*m.
 *
 * A broad naturally-aspirated curve with a defined sweet spot: 78% of peak is
 * already available at 2000 rpm so the car is tractable everywhere, but the band
 * from 3200 to 5800 is clearly the place to be. That shape is what makes gear
 * choice matter without making low revs feel broken — and it is what gives the
 * perfect-shift window something worth hitting.
 *
 * Peak power lands near 5800 rpm at roughly 138 kW (185 hp).
 */
const TORQUE_CURVE = [
  // Starts below idle so no part of the usable range is an extrapolated endpoint.
  { rpm: 700, torqueNm: 128 },
  { rpm: 800, torqueNm: 140 },
  { rpm: 1200, torqueNm: 168 },
  { rpm: 1600, torqueNm: 186 },
  { rpm: 2000, torqueNm: 199 },
  { rpm: 2500, torqueNm: 216 },
  { rpm: 3000, torqueNm: 232 },
  { rpm: 3200, torqueNm: 238 },
  { rpm: 3600, torqueNm: 247 },
  { rpm: 4200, torqueNm: 255 },
  { rpm: 4800, torqueNm: 251 },
  { rpm: 5400, torqueNm: 240 },
  { rpm: 5800, torqueNm: 231 },
  { rpm: 6200, torqueNm: 210 },
  { rpm: 6600, torqueNm: 188 },
  { rpm: 6800, torqueNm: 176 },
] as const;

const chassis = {
  massKg: 1520,
  wheelbaseM: 2.82,
  // Front-wheel drive, and a transverse engine puts the mass over the driven axle.
  drivenAxleWeightFraction: 0.61,
  centreOfGravityHeightM: 0.55,
  // Cd 0.30 x 2.4 m^2 frontal area.
  dragAreaM2: 0.72,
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
  // A stock steel monocoque is the reference every other body is measured against.
  structuralToughness: 1,
} as const;

const transmission = {
  type: 'manual',
  /*
   * Close ratios chosen so every upshift from the rev limiter lands back inside the
   * 3200-5800 band: 1st->2nd drops to 3784 rpm, and 5th->6th to 5580. A gearbox
   * that dropped the engine out of its band would make shifting well feel like a
   * punishment rather than a skill.
   */
  forwardRatios: [3.54, 2.16, 1.52, 1.18, 1.0, 0.9],
  reverseRatio: 3.17,
  finalDriveRatio: 4.06,
  // Comfortably above peak engine torque, so a locked clutch stays locked.
  clutchTorqueCapacityNm: 380,
  /*
   * 0.35 s of travel between open and locked: forgiving but stallable. A clumsy
   * launch above roughly 1200 rpm survives with a shudder, and dumping the clutch
   * at idle with no throttle stalls the engine.
   */
  clutchEngagementSeconds: 0.35,
  drivetrainEfficiency: 0.92,
  drivelineInertiaKgM2: 1.2,
} as const;

const engine = {
  idleRpm: 750,
  redlineRpm: 6800,
  maxRpm: 7100,
  stallRpm: 350,
  /*
   * Crank, flywheel and clutch assembly. A dual-mass flywheel on a 2.5 litre four is
   * around here; the original 0.22 was closer to a sports engine. Two things follow
   * from the extra mass, both wanted: the engine is harder to kill on a clumsy launch,
   * and it sweeps through the perfect-shift band in about 100 ms rather than 67 ms,
   * which is the difference between a demanding window and a twitchy one.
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
} as const;

const tyres = {
  radiusM: 0.325,
  // Both driven wheels combined.
  inertiaKgM2: 2.2,
  peakFrictionCoefficient: 1.05,
  peakSlipRatio: 0.12,
  postPeakFalloffSharpness: 0.5,
  rollingResistanceCoefficient: 0.012,
} as const;

/**
 * The "Carstasy!" window (SRS §12.5).
 *
 * Centred at 95.8% of the redline, about 6515 rpm, with a +/-4% (+/-272 rpm)
 * tolerance giving a 6243-6787 band that stops just short of the limiter.
 *
 * That centre is *derived*, not chosen. The optimal upshift point is where wheel
 * torque in the current gear falls to what the next gear delivers after the ratio
 * drop; for this curve and gearbox that is 6800, 6790, 6550, 6310 and 6140 rpm for
 * the five upshifts, averaging about 6520. Placing the window anywhere lower would
 * mean a player who ignored it entirely and simply shifted late went *faster* than
 * one who hit it every time — which would make the reward a punishment and the
 * mechanic pointless. Landing the window has to be the quickest way round.
 */
const perfectShift = {
  optimalRpmFraction: 0.958,
  rpmToleranceFraction: 0.04,
  maxClutchOpenSeconds: 0.25,
  minThrottleOnEngage: 0.6,
  /*
   * No perfect shift while the driven wheels are spinning: the reward is for using the
   * drivetrain well, not for wasting it (SRS §12.5).
   *
   * Raised from 0.18 when the differential stopped being free. An open diff puts only
   * 86% of the axle's grip on the road (§33), so the same well-judged upshift now leaves
   * fractionally more slip behind it than it did when the axle was implicitly locked —
   * and at 0.18 that cost a perfectly-aimed second-gear shift its reward. The window is
   * meant to be demanding, not to punish the car for having the differential it has.
   */
  maxSlipRatio: 0.2,
  torqueRecoveryFraction: 0.7,
  rewardDurationSeconds: 0.8,
} as const;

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
 * A 60-litre petrol tank (Vehicle Feature Design §9.1).
 *
 * 2052 MJ is 60 litres at petrol's 34.2 MJ/l. The two efficiency figures are what
 * make the tank behave like a tank rather than a countdown: at a motorway cruise the
 * engine is at roughly a tenth of its load and its efficiency is close to
 * `lightLoadEfficiency`, which works out to about 700 km — a long session, not a
 * chore. Driven hard it is nearer peak efficiency but burning five times the fuel, so
 * an evening of full-throttle pulls really does empty it.
 *
 * The reserve is deliberately generous. `limpFraction` leaves 3% of the tank as a
 * crawl rather than a dead stop, because running out at speed in a lane, with no
 * warning and no way to move, is the least fun failure a driving game has available.
 */
const energy = {
  capacityMj: 2052,
  reserveFraction: 0.15,
  limpFraction: 0.03,
  limpPowerFraction: 0.35,
  peakEfficiency: 0.34,
  /*
   * A throttled petrol engine ambling along is fighting its own intake vacuum, and
   * about half its peak efficiency is a fair figure for it. Diesels and electric
   * motors set these two numbers much closer together, which is exactly why they sip
   * fuel in traffic and this does not.
   */
  lightLoadEfficiency: 0.17,
  // 0.7 l/h at idle.
  idleDrawMjPerSecond: 0.00665,
  regenerativeBrakingFraction: 0,
} as const;

/**
 * The thermal model (Vehicle Feature Design §10).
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
  rideHeightM: 0.14,
  tyrePressureBar: 2.3,
  differentialLock: 0,
  aeroBalance: 0.5,
  finalDriveTrim: 1,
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
  // 4.88 m body at 16 px/m is 78 px; the 2.82 m wheelbase is 45 px.
  /*
   * Axle positions measured off the reference: the front axle sits at 0.815 of body
   * length from the tail and the rear at 0.215, which at 16 px/m puts them 46 px
   * apart — the 2.82 m wheelbase to within one pixel, so they are declared at the 45
   * px the physics actually uses. y is one tyre radius above the ground-contact origin.
   */
  wheelCentres: [
    { x: 87, y: 51 },
    { x: 42, y: 51 },
  ],
  /*
   * Attachment points, every one measured off the reference and expressed in canvas
   * rows: the body spans rows 33 (roof) to 53 (sill) with the beltline at 40.
   *
   * These are where *parts* land, so they follow the artwork exactly. The headlight in
   * particular cannot simply sit at the front edge — the reference's nose falls away
   * over its last two columns, so a lens at x 101 would float above the bonnet.
   *
   * Keyed by `PartSlot`, so a part declaring `anchor: 'front_bumper'` is checked
   * against the point of that name and a typo cannot compile. `wheel` and
   * `brake_caliper` deliberately share the front wheel centre: the wheel sprite is
   * authored at that position on the full canvas and drawn twice with the axle offset
   * between them, and a caliper lives inside the same rim.
   */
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
    /*
     * Three mounts with nothing stock attached to them, which is exactly why they have to
     * be declared: a brake disc is only visible once it is oversized, a blower only exists
     * on a car somebody has built, and a body kit is by definition not standard. Without a
     * point here those parts would have nowhere to align to and `checkPartFit` would
     * correctly refuse them.
     */
    brakes: { x: 87, y: 51 },
    forced_induction: { x: 90, y: 40 },
    body_kit: { x: 64, y: 47 },
  },
  bodyBaselineY: 53,
} as const;

/**
 * Front-facing is to the **right** in the base artwork, but nothing may assume it:
 * the left-facing sprite is the mirrored base plus a transition animation
 * (CLAUDE.md invariant 4).
 */
const ratings = computeVehicleRatings({
  chassis,
  engine,
  transmission,
  tyres,
  driveType: 'fwd',
  differential,
});

export const VEHICLE_SEDAN_001: VehicleModel = Object.freeze({
  id: 'vehicle_sedan_001',
  displayName: 'Seiran',
  manufacturer: 'touya',
  category: 'sedan',
  vehicleClass: classForTotalRating(ratings.total),
  driveType: 'fwd',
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
  stockParts: SEDAN_001_STOCK_PARTS,
  priceCredits: 24000,
});
