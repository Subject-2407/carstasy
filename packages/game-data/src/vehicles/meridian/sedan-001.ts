/**
 * `vehicle_sedan_001` — the launch vehicle.
 *
 * Modelled on `docs/references/ref_vehicle_sedan_2019camry_side.png`: a front-wheel
 * drive family sedan, given a six-speed manual because manual transmission is the
 * core skill mechanic (SRS §12).
 *
 * This TypeScript file is the **single source of truth** for the model. It is data,
 * not code — no logic lives here — and `assets/vehicles/meridian/vehicle_sedan_001/metadata/`
 * is generated from it by `tools/asset-forge` rather than hand-written, so the
 * on-disk metadata the validator checks and the spec the physics runs cannot drift
 * apart. Being TypeScript rather than JSON also keeps it importable by the headless
 * physics package, which cannot read files.
 */

import type { VehicleModel } from '@carstasy/shared-types';
import { getVehicleSpriteContract } from '../../constants.js';
import { classForTotalRating, computeVehicleRatings } from '../../ratings.js';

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
  // No perfect shift while the driven wheels are spinning: the reward is for using
  // the drivetrain well, not for wasting it (SRS §12.5).
  maxSlipRatio: 0.18,
  torqueRecoveryFraction: 0.7,
  rewardDurationSeconds: 0.8,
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
   */
  attachmentPoints: {
    frontBumper: { x: 99, y: 50 },
    rearBumper: { x: 26, y: 50 },
    sideSkirt: { x: 64, y: 52 },
    hood: { x: 90, y: 42 },
    spoiler: { x: 30, y: 39 },
    roof: { x: 58, y: 33 },
    headlight: { x: 96, y: 45 },
    taillight: { x: 26, y: 41 },
    exhaust: { x: 27, y: 52 },
    mirror: { x: 77, y: 39 },
  },
  bodyBaselineY: 53,
} as const;

/**
 * Front-facing is to the **right** in the base artwork, but nothing may assume it:
 * the left-facing sprite is the mirrored base plus a transition animation
 * (CLAUDE.md invariant 4).
 */
const ratings = computeVehicleRatings({ chassis, engine, transmission, tyres });

export const VEHICLE_SEDAN_001: VehicleModel = Object.freeze({
  id: 'vehicle_sedan_001',
  displayName: 'Meridian 25',
  manufacturer: 'meridian',
  category: 'sedan',
  vehicleClass: classForTotalRating(ratings.total),
  driveType: 'fwd',
  chassis,
  engine,
  transmission,
  tyres,
  perfectShift,
  sprite,
  ratings,
  seats: { driver: 1, passenger: 3 },
  priceCredits: 24000,
});
