/**
 * Deriving vehicle ratings from the physics spec.
 *
 * Ratings are computed, never hand-authored (SRS §11 additional). If they were typed
 * in by hand, fitting a performance upgrade would change how a car drives without
 * changing what its stats claim — and the garage screen would start lying.
 *
 * P5-T5 formalises the rating system with per-aspect breakdowns and class
 * assignment; this is the derivation the Phase 1 car needs, built from the same
 * inputs so the numbers stay honest in the meantime.
 */

import type {
  ChassisSpec,
  EngineSpec,
  TransmissionSpec,
  TyreSpec,
  VehicleClass,
  VehicleRatings,
} from '@carstasy/shared-types';
import { clamp01, radPerSecondToRpm, remapClamped, samplePiecewiseLinear } from '@carstasy/utilities';
import { AIR_DENSITY_KGM3, GRAVITY_MS2 } from './constants.js';

export interface RatingInputs {
  chassis: ChassisSpec;
  engine: EngineSpec;
  transmission: TransmissionSpec;
  tyres: TyreSpec;
}

const torqueAt = (engine: EngineSpec, rpm: number): number =>
  samplePiecewiseLinear(
    engine.torqueCurve,
    rpm,
    (point) => point.rpm,
    (point) => point.torqueNm,
  );

/** Peak crankshaft power in watts, found by sampling the curve. */
export function computePeakPowerW(engine: EngineSpec): number {
  let best = 0;
  for (let rpm = engine.idleRpm; rpm <= engine.redlineRpm; rpm += 50) {
    const power = (torqueAt(engine, rpm) * rpm * Math.PI) / 30;
    if (power > best) best = power;
  }
  return best;
}

/**
 * Top speed in m/s, whichever limit bites first.
 *
 * A car can be *gear limited* (hits the rev limiter in top gear) or *drag limited*
 * (runs out of power first). Reporting the lower of the two is the only honest
 * answer, and which one it is changes how the car feels at speed.
 */
export function computeTopSpeedMs(inputs: RatingInputs): {
  topSpeedMs: number;
  limitedBy: 'gearing' | 'drag';
} {
  const { chassis, engine, transmission, tyres } = inputs;
  const topRatio =
    (transmission.forwardRatios[transmission.forwardRatios.length - 1] as number) *
    transmission.finalDriveRatio;

  const gearLimitedMs = ((engine.redlineRpm * Math.PI) / 30 / topRatio) * tyres.radiusM;

  // Highest speed at which available wheel power still exceeds drag plus rolling
  // resistance. Swept rather than solved: the torque curve is piecewise linear, so
  // there is no closed form, and a sweep is exact enough for a 0-100 rating.
  let dragLimitedMs = 0;
  for (let speed = 1; speed <= 140; speed += 0.25) {
    const wheelRpm = radPerSecondToRpm(speed / tyres.radiusM);
    const engineRpm = wheelRpm * topRatio;
    if (engineRpm > engine.redlineRpm) break;

    const wheelPower =
      ((torqueAt(engine, engineRpm) * engineRpm * Math.PI) / 30) * transmission.drivetrainEfficiency;
    const dragPower = 0.5 * AIR_DENSITY_KGM3 * chassis.dragAreaM2 * speed * speed * speed;
    const rollingPower =
      tyres.rollingResistanceCoefficient * chassis.massKg * GRAVITY_MS2 * speed;

    if (wheelPower > dragPower + rollingPower) dragLimitedMs = speed;
    else break;
  }

  return dragLimitedMs > 0 && dragLimitedMs < gearLimitedMs
    ? { topSpeedMs: dragLimitedMs, limitedBy: 'drag' }
    : { topSpeedMs: gearLimitedMs, limitedBy: 'gearing' };
}

/**
 * Peak longitudinal acceleration in m/s^2, in first gear.
 *
 * Takes the lower of what the engine can deliver and what the driven axle can grip,
 * including load transfer. That distinction is the whole character of a car's launch:
 * a traction-limited launch rewards throttle control, an engine-limited one does not.
 */
