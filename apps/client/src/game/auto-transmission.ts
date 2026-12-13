/**
 * Automatic transmission assist driver (Phaser-free).
 *
 * Translates player longitudinal pedals (`throttle` = forward, `brake` = brake/reverse)
 * into clean `InputFrame` clutch, pedal, and shift commands when the player chooses
 * `Auto` mode — matching standard automatic car-game controls:
 *
 * - Forward / Neutral: `throttle` drives forward (auto-shifting N -> 1..N); `brake`
 *   brakes while moving forward, pauses briefly at rest, then shifts into Reverse.
 *   Pressing `brake` from a standstill shifts into Reverse immediately.
 * - Reverse: `brake` accelerates backwards; `throttle` brakes while moving backwards,
 *   then seamlessly shifts `R -> N -> 1` and accelerates forward.
 *
 * Runs strictly on top of the same `InputFrame` interface a human player uses — never
 * mutates vehicle specs or physics. Upshifts stay brisk and throttle-responsive while
 * shifting just below the hidden Carstasy window so Carstasy remains a Manual skill reward.
 */

import {
  NEUTRAL_GEAR,
  REVERSE_GEAR,
  type InputFrame,
  type VehicleModel,
} from '@carstasy/shared-types';
import {
  CLUTCH_CLOSED_THRESHOLD,
  REVERSE_ENGAGE_MAX_SPEED_MS,
  SHIFT_CLUTCH_USED_THRESHOLD,
  carstasyWindowForGear,
  forwardSpeedMs,
  powerbandShiftWindow,
  projectShiftRpm,
  resolveTotalRatio,
  transmissionHasClutchPedal,
  transmissionNeedsClutchToShift,
  type VehicleSimState,
} from '@carstasy/physics';
import { clamp01 } from '@carstasy/utilities';

const RPM_PER_RAD_PER_SECOND = 30 / Math.PI;
const PEDAL_ACTIVE_THRESHOLD = 0.05;
/** Signed travel speed below which Auto mode treats the car as slow enough to switch direction, m/s. */
const DIRECTION_SWITCH_SPEED_MS = 0.35;
/** Hold duration at rest after braking from forward speed before engaging Reverse, seconds. */
const REVERSE_HOLD_DELAY_S = 0.22;
/** Hold duration at rest after braking from reverse speed before engaging 1st, seconds. */
const FORWARD_HOLD_DELAY_S = 0.12;

/**
 * Resolve the effective throttle and brake pedals sent to physics for Auto mode.
 *
 * In Reverse, the brake/reverse pedal (`S` / `LT`) becomes the accelerator and the
 * forward pedal (`W` / `RT`) brakes. Holding both pedals always prioritises braking.
 */
function resolveAutoPedals(frame: InputFrame, gear: number): InputFrame {
  const hasForward = frame.throttle > PEDAL_ACTIVE_THRESHOLD;
  const hasReverse = frame.brake > PEDAL_ACTIVE_THRESHOLD;

  if (gear === REVERSE_GEAR) {
    if (hasReverse && !hasForward) {
      return { ...frame, throttle: frame.brake, brake: 0 };
    }
    if (hasForward) {
      return { ...frame, throttle: 0, brake: Math.max(frame.throttle, frame.brake) };
    }
    return { ...frame, throttle: 0, brake: 0 };
  }

  if (hasForward && hasReverse) {
    return { ...frame, throttle: 0, brake: frame.brake };
  }

  return frame;
}

/**
 * Predictive clutch modulation for Auto gameplay mode.
 *
 * Keeps any gearbox — including 3-pedal manuals and dog-box sequentials — from stalling
 * during turnarounds, reverse-slide exits, hard braking, wheel lockup, handbrake slides,
 * or low-speed stops, so in Auto mode a stall only ever reflects an engine problem
 * (fuel starvation, future engine failure, or switching the ignition off).
 */
