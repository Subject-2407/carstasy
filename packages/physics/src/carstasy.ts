/**
 * Everyday shift grading (`Bad` / `Normal` / `Good` / `Perfect` / `RevMatch`) and the
 * hidden **"Carstasy!"** state (P1-T9).
 *
 * ## Everyday Perfect Shift vs. Carstasy State
 *
 * - **Everyday shift grades (`Bad` / `Normal` / `Good` / `Perfect` / `RevMatch`)** are
 *   pure observational feedback on how cleanly the shift matched the car's powerband
 *   (`powerbandShiftWindow`). They never alter physics or inject torque.
 * - **Carstasy State (`ShiftGrade.Carstasy`)** is a **Perfect Shift under strict
 *   peak-execution constraints**: hitting the unmarked RPM bullseye (`carstasyWindowForGear`)
 *   inside the powerband, snappy clutch/shift timing, full throttle commitment on
 *   engagement, zero wheelspin past peak tyre grip, clean throttle lift on 3-pedal
 *   manuals, and a non-overheating engine.
 *
 * ## What the Carstasy state reward actually is
 *
 * The design specification requires *maximum utilisation of available drivetrain power*,
 * not magical creation of engine power. Every gear change costs real forward progress
 * while torque delivery is interrupted; this module integrates that measured delivery
 * deficit (`N*m*s`) and the Carstasy state recovers a fraction of it (scaled by the
 * gearbox hardware via `transmissionCarstasyRecoveryScale`).
 *
 * ## Learnable, never random
 *
 * Every condition is a deterministic function of vehicle state — identical inputs always
 * produce an identical verdict.
 */

import { NEUTRAL_GEAR } from '@carstasy/shared-types';
import type { GearIndex, InputFrame, VehicleModel } from '@carstasy/shared-types';
import { REV_LIMITER_RELEASE_BAND_RPM, sampleWideOpenTorque } from './engine.js';
import {
  resolveTotalRatio,
  transmissionCarstasyRecoveryScale,
  transmissionCarstasyToleranceScale,
  transmissionNeedsClutchToShift,
} from './driveline.js';
import type { VehicleSimState } from './state.js';

/** Clutch engagement at or above which the clutch counts as closed again. */
export const CLUTCH_CLOSED_THRESHOLD = 0.85;

/**
 * Engagement a manual shift must get *below* for the clutch to count as having been used.
 */
export const SHIFT_CLUTCH_USED_THRESHOLD = 0.35;

/**
 * Brief grace duration (seconds) before touching the rev limiter latches `HitRevLimiter`.
 * Prevents a 1–4 frame redline kiss in a violent high-power pull from grading `Bad`,
 * while holding or bouncing on fuel cut still disqualifies Carstasy and grades `Bad`.
 */
export const REV_LIMITER_GRACE_SECONDS = 0.08;

/**
 * RPM margin below `redlineRpm` at which a latched rev-limiter lockout clears once fuel cut
 * has released. Sits cleanly below `REV_LIMITER_RELEASE_BAND_RPM` so WOT fuel-cut bouncing
 * can never clear the lockout, while lifting off and letting RPM drop back into the green
 * powerband or normal range clears it promptly.
 */
export const REV_LIMITER_CLEAR_MARGIN_RPM = REV_LIMITER_RELEASE_BAND_RPM + 100;

/**
 * Minimum real-time duration (seconds) of the Carstasy RPM bullseye when RPM is climbing
 * rapidly (e.g., 1st/2nd gear on a heavily modified high-power build). Has zero effect on
 * stock cars where the static RPM tolerance already spans > 80 ms.
 */
export const MIN_CARSTASY_WINDOW_SECONDS = 0.08;

/** Maximum dynamic half-width extension (as a fraction of redline) from `rpmRateAtShift`. */
export const MAX_DYNAMIC_RPM_EXTENSION_FRACTION = 0.06;

