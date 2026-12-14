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
 * server authority exactly.
 */

import { DriveType } from '@carstasy/shared-types';
import type { ChassisSpec, EnginePlacement, TyreSpec } from '@carstasy/shared-types';
import { AIR_DENSITY_KGM3, GRAVITY_MS2, resolveFrontWeightFraction } from '@carstasy/game-data';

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

/**
 * Fraction of downforce lost per unit of slipstream drag reduction ("dirty air").
 *
 * Tucking into a leader's wake cuts drag by up to 40%, while turbulent air trims
 * wing/diffuser efficiency by ~18% at peak draft — the classic racing trade-off.
 */
export const SLIPSTREAM_DOWNFORCE_LOSS_RATIO = 0.45;

/** Aerodynamic downforce at `velocityMs` (newtons), reduced by dirty air when drafting. */
export function computeAeroDownforceN(
  chassis: Pick<ChassisSpec, 'liftCoefficient' | 'dragAreaM2'>,
  velocityMs: number,
  slipstreamFraction = 0,
): number {
  if (chassis.liftCoefficient <= 0) return 0;
  const clampedSlip = slipstreamFraction < 0 ? 0 : slipstreamFraction > 1 ? 1 : slipstreamFraction;
  const dirtyAirScale = Math.max(0, 1 - clampedSlip * SLIPSTREAM_DOWNFORCE_LOSS_RATIO);
  return (
    0.5 *
    AIR_DENSITY_KGM3 *
    chassis.liftCoefficient *
    chassis.dragAreaM2 *
    velocityMs *
    velocityMs *
    dirtyAirScale
  );
}

/** Which axle drives, and the physical front/rear vertical loads under weight transfer. */
export interface AxleLoads {
  /** Vertical load on the driven wheels, newtons. */
  drivenN: number;
  /** Vertical load on the non-driven wheels, newtons. Zero for all-wheel drive. */
  nonDrivenN: number;
  /** Dynamic vertical load on the front axle, newtons (all drivetrains including AWD). */
  frontN: number;
  /** Dynamic vertical load on the rear axle, newtons (all drivetrains including AWD). */
  rearN: number;
  /** Aerodynamic downforce component included in the total load, newtons. */
  aeroLoadN: number;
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
  enginePlacement: EnginePlacement = 'front',
  slipstreamFraction = 0,
): AxleLoads {
  const weightN = chassis.massKg * GRAVITY_MS2;
  // Downforce, if the vehicle has any. Zero for a road car; trimmed by dirty air in draft.
  const aeroLoadN = computeAeroDownforceN(chassis, velocityMs, slipstreamFraction);
  const totalN = weightN + aeroLoadN;

  const transferN =
    (chassis.massKg * accelerationMs2 * chassis.centreOfGravityHeightM) / chassis.wheelbaseM;

  const frontFraction = resolveFrontWeightFraction(chassis, driveType, enginePlacement);
  const rawFrontN = totalN * frontFraction - transferN;
  // A wheel can unload completely but never pull down on the road. The other axle
  // carries the remainder, which caps out at the total load (a wheelie/stoppie).
  const frontN = rawFrontN < 0 ? 0 : rawFrontN > totalN ? totalN : rawFrontN;
  const rearN = totalN - frontN;

  if (driveType === DriveType.Awd) {
    // Every wheel drives, so the whole vehicle weight is available for longitudinal
    // traction while `frontN` / `rearN` still track real axle load transfer.
    return { drivenN: totalN, nonDrivenN: 0, frontN, rearN, aeroLoadN };
  }

  const driveIsRear = driveType === DriveType.Rwd;
  return {
    drivenN: driveIsRear ? rearN : frontN,
    nonDrivenN: driveIsRear ? frontN : rearN,
    frontN,
    rearN,
    aeroLoadN,
  };
}

