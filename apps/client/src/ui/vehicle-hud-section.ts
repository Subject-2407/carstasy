/**
 * The centre of the bottom bar: the always-on driving HUD.
 *
 * Car identity plus the handful of numbers a driver actually glances at while driving:
 * speed, gear, RPM, fuel, boost/nitrous (when fitted), coolant temperature, pedals, and
 * Carstasy shift coaching. The bar's other two columns carry the nerdier telemetry —
 * world state to the left, tyre and steering detail to the right (`vehicle-telemetry`)
 * — and are gated behind F3 / Settings.
 *
 * Never claims a car the avatar isn't in: it compares the avatar's own `vehicleId`
 * against the vehicle these sources describe, and falls back to the avatar's own state
 * rather than showing whichever car happens to be wired into the scene.
 */

import { getVehicleBrand } from '@carstasy/game-data';
import type { PlayerState, VehicleId, VehicleModel } from '@carstasy/shared-types';
import {
  engineCondition,
  isEngineMalfunctioned,
  powerbandShiftWindow,
  transmissionHasClutchPedal,
  type StepTelemetry,
  type VehicleSimState,
} from '@carstasy/physics';
import { metresPerSecondToKph, metresPerSecondToMph } from '@carstasy/utilities';
import { getPlayerSettings, type SpeedUnit } from '../game/player-settings.js';
import type { HeadlightMode } from '../world/headlight-state.js';
import { labelled, registerDebugSection } from './debug-hud.js';
import {
  buildShiftFeedbackPopup,
  formatHudTransmissionType,
  registerDrivingHudProvider,
  resolveDrivingBanner,
  type DrivingHudSnapshot,
  type HeldShiftFeedback,
  type HudBanner,
} from './driving-hud-state.js';
import { signed } from './vehicle-debug-section.js';

export interface VehicleHudSources {
  /** `null` when there is no vehicle to describe at all — an area with none parked. */
  getState: () => VehicleSimState | null;
  getTelemetry?: () => StepTelemetry | null;
  getModel: () => VehicleModel;
  /** The specific vehicle this HUD describes, or `null` alongside a `null` state. */
  getVehicleId: () => VehicleId | null;
  /** The vehicle the avatar is actually in, or `null` when on foot. */
  getRiddenVehicleId: () => VehicleId | null;
  getAvatarState: () => PlayerState;
  getAvatarPositionM: () => number;
  getAvatarSpeedMs: () => number;
  /** `0..1` pedal positions sent to the car (includes Auto transmission assist when active). */
  getThrottleAxis: () => number;
  getClutchAxis: () => number;
  /** Remaining flash time (s) for shift-up / shift-down HUD indicators. */
  getShiftUpFlashS?: () => number;
  getShiftDownFlashS?: () => number;
  /** Latest held shift grade feedback from `ShiftCoachingTracker`, or `null`. */
  getHeldShiftFeedback?: () => HeldShiftFeedback | null;
  /** True only while a true hidden Carstasy surge is active. */
  isCarstasyActive?: () => boolean;
  /** Effective headlight mode for the currently described vehicle (`off`, `low`, `high`). */
  getHeadlightMode?: () => HeadlightMode;
}

function formatSpeed(speedMs: number, unit: SpeedUnit): string {
  const abs = Math.abs(speedMs);
  if (unit === 'mph') return `${metresPerSecondToMph(abs).toFixed(1)} MPH`;
  return `${metresPerSecondToKph(abs).toFixed(1)} KPH`;
}

