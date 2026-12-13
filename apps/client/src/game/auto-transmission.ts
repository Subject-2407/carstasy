/**
 * Automatic transmission assist driver (Phaser-free).
 *
 * Translates player pedals (`throttle`, `brake`, `toggleReverse`, `startEngine`) into
 * clean `InputFrame` clutch and shift commands when the player chooses `Auto` mode.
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
  SHIFT_CLUTCH_USED_THRESHOLD,
  carstasyWindow,
  powerbandShiftWindow,
  projectShiftRpm,
  resolveTotalRatio,
  transmissionHasClutchPedal,
  transmissionNeedsClutchToShift,
  type VehicleSimState,
} from '@carstasy/physics';
import { clamp01 } from '@carstasy/utilities';

const RPM_PER_RAD_PER_SECOND = 30 / Math.PI;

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
    if (frame.throttle < 0.05) return 1;
    const progress = clamp01((state.engineRpm - (idleRpm + 180)) / 850);
    return clamp01(1 - progress);
  }

  // Smooth launch clutch feathering in 1st / Reverse (or low sync speed in any gear).
  const isLowGear = state.gear === 1 || state.gear === REVERSE_GEAR;
  if (
    (isLowGear && absSpeed < 3.5 && frame.throttle >= 0.05) ||
    (signedSyncRpm < idleRpm + 200 && frame.throttle >= 0.05)
  ) {
    const rpmProgress = clamp01((state.engineRpm - (idleRpm + 150)) / 950);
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
  private cooldownS = 0;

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
      this.phase = 'idle';
      this.pending = 'none';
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
    const { idleRpm, redlineRpm } = model.engine;
    const hasClutchPedal = transmissionHasClutchPedal(model.transmission.type);
    const needsClutch = transmissionNeedsClutchToShift(model.transmission.type);
    const needsLaunchClutch = hasClutchPedal && state.gear === NEUTRAL_GEAR && absSpeed < 1.2;

    // Reverse toggle request from the player (works at low speed, with auto-clutch).
    if (frame.toggleReverse && absSpeed <= 1.5 && this.phase === 'idle') {
      this.phase = 'declutching';
      this.pending = 'reverse';
    } else if (frame.shiftUp && state.gear === REVERSE_GEAR && absSpeed <= 1.5 && this.phase === 'idle') {
      // Allow tapping E from Reverse to return to Neutral.
      this.phase = 'declutching';
      this.pending = 'up';
    }

    // Active shift sequence: declutch -> shift -> release.
    if (this.phase === 'declutching') {
      const clutchRequiredForThisShift = needsClutch || needsLaunchClutch;
      const clutchOpenEnough =
        !clutchRequiredForThisShift || state.clutchEngagement <= SHIFT_CLUTCH_USED_THRESHOLD;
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
      if (clutchOpenEnough && relaxedUpshiftReady) {
        const action = this.pending;
        this.phase = 'releasing';
        this.pending = 'none';
        this.cooldownS =
          action === 'down' && absSpeed < 1.0 ? STOP_DOWNSHIFT_COOLDOWN_S : SHIFT_COOLDOWN_S;
        return {
          ...frame,
          clutch: clutchRequiredForThisShift ? 1 : 0,
          throttle: action === 'down' && absSpeed >= 2.0 ? Math.max(frame.throttle, 0.25) : 0,
          shiftUp: action === 'up',
          shiftDown: action === 'down',
          toggleReverse: action === 'reverse',
        };
      }
      return {
        ...frame,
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
      const antiStallClutch = computeAntiStallClutch(frame, state, model);
      const shiftSettled =
        state.shiftActuationRemainingSeconds <= 0 &&
        state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD;
      if (antiStallClutch > 0.05 || shiftSettled) {
        this.phase = 'idle';
      }
      return {
        ...frame,
        clutch: antiStallClutch,
        shiftUp: false,
        shiftDown: false,
        toggleReverse: false,
      };
    }

    // Neutral: pull into 1st automatically as soon as the driver touches the throttle.
    if (state.gear === NEUTRAL_GEAR) {
      if (frame.throttle > 0.05 && frame.brake < 0.05 && !frame.handbrake && topGear >= 1) {
        this.phase = 'declutching';
        this.pending = 'up';
        return {
          ...frame,
          clutch: 1,
          throttle: 0,
          shiftUp: false,
          shiftDown: false,
          toggleReverse: false,
        };
      }
      return {
        ...frame,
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
        frame.throttle > 0.1 &&
        frame.brake < 0.05 &&
        state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD
      ) {
        const win = carstasyWindow(model);
        const powerband = powerbandShiftWindow(model);
        const cruiseRpm = idleRpm + (win.lowRpm - idleRpm) * 0.56;
        // On a clutchless gearbox Auto mode cannot dawdle on a clutch pedal to keep the
        // grade Normal, so cap brisk upshifts just below the powerband threshold and leave
        // Good / Perfect / Carstasy to manual +/- control.
        const briskCap = needsClutch ? win.lowRpm - 200 : powerband.lowRpm - 100;
        const briskRpm = Math.max(cruiseRpm + 250, briskCap);
        const throttleFactor = clamp01((frame.throttle - 0.15) / 0.75);
        const upshiftRpm = cruiseRpm + (briskRpm - cruiseRpm) * throttleFactor;

        if (state.engineRpm >= upshiftRpm && Math.abs(state.slipRatio) <= 0.35) {
          this.phase = 'declutching';
          this.pending = 'up';
          return {
            ...frame,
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
          frame.throttle >= 0.85 &&
          frame.brake < 0.05 &&
          state.engineRpm < redlineRpm * 0.45 &&
          projectedLower < redlineRpm * 0.8;

        if (stoppedOrSlowInHighGear || lowRpmDownshift || kickdown) {
          this.phase = 'declutching';
          this.pending = 'down';
          return {
            ...frame,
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
    const autoClutch = computeAntiStallClutch(frame, state, model);

    return {
      ...frame,
      clutch: autoClutch,
      shiftUp: false,
      shiftDown: false,
      toggleReverse: false,
    };
  }

  reset(): void {
    this.phase = 'idle';
    this.pending = 'none';
    this.cooldownS = 0;
  }
}