/** Everyday observational shift grades plus the hidden Carstasy state. */
export const ShiftGrade = {
  Bad: 'bad',
  Normal: 'normal',
  Good: 'good',
  Perfect: 'perfect',
  RevMatch: 'rev_match',
  Carstasy: 'carstasy',
} as const;
export type ShiftGrade = (typeof ShiftGrade)[keyof typeof ShiftGrade];

/**
 * Reasons a judged shift did not trigger the Carstasy state (even if it still scored an
 * everyday `Good` or `Perfect` shift). Surfaced so the player can learn what went wrong.
 */
export const CarstasyMiss = {
  NotAnUpshift: 'not_an_upshift',
  HitRevLimiter: 'hit_rev_limiter',
  RpmOutsideWindow: 'rpm_outside_window',
  ClutchTooSlow: 'clutch_too_slow',
  ThrottleTooLow: 'throttle_too_low',
  WheelsSlipping: 'wheels_slipping',
  ClutchNotUsed: 'clutch_not_used',
  NoThrottleLift: 'no_throttle_lift',
  EngineOverheating: 'engine_overheating',
} as const;
export type CarstasyMiss = (typeof CarstasyMiss)[keyof typeof CarstasyMiss];

/** An RPM band defined by its centre and inclusive low/high bounds. */
export interface ShiftRpmWindow {
  /** Centre of the ideal pre-shift band, rpm. */
  centreRpm: number;
  lowRpm: number;
  highRpm: number;
}

/**
 * The vehicle's baseline unmarked Carstasy RPM bullseye, derived from redline so tuned
 * or upgraded engines move their own window automatically.
 */
export function carstasyWindow(model: VehicleModel): ShiftRpmWindow {
  const { redlineRpm } = model.engine;
  const { optimalRpmFraction, rpmToleranceFraction } = model.carstasy;
  const effectiveTolFraction =
    rpmToleranceFraction * transmissionCarstasyToleranceScale(model.transmission);
  const centreRpm = redlineRpm * optimalRpmFraction;
  const tolerance = redlineRpm * effectiveTolFraction;
  return { centreRpm, lowRpm: centreRpm - tolerance, highRpm: centreRpm + tolerance };
}

/**
 * Exact unmarked Carstasy RPM bullseye for a specific gear transition (`fromGear -> fromGear + 1`).
 *
 * Every gear pair has its own wheel-torque crossover RPM because lower gears have larger
 * ratio drops than upper gears. Clamped below redline so the target never sits past the
 * rev limiter; falls back to `carstasyWindow(model)` when `fromGear` is omitted or
 * already top gear.
 */
export function carstasyWindowForGear(
  model: VehicleModel,
  fromGear?: GearIndex,
): ShiftRpmWindow {
  const ratios = model.transmission.forwardRatios;
  if (
    fromGear === undefined ||
    fromGear < 1 ||
    fromGear >= ratios.length ||
    model.engine.redlineRpm <= 0
  ) {
    return carstasyWindow(model);
  }

  const a = ratios[fromGear - 1] as number;
  const b = ratios[fromGear] as number;
  if (a <= 0 || b <= 0) return carstasyWindow(model);

  const { idleRpm, redlineRpm } = model.engine;
  const { rpmToleranceFraction } = model.carstasy;
  const startRpm = Math.max(idleRpm + 500, redlineRpm * 0.4);
  let crossing = redlineRpm;
  for (let rpm = startRpm; rpm <= redlineRpm; rpm += 25) {
    const inCurrent = sampleWideOpenTorque(model.engine, rpm) * a;
    const inNext = sampleWideOpenTorque(model.engine, rpm * (b / a)) * b;
    if (inNext >= inCurrent) {
      crossing = rpm;
      break;
    }
  }

  const effectiveTolFraction =
    rpmToleranceFraction * transmissionCarstasyToleranceScale(model.transmission);
  const tolerance = redlineRpm * effectiveTolFraction;
  const minCentre = idleRpm + 400;
  const maxCentre = redlineRpm * Math.max(0.75, 0.998 - effectiveTolFraction);
  const centreRpm = Math.max(minCentre, Math.min(maxCentre, crossing));
  return { centreRpm, lowRpm: centreRpm - tolerance, highRpm: centreRpm + tolerance };
}