function computeAntiStallClutch(
  frame: InputFrame,
  state: VehicleSimState,
  model: VehicleModel,
): number {
  if (state.gear === NEUTRAL_GEAR) return 0;

  const { idleRpm } = model.engine;
  const absSpeed = Math.abs(state.velocityMs);
  const totalRatio = resolveTotalRatio(model.transmission, state.gear);
  // Signed engine speed implied by current wheel rotation and gear. Negative means
  // the wheels are spinning opposite the selected gear (e.g. turnaround exit slide or
  // rolling backwards in 1st), which would violently drag the engine below stallRpm.
  const signedSyncRpm = state.wheelAngularVelocity * totalRatio * RPM_PER_RAD_PER_SECOND;
  const wheelLocking =
    (frame.brake > 0.1 || frame.handbrake) &&
    state.slipRatio < -model.tyres.peakSlipRatio * 0.8;
  const turnaroundArc = state.direction.turnaroundArcRemainingSeconds > 0;
  const turnaroundSlide =
    state.direction.turnaroundSlipRemainingSeconds > 0 ||
    state.direction.turnaroundRecoverySeconds > 0;

  if (
    turnaroundArc ||
    wheelLocking ||
    (absSpeed < 1.2 && frame.throttle < 0.05) ||
    (frame.brake > 0.05 && (signedSyncRpm < idleRpm + 550 || state.engineRpm < idleRpm + 550)) ||
    (frame.handbrake && (signedSyncRpm < idleRpm + 600 || state.engineRpm < idleRpm + 600)) ||
    (signedSyncRpm < idleRpm + 250 && frame.throttle < 0.05)
  ) {
    return 1;
  }

  // Rolling/sliding opposite the engaged gear (e.g. turnaround exit slide): keep clutch
  // disengaged until engine speed is safely above idle, then feather smoothly under throttle.
  if (signedSyncRpm < 0 || (turnaroundSlide && signedSyncRpm < idleRpm + 350)) {
    if (frame.throttle < 0.05 || state.engineRpm < idleRpm + 450) return 1;
    const recoveryProgress = clamp01((state.engineRpm - (idleRpm + 450)) / 1300);
    return clamp01(Math.max(0.35, 1 - recoveryProgress));
  }

  // Engine speed dipping near idle in any gear: protect against stall immediately.
  if (state.engineRpm < idleRpm + 280) {
    if (frame.throttle < 0.05 || absSpeed < 1.0) return 1;
    const progress = clamp01((state.engineRpm - (idleRpm + 180)) / 850);
    return clamp01(1 - progress);
  }

  // Smooth launch clutch feathering in 1st / Reverse (or low sync speed in any gear).
  const isLowGear = state.gear === 1 || state.gear === REVERSE_GEAR;
  if (
    (isLowGear && absSpeed < 3.5 && frame.throttle >= 0.05) ||
    (signedSyncRpm < idleRpm + 200 && frame.throttle >= 0.05)
  ) {
    // High-capacity race clutches bite hard even at low engagement; let revs build above
    // idle before feeding torque into stationary wheels.
    const launchFloorRpm = idleRpm + (absSpeed < 1.0 ? 450 : 150);
    const rpmProgress = clamp01((state.engineRpm - launchFloorRpm) / 950);
    return clamp01(1 - rpmProgress);
  }

  return 0;
}

type PendingAction = 'none' | 'up' | 'down' | 'reverse';
type Phase = 'idle' | 'declutching' | 'releasing';

const SHIFT_COOLDOWN_S = 0.5;
const STOP_DOWNSHIFT_COOLDOWN_S = 0.14;

export class AutoTransmissionDriver {
  private phase: Phase = 'idle';
  private pending: PendingAction = 'none';
  /** When shifting out of Reverse on forward intent, chain `R -> N -> 1` in one declutch. */
  private chainToFirst = false;
  /** True while releasing a forward upshift (`gear >= 1`) so clutchless shifts stay capped at Normal. */
  private releasingUpshift = false;
  private cooldownS = 0;
  /**
   * True when the player is holding the opposite-direction pedal to brake down from speed.
   * Requires a short hold at rest before switching direction so coming to a stop never
   * jolts the car the other way; pressing from rest switches immediately.
   */
  private brakingFromOpposite = false;
  private directionHoldS = 0;

