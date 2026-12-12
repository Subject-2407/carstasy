/**
 * Live 60 Hz driving HUD snapshot bridge and shift-grade feedback state (Phaser-free).
 *
 * The green band on the HUD shows the everyday powerband (`Good` / `Perfect` shifts).
 * The hidden `Carstasy!` tier is unmarked on the RPM bar and fires in bright gold only
 * when everything aligns inside the true peak-power sweet spot.
 */

import { PerfectShiftMiss, ShiftGrade } from '@carstasy/physics';

export type HudBannerTone = 'plain' | 'blue' | 'good' | 'warn' | 'bad' | 'accent' | 'gold';

export interface HudBanner {
  text: string;
  tone: HudBannerTone;
}

export interface DrivingHudSnapshot {
  rpm: number;
  maxRpm: number;
  redlineRpm: number;
  /** Everyday green powerband window (hides the exact Carstasy sweet spot inside it). */
  shiftLowRpm: number;
  shiftHighRpm: number;
  canUpshift: boolean;
  revLimiterLatched: boolean;
  /** True only while a true hidden Carstasy surge is active (not everyday Good/Perfect). */
  carstasyActive: boolean;
  perfectShiftRewardSeconds: number;
  perfectShiftArmed: boolean;
  engineRunning: boolean;
  fuelFraction: number;
  hasFuelTank: boolean;
  boostBar: number;
  peakBoostBar: number;
  nitrousCharge: number;
  nitrousActive: boolean;
  hasNitrous: boolean;
  engineTemperatureC: number;
  overheatStartC: number;
  brakeTemperatureC: number;
  brakeFadeStartC: number;
  tyreTemperatureC: number;
  /** Effective `0..1` throttle input sent to the car (includes Auto transmission lift). */
  throttleInput: number;
  /** Effective `0..1` clutch pedal input sent to the car (includes Auto transmission clutch). */
  clutchInput: number;
  /** Actual `0..1` mechanical clutch engagement (`0` = fully open, `1` = locked). */
  clutchEngagement: number;
  /** Remaining flash seconds (`> 0`) after a shift-up input fired. */
  shiftUpFlashS: number;
  /** Remaining flash seconds (`> 0`) after a shift-down input fired. */
  shiftDownFlashS: number;
  banner: HudBanner;
}

/** How long an everyday shift grade stays readable on the HUD, seconds. */
export const SHIFT_FEEDBACK_HOLD_S = 1.35;

/** Backward-compatible alias for tests/callers. */
export const MISS_COACHING_HOLD_S = SHIFT_FEEDBACK_HOLD_S;

const MISS_LABELS: Readonly<Record<PerfectShiftMiss, string>> = Object.freeze({
  [PerfectShiftMiss.ClutchNotUsed]: 'USE CLUTCH',
  [PerfectShiftMiss.RpmOutsideWindow]: 'RPM OUT OF BAND',
  [PerfectShiftMiss.ClutchTooSlow]: 'CLUTCH TOO SLOW',
  [PerfectShiftMiss.ThrottleTooLow]: 'MORE THROTTLE',
  [PerfectShiftMiss.WheelsSlipping]: 'WHEELSPIN',
  [PerfectShiftMiss.NotAnUpshift]: 'UPSHIFT ONLY',
});

/** Turn a physics miss reason enum into a short HUD label. */
export function formatMissReason(reason: PerfectShiftMiss): string {
  return MISS_LABELS[reason] ?? reason.replace(/_/g, ' ').toUpperCase();
}

export interface HeldShiftFeedback {
  grade: ShiftGrade;
  reason: PerfectShiftMiss | null;
}

/**
 * Latches the latest judged upshift grade (`bad`, `normal`, `good`, `perfect`, `carstasy`)
 * so single-tick physics judgment events stay readable on the HUD, and tracks whether the
 * currently active torque reward belongs to a true hidden `Carstasy!` surge.
 */
export class ShiftCoachingTracker {
  private held: HeldShiftFeedback | null = null;
  private remainingS = 0;
  private lastRewardWasCarstasy = false;

  update(
    grade: ShiftGrade | null,
    missReason: PerfectShiftMiss | null,
    rewardSecondsRemaining: number,
    deltaSeconds: number,
  ): HeldShiftFeedback | null {
    if (grade === ShiftGrade.Carstasy) {
      this.lastRewardWasCarstasy = true;
      this.held = { grade: ShiftGrade.Carstasy, reason: null };
      this.remainingS = Math.max(SHIFT_FEEDBACK_HOLD_S, rewardSecondsRemaining);
      return this.held;
    }

    if (grade !== null) {
      this.lastRewardWasCarstasy = false;
      const reason =
        grade === ShiftGrade.Bad && missReason !== PerfectShiftMiss.NotAnUpshift ? missReason : null;
      this.held = { grade, reason };
      this.remainingS = SHIFT_FEEDBACK_HOLD_S;
      return this.held;
    }

    if (rewardSecondsRemaining <= 0) {
      this.lastRewardWasCarstasy = false;
    }

    if (this.remainingS > 0) {
      this.remainingS = Math.max(0, this.remainingS - Math.max(0, deltaSeconds));
      if (this.remainingS === 0) this.held = null;
    }

    return this.held;
  }

