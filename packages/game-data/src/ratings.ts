/**
 * Deriving vehicle ratings from the physics spec.
 *
 * Ratings are computed, never hand-authored. If they were typed
 * in by hand, fitting a performance upgrade would change how a car drives without
 * changing what its stats claim — and the garage screen would start lying.
 *
 * P5-T5 formalises the rating system with per-aspect breakdowns and class
 * assignment; this is the derivation the Phase 1 car needs, built from the same
 * inputs so the numbers stay honest in the meantime.
 */

import type {
  ChassisSpec,
  DifferentialSpec,
  DriveType,
  EnginePlacement,
  EngineSpec,
  InductionSpec,
  PowertrainSpec,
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
  /**
   * Which axle is driven.
   *
   * Declared rather than inferred. This used to be guessed from
   * `drivenAxleWeightFraction < 0.5`, which is right for a transverse front-drive
   * saloon and wrong for everything else: a rear-drive car with 55% of its weight over
   * the back axle got the load-transfer sign backwards, and every all-wheel-drive car
   * was simply misread. The value was always on the model — the rating was just never
   * handed it, and a drivetrain conversion would have made that visible immediately.
   */
  driveType: DriveType;
  /**
   * What the differential lets the driven axle actually use.
   *
   * A launch figure that ignored it would claim an open-diff car and a plate-LSD car
   * accelerate identically, which is the most obvious thing a driver feels after
   * fitting one.
   */
  differential: DifferentialSpec;
  /** Optional forced-induction spec so boosted builds reflect their real output. */
  induction?: InductionSpec;
  /** Optional powertrain metadata (`placement`) so mid/front/rear polar inertia reflects in handling. */
  powertrain?: Pick<PowertrainSpec, 'placement'>;
}

/**
 * Resolve the static front-axle weight fraction (`0.2..0.8`) for any drivetrain.
 *
 * Uses explicit `chassis.frontWeightFraction` when present; otherwise infers from
 * `drivenAxleWeightFraction` (`fwd` = front, `rwd` = rear) or `enginePlacement` for AWD.
 */
export function resolveFrontWeightFraction(
  chassis: Pick<ChassisSpec, 'drivenAxleWeightFraction' | 'frontWeightFraction'>,
  driveType: DriveType,
  enginePlacement: EnginePlacement = 'front',
): number {
  if (chassis.frontWeightFraction !== undefined) {
    return Math.min(0.8, Math.max(0.2, chassis.frontWeightFraction));
  }
  if (driveType === 'fwd') return Math.min(0.8, Math.max(0.2, chassis.drivenAxleWeightFraction));
  if (driveType === 'rwd') return Math.min(0.8, Math.max(0.2, 1 - chassis.drivenAxleWeightFraction));
  // AWD without explicit frontWeightFraction: infer sensible static balance from engine bay.
  if (enginePlacement === 'rear') return 0.42;
  if (enginePlacement === 'mid') return 0.46;
  return 0.56;
}

const steadyBoostScale = (induction: InductionSpec | undefined, rpm: number): number => {
  if (induction === undefined || induction.peakBoostBar <= 0) return 1;
  const band = Math.max(1, induction.spoolThresholdRpm * 0.5);
  const authority = clamp01((rpm - induction.spoolThresholdRpm) / band);
  return 1 + (induction.peakTorqueScale - 1) * authority;
};

const torqueAt = (engine: EngineSpec, rpm: number, induction?: InductionSpec): number =>
  samplePiecewiseLinear(
    engine.torqueCurve,
    rpm,
    (point) => point.rpm,
    (point) => point.torqueNm,
  ) * steadyBoostScale(induction, rpm);

/** Peak crankshaft power in watts, found by sampling the curve. */
export function computePeakPowerW(engine: EngineSpec, induction?: InductionSpec): number {
  let best = 0;
  for (let rpm = engine.idleRpm; rpm <= engine.redlineRpm; rpm += 50) {
    const power = (torqueAt(engine, rpm, induction) * rpm * Math.PI) / 30;
    if (power > best) best = power;
  }
  return best;
}