  /**
   * Transform a player `InputFrame` for one fixed physics tick.
   * Passes `frame` through untouched when `enabled` is `false` (Manual mode).
   */
  apply(
    frame: InputFrame,
    state: VehicleSimState,
    model: VehicleModel,
    enabled: boolean,
    deltaSeconds: number,
  ): InputFrame {
    if (!enabled) {
      this.reset();
      return frame;
    }

    const dt = Math.max(0, deltaSeconds);
    if (this.cooldownS > 0) this.cooldownS = Math.max(0, this.cooldownS - dt);

    // Dead engine: hold clutch automatically while the player holds Start Engine so [G]
    // always catches even if the car was left in gear.
    if (!state.engineRunning) {
      this.resetShiftState();
      return {
        ...frame,
        clutch: frame.startEngine ? 1 : frame.clutch,
        shiftUp: false,
        shiftDown: false,
        toggleReverse: false,
      };
    }

    const topGear = model.transmission.forwardRatios.length;
    const absSpeed = Math.abs(state.velocityMs);
    const signedForwardSpeed = forwardSpeedMs(state.velocityMs, state.facing);
    const { idleRpm, redlineRpm } = model.engine;
    const hasClutchPedal = transmissionHasClutchPedal(model.transmission.type);
    const needsClutch = transmissionNeedsClutchToShift(model.transmission.type);
    const needsLaunchClutch = hasClutchPedal && state.gear === NEUTRAL_GEAR && absSpeed < 1.2;

    const hasForwardIntent =
      frame.throttle > PEDAL_ACTIVE_THRESHOLD && frame.brake <= PEDAL_ACTIVE_THRESHOLD;
    const hasReverseIntent =
      frame.brake > PEDAL_ACTIVE_THRESHOLD && frame.throttle <= PEDAL_ACTIVE_THRESHOLD;
    const effectiveFrame = resolveAutoPedals(frame, state.gear);

    this.updateDirectionHold(
      state.gear,
      signedForwardSpeed,
      hasForwardIntent,
      hasReverseIntent,
      dt,
    );

    if (this.phase === 'idle') {
      // Explicit reverse toggle / neutral exit from player (works at low speed, with auto-clutch).
      if (frame.toggleReverse && absSpeed <= REVERSE_ENGAGE_MAX_SPEED_MS) {
        this.brakingFromOpposite = false;
        this.directionHoldS = 0;
        this.queueShift('reverse');
      } else if (
        frame.shiftUp &&
        state.gear === REVERSE_GEAR &&
        absSpeed <= REVERSE_ENGAGE_MAX_SPEED_MS
      ) {
        this.brakingFromOpposite = false;
        this.directionHoldS = 0;
        this.queueShift('up');
      } else if (
        !frame.handbrake &&
        state.gear >= 0 &&
        hasReverseIntent &&
        signedForwardSpeed <= DIRECTION_SWITCH_SPEED_MS &&
        absSpeed <= REVERSE_ENGAGE_MAX_SPEED_MS &&
        (!this.brakingFromOpposite || this.directionHoldS >= REVERSE_HOLD_DELAY_S)
      ) {
        // Common auto-car reverse: holding S/Brake at rest (or holding briefly after braking
        // to a stop) shifts directly into Reverse.
        this.brakingFromOpposite = false;
        this.directionHoldS = 0;
        this.queueShift('reverse');
      } else if (
        !frame.handbrake &&
        state.gear === REVERSE_GEAR &&
        hasForwardIntent &&
        signedForwardSpeed >= -DIRECTION_SWITCH_SPEED_MS &&
        topGear >= 1 &&
        (!this.brakingFromOpposite || this.directionHoldS >= FORWARD_HOLD_DELAY_S)
      ) {
        // Common auto-car forward recovery: pressing W/Gas from Reverse at rest (or after
        // braking to a stop) seamlessly shifts R -> N -> 1.
        this.brakingFromOpposite = false;
        this.directionHoldS = 0;
        this.queueShift('up', true);
      }
    }

    // Active shift sequence: declutch -> shift -> release.
    if (this.phase === 'declutching') {
      const clutchRequiredForThisShift = needsClutch || needsLaunchClutch;
      const clutchOpenEnough = !clutchRequiredForThisShift
        ? true
        : needsLaunchClutch
          ? state.clutchEngagement <= 0.05
          : state.clutchEngagement <= SHIFT_CLUTCH_USED_THRESHOLD;
      // On forward upshifts with a manual clutch, keep a relaxed everyday shift cadence
      // past the Good/Perfect clutch threshold (1.5x) while staying well under Bad (2.5x),
      // so Auto mode only ever produces Normal shifts and leaves Good/Perfect/Carstasy to
      // Manual driving. Clutchless gearboxes (automatic / DCT / sequential) shift directly
      // and handle their own actuation window in physics.
      const relaxedUpshiftReady =
        !needsClutch ||
        this.pending !== 'up' ||
        state.gear < 1 ||
        state.clutchOpenSeconds > model.carstasy.maxClutchOpenSeconds * 1.6;
      const shiftBrake =
        this.pending === 'up' && state.gear === REVERSE_GEAR ? 0 : effectiveFrame.brake;
      if (clutchOpenEnough && relaxedUpshiftReady) {
        const action = this.pending;
        if (action === 'up' && state.gear === REVERSE_GEAR && this.chainToFirst) {
          this.chainToFirst = false;
          this.phase = 'declutching';
          this.pending = 'up';
        } else {
          this.chainToFirst = false;
          this.releasingUpshift = action === 'up' && state.gear >= 1;
          this.phase = 'releasing';
          this.pending = 'none';
        }
        this.cooldownS =
          action === 'down' && absSpeed < 1.0 ? STOP_DOWNSHIFT_COOLDOWN_S : SHIFT_COOLDOWN_S;
        return {
          ...effectiveFrame,
          brake: shiftBrake,
          clutch: clutchRequiredForThisShift ? 1 : 0,
          throttle:
            action === 'down' && absSpeed >= 2.0 ? Math.max(effectiveFrame.throttle, 0.25) : 0,
          shiftUp: action === 'up',
          shiftDown: action === 'down',
          toggleReverse: action === 'reverse',
        };
      }
      return {
        ...effectiveFrame,
        brake: shiftBrake,
        clutch: 1,
        throttle: 0,
        shiftUp: false,
        shiftDown: false,
        toggleReverse: false,
      };
    }

    if (this.phase === 'releasing') {
      // Never drop the clutch into a stall if the car is stopped, braking, turning around,
      // or sliding backwards right after a shift.
      const antiStallClutch = computeAntiStallClutch(effectiveFrame, state, model);
      const shiftSettled =
        state.shiftActuationRemainingSeconds <= 0 &&
        state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD;
      // On clutchless forward upshifts, ease throttle slightly until shift actuation settles
      // so high-spec modified builds (where wheelspin, cooldown, or rapid RPM climb can push
      // `rpmAtShift` into the dynamic powerband/perfect window) remain capped at Normal.
      const throttle =
        !needsClutch && this.releasingUpshift && !shiftSettled
          ? Math.min(effectiveFrame.throttle, model.carstasy.minThrottleOnEngage * 0.75)
          : effectiveFrame.throttle;
      if (antiStallClutch > PEDAL_ACTIVE_THRESHOLD || shiftSettled) {
        this.phase = 'idle';
        this.releasingUpshift = false;
      }
      return {
        ...effectiveFrame,
        throttle,
        clutch: antiStallClutch,
        shiftUp: false,
        shiftDown: false,
        toggleReverse: false,
      };
    }

    // Neutral: pull into 1st automatically as soon as the driver touches the throttle.
    if (state.gear === NEUTRAL_GEAR) {
      if (hasForwardIntent && !frame.handbrake && topGear >= 1) {
        this.queueShift('up');
        return {
          ...effectiveFrame,
          clutch: 1,
          throttle: 0,
          shiftUp: false,
          shiftDown: false,
          toggleReverse: false,
        };
      }
      return {
        ...effectiveFrame,
        clutch: 0,
        shiftUp: false,
        shiftDown: false,
        toggleReverse: false,
      };
    }

    // In gear (1..topGear or Reverse): check for upshift / downshift when forward.
    if (state.gear >= 1 && this.cooldownS <= 0 && !frame.handbrake) {
      // Upshift decision: throttle-responsive, capped just below the hidden Carstasy band
      // so Auto drives smoothly and briskly while Carstasy stays Manual-only.
      if (
        state.gear < topGear &&
        effectiveFrame.throttle > 0.1 &&
        effectiveFrame.brake < PEDAL_ACTIVE_THRESHOLD &&
        state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD
      ) {
        const win = carstasyWindowForGear(model, state.gear);
        const powerband = powerbandShiftWindow(model, state.gear, state.engineRpmRatePerSecond);
        const climbLeadRpm = Math.max(0, state.engineRpmRatePerSecond) * dt * 2;
        // On a clutchless gearbox Auto mode cannot dawdle on a clutch pedal to keep the
        // grade Normal, so cap brisk upshifts below this gear's dynamic powerband threshold
        // and leave Good / Perfect / Carstasy to manual +/- control.
        const briskCap = needsClutch
          ? win.lowRpm - 200
          : powerband.lowRpm - 100 - climbLeadRpm;
        const briskRpm = Math.max(idleRpm + 400, briskCap);
        const cruiseRpm = Math.max(
          idleRpm + 250,
          Math.min(briskRpm, idleRpm + (win.lowRpm - idleRpm) * 0.56),
        );
        const throttleFactor = clamp01((effectiveFrame.throttle - 0.15) / 0.75);
        const upshiftRpm = cruiseRpm + (briskRpm - cruiseRpm) * throttleFactor;

        if (state.engineRpm >= upshiftRpm && Math.abs(state.slipRatio) <= 0.35) {
          this.queueShift('up');
          return {
            ...effectiveFrame,
            clutch: 1,
            throttle: 0,
            shiftUp: false,
            shiftDown: false,
            toggleReverse: false,
          };
        }
      }

      // Downshift decision: coasting/braking to low RPM, stopped or sliding in high gear, or kickdown.
      if (state.gear > 1) {
        const totalRatio = resolveTotalRatio(model.transmission, state.gear);
        const signedSyncRpm = state.wheelAngularVelocity * totalRatio * RPM_PER_RAD_PER_SECOND;
        const projectedLower = projectShiftRpm(
          model.transmission,
          state.gear,
          state.gear - 1,
          state.engineRpm,
        );
        const stoppedOrSlowInHighGear = absSpeed < 1.0 || signedSyncRpm < idleRpm + 200;
        const lowRpmDownshift =
          state.engineRpm < idleRpm + 750 && projectedLower < redlineRpm * 0.85;
        const kickdown =
          effectiveFrame.throttle >= 0.85 &&
          effectiveFrame.brake < PEDAL_ACTIVE_THRESHOLD &&
          state.engineRpm < redlineRpm * 0.45 &&
          projectedLower < redlineRpm * 0.8;

        if (stoppedOrSlowInHighGear || lowRpmDownshift || kickdown) {
          this.queueShift('down');
          return {
            ...effectiveFrame,
            clutch: 1,
            throttle: 0,
            shiftUp: false,
            shiftDown: false,
            toggleReverse: false,
          };
        }
      }
    }

    // Predictive anti-stall & smooth launch clutch feathering for every driving manoeuvre.
    const autoClutch = computeAntiStallClutch(effectiveFrame, state, model);

    return {
      ...effectiveFrame,
      clutch: autoClutch,
      shiftUp: false,
      shiftDown: false,
      toggleReverse: false,
    };
  }