function computeSnapshot(sources: VehicleHudSources): DrivingHudSnapshot | null {
  const state = sources.getState();
  if (state === null || sources.getRiddenVehicleId() !== sources.getVehicleId()) return null;

  const model = sources.getModel();
  const telemetry = sources.getTelemetry?.() ?? null;
  // The green HUD band shows the everyday powerband for the current gear, keeping Carstasy hidden.
  const shiftWindow = powerbandShiftWindow(model, state.gear);
  const canUpshift = state.gear >= 1 && state.gear < model.transmission.forwardRatios.length;
  const hasFuelTank = model.energy.capacityMj > 0;
  const fuelFraction = hasFuelTank ? Math.max(0, Math.min(1, state.energyMj / model.energy.capacityMj)) : 1;
  const settings = getPlayerSettings();
  const heldFeedback = sources.getHeldShiftFeedback?.() ?? null;
  const carstasyActive = sources.isCarstasyActive?.() ?? false;
  const moving = state.engineRunning && Math.abs(state.velocityMs) >= 1.0;
  const shiftFeedback =
    moving && settings.transmissionMode === 'manual'
      ? buildShiftFeedbackPopup(heldFeedback)
      : null;

  const engineHealth = engineCondition(model.engine);
  const engineMalfunctioned = isEngineMalfunctioned(model.engine);

  const revLimiterActive = state.revLimiterLatched || state.gearHitRevLimiter;
  const banner: HudBanner = resolveDrivingBanner({
    revLimiterLatched: revLimiterActive,
    engineRunning: state.engineRunning,
    fuelFraction,
    hasFuelTank,
    engineTemperatureC: state.engineTemperatureC,
    overheatStartC: model.thermal.engineDerateStartC,
    brakeTemperatureC: state.brakeTemperatureC,
    brakeFadeStartC: model.thermal.brakeFadeStartC,
    engineHealth,
    engineMalfunctioned,
  });

  return {
    rpm: state.engineRpm,
    maxRpm: model.engine.maxRpm,
    redlineRpm: model.engine.redlineRpm,
    shiftLowRpm: shiftWindow.lowRpm,
    shiftHighRpm: shiftWindow.highRpm,
    canUpshift,
    revLimiterLatched: state.revLimiterLatched,
    gearHitRevLimiter: state.gearHitRevLimiter,
    carstasyActive,
    carstasyRewardSeconds: state.carstasyRewardSeconds,
    carstasyArmed: telemetry?.shift.carstasyArmed ?? false,
    engineRunning: state.engineRunning,
    fuelFraction,
    hasFuelTank,
    boostBar: state.boostBar,
    peakBoostBar: model.induction.peakBoostBar,
    nitrousCharge: state.nitrousCharge,
    nitrousActive: state.nitrousActive,
    hasNitrous: model.nitrous !== null,
    engineTemperatureC: state.engineTemperatureC,
    overheatStartC: model.thermal.engineDerateStartC,
    brakeTemperatureC: state.brakeTemperatureC,
    brakeFadeStartC: model.thermal.brakeFadeStartC,
    tyreTemperatureC: state.tyreTemperatureC,
    throttleInput: sources.getThrottleAxis(),
    clutchInput: sources.getClutchAxis(),
    clutchEngagement: state.clutchEngagement,
    shiftUpFlashS: sources.getShiftUpFlashS?.() ?? 0,
    shiftDownFlashS: sources.getShiftDownFlashS?.() ?? 0,
    gear: state.gear,
    forwardGearCount: model.transmission.forwardRatios.length,
    drivelineState: state.drivelineState,
    transmissionLabel: formatHudTransmissionType(model.transmission),
    transmissionMode: settings.transmissionMode,
    hasClutchPedal: transmissionHasClutchPedal(model.transmission.type),
    hasAbs: model.electronics?.abs ?? false,
    hasTractionControl: model.electronics?.tractionControl ?? false,
    absActive:
      (model.electronics?.abs ?? false) &&
      state.slipRatio < -model.tyres.peakSlipRatio &&
      Math.abs(state.velocityMs) > 1.0,
    tcsActive:
      (model.electronics?.tractionControl ?? false) &&
      state.slipRatio > model.tyres.peakSlipRatio * 1.15,
    slipRatio: state.slipRatio,
    peakSlipRatio: model.tyres.peakSlipRatio,
    headlightMode: sources.getHeadlightMode?.() ?? 'off',
    engineHealth,
    engineMalfunctioned,
    shiftFeedback,
    banner,
  };
}

/**
 * Register the centre driving HUD and the 60 Hz graphical shift-light snapshot provider.
 * Returns a disposer so a scene restart cannot leave a stale closure reading a destroyed entity.
 */
export function registerVehicleHudSection(sources: VehicleHudSources): () => void {
  const disposeText = registerDebugSection('vehicle-hud', () => buildLines(sources), 10, 'center');
  const disposeLive = registerDrivingHudProvider(() => computeSnapshot(sources));
  return () => {
    disposeText();
    disposeLive();
  };
}

function buildLines(sources: VehicleHudSources): string[] {
  const settings = getPlayerSettings();
  const state = sources.getState();
  const snapshot = computeSnapshot(sources);

  if (state !== null && snapshot !== null) {
    const model = sources.getModel();
    const brand = getVehicleBrand(model.manufacturer);

    const vitals: string[] = [
      formatSpeed(state.velocityMs, settings.speedUnit),
      `${Math.round(state.engineRpm).toString().padStart(4, ' ')} RPM`,
      `${Math.round(state.engineTemperatureC).toString().padStart(3, ' ')}C`,
    ];
    if (snapshot.peakBoostBar > 0) {
      vitals.push(`BST ${state.boostBar >= 0 ? '+' : ''}${state.boostBar.toFixed(2)}B`);
    }
    if (snapshot.hasNitrous) {
      vitals.push(
        `NOS ${Math.round(snapshot.nitrousCharge * 100).toString().padStart(3, ' ')}%${snapshot.nitrousActive ? '*' : ''}`,
      );
    }

    return [
      `${brand.displayName.toUpperCase()} ${model.displayName.toUpperCase()}  |  ${snapshot.transmissionLabel}`,
      vitals.join('  |  '),
      snapshot.banner.text,
    ];
  }

  return [
    'ON FOOT',
    labelled('STATE', sources.getAvatarState().toUpperCase(), 8),
    labelled('POS', `${sources.getAvatarPositionM().toFixed(1)} M`, 8),
    labelled('SPEED', formatSpeed(sources.getAvatarSpeedMs(), settings.speedUnit), 8),
  ];
}

/**
 * The bar's right column: tyre and steering detail, gated behind F3 like everything
 * else beside the centre HUD.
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
  /** Lateral (lane-change) speed the sim actually used this tick, m/s — zero when not crossing. */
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
