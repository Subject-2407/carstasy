/**
 * The "Carstasy!" perfect shift (P1-T9).
 *
 * ## What the reward actually is
 *
 * The design specification is explicit that this must represent *maximum utilisation of available
 * drivetrain power*, not magical creation of engine power. That rules out a flat
 * torque bonus, which would be exactly the forbidden thing wearing a different name.
 *
 * So the reward is measured rather than invented. Every gear change costs real
 * forward progress: while the clutch is open the wheels receive nothing, and the
 * engine's torque goes nowhere. This module *integrates that loss* — the wheel torque
 * that could have been delivered but was not, in newton-metre-seconds — and a perfect
 * shift returns a fraction of it. Nothing is created; a loss is recovered. Shift
 * badly, sit with the clutch open for half a second, and there is a large deficit but
 * no reward. Shift perfectly and the deficit was small to begin with *and* you get
 * most of it back, which is why the two compound into a real difference over a run.
 *
 * ## Why it is learnable, not a lottery
 *
 * Every condition is a deterministic function of vehicle state (the design specification requires
 * the window be learnable rather than a random QTE). Identical inputs always produce
 * an identical verdict, and the HUD can show the target band, so a player can see
 * where the window is and aim at it. There is no random roll anywhere in this file.
 *
 * ## Detection is two-phase
 *
 * The reward is for the *transition*, so it cannot be judged at a single instant:
 *
 * 1. **Arm** on an upshift whose engine speed was inside the RPM window.
 * 2. **Judge** when the clutch closes again, checking how long it was open, whether
 *    the throttle is back on, and whether the driven wheels are gripping.
 *
 * A shift that arms and never re-engages in time simply disarms.
 */

import { NEUTRAL_GEAR } from '@carstasy/shared-types';
import type { InputFrame, VehicleModel } from '@carstasy/shared-types';
import { sampleWideOpenTorque } from './engine.js';
import { resolveTotalRatio } from './driveline.js';
import type { VehicleSimState } from './state.js';

/** Clutch engagement at or above which the clutch counts as closed again. */
export const CLUTCH_CLOSED_THRESHOLD = 0.85;

/**
 * Engagement a shift must get *below* for the clutch to count as having been used.
 *
 * Not zero: a real driver does not need the pedal on the floor, and demanding that
 * would make the window about pedal travel rather than timing. But without any
 * requirement at all the reward could be farmed by tapping the shift control with the
 * clutch fully clamped, which would hollow out the mechanic it exists to reward.
 */
export const SHIFT_CLUTCH_USED_THRESHOLD = 0.35;

/** Reasons a judged shift missed. Surfaced so the player can learn what went wrong. */
export const PerfectShiftMiss = {
  NotAnUpshift: 'not_an_upshift',
  RpmOutsideWindow: 'rpm_outside_window',
  ClutchTooSlow: 'clutch_too_slow',
  ThrottleTooLow: 'throttle_too_low',
  WheelsSlipping: 'wheels_slipping',
  ClutchNotUsed: 'clutch_not_used',
} as const;
export type PerfectShiftMiss = (typeof PerfectShiftMiss)[keyof typeof PerfectShiftMiss];

export interface PerfectShiftWindow {
  /** Centre of the ideal pre-shift band, rpm. */
  centreRpm: number;
  lowRpm: number;
  highRpm: number;
}

/**
 * The RPM band an upshift should be initiated in.
 *
 * Derived from the redline rather than stored absolutely, so a tuned or upgraded
 * engine moves its own window instead of needing the numbers re-entered.
 */
export function perfectShiftWindow(model: VehicleModel): PerfectShiftWindow {
  const { redlineRpm } = model.engine;
  const { optimalRpmFraction, rpmToleranceFraction } = model.perfectShift;
  const centreRpm = redlineRpm * optimalRpmFraction;
  const tolerance = redlineRpm * rpmToleranceFraction;
  return { centreRpm, lowRpm: centreRpm - tolerance, highRpm: centreRpm + tolerance };
}

export interface PerfectShiftContext {
  /** A gear change was applied this tick. */
  gearChanged: boolean;
  /** Clutch engagement before this tick's update, for edge detection. */
  previousClutchEngagement: number;
  deltaSeconds: number;
  /** Effective combustion torque multiplier (boost, heat derate, air density, limp). */
  engineTorqueScale?: number;
}