/**
 * Rate of change of wheel torque with wheel speed, N*m per rad/s, as a positive
 * damping magnitude.
 *
 * This is the fix for a genuinely stiff subsystem. A driven wheel's real inertia is a
 * few kg*m^2 while the tyre torque acting on it is thousands of newton-metres, and
 * tyre force is *steep* in slip — around 190 kN per unit slip near the peak. Explicit
 * Euler at 60 Hz therefore overshoots the slip it is solving for, and the wheel falls
 * into a period-2 limit cycle where slip flips sign every tick: the force that should
 * be decelerating the car spends alternate ticks accelerating it, and braking
 * performance collapses.
 *
 * Rather than substepping, the tyre force is linearised about the current slip so the
 * step can be taken semi-implicitly. Because the tyre always resists a change in
 * slip, that linear term is pure damping, and folding it into the wheel's effective
 * inertia (see {@link effectiveWheelInertia}) both stabilises the step and lets it
 * converge on the true equilibrium slip — which a clamp cannot do, since clamping
 * pins slip to zero and destroys the equilibrium along with the oscillation.
 *
 * ## Past the peak, the tangent is the wrong linearisation
 *
 * Beyond peak slip the curve falls away, so its *tangent* slope is negative — and this
 * function used to return zero there on the grounds that no damping is more honest than
 * negative damping, "and a sliding tyre is a much less stiff system anyway".
 *
 * That reasoning is right about a car at speed and wrong about a car nearly stopped, and
 * the difference is `SLIP_REFERENCE_SPEED_MS`. Slip is measured against a reference speed
 * that is floored, so below walking pace *any* wheel rotation is far past peak slip — a
 * coasting car spends its whole final second there. With the damping switched off, the
 * wheel integrates explicitly against a tyre force of thousands of newton-metres, and
 * whether that is stable depends entirely on how heavy the wheel happens to be. A stock
 * car survived it. Fit lightweight wheels and a race clutch, and the wheel speed fell
 * into exactly the period-2 oscillation this function exists to prevent — swinging
 * between +56 and −23 rad/s in **neutral, with the clutch out and nothing touched** —
 * which dragged the car forward in the visible stutter that turned up in play.
 *
 * The fix is to linearise with the **secant** rather than the tangent once past the peak:
 * the chord from the origin to the current point on the curve. It is positive everywhere,
 * it tends to the tangent as slip tends to zero, and because the tyre force always
 * opposes slip it can never overshoot through zero — which is the property that makes the
 * step unconditionally stable. Nothing is invented: the secant is a real average
 * stiffness over the range the wheel can actually move through in one tick, where the
 * tangent describes only a point the wheel is about to leave.
 */
/**
 * Rate of change of tyre force with slip ratio, N per unit slip, as a positive
 * magnitude. Shared by both damping functions below: the wheel and the chassis feel
 * the same tyre curve, they just each reach it through a different variable.
 */
function tyreForcePerUnitSlip(input: TyreForceInput): number {
  if (input.normalLoadN <= 0 || input.peakSlipRatio <= 0) return 0;

  const normalisedSlip = Math.abs(input.slipRatio) / input.peakSlipRatio;
  if (normalisedSlip === 0) return 0;

  /*
   * Sub-peak, the tangent: the slope of `s * (2 - |s|)` is `2 - 2|s|`, which is steep
   * near zero and flattens to nothing at the peak. Past it, the secant — see above.
   */
  const normalisedSlope =
    normalisedSlip >= 1
      ? Math.abs(
          normalisedTyreForce(
            normalisedSlip,
            input.postPeakFalloffSharpness,
            input.slidingGripRatio,
          ),
        ) / normalisedSlip
      : 2 - 2 * normalisedSlip;
  if (normalisedSlope <= 0) return 0;

  return (input.peakFrictionCoefficient * input.normalLoadN * normalisedSlope) / input.peakSlipRatio;
}

export function tyreDampingNmPerRadPerSecond(input: TyreForceInput, tyreRadiusM: number, velocityMs: number): number {
  const forcePerUnitSlip = tyreForcePerUnitSlip(input);
  if (forcePerUnitSlip <= 0) return 0;

  // Slip responds to wheel speed through the same reference speed the slip ratio uses.
  const reference = Math.max(Math.abs(velocityMs), SLIP_REFERENCE_SPEED_MS);
  return (tyreRadiusM * tyreRadiusM * forcePerUnitSlip) / reference;
}

/**
 * Rate of change of tyre force with *body* speed, N per m/s, as a positive damping
 * magnitude — the chassis's own counterpart to {@link tyreDampingNmPerRadPerSecond}.
 *
 * The wheel is not the only stiff degree of freedom here: the same steep tyre curve
 * that made an explicit step on the wheel go unstable makes an explicit step on the
 * *chassis* just as unstable, for the same reason and under the same condition — a
 * nearly-stopped car sits past peak slip because `SLIP_REFERENCE_SPEED_MS` floors the
 * reference speed. It went unnoticed for longer because the two failure modes look
 * different: a free wheel with nothing driving it eventually gets caught by
 * `settleFreeWheel`, and the chassis is normally so much heavier than the wheel's
 * rotational inertia that its own step stays comfortably stable regardless.
 *
 * That stops being true the moment the wheel is *driven* and gets hard-snapped to
 * exactly zero every tick it would reverse under braking (`resolveWheelSpeed`) while
 * the chassis has no matching snap of its own. Reported from play: braking hard to a
 * stop in gear made a heavily built car lurch forward in little jerks instead of
 * settling — the wheel was doing exactly what it should, alternating between zero and
 * the speed the dead, still-clutched engine implied, and every time it went from zero
 * to that speed it fed the chassis one tick of full, unstabilised slip force before
 * the wheel's own next snap took it away again. Folding the same secant-linearised
 * stiffness into the chassis's effective mass (see {@link effectiveChassisMass})
 * removes that kick the same way it was removed from the wheel.
 */
