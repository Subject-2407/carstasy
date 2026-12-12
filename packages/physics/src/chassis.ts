/**
 * Chassis-level longitudinal forces (P1-T3): drag, rolling resistance, brakes and
 * road gradient.
 *
 * Everything here is a force or torque on the vehicle as a whole. The tyre model
 * handles what the driven wheels can actually put down; this handles everything
 * trying to slow the car.
 */

import { DriveType } from '@carstasy/shared-types';
import type { ChassisSpec, TyreSpec } from '@carstasy/shared-types';
import { AIR_DENSITY_KGM3, GRAVITY_MS2 } from '@carstasy/game-data';
import { normalizeZero } from '@carstasy/utilities';

/**
 * Front brake bias.
 *
 * Front brakes do most of the work on every road car, because braking transfers load
 * forward. It matters here because it decides how much brake torque lands on the
 * *driven* axle — the one whose rotation the sim integrates and which can therefore
 * lock up and lose grip.
 */
export const FRONT_BRAKE_BIAS = 0.65;

/**
 * Aerodynamic drag, newtons. Always opposes motion.
 *
 * `v * |v|` rather than `v * v` so the force reverses with the car instead of always
 * pushing one way — a detail that matters the moment reverse exists.
 */
export function computeDragForceN(
  chassis: ChassisSpec,
  velocityMs: number,
  /**
   * Fraction of the drag that is actually acting, `0..1`.
   *
   * Below one when the vehicle is sheltering in another's wake (`slipstream.ts`). A
   * scale on the existing force rather than a second force, because drafting does not
   * push you — it removes some of what was pushing back.
   */
  scale = 1,
): number {
  return normalizeZero(
    -0.5 * AIR_DENSITY_KGM3 * chassis.dragAreaM2 * velocityMs * Math.abs(velocityMs) * scale,
  );
}

/**
 * Rolling resistance, newtons.
 *
 * Bounded by the force that would exactly bring the car to rest this tick, the same
 * way `applyBrakeToWheel` bounds a brake. A resistive force can stop a car; it cannot
 * reverse one, and an unbounded constant would shove a parked car backwards and
 * forwards forever, one tick at a time.
 *
 * The bound replaces an earlier dead band that simply returned zero below 0.05 m/s.
 * That left a gap: between the dead band and the rest-snap epsilon in `step.ts`, aero
 * drag was the only force still acting, and at walking pace it is worth a fraction of
 * a newton. A car that stalled while creeping therefore decayed asymptotically —
 * measured at 0.02 m/s still crawling after twelve seconds — instead of stopping.
 */
export function computeRollingResistanceN(
  chassis: ChassisSpec,
  tyres: TyreSpec,
  velocityMs: number,
  surfaceMultiplier: number,
  deltaSeconds: number,
): number {
  if (velocityMs === 0) return 0;
  const magnitude =
    tyres.rollingResistanceCoefficient *
    surfaceMultiplier *
    chassis.massKg *
    GRAVITY_MS2;
  const stoppingN =
    deltaSeconds > 0 ? (Math.abs(velocityMs) * chassis.massKg) / deltaSeconds : magnitude;
  const bounded = Math.min(magnitude, stoppingN);
  return velocityMs > 0 ? -bounded : bounded;
}

/**
 * Gravity along the road, newtons.
 *
 * `slopeRatio` is rise over run, not an angle, so no trigonometry is involved and the
 * result stays bit-identical across engines. Small-angle error is irrelevant at the
 * gradients a city road has.
 */
export function computeGradeForceN(chassis: ChassisSpec, slopeRatio: number): number {
  return normalizeZero(-chassis.massKg * GRAVITY_MS2 * slopeRatio);
}

export interface BrakeTorques {
  /**
   * Brake torque on the driven axle, N*m, always positive as a magnitude.
   * Applied against the wheel's direction of rotation by the caller, so it can lock
   * the wheel and produce slip.
   */
  drivenAxleTorqueNm: number;
  /**
   * Braking force from the non-driven axle, newtons, as a positive magnitude.
   * That axle has no rotational state of its own, so its contribution is applied
   * directly to the chassis and clamped by the grip available to it.
   */
  nonDrivenAxleForceN: number;
  /**
   * True when the non-driven axle has exceeded its peak grip and locked up (e.g. a
   * hard pedal stomp on a rear-drive car's front axle, or pulling the handbrake on a
   * front-drive car's rear axle).
   */
  nonDrivenAxleLocked: boolean;
}

