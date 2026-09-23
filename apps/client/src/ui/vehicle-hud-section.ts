/**
 * The centre of the bottom bar: the always-on driving HUD.
 *
 * Car identity plus the handful of numbers a driver actually glances at while driving:
 * speed, RPM (with a small bar so a glance beats reading digits), gear. The bar's other
 * two columns carry the rest — world state to the left, tyre and steering detail to the
 * right (`vehicle-telemetry` in this same file) — but this one is never gated behind F3:
 * it is the permanent HUD, not a debug readout, and it stays centred between them.
 *
 * Never claims a car the avatar isn't in: it compares the avatar's own `vehicleId`
 * against the vehicle these sources describe, and falls back to the avatar's own state
 * — on foot, or riding some other vehicle once more than one exists — rather than
 * showing whichever car happens to be wired into the scene.
 */

import { getVehicleBrand } from '@carstasy/game-data';
import type { PlayerState, VehicleId, VehicleModel } from '@carstasy/shared-types';
import { perfectShiftWindow, type VehicleSimState } from '@carstasy/physics';
import { metresPerSecondToKph } from '@carstasy/utilities';
import { labelled, registerDebugSection } from './debug-hud.js';
import { gauge, gearLabel, signed } from './vehicle-debug-section.js';

export interface VehicleHudSources {
  /** `null` when there is no vehicle to describe at all — an area with none parked. */
  getState: () => VehicleSimState | null;
  getModel: () => VehicleModel;
  /** The specific vehicle this HUD describes, or `null` alongside a `null` state. */
  getVehicleId: () => VehicleId | null;
  /** The vehicle the avatar is actually in, or `null` when on foot. */
  getRiddenVehicleId: () => VehicleId | null;
  getAvatarState: () => PlayerState;
  getAvatarPositionM: () => number;
  getAvatarSpeedMs: () => number;
  /** `0..1` pedal positions, un-quantized — for display, not for the sim. */
  getThrottleAxis: () => number;
  getClutchAxis: () => number;
}

/**
 * The throttle and clutch, as two short horizontal bars, throttle stacked above clutch.
 *
 * Reuses `gauge`'s horizontal bar (the same one the tachometer draws) rather than a
 * vertical meter: a wide, short bar reads at a glance in a HUD row, where a vertical one
 * cramped into a handful of narrow columns did not. One line per pedal, so the pair
 * costs two lines instead of `PEDAL_BAR_ROWS`.
 */
function pedalBarLines(throttle01: number, clutch01: number): string[] {
  return [
    labelled('THR', gauge(throttle01, 1), 6),
    labelled('CLU', gauge(clutch01, 1), 6),
  ];
}

/**
 * Register the centre driving HUD. Returns a disposer, so a scene restart cannot leave
 * a stale closure reading a destroyed entity.
 */
export function registerVehicleHudSection(sources: VehicleHudSources): () => void {
  return registerDebugSection('vehicle-hud', () => buildLines(sources), 10, 'center');
}