/**
 * Top speed in m/s, whichever limit bites first.
 *
 * Sweeps every forward gear rather than only the highest one: modern multi-speed
 * gearboxes (such as an 8-speed automatic) use tall overdrive top gears for highway
 * economy, so true top speed is often reached in a lower direct-drive gear. A factory
 * electronic speed governor (`engine.speedLimiterKph`) caps the result if lower.
 */
export function computeTopSpeedMs(inputs: RatingInputs): {
  topSpeedMs: number;
  limitedBy: 'gearing' | 'drag' | 'limiter';
} {
  const { chassis, engine, transmission, tyres, induction } = inputs;

  let bestSpeedMs = 0;
  let bestLimitedBy: 'gearing' | 'drag' = 'drag';

  for (const gearRatio of transmission.forwardRatios) {
    const totalRatio = gearRatio * transmission.finalDriveRatio;
    if (totalRatio <= 0) continue;

    const gearLimitedMs = ((engine.redlineRpm * Math.PI) / 30 / totalRatio) * tyres.radiusM;

    // Highest speed at which available wheel power still exceeds drag plus rolling
    // resistance. Swept rather than solved: the torque curve is piecewise linear, so
    // there is no closed form, and a sweep is exact enough for a 0-100 rating.
    let dragLimitedMs = 0;
    let sweptToRedline = false;
    for (let speed = 1; speed <= 140; speed += 0.25) {
      const wheelRpm = radPerSecondToRpm(speed / tyres.radiusM);
      const engineRpm = wheelRpm * totalRatio;
      if (engineRpm > engine.redlineRpm) {
        sweptToRedline = true;
        break;
      }

      const wheelPower =
        ((torqueAt(engine, engineRpm, induction) * engineRpm * Math.PI) / 30) *
        transmission.drivetrainEfficiency;
      const dragPower = 0.5 * AIR_DENSITY_KGM3 * chassis.dragAreaM2 * speed * speed * speed;
      const rollingPower =
        tyres.rollingResistanceCoefficient * chassis.massKg * GRAVITY_MS2 * speed;

      if (wheelPower > dragPower + rollingPower) dragLimitedMs = speed;
      else break;
    }

    /*
     * The sweep stops either because power ran out or because the revs did, and only the
     * first of those is a drag limit. Without `sweptToRedline` a gear-limited car
     * reported "drag": the sweep halts one 0.25 m/s step short of the gearing limit, and
     * a value that close but lower still compares as smaller.
     */
    const gearIsLimit = sweptToRedline || dragLimitedMs <= 0 || dragLimitedMs >= gearLimitedMs;
    const candidateSpeedMs = gearIsLimit ? gearLimitedMs : dragLimitedMs;
    if (candidateSpeedMs > bestSpeedMs) {
      bestSpeedMs = candidateSpeedMs;
      bestLimitedBy = gearIsLimit ? 'gearing' : 'drag';
    }
  }

  if (
    engine.speedLimiterKph !== undefined &&
    engine.speedLimiterKph !== null &&
    engine.speedLimiterKph > 0
  ) {
    const limiterMs = engine.speedLimiterKph / 3.6;
    if (limiterMs < bestSpeedMs) {
      return { topSpeedMs: limiterMs, limitedBy: 'limiter' };
    }
  }

  return { topSpeedMs: bestSpeedMs, limitedBy: bestLimitedBy };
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
  const { chassis, engine, transmission, tyres, driveType, differential, induction } = inputs;
  const firstRatio = (transmission.forwardRatios[0] as number) * transmission.finalDriveRatio;

  // Engine limit at the torque peak (including steady-state boost), which a launch settles onto.
  let peakTorque = 0;
  for (const point of engine.torqueCurve) {
    const boosted = point.torqueNm * steadyBoostScale(induction, point.rpm);
    if (boosted > peakTorque) peakTorque = boosted;
  }
  const wheelForceN = (peakTorque * firstRatio * transmission.drivetrainEfficiency) / tyres.radiusM;
  const engineLimited = wheelForceN / chassis.massKg;

  // Traction limit with load transfer, solved for the acceleration that is
  // consistent with the load it itself produces.
  const weightN = chassis.massKg * GRAVITY_MS2;
  /*
   * All-wheel drive has the whole car's weight under it and no transfer to lose, which
   * is the entire reason it launches the way it does.
   */
  const isAllWheelDrive = driveType === 'awd';
  const staticLoadN = isAllWheelDrive ? weightN : weightN * chassis.drivenAxleWeightFraction;
  const transferPerMs2 = (chassis.massKg * chassis.centreOfGravityHeightM) / chassis.wheelbaseM;
  // Front-driven axles *lose* load under acceleration; rear-driven axles gain it.
  const signedTransfer = isAllWheelDrive
    ? 0
    : driveType === 'rwd'
      ? transferPerMs2
      : -transferPerMs2;

  // An open differential cannot use everything under the axle (§33).
  const usableGrip = tyres.peakFrictionCoefficient * differential.tractionFraction;
  const denominator = chassis.massKg - usableGrip * signedTransfer;
  const tractionLimited =
    denominator <= 0 ? engineLimited : (usableGrip * staticLoadN) / denominator;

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
   * Handling drives lane-change speed and turnaround agility, so it folds every real
   * weight and geometry factor into one honest 0-100 score:
   * - Grip per tonne (60%): tyre friction relative to kerb mass dominates.
   * - Wheelbase agility (15%): shorter wheelbase rotates more eagerly.
   * - Static balance & polar inertia (15%): 50/50 front/rear balance plus mid-engine
   *   centralised mass rotate faster than nose-heavy or rear-pendulum layouts.
   * - Centre of gravity height (10%): lower CG reduces roll and sharpens transitions.
   */
  const gripPerTonne = (inputs.tyres.peakFrictionCoefficient * 1000) / inputs.chassis.massKg;
  const wheelbaseFactor = clamp01((3.4 - inputs.chassis.wheelbaseM) / 1.2);
  const placement = inputs.powertrain?.placement ?? 'front';
  const frontWeight = resolveFrontWeightFraction(inputs.chassis, inputs.driveType, placement);
  const balanceScore = 1 - clamp01(Math.abs(frontWeight - 0.5) / 0.25);
  const placementScore = placement === 'mid' ? 1 : placement === 'front' ? 0.45 : 0.35;
  const balanceAndLayoutScore = balanceScore * 0.6 + placementScore * 0.4;
  const cgScore = clamp01((0.68 - inputs.chassis.centreOfGravityHeightM) / 0.42);
  // High-speed downforce-to-weight bonus (zero on stock road cars with liftCoefficient === 0).
  const refSpeedMs = 50;
  const refDownforceN =
    0.5 *
    AIR_DENSITY_KGM3 *
    Math.max(0, inputs.chassis.liftCoefficient) *
    inputs.chassis.dragAreaM2 *
    refSpeedMs *
    refSpeedMs;
  const aeroBonus = clamp01(refDownforceN / (inputs.chassis.massKg * GRAVITY_MS2) / 0.6) * 12;

  const handling = Math.min(
    100,
    Math.round(
      remapClamped(gripPerTonne, 0.35, 1.2, 0, 100) * 0.62 +
        wheelbaseFactor * 14 +
        balanceAndLayoutScore * 14 +
        cgScore * 10 +
        aeroBonus,
    ),
  );

  // Acceleration and handling are weighted highest: they are what a player feels
  // second to second, whereas top speed only matters on the longest straights.
  const total = Math.round(
    acceleration * 0.3 + handling * 0.3 + braking * 0.2 + topSpeed * 0.2,
  );

  return { topSpeed, acceleration, handling, braking, total };
}

/**
 * Performance tier from the total rating.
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