/**
 * Split pedal and handbrake into what acts on each axle.
 *
 * Only the driven axle's rotation is integrated, so only it produces continuous slip.
 * The non-driven axle is checked against its own grip limit: past peak grip it locks
 * and drops to the surface's sliding friction fraction instead of acting like ideal ABS.
 */
export function computeBrakeTorques(
  chassis: ChassisSpec,
  tyres: TyreSpec,
  driveType: DriveType,
  brakePedal: number,
  handbrake: boolean,
  nonDrivenLoadN: number,
  peakFrictionCoefficient: number,
  /**
   * Fraction of the brakes' torque still available, `0..1` — what heat has left them.
   *
   * A multiplier here rather than a modified `ChassisSpec`, because building a fresh
   * chassis object every tick to change one number would allocate once per vehicle per
   * tick at 60 Hz for a value that is almost always exactly one.
   */
  fadeScale = 1,
  /**
   * Fraction of peak grip retained when the non-driven axle locks and slides, `0..1`.
   * Defaults to `1` for callers that only query peak capacity.
   */
  slidingGripRatio = 1,
  /**
   * When true, ABS modulates foot-brake force on the non-driven axle at 95% of peak
   * grip instead of locking up and dropping to sliding friction. Pulling the handbrake
   * still overrides ABS on the rear axle.
   */
  absActive = false,
): BrakeTorques {
  const pedal = brakePedal < 0 ? 0 : brakePedal > 1 ? 1 : brakePedal;
  const totalTorqueNm = chassis.maxBrakeTorqueNm * pedal * fadeScale;

  const frontTorqueNm = totalTorqueNm * FRONT_BRAKE_BIAS;
  const rearTorqueNm = totalTorqueNm * (1 - FRONT_BRAKE_BIAS);
  // The handbrake acts on the rear wheels only, which is what makes it useful for
  // deliberately breaking traction rather than just stopping.
  const handbrakeTorqueNm = handbrake ? chassis.handbrakeTorqueNm * fadeScale : 0;

  if (driveType === DriveType.Awd) {
    return {
      drivenAxleTorqueNm: totalTorqueNm + handbrakeTorqueNm,
      nonDrivenAxleForceN: 0,
      nonDrivenAxleLocked: false,
    };
  }

  const driveIsRear = driveType === DriveType.Rwd;
  const drivenAxleTorqueNm = driveIsRear
    ? rearTorqueNm + handbrakeTorqueNm
    : frontTorqueNm;
  const nonDrivenAxleTorqueNm = driveIsRear
    ? frontTorqueNm
    : rearTorqueNm + handbrakeTorqueNm;

  // Past peak grip the non-driven axle locks and slides at `slidingGripRatio`, unless
  // ABS is active (and the handbrake is not forcing a rear lockup).
  const gripLimitN = peakFrictionCoefficient * nonDrivenLoadN;
  const demandedN = nonDrivenAxleTorqueNm / tyres.radiusM;
  const handbrakeRearLock = !driveIsRear && handbrake && handbrakeTorqueNm > 0;
  const absModulated = absActive && !handbrakeRearLock && gripLimitN > 0 && demandedN > gripLimitN;
  const locked =
    gripLimitN > 0 && !absModulated && (demandedN > gripLimitN || handbrakeRearLock);
  const nonDrivenAxleForceN = absModulated
    ? gripLimitN * 0.95
    : locked
      ? Math.min(demandedN, gripLimitN * slidingGripRatio)
      : Math.min(demandedN, gripLimitN);

  return {
    drivenAxleTorqueNm,
    nonDrivenAxleForceN,
    nonDrivenAxleLocked: locked,
  };
}

/**
 * Apply a brake torque to a spinning wheel without driving it backwards.
 *
 * A brake can bring a wheel to a stop; it cannot reverse it. Integrating the torque
 * blindly lets a hard stop spin the wheels backwards for a tick, which shows up as a
 * spike of slip and a burst of skid audio at exactly the moment the car stops.
 */
export function applyBrakeToWheel(
  wheelAngularVelocity: number,
  brakeTorqueNm: number,
  wheelInertiaKgM2: number,
  deltaSeconds: number,
): number {
  if (brakeTorqueNm <= 0 || wheelInertiaKgM2 <= 0) return 0;

  const direction = wheelAngularVelocity > 0 ? -1 : wheelAngularVelocity < 0 ? 1 : 0;
  if (direction === 0) return 0;

  // Torque that would exactly stop the wheel this tick.
  const stoppingTorqueNm = (Math.abs(wheelAngularVelocity) * wheelInertiaKgM2) / deltaSeconds;
  return direction * Math.min(brakeTorqueNm, stoppingTorqueNm);
}
