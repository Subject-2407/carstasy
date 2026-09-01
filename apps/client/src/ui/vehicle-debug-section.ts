/**
 * The vehicle debug section (P1-T14).
 *
 * Every number needed to tune the car: speed, RPM, gear, clutch, slip, grip and tick
 * rate, plus the perfect-shift window and why the last shift missed.
 *
 * This lives in the client and *reads* the sim rather than the sim reporting itself.
 * That inversion is what keeps `@carstasy/physics` headless — it has no way to reach a
 * Phaser scene, and it should not acquire one.
 *
 * The layout is built for watching while driving: fixed-width columns so nothing jumps
 * as digits change, and a text tachometer that shows where the shift window sits
 * relative to the needle, because "6412" on its own does not tell you whether to shift.
 */

import type { VehicleModel } from '@carstasy/shared-types';
import { NEUTRAL_GEAR, REVERSE_GEAR } from '@carstasy/shared-types';
import type { StepTelemetry, VehicleEnvironment, VehicleSimState } from '@carstasy/physics';
import { perfectShiftWindow } from '@carstasy/physics';
import type { FixedStepClock } from '@carstasy/utilities';
import { metresPerSecondToKph } from '@carstasy/utilities';
import { labelled, registerDebugSection } from './debug-hud.js';

export interface VehicleDebugSources {
  getState: () => VehicleSimState;
  getTelemetry: () => StepTelemetry | null;
  getModel: () => VehicleModel;
  getAxes: () => { throttle: number; brake: number; clutch: number; steer: number };
  getEnvironment: () => VehicleEnvironment;
  getClock: () => FixedStepClock;
}

/** Width of the text gauges, in characters. */
const GAUGE_WIDTH = 24;

/**
 * A text bar with an optional marked band.
 *
 * The band is what makes the tachometer useful rather than decorative: it shows the
 * perfect-shift window in place, so the target is visible at a glance instead of having
 * to be remembered as a number.
 */
export function gauge(
  value: number,
  max: number,
  options: { bandFrom?: number; bandTo?: number } = {},
): string {
  const cells: string[] = [];
  const filled = Math.round((Math.min(Math.max(value, 0), max) / max) * GAUGE_WIDTH);
  const bandFrom =
    options.bandFrom === undefined ? -1 : Math.round((options.bandFrom / max) * GAUGE_WIDTH);
  const bandTo =
    options.bandTo === undefined ? -1 : Math.round((options.bandTo / max) * GAUGE_WIDTH);

  for (let i = 0; i < GAUGE_WIDTH; i++) {
    const inBand = bandFrom >= 0 && i >= bandFrom && i <= bandTo;
    if (i < filled) cells.push(inBand ? '#' : '=');
    else cells.push(inBand ? '|' : '.');
  }
  return cells.join('');
}

/** Signed value with an explicit sign, so a flip is visible without reading digits. */
export const signed = (value: number, decimals = 2): string =>
  `${value >= 0 ? '+' : '-'}${Math.abs(value).toFixed(decimals)}`;

export function gearLabel(gear: number): string {
  if (gear === NEUTRAL_GEAR) return 'N';
  if (gear === REVERSE_GEAR) return 'R';
  return String(gear);
}

/**
 * Register the vehicle section. Returns a disposer, so a scene restart cannot leave a
 * stale closure reading a destroyed entity.
 */
export function registerVehicleDebugSection(sources: VehicleDebugSources): () => void {
  return registerDebugSection('vehicle', () => buildLines(sources), 10);
}

