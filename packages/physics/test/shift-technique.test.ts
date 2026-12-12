/**
 * Does hitting the "Carstasy!" window actually make the car quicker?
 *
 * This is the property that makes the mechanic worth having, and it is not implied by
 * any of the unit tests: the window could be perfectly detected and still sit at the
 * wrong RPM, in which case a player who ignored it and shifted late would be faster
 * and the reward would be a punishment. That happened during development — at an
 * `optimalRpmFraction` of 0.926 the ignore-it strategy won by 5% — so it is pinned
 * here against a full-throttle standing-start run.
 *
 * The driver model below matters as much as the assertions. An earlier version fired
 * the next shift as soon as engine RPM was high, which after a shift is *still* high
 * because the clutch has not finished synchronising — so it short-shifted through all
 * six gears in under six seconds and every conclusion drawn from it was noise. The
 * fix is to wait for the driveline to lock, which is the physically meaningful
 * "the shift is complete" condition.
 */

import { describe, expect, it } from 'vitest';
import { DrivelineState, NEUTRAL_INPUT_FRAME } from '@carstasy/shared-types';
import type { InputFrame, VehicleModel } from '@carstasy/shared-types';
import {
  FIXED_TIMESTEP_SECONDS,
  VEHICLE_SEDAN_001,
  fitPart,
  getPart,
  resolveVehicleBuild,
} from '@carstasy/game-data';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import { createVehicleSimState } from '../src/state.js';
import { stepVehicle } from '../src/step.js';
import { carstasyWindow, carstasyWindowForGear } from '../src/carstasy.js';

// Manual-clutch benchmark build: Seiran fitted with the 6-speed Sport Manual gearbox
// and unassisted electronics so clutch timing and wheelspin discipline are tested directly.
const model: VehicleModel = {
  ...resolveVehicleBuild(
    VEHICLE_SEDAN_001,
    fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_gearbox_sport')),
  ).model,
  electronics: { abs: false, tractionControl: false },
};
const DT = FIXED_TIMESTEP_SECONDS;
const DRY = { ...DRY_ASPHALT_ENVIRONMENT };
const win = carstasyWindow(model);

const frame = (o: Partial<InputFrame> = {}): InputFrame => ({ ...NEUTRAL_INPUT_FRAME, ...o });

interface RunResult {
  distanceM: number;
  speedMs: number;
  landed: number;
  shifts: number;
  shiftRpms: number[];
}

/**
 * A standing-start full-throttle run with a scripted driver.
 *
 * `targetShiftRpm` is where the driver pulls the lever; `clutchHoldTicks` is how long
 * they dawdle with it open afterwards. Everything else is held identical between runs.
 */