/**
 * Dynamic half-width extension (rpm) added when engine RPM is climbing rapidly so shift
 * windows stay human-scale on high-power builds. Zero when `rpmRatePerSecond <= 0`.
 */
export function dynamicShiftHalfWidthRpm(
  model: VehicleModel,
  rpmRatePerSecond: number,
): number {
  const climbRate = Math.max(0, rpmRatePerSecond);
  return Math.min(
    model.engine.redlineRpm * MAX_DYNAMIC_RPM_EXTENSION_FRACTION,
    climbRate * (MIN_CARSTASY_WINDOW_SECONDS * 0.5),
  );
}

/**
 * The broader everyday powerband shift zone shown as green on the HUD.
 *
 * Covers everyday `Good` and `Perfect` shifts (`2×` the effective baseline RPM tolerance,
 * clamped below redline) without revealing the exact unmarked Carstasy bullseye inside it.
 * Passing `rpmRatePerSecond` includes the same dynamic climb-rate widening used by shift
 * grading so callers (such as Auto transmission assist) stay in exact agreement.
 */
export function powerbandShiftWindow(
  model: VehicleModel,
  fromGear?: GearIndex,
  rpmRatePerSecond = 0,
): ShiftRpmWindow {
  const { redlineRpm, idleRpm } = model.engine;
  const base = carstasyWindowForGear(model, fromGear);
  const baseTol = Math.max(
    1,
    redlineRpm * model.carstasy.rpmToleranceFraction,
    dynamicShiftHalfWidthRpm(model, rpmRatePerSecond),
  );
  const broadTol = baseTol * 2;
  return {
    centreRpm: base.centreRpm,
    lowRpm: Math.max(idleRpm + 200, base.centreRpm - broadTol),
    highRpm: Math.min(redlineRpm * 0.998, base.centreRpm + broadTol),
  };
}

export interface ShiftEvaluationContext {
  /** A gear change was applied this tick. */
  gearChanged: boolean;
  /** Clutch engagement before this tick's update, for edge detection. */
  previousClutchEngagement: number;
  deltaSeconds: number;
  /** Effective combustion torque multiplier (boost, heat derate, air density, limp). */
  engineTorqueScale?: number;
  /** Engine RPM just before the driveline solve locked the clutch, for rev-match detection. */
  preLockupEngineRpm?: number;
  /** Shift actuation timer before this tick's decrement, for clutchless shift completion. */
  previousShiftActuationSeconds?: number;
}

export interface ShiftEvaluationOutcome {
  /** True on the tick the hidden Carstasy state triggered. */
  carstasyAwarded: boolean;
  /** Everyday shift quality grade (or `ShiftGrade.Carstasy`) set on the tick a shift is judged. */
  grade: ShiftGrade | null;
  /** Why a judged shift did not trigger the Carstasy state, or `null` if it did (or none judged). */
  carstasyMissReason: CarstasyMiss | null;
  /** Seconds remaining in the active Carstasy state, `0` when inactive. */
  rewardSecondsRemaining: number;
  /** Extra wheel torque to apply next tick during Carstasy state, N*m. Recovered loss only. */
  rewardWheelTorqueNm: number;
  /** Delivery deficit accumulated during the shift in progress, N*m*s. */
  accumulatedDeficitNms: number;
  /** Total Carstasy states triggered so far. */
  totalCarstasyCount: number;
  /** True while a shift in flight still satisfies Carstasy pre-conditions. */
  carstasyArmed: boolean;
  /** The unmarked Carstasy RPM bullseye for the evaluated shift. */
  carstasyWindow: ShiftRpmWindow;
}

/**
 * Wheel torque the drivetrain *would* be delivering under full pull if the clutch were
 * closed. Evaluated at wide-open throttle so lifting off the gas during a manual shift
 * does not zero out the measured delivery loss.
 */
