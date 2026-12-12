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
  perfectShiftWindow,
  projectShiftRpm,
  type VehicleSimState,
} from '@carstasy/physics';
import { clamp01 } from '@carstasy/utilities';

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
      const clutchOpenEnough = state.clutchEngagement <= SHIFT_CLUTCH_USED_THRESHOLD;
      // On forward upshifts, keep a relaxed everyday shift cadence past the Good/Perfect
      // clutch threshold (1.5x) while staying well under Bad (2.5x), so Auto mode only
      // ever produces Normal shifts and leaves Good/Perfect/Carstasy to Manual driving.
      const relaxedUpshiftReady =
        this.pending !== 'up' ||
        state.gear < 1 ||
        state.clutchOpenSeconds > model.perfectShift.maxClutchOpenSeconds * 1.6;
      if (clutchOpenEnough && relaxedUpshiftReady) {
        const action = this.pending;
        this.phase = 'releasing';
        this.pending = 'none';
        this.cooldownS =
          action === 'down' && absSpeed < 1.0 ? STOP_DOWNSHIFT_COOLDOWN_S : SHIFT_COOLDOWN_S;
        return {
          ...frame,
          clutch: 1,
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
      // If we just downshifted into 1st at a standstill with no throttle, keep clutch open
      // rather than stalling the car.
      const shouldHoldOpen =
        state.gear !== NEUTRAL_GEAR &&
        absSpeed < 1.2 &&
        frame.throttle < 0.05;
      if (shouldHoldOpen || state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD) {
        this.phase = 'idle';
      }
      return {
        ...frame,
        clutch: shouldHoldOpen ? 1 : 0,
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
        const win = perfectShiftWindow(model);
        const cruiseRpm = idleRpm + (win.lowRpm - idleRpm) * 0.56;
        const briskRpm = Math.max(cruiseRpm + 250, win.lowRpm - 200);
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

      // Downshift decision: coasting/braking to low RPM, stopped in high gear, or kickdown.
      if (state.gear > 1) {
        const projectedLower = projectShiftRpm(
          model.transmission,
          state.gear,
          state.gear - 1,
          state.engineRpm,
        );
        const stoppedInHighGear = absSpeed < 1.0;
        const lowRpmDownshift =
          state.engineRpm < idleRpm + 750 && projectedLower < redlineRpm * 0.85;
        const kickdown =
          frame.throttle >= 0.85 &&
          frame.brake < 0.05 &&
          state.engineRpm < redlineRpm * 0.45 &&
          projectedLower < redlineRpm * 0.8;

        if (stoppedInHighGear || lowRpmDownshift || kickdown) {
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

    // Anti-stall & smooth launch clutch feathering in 1st / Reverse or low-RPM stops.
    let autoClutch = 0;
    const isLowGear = state.gear === 1 || state.gear === REVERSE_GEAR;
    if (
      (absSpeed < 1.2 && frame.throttle < 0.05) ||
      (frame.brake > 0.05 && state.engineRpm < idleRpm + 420) ||
      (frame.handbrake && state.engineRpm < idleRpm + 450) ||
      state.engineRpm < idleRpm + 180
    ) {
      autoClutch = 1;
    } else if (isLowGear && absSpeed < 3.5 && frame.throttle >= 0.05) {
      // Feather the launch smoothly so RPM builds cleanly above idle before full lockup.
      const rpmProgress = clamp01((state.engineRpm - (idleRpm + 150)) / 950);
      autoClutch = clamp01(1 - rpmProgress);
    }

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