export function computeLaunchAccelerationMs2(inputs: RatingInputs): {
  accelerationMs2: number;
  limitedBy: 'engine' | 'traction';
} {
  const { chassis, engine, transmission, tyres } = inputs;
  const firstRatio = (transmission.forwardRatios[0] as number) * transmission.finalDriveRatio;

  // Engine limit at the torque peak, which is what a launch settles onto.
  let peakTorque = 0;
  for (const point of engine.torqueCurve) {
    if (point.torqueNm > peakTorque) peakTorque = point.torqueNm;
  }
  const wheelForceN = (peakTorque * firstRatio * transmission.drivetrainEfficiency) / tyres.radiusM;
  const engineLimited = wheelForceN / chassis.massKg;

  // Traction limit with load transfer, solved for the acceleration that is
  // consistent with the load it itself produces.
  const weightN = chassis.massKg * GRAVITY_MS2;
  const staticLoadN = weightN * chassis.drivenAxleWeightFraction;
  const transferPerMs2 = (chassis.massKg * chassis.centreOfGravityHeightM) / chassis.wheelbaseM;
  // Front-driven axles *lose* load under acceleration; rear-driven axles gain it.
  const isRearDriven = chassis.drivenAxleWeightFraction < 0.5;
  const signedTransfer = isRearDriven ? transferPerMs2 : -transferPerMs2;

  const denominator = chassis.massKg - tyres.peakFrictionCoefficient * signedTransfer;
  const tractionLimited =
    denominator <= 0
      ? engineLimited
      : (tyres.peakFrictionCoefficient * staticLoadN) / denominator;

  return tractionLimited < engineLimited
    ? { accelerationMs2: tractionLimited, limitedBy: 'traction' }
    : { accelerationMs2: engineLimited, limitedBy: 'engine' };
}

/** Peak deceleration in g, capped by available grip on all four wheels. */
export function computeBrakingG(inputs: RatingInputs): number {
  const { chassis, tyres } = inputs;
  const brakeForceN = chassis.maxBrakeTorqueNm / tyres.radiusM;
  const gripForceN = tyres.peakFrictionCoefficient * chassis.massKg * GRAVITY_MS2;
  return Math.min(brakeForceN, gripForceN) / (chassis.massKg * GRAVITY_MS2);
}

/**
 * Derive the 0-100 ratings.
 *
 * The mapping ranges are the span the game's roster is expected to cover, so a
 * D-class shopping car sits near 0 and an S-class hypercar near 100. They are
 * deliberately generous at the top: a launch vehicle should not read as 90/100.
 */
export function computeVehicleRatings(inputs: RatingInputs): VehicleRatings {
  const { topSpeedMs } = computeTopSpeedMs(inputs);
  const { accelerationMs2 } = computeLaunchAccelerationMs2(inputs);
  const brakingG = computeBrakingG(inputs);

  const topSpeed = Math.round(remapClamped(topSpeedMs, 28, 110, 0, 100));
  const acceleration = Math.round(remapClamped(accelerationMs2, 2.5, 14, 0, 100));
  const braking = Math.round(remapClamped(brakingG, 0.6, 1.6, 0, 100));

  /*
   * Handling drives how quickly the vehicle can move between lanes (SRS §11
   * additional), so it is dominated by how much grip there is per kilogram of car,
   * with a shorter wheelbase helping it change lanes more eagerly.
   */
  const gripPerTonne = (inputs.tyres.peakFrictionCoefficient * 1000) / inputs.chassis.massKg;
  const wheelbaseFactor = clamp01((3.4 - inputs.chassis.wheelbaseM) / 1.2);
  const handling = Math.round(
    remapClamped(gripPerTonne, 0.35, 1.2, 0, 100) * 0.75 + wheelbaseFactor * 25,
  );

  // Acceleration and handling are weighted highest: they are what a player feels
  // second to second, whereas top speed only matters on the longest straights.
  const total = Math.round(
    acceleration * 0.3 + handling * 0.3 + braking * 0.2 + topSpeed * 0.2,
  );

  return { topSpeed, acceleration, handling, braking, total };
}

/**
 * Performance tier from the total rating (SRS §11 additional).
 *
 * Bands are even fifths of the 0-100 scale, so a class is always the direct
 * consequence of the physics spec a vehicle was built from — never a separate
 * label that a later tuning pass could leave stale (see `computeVehicleRatings`).
 */
export function classForTotalRating(total: number): VehicleClass {
  if (total >= 80) return 'S';
  if (total >= 60) return 'A';
  if (total >= 40) return 'B';
  if (total >= 20) return 'C';
  return 'D';
}