function potentialWheelTorqueNm(
  state: VehicleSimState,
  model: VehicleModel,
  totalRatio: number,
  engineTorqueScale: number,
): number {
  if (totalRatio === 0 || !state.engineRunning) return 0;
  const syncRpm = Math.abs(state.wheelAngularVelocity * totalRatio * (30 / Math.PI));
  const torque = sampleWideOpenTorque(model.engine, syncRpm) * engineTorqueScale;
  return Math.abs(torque * totalRatio * model.transmission.drivetrainEfficiency);
}

/**
 * Advance shift grading and the Carstasy state machine by one tick.
 *
 * Called at the end of the step, after gear, clutch and slip have settled, so it judges
 * the state the player actually produced.
 */
export function evaluateShiftAndCarstasy(
  state: VehicleSimState,
  model: VehicleModel,
  input: InputFrame,
  context: ShiftEvaluationContext,
): ShiftEvaluationOutcome {
  const spec = model.carstasy;

  let rewardSecondsRemaining = Math.max(0, state.carstasyRewardSeconds - context.deltaSeconds);
  let rewardWheelTorqueNm = rewardSecondsRemaining > 0 ? state.carstasyRewardTorqueNm : 0;
  let accumulatedDeficitNms = state.shiftTorqueDeficitNms;
  let totalCarstasyCount = state.carstasyCount;
  let carstasyAwarded = false;
  let grade: ShiftGrade | null = null;
  let carstasyMissReason: CarstasyMiss | null = null;

  const isUpshift =
    state.shiftFromGear >= 1 && state.gear > state.shiftFromGear;
  const isDownshift =
    state.shiftFromGear >= 2 && state.gear >= 1 && state.gear < state.shiftFromGear;
  const activeWindow = carstasyWindowForGear(model, isUpshift ? state.shiftFromGear : undefined);
  const isMoving = state.engineRunning && Math.abs(state.velocityMs) >= 1.0;
  const minHalfRpmFromTime = dynamicShiftHalfWidthRpm(model, state.rpmRateAtShift);
  const effectiveCarstasyHalfRpm = Math.max(
    activeWindow.highRpm - activeWindow.centreRpm,
    minHalfRpmFromTime,
  );
  const upperRpmCap = state.shiftHitRevLimiter ? model.engine.redlineRpm : model.engine.maxRpm;
  const rpmInCarstasyWindow =
    state.rpmAtShift >= activeWindow.centreRpm - effectiveCarstasyHalfRpm &&
    state.rpmAtShift <= Math.min(upperRpmCap, activeWindow.centreRpm + effectiveCarstasyHalfRpm);

  const shiftInFlight = state.shiftFromGear !== NEUTRAL_GEAR;
  const maxShiftFlightSeconds =
    spec.maxClutchOpenSeconds + Math.max(0.05, model.transmission.clutchEngagementSeconds);
  const torqueScale = context.engineTorqueScale ?? 1;

  if (context.gearChanged) {
    accumulatedDeficitNms = 0;
    rewardSecondsRemaining = 0;
    rewardWheelTorqueNm = 0;
  }

  if (shiftInFlight) {
    const crunchedWithClosedClutch =
      context.gearChanged &&
      !state.shiftUsedClutch &&
      state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD;
    const clutchJustClosed =
      context.previousClutchEngagement < CLUTCH_CLOSED_THRESHOLD &&
      state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD;
    const actuationJustFinished =
      !transmissionNeedsClutchToShift(model.transmission.type) &&
      (context.previousShiftActuationSeconds ?? 0) > 0 &&
      state.shiftActuationRemainingSeconds <= 0 &&
      state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD;
    const shiftCompleted = clutchJustClosed || actuationJustFinished;

    if (crunchedWithClosedClutch) {
      carstasyMissReason = isUpshift ? CarstasyMiss.ClutchNotUsed : CarstasyMiss.NotAnUpshift;
      if (isUpshift && isMoving) grade = ShiftGrade.Bad;
      accumulatedDeficitNms = 0;
    } else {
      if (!shiftCompleted && state.secondsSinceShift <= maxShiftFlightSeconds) {
        const totalRatio = resolveTotalRatio(model.transmission, state.gear);
        const potential = potentialWheelTorqueNm(state, model, totalRatio, torqueScale);
        const delivered = Math.abs(state.tractionForceN * model.tyres.radiusM);
        const deficit = potential - delivered;
        if (deficit > 0) {
          accumulatedDeficitNms += deficit * context.deltaSeconds;
        }
      }

      if (shiftCompleted) {
        const absSlip = Math.abs(state.slipRatio);
        const rpmOffset = Math.abs(state.rpmAtShift - activeWindow.centreRpm);
        const baseTol = Math.max(
          1,
          model.engine.redlineRpm * spec.rpmToleranceFraction,
          minHalfRpmFromTime,
        );
        const inPowerband =
          state.rpmAtShift >= activeWindow.centreRpm - baseTol * 2 &&
          state.rpmAtShift <= Math.min(upperRpmCap, activeWindow.centreRpm + baseTol * 2);
        const inPerfectBand =
          state.rpmAtShift >= activeWindow.centreRpm - baseTol * 1.35 &&
          state.rpmAtShift <= Math.min(upperRpmCap, activeWindow.centreRpm + baseTol * 1.35);
        const carstasyRecoveryScale = transmissionCarstasyRecoveryScale(model.transmission);

        // 1. Check strict Carstasy State constraints first.
        if (!isUpshift) {
          carstasyMissReason = CarstasyMiss.NotAnUpshift;
          if (isDownshift && state.engineRunning && Math.abs(state.velocityMs) >= 2.0) {
            if (!state.shiftUsedClutch) {
              grade = ShiftGrade.Bad;
            } else if (state.shiftBlippedThrottle) {
              const totalRatio = resolveTotalRatio(model.transmission, state.gear);
              const syncRpm = Math.abs(state.wheelAngularVelocity * totalRatio * (30 / Math.PI));
              const preRpm = context.preLockupEngineRpm ?? state.shiftPreBiteEngineRpm;
              if (syncRpm > model.engine.idleRpm * 1.25 && Math.abs(preRpm - syncRpm) / syncRpm <= 0.14) {
                grade = ShiftGrade.RevMatch;
              }
            }
          }
        } else if (!state.shiftUsedClutch) {
          carstasyMissReason = CarstasyMiss.ClutchNotUsed;
          if (isMoving) grade = ShiftGrade.Bad;
        } else if (state.shiftHitRevLimiter) {
          carstasyMissReason = CarstasyMiss.HitRevLimiter;
        } else if (!rpmInCarstasyWindow) {
          carstasyMissReason = CarstasyMiss.RpmOutsideWindow;
        } else if (
          state.shiftClutchOpenSeconds > spec.maxClutchOpenSeconds ||
          state.secondsSinceShift > maxShiftFlightSeconds
        ) {
          carstasyMissReason = CarstasyMiss.ClutchTooSlow;
        } else if (input.throttle < spec.minThrottleOnEngage) {
          carstasyMissReason = CarstasyMiss.ThrottleTooLow;
        } else if (absSlip > spec.maxSlipRatio) {
          carstasyMissReason = CarstasyMiss.WheelsSlipping;
        } else if (
          transmissionNeedsClutchToShift(model.transmission.type) &&
          !state.shiftLiftedThrottle
        ) {
          carstasyMissReason = CarstasyMiss.NoThrottleLift;
        } else if (state.engineTemperatureC >= model.thermal.engineDerateStartC) {
          carstasyMissReason = CarstasyMiss.EngineOverheating;
        } else if (carstasyRecoveryScale > 0) {
          // Carstasy State: Perfect Shift under every strict peak-execution constraint.
          carstasyAwarded = true;
          grade = ShiftGrade.Carstasy;
          totalCarstasyCount += 1;
          rewardSecondsRemaining = spec.rewardDurationSeconds;
          rewardWheelTorqueNm =
            spec.rewardDurationSeconds > 0
              ? (accumulatedDeficitNms * spec.torqueRecoveryFraction * carstasyRecoveryScale) /
                spec.rewardDurationSeconds
              : 0;
        }

        // 2. Everyday observational upshift grades (`Bad` / `Normal` / `Good` / `Perfect`):
        // pure feedback reflecting shift quality without altering vehicle physics.
        if (isUpshift && isMoving && grade === null) {
          if (state.shiftHitRevLimiter) {
            grade = ShiftGrade.Bad;
            carstasyMissReason = CarstasyMiss.HitRevLimiter;
          } else if (absSlip > spec.maxSlipRatio * 1.4) {
            grade = ShiftGrade.Bad;
            carstasyMissReason = CarstasyMiss.WheelsSlipping;
          } else if (rpmOffset > baseTol * 6 && state.rpmAtShift > model.engine.redlineRpm) {
            grade = ShiftGrade.Bad;
            carstasyMissReason = CarstasyMiss.RpmOutsideWindow;
          } else if (
            inPerfectBand &&
            state.shiftClutchOpenSeconds <= spec.maxClutchOpenSeconds * 1.2 &&
            state.secondsSinceShift <= maxShiftFlightSeconds * 1.2 &&
            input.throttle >= spec.minThrottleOnEngage &&
            absSlip <= spec.maxSlipRatio
          ) {
            grade = ShiftGrade.Perfect;
          } else if (
            inPowerband &&
            state.shiftClutchOpenSeconds <= spec.maxClutchOpenSeconds * 1.5 &&
            state.secondsSinceShift <= maxShiftFlightSeconds * 1.5 &&
            input.throttle >= spec.minThrottleOnEngage * 0.85 &&
            absSlip <= spec.maxSlipRatio * 1.2
          ) {
            grade = ShiftGrade.Good;
          } else if (state.shiftClutchOpenSeconds > spec.maxClutchOpenSeconds * 2.5) {
            grade = ShiftGrade.Bad;
            carstasyMissReason = CarstasyMiss.ClutchTooSlow;
          } else {
            grade = ShiftGrade.Normal;
          }
        }
        accumulatedDeficitNms = 0;
      } else if (
        (state.shiftClutchOpenSeconds > spec.maxClutchOpenSeconds ||
          state.secondsSinceShift > maxShiftFlightSeconds) &&
        state.gear !== NEUTRAL_GEAR
      ) {
        carstasyMissReason = CarstasyMiss.ClutchTooSlow;
        if (state.secondsSinceShift > maxShiftFlightSeconds) {
          accumulatedDeficitNms = 0;
        }
      }
    }
  }

  if (rewardSecondsRemaining <= 0) {
    rewardSecondsRemaining = 0;
    rewardWheelTorqueNm = 0;
  }

  const carstasyArmed =
    shiftInFlight &&
    isUpshift &&
    state.shiftUsedClutch &&
    !state.shiftHitRevLimiter &&
    rpmInCarstasyWindow &&
    state.shiftClutchOpenSeconds <= spec.maxClutchOpenSeconds &&
    state.secondsSinceShift <= maxShiftFlightSeconds &&
    !carstasyAwarded &&
    carstasyMissReason === null;

  return {
    carstasyAwarded,
    grade,
    carstasyMissReason,
    rewardSecondsRemaining,
    rewardWheelTorqueNm,
    accumulatedDeficitNms,
    totalCarstasyCount,
    carstasyArmed,
    carstasyWindow: activeWindow,
  };
}

/**
 * How close the current engine speed is to the Carstasy bullseye centre, `-1..1`.
 * Zero means dead on; negative means still short; positive means past it.
 */
export function carstasyWindowProximity(model: VehicleModel, engineRpm: number): number {
  const win = carstasyWindow(model);
  const tolerance = win.highRpm - win.centreRpm;
  if (tolerance <= 0) return 0;
  const offset = (engineRpm - win.centreRpm) / tolerance;
  return offset < -1 ? -1 : offset > 1 ? 1 : offset;
}

/** Whether the engine is currently inside the baseline Carstasy RPM bullseye. */
export function isInCarstasyWindow(model: VehicleModel, engineRpm: number): boolean {
  const win = carstasyWindow(model);
  return engineRpm >= win.lowRpm && engineRpm <= win.highRpm;
}