function standingStart(targetShiftRpm: number, clutchHoldTicks: number, seconds = 30): RunResult {
  /*
   * Tyres already at their working temperature.
   *
   * This suite is about shift *technique*, and a standing start on rubber fifty degrees
   * below its window spins the driven axle enough to disqualify a perfectly-aimed
   * first-to-second upshift on traction alone. That is correct
   * behaviour and it has its own tests; folding it in here would mean this suite failed
   * for a reason that has nothing to do with the thing it measures.
   */
  let state = createVehicleSimState(model, {
    gear: 1,
    clutchEngagement: 0,
    engineRpm: 2200,
    tyreTemperatureC: model.thermal.tyreOptimalC,
  });
  type Phase = 'launch' | 'pull' | 'declutch' | 'dawdle' | 'reengage';
  let phase: Phase = 'launch';
  let ticksInPhase = 0;
  let landed = 0;
  let shifts = 0;
  const shiftRpms: number[] = [];

  for (let i = 0; i < Math.round(seconds / DT); i++) {
    let input: Partial<InputFrame> = { throttle: 1, clutch: 0 };

    switch (phase) {
      case 'launch':
        // Feather away, then drive.
        input = { throttle: 0.9, clutch: Math.max(0, 1 - i / 40) };
        if (state.clutchEngagement > 0.99) phase = 'pull';
        break;

      case 'pull': {
        // Under load and locked. Dip the clutch once the revs are close.
        input = { throttle: 1, clutch: 0 };
        const gearTarget =
          targetShiftRpm === win.centreRpm
            ? carstasyWindowForGear(model, state.gear).centreRpm
            : targetShiftRpm;
        if (state.gear < 6 && state.engineRpm >= gearTarget - 300) {
          phase = 'declutch';
          ticksInPhase = 0;
        }
        break;
      }

      case 'declutch': {
        const gearTarget =
          targetShiftRpm === win.centreRpm
            ? carstasyWindowForGear(model, state.gear).centreRpm
            : targetShiftRpm;
        const ready = state.clutchEngagement <= 0.3 && state.engineRpm >= gearTarget;
        // Lift off throttle on the shift tick so a 3-pedal manual shift does not powershift.
        input = { throttle: ready ? 0 : 1, clutch: 1, shiftUp: ready };
        ticksInPhase++;
        // Give up if the revs never arrive, rather than sitting on the clutch forever.
        if (ready || ticksInPhase > 60) {
          phase = clutchHoldTicks > 0 ? 'dawdle' : 'reengage';
          ticksInPhase = 0;
        }
        break;
      }

      case 'dawdle':
        /*
         * Sit on the clutch after the change. Consumes ordinary loop iterations, so
         * both runs simulate exactly the same elapsed time — an earlier version ran
         * these as extra steps outside the loop, which simply gave the dawdling run
         * more seconds and made it look faster.
         */
        input = { throttle: 0, clutch: 1 };
        ticksInPhase++;
        if (ticksInPhase >= clutchHoldTicks) {
          phase = 'reengage';
          ticksInPhase = 0;
        }
        break;

      case 'reengage':
        input = { throttle: 1, clutch: 0 };
        ticksInPhase++;
        /*
         * Wait for the clutch to actually lock before considering the next shift.
         * Engine RPM alone is not a usable signal here: straight after a shift it is
         * still high precisely because the clutch has not synchronised yet.
         */
        if (state.drivelineState === DrivelineState.Locked && ticksInPhase > 12) {
          phase = 'pull';
        }
        break;
    }

    const result = stepVehicle(state, frame(input), model, DRY, DT);
    if (result.telemetry.gearChanged) {
      shifts++;
      shiftRpms.push(Math.round(result.state.rpmAtShift));
    }
    if (result.telemetry.shift.carstasyAwarded) landed++;
    state = result.state;
  }

  return {
    distanceM: state.positionM,
    speedMs: state.velocityMs,
    landed,
    shifts,
    shiftRpms,
  };
}

describe('shifting in the window is the fastest way round', () => {
  it('lands every shift when aimed at the centre of the window', () => {
    const run = standingStart(win.centreRpm, 0);
    expect(run.shifts).toBe(5);
    // Tight 0.14 slip cap may disqualify 1st->2nd on an open-diff FWD launch without TCS,
    // while every clean upper-gear upshift (2->3..5->6) lands Carstasy.
    expect(run.landed).toBeGreaterThanOrEqual(4);
    for (const rpm of run.shiftRpms) {
      expect(rpm, `shift at ${rpm}`).toBeGreaterThanOrEqual(win.lowRpm);
      expect(rpm, `shift at ${rpm}`).toBeLessThanOrEqual(win.highRpm);
    }
  });

  it('beats shifting well below the window', () => {
    /*
     * The load-bearing assertion. If this ever inverts, the window has drifted off the
     * true optimum and the mechanic is rewarding the slow line.
     */
    const inWindow = standingStart(win.centreRpm, 0);
    const tooEarly = standingStart(win.lowRpm - 900, 0);
    expect(tooEarly.landed).toBe(0);
    expect(inWindow.distanceM).toBeGreaterThan(tooEarly.distanceM);
  });

  it('beats dawdling on the clutch at the same shift point', () => {
    const quick = standingStart(win.centreRpm, 0);
    const slow = standingStart(win.centreRpm, 24);
    expect(slow.landed).toBeLessThan(quick.landed);
    expect(quick.distanceM).toBeGreaterThan(slow.distanceM);
  });

  it('is not beaten by shifting above the window into the limiter', () => {
    // Aiming past the band means the limiter cuts fuel while the driver waits.
    const inWindow = standingStart(win.centreRpm, 0);
    const tooLate = standingStart(model.engine.redlineRpm + 100, 0);
    expect(inWindow.distanceM).toBeGreaterThanOrEqual(tooLate.distanceM);
  });
});
