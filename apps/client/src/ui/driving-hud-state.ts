/**
 * Live 60 Hz driving HUD snapshot bridge and shift-grade feedback state (Phaser-free).
 *
 * The green band on the HUD shows the everyday powerband (`Good` / `Perfect` shifts).
 * The hidden `Carstasy!` tier is unmarked on the RPM bar and fires in bright gold only
 * when everything aligns inside the true peak-power sweet spot.
 */

import { CarstasyMiss, ShiftGrade } from '@carstasy/physics';
import type { DrivelineState, GearIndex, TransmissionSpec } from '@carstasy/shared-types';
import type { TransmissionMode } from '../game/player-settings.js';
import type { HeadlightMode } from '../world/headlight-state.js';

export type HudBannerTone = 'plain' | 'blue' | 'good' | 'warn' | 'bad' | 'accent' | 'gold';

export interface HudBanner {
  text: string;
  tone: HudBannerTone;
}

/** Animated shift-grade toast rendered above the top edge of the bottom HUD bar. */
export interface ShiftFeedbackPopup {
  grade: ShiftGrade;
  /** Primary uppercase headline (e.g. `CARSTASY!`, `PERFECT SHIFT!`, `BAD SHIFT`). */
  title: string;
  /** Optional secondary detail line (e.g. `WHEELSPIN`, `HIT REV LIMITER`, `PEAK SHIFT`). */
  subtitle: string | null;
  /** Seconds elapsed since this feedback appeared. */
  elapsedS: number;
  /** Total hold duration in seconds. */
  durationS: number;
  /** Normalized `0..1` lifecycle progress (`0` = start, `1` = end). */
  progress: number;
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
  /** True while a rev-limiter lockout is still active in the current gear (shifts would grade Bad). */
  gearHitRevLimiter: boolean;
  /** True only while a true hidden Carstasy surge is active (not everyday Good/Perfect). */
  carstasyActive: boolean;
  carstasyRewardSeconds: number;
  carstasyArmed: boolean;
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
  /** Current engaged gear (`-1` = R, `0` = N, `1..forwardGearCount`). */
  gear: GearIndex;
  /** Number of forward gears on the fitted transmission. */
  forwardGearCount: number;
  /** Current clutch/driveline coupling state (`open`, `slipping`, `locked`). */
  drivelineState: DrivelineState;
  /** Short uppercase label for the car's physical transmission hardware (e.g. `8-SPD AUTO (SEQ)`). */
  transmissionLabel: string;
  /** Gameplay driving shift assist mode (`manual` vs `auto`), shown separately from car hardware. */
  transmissionMode: TransmissionMode;
  /** Whether the car's physical gearbox exposes a driver clutch pedal. */
  hasClutchPedal: boolean;
  /** Factory electronics fitted on the car. */
  hasAbs: boolean;
  hasTractionControl: boolean;
  /** True while factory ABS is actively modulating braking slip. */
  absActive: boolean;
  /** True while factory TCS is actively cutting torque for wheelspin. */
  tcsActive: boolean;
  /** Signed driven-wheel longitudinal slip ratio (`+` wheelspin, `-` brake lockup). */
  slipRatio: number;
  /** Peak longitudinal grip slip ratio for the fitted tyres (from `tyres.peakSlipRatio`). */
  peakSlipRatio: number;
  /** Active vehicle headlight mode (`off`, `low`, `high`). */
  headlightMode: HeadlightMode;
  /** Engine mechanical health (`0..1`, `1` = healthy, `0` = completely malfunctioned). */
  engineHealth: number;
  /** True when engine damage has reached total malfunction (cannot catch on starter). */
  engineMalfunctioned: boolean;
  /** Active animated shift-grade popup above the HUD bar, or `null` when idle. */
  shiftFeedback: ShiftFeedbackPopup | null;
  banner: HudBanner;
}

/**
 * Compact uppercase pixel-font label for the vehicle's physical transmission hardware.
 * Kept distinct from the player's `Manual` / `Auto` driving assist setting.
 */
export function formatHudTransmissionType(transmission: TransmissionSpec): string {
  const speeds = transmission.forwardRatios.length;
  switch (transmission.type) {
    case 'manual':
      return `${speeds}-SPD MANUAL`;
    case 'automatic':
      return transmission.hasSequentialMode === true
        ? `${speeds}-SPD AUTO (SEQ)`
        : `${speeds}-SPD AUTO`;
    case 'dual_clutch':
      return `${speeds}-SPD DCT`;
    case 'sequential':
      return `${speeds}-SPD SEQ`;
    case 'cvt':
      return 'CVT';
    case 'single_speed':
      return '1-SPD EV';
  }
}

/** How long an everyday shift grade stays readable on the HUD, seconds. */
export const SHIFT_FEEDBACK_HOLD_S = 0.95;

/** Display duration for the showcase `Carstasy!` emblem, seconds. */
export const CARSTASY_FEEDBACK_HOLD_S = 1.15;

/** Backward-compatible alias for tests/callers. */
export const MISS_COACHING_HOLD_S = SHIFT_FEEDBACK_HOLD_S;

const MISS_LABELS: Readonly<Record<CarstasyMiss, string>> = Object.freeze({
  [CarstasyMiss.ClutchNotUsed]: 'USE CLUTCH',
  [CarstasyMiss.HitRevLimiter]: 'HIT REV LIMITER',
  [CarstasyMiss.RpmOutsideWindow]: 'RPM OUT OF BAND',
  [CarstasyMiss.ClutchTooSlow]: 'CLUTCH TOO SLOW',
  [CarstasyMiss.ThrottleTooLow]: 'MORE THROTTLE',
  [CarstasyMiss.WheelsSlipping]: 'WHEELSPIN',
  [CarstasyMiss.NotAnUpshift]: 'UPSHIFT ONLY',
  [CarstasyMiss.NoThrottleLift]: 'LIFT THROTTLE',
  [CarstasyMiss.EngineOverheating]: 'ENGINE TOO HOT',
});