export interface PerfectShiftOutcome {
  /** True on the tick a perfect shift landed. */
  awarded: boolean;
  /** Set on the tick a shift was judged and missed. */
  missReason: PerfectShiftMiss | null;
  /** Seconds of reward remaining, `0` when inactive. */
  rewardSecondsRemaining: number;
  /** Extra wheel torque to apply next tick, N*m. Recovered loss, never new power. */
  rewardWheelTorqueNm: number;
  /** Delivery deficit accumulated during the shift in progress, N*m*s. */
  accumulatedDeficitNms: number;
  totalCount: number;
  /** A shift is armed and can still land. Drives the HUD indicator. */
  armed: boolean;
  window: PerfectShiftWindow;
}

/**
 * Wheel torque the drivetrain *would* be delivering under full pull if the clutch were
 * closed.
 *
 * Evaluated at wide-open throttle scaled by `engineTorqueScale` (boost, heat derate,
 * air density, limp mode) rather than `effectiveThrottle`, because lifting off the
 * throttle while the clutch is depressed is proper manual-transmission technique and
 * must not zero out the recovery reward. Coasting cannot farm this because re-engaging
 * still requires `input.throttle >= spec.minThrottleOnEngage`.
 */
function potentialWheelTorqueNm(
  state: VehicleSimState,
  model: VehicleModel,
  totalRatio: number,
  engineTorqueScale: number,
): number {
  if (totalRatio === 0 || !state.engineRunning) return 0;
  // Engine speed the closed clutch would settle at in this gear.
  const syncRpm = Math.abs(state.wheelAngularVelocity * totalRatio * (30 / Math.PI));
  const torque = sampleWideOpenTorque(model.engine, syncRpm) * engineTorqueScale;
  return Math.abs(torque * totalRatio * model.transmission.drivetrainEfficiency);
}

/**
 * Advance the perfect-shift state machine by one tick.
 *
 * Called at the end of the step, after gear, clutch and slip have all settled, so it
 * judges the state the player actually produced.
 */