function buildLines(sources: VehicleHudSources): string[] {
  const state = sources.getState();
  if (state !== null && sources.getRiddenVehicleId() === sources.getVehicleId()) {
    const model = sources.getModel();
    const brand = getVehicleBrand(model.manufacturer);
    const shiftWindow = perfectShiftWindow(model);

    /*
     * Speed and gear share one line rather than two: the pedal bars need the room, and
     * the bottom bar's height is fixed by the world's near pavement, not by how much the
     * centre column has to say.
     */

    /*
     * Coaching line: shows when to shift and celebrates a landed perfect shift.
     *
     * Uses `perfectShiftRewardSeconds` as a natural flash timer — no frame-time
     * tracking needed, and it is already authoritative sim state rather than a
     * client-side estimate.
     */
    const canUpshift =
      state.gear >= 1 && state.gear < model.transmission.forwardRatios.length;
    const inWindow =
      canUpshift &&
      state.engineRpm >= shiftWindow.lowRpm &&
      state.engineRpm <= shiftWindow.highRpm;

    let coachingText = '';
    if (state.perfectShiftRewardSeconds > 0) {
      coachingText = '* CARSTASY! *';
    } else if (inWindow) {
      coachingText = '>> SHIFT <<';
    }

    return [
      `${brand.displayName.toUpperCase()} ${model.displayName.toUpperCase()}`,
      `${labelled('SPEED', `${metresPerSecondToKph(Math.abs(state.velocityMs)).toFixed(1)} KPH`, 8)}  ${labelled(
        'GEAR',
        `${gearLabel(state.gear)} ${state.engineRunning ? state.drivelineState.toUpperCase() : 'STALLED'}`,
        6,
      )}`,
      `${labelled('RPM', state.engineRpm.toFixed(0), 8)} ${gauge(state.engineRpm, model.engine.maxRpm, {
        bandFrom: shiftWindow.lowRpm,
        bandTo: shiftWindow.highRpm,
      })}`,
      ...pedalBarLines(sources.getThrottleAxis(), sources.getClutchAxis()),
      coachingText,
    ];
  }

  return [
    'ON FOOT',
    labelled('STATE', sources.getAvatarState().toUpperCase(), 8),
    labelled('POS', `${sources.getAvatarPositionM().toFixed(1)} M`, 8),
    labelled(
      'SPEED',
      `${metresPerSecondToKph(Math.abs(sources.getAvatarSpeedMs())).toFixed(1)} KPH`,
      8,
    ),
  ];
}

/**
 * The bar's right column: tyre and steering detail, gated behind F3 like everything
 * else beside the centre HUD.
 *
 * The same gate as `VehicleHudSources` — nothing shown unless the avatar is actually in
 * this vehicle — but split into its own registration rather than folded into the centre
 * lines, because it belongs to a different column with a different visibility rule.
 */
export interface VehicleTelemetrySources {
  /** `null` when there is no vehicle to describe at all — an area with none parked. */
  getState: () => VehicleSimState | null;
  /** The specific vehicle this reads, or `null` alongside a `null` state. */
  getVehicleId: () => VehicleId | null;
  /** The vehicle the avatar is actually in, or `null` when on foot. */
  getRiddenVehicleId: () => VehicleId | null;
  /** Current steering axis, `-1..1`, un-quantized — for display, not for the sim. */
  getSteerAxis: () => number;
  /** `0..1+` fraction of the tyre's longitudinal grip budget in use this tick. */
  getGripUtilisation: () => number;
  /**
   * Lateral (lane-change) speed the sim actually used this tick, m/s — zero when not
   * crossing. Surfaced so the speed/handling/traction coupling in `laneChangeSpeedMs`
   * is visible while driving, not just asserted by a unit test.
   */
  getLateralSpeedMs: () => number;
}

/**
 * Register the right-column telemetry. Returns a disposer, so a scene restart cannot
 * leave a stale closure reading a destroyed entity.
 */
export function registerVehicleTelemetrySection(sources: VehicleTelemetrySources): () => void {
  return registerDebugSection('vehicle-telemetry', () => buildTelemetryLines(sources), 10, 'right');
}

function buildTelemetryLines(sources: VehicleTelemetrySources): string[] {
  const state = sources.getState();
  if (state === null || sources.getRiddenVehicleId() !== sources.getVehicleId()) return [];

  return [
    labelled('STEER', signed(sources.getSteerAxis(), 2), 8),
    labelled('TURN', `${sources.getLateralSpeedMs().toFixed(2)} M/S`, 8),
    labelled('SLIP', signed(state.slipRatio, 3), 8),
    labelled('GRIP', state.gripCoefficient.toFixed(2), 8),
    labelled('TRACTION', `${(sources.getGripUtilisation() * 100).toFixed(0)}%`, 8),
    labelled('SURFACE', state.surface.toUpperCase(), 8),
  ];
}
