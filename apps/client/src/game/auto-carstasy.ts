/**
 * Temporary Auto-Carstasy demo driver (Phaser-free).
 *
 * Drives the exact same `InputFrame` (`clutch`, `shiftUp`) a human player uses so you
 * can watch, hear, and feel the exact timing of a stock-spec Carstasy upshift on the
 * live HUD and shift-light bar. Never modifies physics or vehicle specs.
 */

import type { InputFrame, VehicleModel } from '@carstasy/shared-types';
import {
  CLUTCH_CLOSED_THRESHOLD,
  SHIFT_CLUTCH_USED_THRESHOLD,
  perfectShiftWindow,
  type VehicleSimState,
} from '@carstasy/physics';

type Phase = 'idle' | 'declutching' | 'releasing';

export class AutoCarstasyDriver {
  private phase: Phase = 'idle';

  /**
   * Transform the player's `InputFrame` for one fixed physics tick.
   *
   * Only intervenes during committed forward acceleration (`throttle >= 0.6`, no brake
   * or handbrake, forward gear below top gear). Otherwise passes `frame` through untouched.
   */
  apply(
    frame: InputFrame,
    state: VehicleSimState,
    model: VehicleModel,
    enabled: boolean,
  ): InputFrame {
    if (
      !enabled ||
      !state.engineRunning ||
      frame.brake > 0.05 ||
      frame.handbrake ||
      frame.throttle < model.perfectShift.minThrottleOnEngage
    ) {
      this.phase = 'idle';
      return frame;
    }

    const topGear = model.transmission.forwardRatios.length;
    if (state.gear < 1 || state.gear >= topGear) {
      this.phase = 'idle';
      return frame;
    }

    if (this.phase === 'releasing') {
      if (state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD) {
        this.phase = 'idle';
      }
      return { ...frame, clutch: 0, shiftUp: false };
    }

    if (this.phase === 'declutching') {
      if (state.clutchEngagement <= SHIFT_CLUTCH_USED_THRESHOLD) {
        this.phase = 'releasing';
        // Keep clutch depressed on the shift tick itself so `advanceClutch` does not lift
        // engagement above `SHIFT_CLUTCH_USED_THRESHOLD` before `applyGearChange` reads it.
        return { ...frame, clutch: 1, throttle: 0, shiftUp: true };
      }
      // Lift off throttle while declutching so unloaded RPM stays inside the shift window.
      return { ...frame, clutch: 1, throttle: 0, shiftUp: false };
    }

    // Idle: arm declutch at the centre of the Carstasy window so lifting throttle during
    // the brief declutch drops RPM cleanly inside `[win.lowRpm, win.highRpm]`.
    const win = perfectShiftWindow(model);
    if (
      state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD &&
      state.engineRpm >= win.centreRpm &&
      Math.abs(state.slipRatio) <= model.perfectShift.maxSlipRatio
    ) {
      this.phase = 'declutching';
      return { ...frame, clutch: 1, throttle: 0, shiftUp: false };
    }

    return frame;
  }

  reset(): void {
    this.phase = 'idle';
  }
}