/** Turn a Carstasy miss reason enum into a short HUD label. */
export function formatMissReason(reason: CarstasyMiss): string {
  return MISS_LABELS[reason] ?? reason.replace(/_/g, ' ').toUpperCase();
}

export interface HeldShiftFeedback {
  grade: ShiftGrade;
  reason: CarstasyMiss | null;
  elapsedS: number;
  durationS: number;
}

/**
 * Format a held shift feedback record into a structured popup for the above-HUD banner.
 * Returns `null` for silent `Normal` shifts.
 */
export function buildShiftFeedbackPopup(
  held: HeldShiftFeedback | null,
): ShiftFeedbackPopup | null {
  if (held === null) return null;
  const durationS = Math.max(0.01, held.durationS);
  const elapsedS = Math.max(0, Math.min(durationS, held.elapsedS));
  const progress = elapsedS / durationS;

  switch (held.grade) {
    case ShiftGrade.Carstasy:
      return {
        grade: held.grade,
        title: 'CARSTASY!',
        subtitle: null,
        elapsedS,
        durationS,
        progress,
      };
    case ShiftGrade.Perfect:
      return {
        grade: held.grade,
        title: 'PERFECT SHIFT!',
        subtitle: null,
        elapsedS,
        durationS,
        progress,
      };
    case ShiftGrade.Good:
      return {
        grade: held.grade,
        title: 'GOOD SHIFT',
        subtitle: null,
        elapsedS,
        durationS,
        progress,
      };
    case ShiftGrade.RevMatch:
      return {
        grade: held.grade,
        title: 'REV-MATCH!',
        subtitle: null,
        elapsedS,
        durationS,
        progress,
      };
    case ShiftGrade.Bad:
      return {
        grade: held.grade,
        title: 'BAD SHIFT',
        subtitle: held.reason !== null ? formatMissReason(held.reason) : null,
        elapsedS,
        durationS,
        progress,
      };
    case ShiftGrade.Normal:
      return null;
  }
}

/**
 * Latches the latest judged shift grade (`bad`, `good`, `perfect`, `rev_match`, `carstasy`)
 * so single-tick physics judgment events stay readable and animate cleanly above the HUD,
 * and tracks whether the active torque reward belongs to a true hidden `Carstasy!` surge.
 */
export class ShiftCoachingTracker {
  private held: HeldShiftFeedback | null = null;
  private remainingS = 0;
  private lastRewardWasCarstasy = false;

  update(
    grade: ShiftGrade | null,
    missReason: CarstasyMiss | null,
    rewardSecondsRemaining: number,
    deltaSeconds: number,
  ): HeldShiftFeedback | null {
    if (grade === ShiftGrade.Carstasy) {
      const durationS = CARSTASY_FEEDBACK_HOLD_S;
      this.lastRewardWasCarstasy = true;
      this.held = { grade: ShiftGrade.Carstasy, reason: null, elapsedS: 0, durationS };
      this.remainingS = durationS;
      return this.held;
    }

    if (grade === ShiftGrade.Normal) {
      // Everyday Normal shifts stay silent on the HUD, clearing any prior stale grade.
      this.lastRewardWasCarstasy = false;
      this.held = null;
      this.remainingS = 0;
      return null;
    }

    if (grade !== null) {
      this.lastRewardWasCarstasy = false;
      const reason =
        grade === ShiftGrade.Bad && missReason !== CarstasyMiss.NotAnUpshift ? missReason : null;
      this.held = {
        grade,
        reason,
        elapsedS: 0,
        durationS: SHIFT_FEEDBACK_HOLD_S,
      };
      this.remainingS = SHIFT_FEEDBACK_HOLD_S;
      return this.held;
    }

    if (rewardSecondsRemaining <= 0) {
      this.lastRewardWasCarstasy = false;
    }

    if (this.remainingS > 0 && this.held !== null) {
      const dt = Math.max(0, deltaSeconds);
      this.remainingS = Math.max(0, this.remainingS - dt);
      if (this.remainingS === 0) {
        this.held = null;
      } else {
        this.held = {
          ...this.held,
          elapsedS: this.held.durationS - this.remainingS,
        };
      }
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

/** Engine health below which the HUD indicator and banner warn of critical engine condition. */
export const ENGINE_CRITICAL_HEALTH_THRESHOLD = 0.3;

export interface BannerInputs {
  revLimiterLatched: boolean;
  engineRunning: boolean;
  fuelFraction: number;
  hasFuelTank: boolean;
  engineTemperatureC: number;
  overheatStartC: number;
  brakeTemperatureC: number;
  brakeFadeStartC: number;
  engineHealth?: number;
  engineMalfunctioned?: boolean;
}

/** Pick the single highest-priority vehicle status alert for the bottom HUD line. */
export function resolveDrivingBanner(input: BannerInputs): HudBanner {
  if (input.engineMalfunctioned === true) {
    return { text: 'ENGINE MALFUNCTION!', tone: 'bad' };
  }

  if (input.engineRunning && input.revLimiterLatched) {
    return { text: '!! REDLINE !!', tone: 'bad' };
  }

  if (input.engineHealth !== undefined && input.engineHealth < ENGINE_CRITICAL_HEALTH_THRESHOLD) {
    return { text: 'ENGINE CRITICAL!', tone: 'bad' };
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