function buildLines(sources: VehicleDebugSources): string[] {
  const state = sources.getState();
  const telemetry = sources.getTelemetry();
  const model = sources.getModel();
  const axes = sources.getAxes();
  const environment = sources.getEnvironment();
  const clock = sources.getClock();
  const shiftWindow = perfectShiftWindow(model);

  const lines: string[] = [];

  lines.push('-- VEHICLE --');
  lines.push(
    labelled('SPEED', `${metresPerSecondToKph(Math.abs(state.velocityMs)).toFixed(1)} KPH`, 8),
  );
  lines.push(
    labelled(
      'GEAR',
      `${gearLabel(state.gear)}   ${state.engineRunning ? state.drivelineState.toUpperCase() : 'STALLED'}`,
      8,
    ),
  );

  // Tachometer with the shift window marked in place.
  lines.push(labelled('RPM', `${state.engineRpm.toFixed(0)}`, 8));
  lines.push(
    `  ${gauge(state.engineRpm, model.engine.maxRpm, {
      bandFrom: shiftWindow.lowRpm,
      bandTo: shiftWindow.highRpm,
    })}`,
  );
  lines.push(`  0${' '.repeat(GAUGE_WIDTH - 6)}${model.engine.maxRpm}`);

  lines.push('');
  lines.push('-- PEDALS --');
  lines.push(labelled('THROTTLE', gauge(axes.throttle, 1), 10));
  lines.push(labelled('BRAKE', gauge(axes.brake, 1), 10));
  lines.push(labelled('CLUTCH', gauge(axes.clutch, 1), 10));
  lines.push(
    labelled('ENGAGED', `${(state.clutchEngagement * 100).toFixed(0)}%  STEER ${signed(axes.steer, 1)}`, 10),
  );

  lines.push('');
  lines.push('-- TYRES --');
  lines.push(labelled('SLIP', signed(state.slipRatio, 3), 8));
  lines.push(labelled('GRIP', state.gripCoefficient.toFixed(2), 8));
  if (telemetry !== null) {
    lines.push(labelled('USED', `${(telemetry.gripUtilisation * 100).toFixed(0)}% OF LIMIT`, 8));
    lines.push(`  ${gauge(telemetry.gripUtilisation, 1.5, { bandFrom: 0.95, bandTo: 1.05 })}`);
    lines.push(labelled('LOAD', `${(telemetry.drivenAxleLoadN / 1000).toFixed(2)} KN DRIVEN`, 8));
    lines.push(labelled('ACCEL', `${signed(telemetry.accelerationMs2 * state.facing)} M/S2`, 8));
  }
  lines.push(labelled('SURFACE', environment.surface.toUpperCase(), 8));
  lines.push(labelled('STATE', state.motionState.toUpperCase(), 8));
  lines.push(labelled('FACING', state.facing > 0 ? 'RIGHT' : 'LEFT', 8));

  lines.push('');
  lines.push('-- CARSTASY --');
  lines.push(
    labelled('WINDOW', `${shiftWindow.lowRpm.toFixed(0)}-${shiftWindow.highRpm.toFixed(0)}`, 8),
  );
  lines.push(labelled('LANDED', String(state.perfectShiftCount), 8));
  if (telemetry !== null) {
    const shift = telemetry.perfectShift;
    lines.push(
      labelled('ARMED', shift.armed ? 'YES' : 'NO', 8),
    );
    if (state.perfectShiftRewardSeconds > 0) {
      lines.push(
        labelled(
          'REWARD',
          `${state.perfectShiftRewardTorqueNm.toFixed(0)} NM ${state.perfectShiftRewardSeconds.toFixed(2)}S`,
          8,
        ),
      );
    }
    if (shift.missReason !== null) {
      lines.push(labelled('MISSED', shift.missReason.replace(/_/g, ' ').toUpperCase(), 8));
    }
  }

  lines.push('');
  lines.push('-- SIM --');
  lines.push(labelled('TICK', String(state.tick), 8));
  lines.push(
    labelled('CLOCK', `${clock.hz} HZ${clock.didClamp ? '  CLAMPED' : ''}`, 8),
  );
  lines.push(labelled('POS', `${state.positionM.toFixed(1)} M`, 8));

  lines.push('');
  lines.push('W/S THROTTLE-BRAKE  SHIFT CLUTCH  Q/E GEAR');
  lines.push('A/D LANE   ALT+A/D TURN AROUND WHILE MOVING');
  lines.push('R REVERSE  G START  SPACE HANDBRAKE');
  lines.push('1-6 SURFACE  BACKSPACE RESET');

  return lines;
}