  reset(): void {
    this.resetShiftState();
    this.cooldownS = 0;
  }

  private resetShiftState(): void {
    this.phase = 'idle';
    this.pending = 'none';
    this.chainToFirst = false;
    this.releasingUpshift = false;
    this.brakingFromOpposite = false;
    this.directionHoldS = 0;
  }

  private queueShift(action: Exclude<PendingAction, 'none'>, chainToFirst = false): void {
    this.phase = 'declutching';
    this.pending = action;
    this.chainToFirst = chainToFirst;
  }

  private updateDirectionHold(
    gear: number,
    signedForwardSpeed: number,
    hasForwardIntent: boolean,
    hasReverseIntent: boolean,
    dt: number,
  ): void {
    if (gear === REVERSE_GEAR) {
      if (!hasForwardIntent) {
        this.brakingFromOpposite = false;
        this.directionHoldS = 0;
      } else if (signedForwardSpeed < -DIRECTION_SWITCH_SPEED_MS) {
        this.brakingFromOpposite = true;
        this.directionHoldS = 0;
      } else if (this.brakingFromOpposite) {
        this.directionHoldS += dt;
      }
      return;
    }

    if (!hasReverseIntent) {
      this.brakingFromOpposite = false;
      this.directionHoldS = 0;
    } else if (signedForwardSpeed > DIRECTION_SWITCH_SPEED_MS) {
      this.brakingFromOpposite = true;
      this.directionHoldS = 0;
    } else if (this.brakingFromOpposite) {
      this.directionHoldS += dt;
    }
  }
}
