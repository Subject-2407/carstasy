/**
 * The longitudinal tyre model (P1-T3).
 *
 * Slip ratio in, force out. Modelling slip explicitly — rather than clamping
 * acceleration to a grip limit — is what makes wheelspin, lockup, engine flare and
 * the loss of grip past the peak all emerge from one mechanism instead of being three
 * separate special cases. It is also what gives the debug HUD a real number to show
 * while the car is being tuned.
 *
 * The force curve is built from `+ - * /` and `Math.abs` only. A Pacejka magic
 * formula would need `Math.sin` and `Math.atan`, neither of which is specified to be
 * bit-identical across JavaScript engines, and client prediction has to agree with
 * server authority exactly (CLAUDE.md invariant 2).
 */

import { DriveType } from '@carstasy/shared-types';
import type { ChassisSpec, TyreSpec } from '@carstasy/shared-types';
import { AIR_DENSITY_KGM3, GRAVITY_MS2 } from '@carstasy/game-data';

/**
 * Speed used in the slip-ratio denominator when the car is barely moving.
 *
 * The textbook definition divides by road speed, which goes to infinity at a
 * standstill — exactly when a launch is happening. Blending in a reference speed
 * keeps slip finite and well behaved from rest, at the cost of understating slip at
 * walking pace, which is not a regime anyone can feel.
 */
export const SLIP_REFERENCE_SPEED_MS = 2;

/** Slip beyond this is meaningless; clamped so a spinning wheel cannot produce NaN. */
export const MAX_SLIP_RATIO = 5;

/**
 * Longitudinal slip ratio of the driven wheels.
 *
 * Positive means the wheels are outrunning the road (wheelspin under power), negative
 * means the road is outrunning the wheels (lockup under braking).
 */
export function computeSlipRatio(wheelSurfaceSpeedMs: number, velocityMs: number): number {
  const reference = Math.max(Math.abs(velocityMs), SLIP_REFERENCE_SPEED_MS);
  const slip = (wheelSurfaceSpeedMs - velocityMs) / reference;
  return slip > MAX_SLIP_RATIO ? MAX_SLIP_RATIO : slip < -MAX_SLIP_RATIO ? -MAX_SLIP_RATIO : slip;
}

export interface TyreForceInput {
  slipRatio: number;
  /** Vertical load on the driven wheels, newtons. */
  normalLoadN: number;
  /** Peak friction coefficient after surface and weather have been applied. */
  peakFrictionCoefficient: number;
  peakSlipRatio: number;
  /** How sharply the tyre falls away past its peak. A tyre construction property. */
  postPeakFalloffSharpness: number;
  /** Fraction of peak retained in a full slide. A *surface* property. */
  slidingGripRatio: number;
}

/**
 * Normalised force as a fraction of peak, for a slip ratio expressed in units of
 * `peakSlipRatio`.
 *
 * Below the peak: `s * (2 - |s|)`, which is zero at zero, exactly 1 at the peak, and
 * has a steep initial slope — a tyre resists a small slip very stiffly.
 *
 * Past the peak: decays toward the surface's sliding fraction. That decay is what
 * makes a slide *cost* something and makes recovery a real skill, rather than grip
 * simply saturating and staying there.
 */
export function normalisedTyreForce(
  normalisedSlip: number,
  postPeakFalloffSharpness: number,
  slidingGripRatio: number,
): number {
  const magnitude = Math.abs(normalisedSlip);
  const sign = normalisedSlip < 0 ? -1 : 1;

  if (magnitude <= 1) {
    return normalisedSlip * (2 - magnitude);
  }

  const excess = magnitude - 1;
  const decay = Math.min(1, excess * postPeakFalloffSharpness);
  return sign * (1 - (1 - slidingGripRatio) * decay);
}

/** Longitudinal tyre force in newtons. Positive accelerates the car in `+x`. */
export function computeLongitudinalForce(input: TyreForceInput): number {
  if (input.normalLoadN <= 0 || input.peakSlipRatio <= 0) return 0;

  const normalisedSlip = input.slipRatio / input.peakSlipRatio;
  const fraction = normalisedTyreForce(
    normalisedSlip,
    input.postPeakFalloffSharpness,
    input.slidingGripRatio,
  );
  return input.peakFrictionCoefficient * input.normalLoadN * fraction;
}

/** Which axle drives, and which one merely carries load and brakes. */
export interface AxleLoads {
  /** Vertical load on the driven wheels, newtons. */
  drivenN: number;
  /** Vertical load on the non-driven wheels, newtons. Zero for all-wheel drive. */
  nonDrivenN: number;
}

/**
 * Static and dynamic vertical load on each axle.
 *
 * Accelerating shifts load rearward. A rear-driven car therefore *gains* grip as it
 * accelerates and a front-driven car *loses* it, which is the single biggest
 * difference in how the two launch and is why this cannot be a constant.
 *
 * `accelerationMs2` is the previous tick's value. Solving load and acceleration
 * simultaneously would need an iteration inside the step; one tick of lag at 60 Hz is
 * imperceptible and keeps the step a straight line, which matters for determinism.
 */
export function computeAxleLoads(
  chassis: ChassisSpec,
  driveType: DriveType,
  accelerationMs2: number,
  velocityMs: number,
): AxleLoads {
  const weightN = chassis.massKg * GRAVITY_MS2;
  // Downforce, if the vehicle has any. Zero for a road car.
  const aeroLoadN =
    0.5 * AIR_DENSITY_KGM3 * chassis.liftCoefficient * chassis.dragAreaM2 * velocityMs * velocityMs;
  const totalN = weightN + aeroLoadN;

  if (driveType === DriveType.Awd) {
    // Every wheel drives, so the whole vehicle weight is available and load transfer
    // between axles cannot change the total.
    return { drivenN: totalN, nonDrivenN: 0 };
  }

  const transferN = (chassis.massKg * accelerationMs2 * chassis.centreOfGravityHeightM) /
    chassis.wheelbaseM;

  const driveIsRear = driveType === DriveType.Rwd;
  const staticDrivenN = totalN * chassis.drivenAxleWeightFraction;
  const drivenN = staticDrivenN + (driveIsRear ? transferN : -transferN);
  const nonDrivenN = totalN - drivenN;

  // A wheel can unload completely but never pull down on the road.
  return {
    drivenN: drivenN < 0 ? 0 : drivenN,
    nonDrivenN: nonDrivenN < 0 ? 0 : nonDrivenN,
  };
}

/** Combined rotational inertia of the driven wheels and the driveline behind them. */
export function wheelSideInertia(tyres: TyreSpec, drivelineInertiaKgM2: number): number {
  return tyres.inertiaKgM2 + drivelineInertiaKgM2;
}