  /** True only while a genuine hidden Carstasy surge is active. */
  isCarstasyActive(rewardSecondsRemaining: number): boolean {
    return this.lastRewardWasCarstasy && rewardSecondsRemaining > 0;
  }

  get currentFeedback(): HeldShiftFeedback | null {
    return this.held;
  }

  reset(): void {
    this.held = null;
    this.remainingS = 0;
    this.lastRewardWasCarstasy = false;
  }
}

export interface BannerInputs {
  rpm: number;
  shiftLowRpm: number;
  shiftHighRpm: number;
  canUpshift: boolean;
  revLimiterLatched: boolean;
  carstasyActive: boolean;
  engineRunning: boolean;
  /** Signed vehicle speed, m/s. Shift feedback stays hidden while stopped/stalled. */
  velocityMs: number;
  fuelFraction: number;
  hasFuelTank: boolean;
  engineTemperatureC: number;
  overheatStartC: number;
  brakeTemperatureC: number;
  brakeFadeStartC: number;
  heldFeedback: HeldShiftFeedback | null;
  coachingEnabled: boolean;
}

/** Pick the single highest-priority status/shift-grade banner for the bottom HUD line. */
export function resolveDrivingBanner(input: BannerInputs): HudBanner {
  const moving = input.engineRunning && Math.abs(input.velocityMs) >= 1.0;

  if (moving && input.carstasyActive) {
    return { text: '* CARSTASY! *', tone: 'gold' };
  }

  const inPowerband =
    moving &&
    input.canUpshift &&
    input.rpm >= input.shiftLowRpm &&
    input.rpm <= input.shiftHighRpm;

  if (input.coachingEnabled && inPowerband) {
    return { text: '>> SHIFT <<', tone: 'good' };
  }

  if (input.engineRunning && input.revLimiterLatched) {
    return { text: '!! REDLINE !!', tone: 'bad' };
  }

  if (moving && input.coachingEnabled && input.heldFeedback !== null) {
    switch (input.heldFeedback.grade) {
      case ShiftGrade.Carstasy:
        return { text: '* CARSTASY! *', tone: 'gold' };
      case ShiftGrade.Perfect:
        return { text: 'PERFECT SHIFT!', tone: 'good' };
      case ShiftGrade.Good:
        return { text: 'GOOD SHIFT', tone: 'blue' };
      case ShiftGrade.RevMatch:
        return { text: 'REV-MATCH!', tone: 'blue' };
      case ShiftGrade.Normal:
        return { text: 'NORMAL SHIFT', tone: 'plain' };
      case ShiftGrade.Bad:
        return {
          text:
            input.heldFeedback.reason !== null
              ? `BAD SHIFT - ${formatMissReason(input.heldFeedback.reason)}`
              : 'BAD SHIFT',
          tone: 'bad',
        };
    }
  }

  if (input.engineTemperatureC >= input.overheatStartC) {
    return { text: 'COOLANT OVERHEAT!', tone: 'bad' };
  }

  if (input.brakeTemperatureC >= input.brakeFadeStartC) {
    return { text: 'BRAKES OVERHEATING', tone: 'warn' };
  }

  if (input.hasFuelTank && input.fuelFraction <= 0.12) {
    return {
      text: input.fuelFraction <= 0.001 ? 'OUT OF FUEL!' : 'LOW FUEL',
      tone: input.fuelFraction <= 0.001 ? 'bad' : 'warn',
    };
  }

  return { text: '', tone: 'plain' };
}

type DrivingHudProvider = () => DrivingHudSnapshot | null;

let activeProvider: DrivingHudProvider | null = null;

/** Register the live 60 Hz driving HUD data source. Returns a disposer. */
export function registerDrivingHudProvider(provider: DrivingHudProvider): () => void {
  activeProvider = provider;
  return () => {
    if (activeProvider === provider) activeProvider = null;
  };
}

/** Read the current frame's driving HUD snapshot, or `null` when not driving. */
export function sampleDrivingHud(): DrivingHudSnapshot | null {
  return activeProvider !== null ? activeProvider() : null;
}