export function evaluatePerfectShift(
  state: VehicleSimState,
  model: VehicleModel,
  input: InputFrame,
  context: PerfectShiftContext,
): PerfectShiftOutcome {
  const spec = model.perfectShift;
  const shiftWindow = perfectShiftWindow(model);

  let rewardSecondsRemaining = Math.max(0, state.perfectShiftRewardSeconds - context.deltaSeconds);
  let rewardWheelTorqueNm = rewardSecondsRemaining > 0 ? state.perfectShiftRewardTorqueNm : 0;
  let accumulatedDeficitNms = state.shiftTorqueDeficitNms;
  let totalCount = state.perfectShiftCount;
  let awarded = false;
  let missReason: PerfectShiftMiss | null = null;

  const isUpshift =
    state.shiftFromGear >= 1 && state.gear > state.shiftFromGear;
  const rpmWasInWindow =
    state.rpmAtShift >= shiftWindow.lowRpm && state.rpmAtShift <= shiftWindow.highRpm;

  // A shift is in flight while the gearbox has somewhere to return to.
  const shiftInFlight = state.shiftFromGear !== NEUTRAL_GEAR;
  // Total wall-clock budget from gear selection to clutch lockup: prevents riding an
  // analog clutch in the partial-engagement band to accumulate unbounded deficit.
  const maxShiftFlightSeconds =
    spec.maxClutchOpenSeconds + Math.max(0.05, model.transmission.clutchEngagementSeconds);
  const torqueScale = context.engineTorqueScale ?? 1;

  if (context.gearChanged) {
    // A fresh shift resets the deficit and cancels any prior gear's active reward.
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

    if (crunchedWithClosedClutch) {
      missReason = isUpshift ? PerfectShiftMiss.ClutchNotUsed : PerfectShiftMiss.NotAnUpshift;
      accumulatedDeficitNms = 0;
    } else {
      if (!clutchJustClosed && state.secondsSinceShift <= maxShiftFlightSeconds) {
        /*
         * Measure the loss only while the shift is still open and within budget. On the
         * tick the clutch closes the shift is over, and folding that tick's figure in as
         * well would make the reward slightly more than the loss it is supposed to be
         * recovering.
         */
        const totalRatio = resolveTotalRatio(model.transmission, state.gear);
        const potential = potentialWheelTorqueNm(state, model, totalRatio, torqueScale);
        // What is actually reaching the road, via the clutch.
        const delivered = Math.abs(state.tractionForceN * model.tyres.radiusM);
        const deficit = potential - delivered;
        if (deficit > 0) {
          accumulatedDeficitNms += deficit * context.deltaSeconds;
        }
      }

      if (clutchJustClosed) {
        // Judge it.
        if (!isUpshift) {
          missReason = PerfectShiftMiss.NotAnUpshift;
        } else if (!state.shiftUsedClutch) {
          missReason = PerfectShiftMiss.ClutchNotUsed;
        } else if (!rpmWasInWindow) {
          missReason = PerfectShiftMiss.RpmOutsideWindow;
        } else if (
          state.shiftClutchOpenSeconds > spec.maxClutchOpenSeconds ||
          state.secondsSinceShift > maxShiftFlightSeconds
        ) {
          missReason = PerfectShiftMiss.ClutchTooSlow;
        } else if (input.throttle < spec.minThrottleOnEngage) {
          missReason = PerfectShiftMiss.ThrottleTooLow;
        } else if (Math.abs(state.slipRatio) > spec.maxSlipRatio) {
          missReason = PerfectShiftMiss.WheelsSlipping;
        } else {
          awarded = true;
          totalCount += 1;
          rewardSecondsRemaining = spec.rewardDurationSeconds;
          /*
           * Recover a fraction of the measured loss, spread evenly over the reward
           * window. This is the whole honesty of the mechanic: the magnitude comes from
           * how much delivery was actually missed, so it cannot exceed what the
           * drivetrain was already capable of producing.
           */
          rewardWheelTorqueNm =
            spec.rewardDurationSeconds > 0
              ? (accumulatedDeficitNms * spec.torqueRecoveryFraction) / spec.rewardDurationSeconds
              : 0;
        }
        accumulatedDeficitNms = 0;
      } else if (
        (state.shiftClutchOpenSeconds > spec.maxClutchOpenSeconds ||
          state.secondsSinceShift > maxShiftFlightSeconds) &&
        state.gear !== NEUTRAL_GEAR
      ) {
        // Too slow to ever qualify — disarm immediately so partial clutch riding cannot
        // bank deficit indefinitely.
        missReason = PerfectShiftMiss.ClutchTooSlow;
        accumulatedDeficitNms = 0;
      }
    }
  }

  if (rewardSecondsRemaining <= 0) {
    rewardSecondsRemaining = 0;
    rewardWheelTorqueNm = 0;
  }

  const armed =
    shiftInFlight &&
    isUpshift &&
    state.shiftUsedClutch &&
    rpmWasInWindow &&
    state.shiftClutchOpenSeconds <= spec.maxClutchOpenSeconds &&
    state.secondsSinceShift <= maxShiftFlightSeconds &&
    !awarded &&
    missReason === null;

  return {
    awarded,
    missReason,
    rewardSecondsRemaining,
    rewardWheelTorqueNm,
    accumulatedDeficitNms,
    totalCount,
    armed,
    window: shiftWindow,
  };
}

/**
 * How close the current engine speed is to the ideal shift point, `-1..1`.
 *
 * Zero means dead on. Negative means still short, positive means past it. Intended
 * for the HUD, where a signed distance is far more learnable than a boolean that only
 * says yes or no after the fact.
 */
export function shiftWindowProximity(model: VehicleModel, engineRpm: number): number {
  const shiftWindow = perfectShiftWindow(model);
  const tolerance = shiftWindow.highRpm - shiftWindow.centreRpm;
  if (tolerance <= 0) return 0;
  const offset = (engineRpm - shiftWindow.centreRpm) / tolerance;
  return offset < -1 ? -1 : offset > 1 ? 1 : offset;
}

/** Whether the engine is currently inside the window, so an upshift would arm. */
export function isInShiftWindow(model: VehicleModel, engineRpm: number): boolean {
  const shiftWindow = perfectShiftWindow(model);
  return engineRpm >= shiftWindow.lowRpm && engineRpm <= shiftWindow.highRpm;
}