export function tyreDampingNPerMsPerSecond(input: TyreForceInput, velocityMs: number): number {
  const forcePerUnitSlip = tyreForcePerUnitSlip(input);
  if (forcePerUnitSlip <= 0) return 0;

  const reference = Math.max(Math.abs(velocityMs), SLIP_REFERENCE_SPEED_MS);
  return forcePerUnitSlip / reference;
}

/**
 * Wheel-side inertia augmented for a semi-implicit step.
 *
 * Adding `damping * dt` to the inertia is algebraically identical to taking a
 * backward-Euler step on the linearised tyre force: `I dw/dt = T + k dw` rearranges
 * to `dw = T dt / (I + |k| dt)`. The wheel simply behaves as though it were heavier
 * for the duration of the step, which is exactly the stabilisation required — and it
 * needs no change to the driveline solve, which already takes a wheel inertia.
 */
export function effectiveWheelInertia(
  baseInertiaKgM2: number,
  dampingNmPerRadPerSecond: number,
  deltaSeconds: number,
): number {
  return baseInertiaKgM2 + dampingNmPerRadPerSecond * deltaSeconds;
}

/**
 * Chassis mass augmented for a semi-implicit step — the same derivation as
 * {@link effectiveWheelInertia}, applied to the body instead of the wheel. See
 * {@link tyreDampingNPerMsPerSecond} for why the chassis needs this too.
 */
export function effectiveChassisMass(
  baseMassKg: number,
  dampingNPerMsPerSecond: number,
  deltaSeconds: number,
): number {
  return baseMassKg + dampingNPerMsPerSecond * deltaSeconds;
}

/**
 * Keep a braked wheel from being driven backwards.
 *
 * Brakes stop wheels; they do not reverse them. The semi-implicit step above removes
 * the oscillation that used to cause this, but the guard is cheap and a wheel rotating
 * backwards while the car moves forward is never a physical outcome.
 */
export function resolveWheelSpeed(
  previousAngularVelocity: number,
  integratedAngularVelocity: number,
  braking: boolean,
): number {
  if (
    braking &&
    previousAngularVelocity !== 0 &&
    integratedAngularVelocity !== 0 &&
    Math.sign(integratedAngularVelocity) !== Math.sign(previousAngularVelocity)
  ) {
    return 0;
  }
  return integratedAngularVelocity;
}

/**
 * Let stiction stop a wheel nothing is driving.
 *
 * The counterpart of the body's own rest snap, and it was missing. Once a coasting car
 * is pinned at zero by that rule, **nothing in the model can bring its wheel to rest**:
 * the only torque on a free wheel here is the tyre's, there is no bearing drag and no
 * rolling resistance on the rotation itself, and slip is measured against a floored
 * reference speed. The wheel therefore settles into a quasi-equilibrium at a low but
 * non-zero speed, where the contact patch keeps shoving the stationary car — hard enough
 * to escape the body's rest snap, then pinned again, then shoved again. That is the
 * visible stutter: a stopped car creeping forward a few centimetres at a time in neutral.
 *
 * Below a threshold the contact patch is not sliding at all, it is gripping, and a wheel
 * gripping a road that is not moving stops. That is all this says.
 *
 * Gated on the wheel being **free** — no gear engaged, or the clutch fully out. A driven
 * wheel must keep whatever slip the driveline gives it, or a standing burnout would snap
 * itself to a halt.
 */
export function settleFreeWheel(
  angularVelocity: number,
  vehicleSpeedMs: number,
  tyreRadiusM: number,
  driven: boolean,
  stictionSpeedMs: number,
): number {
  if (driven || tyreRadiusM <= 0) return angularVelocity;
  const roadAngularVelocity = vehicleSpeedMs / tyreRadiusM;
  const creepMs = Math.abs(angularVelocity - roadAngularVelocity) * tyreRadiusM;
  return creepMs < stictionSpeedMs ? roadAngularVelocity : angularVelocity;
}

/** Combined rotational inertia of the driven wheels and the driveline behind them. */
export function wheelSideInertia(tyres: TyreSpec, drivelineInertiaKgM2: number): number {
  return tyres.inertiaKgM2 + drivelineInertiaKgM2;
}
