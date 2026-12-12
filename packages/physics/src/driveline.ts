/**
 * Transmission and clutch (P1-T2).
 *
 * The clutch is modelled as a real friction coupling with a finite torque capacity,
 * not as a blend factor between "connected" and "not connected". That distinction is
 * the entire manual-transmission mechanic: a coupling that can only transmit so much
 * torque is what makes a launch shudder, what lets the engine flare on a bad shift,
 * and what stalls the car when the clutch is dumped at idle. A blend factor gives
 * none of those for free and all of them would have to be faked.
 *
 * Everything is solved in **engine space**: wheel-side inertia and torque are
 * referred through the gear ratio to the crankshaft, the coupling is solved there,
 * and the result is referred back. Doing it the other way round divides by the ratio
 * in neutral.
 *
 * Sign conventions:
 * - `totalRatio` is **signed**: positive in a forward gear, negative in reverse, zero
 *   in neutral. Reverse then falls out of the same equations instead of needing a
 *   special case, which is what the architecture invariant is really asking for.
 * - Engine speed is always positive. Wheel speed is signed.
 * - When locked, `engineOmega === wheelOmega * totalRatio` exactly.
 */

import { NEUTRAL_GEAR, REVERSE_GEAR, DrivelineState, TransmissionType } from '@carstasy/shared-types';
import type { GearIndex, TransmissionSpec } from '@carstasy/shared-types';
import { clamp01, moveTowards } from '@carstasy/utilities';

/**
 * Whether this transmission exposes a physical clutch pedal for launches and stops.
 * Torque-converter automatics, dual-clutch boxes, CVTs, and single-speed EV drives
 * handle launch coupling internally and never stall.
 */
export function transmissionHasClutchPedal(type: TransmissionType): boolean {
  return type === TransmissionType.Manual || type === TransmissionType.Sequential;
}

/**
 * Whether changing gears while rolling requires depressing the clutch to avoid crunching.
 * A dog-box sequential shifts clutchlessly once moving; only a synchromesh manual demands
 * the pedal between gears.
 */
export function transmissionNeedsClutchToShift(type: TransmissionType): boolean {
  return type === TransmissionType.Manual;
}

/** Whether dumping the clutch or stopping in gear can stall the engine. */
export function transmissionCanStall(type: TransmissionType): boolean {
  return type === TransmissionType.Manual || type === TransmissionType.Sequential;
}

/**
 * Multiplier applied to `CarstasySpec.torqueRecoveryFraction` by gearbox hardware.
 *
 * Keeps the golden `Carstasy!` feeling alive on every manually-commanded gearbox while
 * preserving an honest skill/reward hierarchy:
 * - `manual` / `sequential` (dog-box): `1.0` — full recovery (3-pedal skill or race dog-box).
 * - `dual_clutch`: `0.85` — crisp paddle-shift feedback on an already minimal-loss shift.
 * - `automatic` with `hasSequentialMode`: `0.5` — rewarding `M +/-` shift timing without
 *   matching the full ceiling of a 3-pedal manual.
 * - plain `automatic` (no sequential select), `cvt`, `single_speed`: `0` — no `Carstasy!`.
 */
export function transmissionCarstasyRecoveryScale(transmission: TransmissionSpec): number {
  switch (transmission.type) {
    case TransmissionType.Manual:
    case TransmissionType.Sequential:
      return 1;
    case TransmissionType.DualClutch:
      return 0.85;
    case TransmissionType.Automatic:
      return transmission.hasSequentialMode === true ? 0.5 : 0;
    case TransmissionType.Cvt:
    case TransmissionType.SingleSpeed:
      return 0;
  }
}

/**
 * Multiplier applied to `CarstasySpec.rpmToleranceFraction` by gearbox hardware.
 *
 * A 3-pedal manual demands coordinating clutch timing, throttle lift, and shift RPM
 * together, so it keeps the full baseline tolerance (`1.0`). Clutchless and TCU-assisted
 * gearboxes handle the clutch and torque cut automatically, leaving RPM timing as the
 * sole manual skill — so their unmarked Carstasy bullseye is tighter (`0.6`).
 */
export function transmissionCarstasyToleranceScale(transmission: TransmissionSpec): number {
  return transmissionNeedsClutchToShift(transmission.type) ? 1 : 0.6;
}

const RAD_PER_SECOND_PER_RPM = Math.PI / 30;
const RPM_PER_RAD_PER_SECOND = 30 / Math.PI;

/**
 * Fraction of pedal *release* that does nothing at all.
 *
 * Real pedals have free travel at the top before the plates touch. Without it the
 * clutch starts biting the instant the pedal moves, which makes the bite point
 * impossible to find by feel and turns a learnable skill into a guess.
 */
const BITE_START = 0.2;
/** Pedal release at which the clutch is fully clamped; the rest is solid. */
const BITE_END = 0.85;

/** Slip below this counts as synchronised, in rad/s of engine speed. */
const LOCK_EPSILON_RAD = 0.5;

/** Reverse will not engage above this speed, m/s. A real gearbox refuses too. */
export const REVERSE_ENGAGE_MAX_SPEED_MS = 1.5;

// ---------------------------------------------------------------------------
// Gear selection
// ---------------------------------------------------------------------------

export function forwardGearCount(transmission: TransmissionSpec): number {
  return transmission.forwardRatios.length;
}

/**
 * Signed engine-revolutions-per-wheel-revolution for a gear.
 *
 * Zero in neutral, which callers must treat as "no coupling" rather than dividing by.
 */
export function resolveTotalRatio(transmission: TransmissionSpec, gear: GearIndex): number {
  if (gear === NEUTRAL_GEAR) return 0;
  if (gear === REVERSE_GEAR) return -transmission.reverseRatio * transmission.finalDriveRatio;

  const ratio = transmission.forwardRatios[gear - 1];
  if (ratio === undefined) return 0;
  return ratio * transmission.finalDriveRatio;
}

/** Engine speed a gear implies for a given wheel speed, rpm. Negative results clamp to 0. */
export function engineRpmForWheelSpeed(
  transmission: TransmissionSpec,
  gear: GearIndex,
  wheelAngularVelocity: number,
): number {
  const ratio = resolveTotalRatio(transmission, gear);
  if (ratio === 0) return 0;
  const rpm = wheelAngularVelocity * ratio * RPM_PER_RAD_PER_SECOND;
  return rpm < 0 ? 0 : rpm;
}

export interface GearChangeRequest {
  shiftUp: boolean;
  shiftDown: boolean;
  toggleReverse: boolean;
}

export interface GearChangeResult {
  gear: GearIndex;
  /** True when the gear actually changed. */
  changed: boolean;
  /**
   * True when a requested change was refused. Surfaced so the audio layer can play a
   * refusal rather than silently ignoring the player, which reads as an input bug.
   */
  refused: boolean;
}

/**
 * Apply a gear-change request.
 *
 * The sequence is reverse, neutral, then the forward gears, so a single pair of
 * shift controls reaches everything. Reverse is gated on road speed instead of being
 * freely selectable: engaging it at 30 m/s would demand an instantaneous reversal of
 * wheel direction, which the coupling cannot deliver and a real gearbox will not
 * attempt.
 */
export function applyGearChange(
  transmission: TransmissionSpec,
  gear: GearIndex,
  velocityMs: number,
  request: GearChangeRequest,
): GearChangeResult {
  const topGear = forwardGearCount(transmission);
  const slowEnoughForReverse = Math.abs(velocityMs) <= REVERSE_ENGAGE_MAX_SPEED_MS;

  if (request.toggleReverse) {
    if (gear === REVERSE_GEAR) return { gear: NEUTRAL_GEAR, changed: true, refused: false };
    if (!slowEnoughForReverse) return { gear, changed: false, refused: true };
    return { gear: REVERSE_GEAR, changed: true, refused: false };
  }

  if (request.shiftUp) {
    if (gear >= topGear) return { gear, changed: false, refused: true };
    return { gear: gear + 1, changed: true, refused: false };
  }

  if (request.shiftDown) {
    if (gear === REVERSE_GEAR) return { gear, changed: false, refused: true };
    if (gear === NEUTRAL_GEAR) {
      if (!slowEnoughForReverse) return { gear, changed: false, refused: true };
      return { gear: REVERSE_GEAR, changed: true, refused: false };
    }
    return { gear: gear - 1, changed: true, refused: false };
  }

  return { gear, changed: false, refused: false };
}

// ---------------------------------------------------------------------------
// Clutch pedal
// ---------------------------------------------------------------------------

/**
 * Mechanical clamp the pedal position asks for, `0..1`.
 *
 * `pedal` is travel: `0` is fully released (engaged), `1` is fully pressed
 * (disengaged). The dead band at the top and the solid band at the bottom are what
 * give the pedal a findable bite point.
 */
export function clutchTargetForPedal(pedal: number): number {
  const release = 1 - clamp01(pedal);
  return clamp01((release - BITE_START) / (BITE_END - BITE_START));
}

/**
 * Move clutch engagement toward what the pedal asks for.
 *
 * `clutchEngagementSeconds` is the time for a full open-to-locked traverse, and it is
 * the main forgiveness dial: longer means a dumped pedal still takes real time to
 * clamp, so the engine has a chance to catch up instead of being killed instantly.
 */
export function advanceClutch(
  current: number,
  pedal: number,
  transmission: TransmissionSpec,
  deltaSeconds: number,
): number {
  const target = clutchTargetForPedal(pedal);
  if (transmission.clutchEngagementSeconds <= 0) return target;
  // Disengaging (pressing the pedal down) lifts clamp pressure immediately; only
  // re-engaging is cushioned over `clutchEngagementSeconds` so dumping the pedal
  // gives the engine a chance to catch up instead of snap-stalling.
  const travelSeconds =
    target < current
      ? transmission.clutchEngagementSeconds * 0.35
      : transmission.clutchEngagementSeconds;
  return moveTowards(current, target, deltaSeconds / Math.max(0.01, travelSeconds));
}

// ---------------------------------------------------------------------------
// Coupling solve
// ---------------------------------------------------------------------------

export interface DrivelineSolveInput {
  /** Signed engine-per-wheel ratio; `0` in neutral. */
  totalRatio: number;
  /** `0..1` mechanical clamp. */
  clutchEngagement: number;
  clutchTorqueCapacityNm: number;
  drivetrainEfficiency: number;

  engineRpm: number;
  /** Net crankshaft torque before the clutch takes its share, N*m. */
  engineTorqueNm: number;
  engineInertiaKgM2: number;

  /** Signed driven-wheel angular velocity, rad/s. */
  wheelAngularVelocity: number;
  /** Wheel-side torque from tyre reaction and brakes, N*m at the wheel. */
  externalWheelTorqueNm: number;
  /** Driven wheels plus driveline, referred to the wheels, kg*m^2. */
  wheelInertiaKgM2: number;

  deltaSeconds: number;
}

export interface DrivelineSolution {
  state: DrivelineState;
  /** Engine angular acceleration, rad/s^2. */
  engineAccelerationRad: number;
  /** Wheel angular acceleration, rad/s^2. */
  wheelAccelerationRad: number;
  /** Torque the clutch takes from the crank this tick, N*m. Positive drags the engine down. */
  clutchTorqueNm: number;
  /** Slip across the coupling in engine space, rad/s. Zero when locked. */
  slipRad: number;
  /**
   * When true the caller must set engine speed exactly from wheel speed.
   *
   * A locked clutch is a rigid constraint. Integrating both sides independently and
   * hoping they stay equal accumulates drift, which shows up as a jittering
   * tachometer and, worse, as client and server disagreeing by a hair per tick.
   */
  synchronizeEngineToWheels: boolean;
}

/**
 * Solve the coupling for one tick.
 *
 * Three outcomes:
 *
 * - **Open** — neutral or the clutch fully released. Both sides integrate alone.
 * - **Locked** — the two sides move as one body. Solved as a single lumped inertia,
 *   then checked: if holding them together would need more torque than the clutch
 *   can transmit, it cannot actually be locked and the slipping case is used instead.
 * - **Slipping** — the clutch transmits exactly its capacity, in the direction that
 *   reduces slip.
 *
 * The lock test looks one tick ahead. Slip crossing zero *within* a step is what a
 * fixed timestep cannot represent, and letting it overshoot makes the coupling
 * oscillate audibly around the synchronisation point.
 */
export function solveDriveline(input: DrivelineSolveInput): DrivelineSolution {
  const {
    totalRatio,
    clutchEngagement,
    clutchTorqueCapacityNm,
    drivetrainEfficiency,
    engineRpm,
    engineTorqueNm,
    engineInertiaKgM2,
    wheelAngularVelocity,
    externalWheelTorqueNm,
    wheelInertiaKgM2,
    deltaSeconds,
  } = input;

  const engineOmega = engineRpm * RAD_PER_SECOND_PER_RPM;
  const capacity = clutchTorqueCapacityNm * clamp01(clutchEngagement);

  // --- Open -----------------------------------------------------------------
  if (totalRatio === 0 || capacity <= 0) {
    return {
      state: DrivelineState.Open,
      engineAccelerationRad: engineTorqueNm / engineInertiaKgM2,
      wheelAccelerationRad: externalWheelTorqueNm / wheelInertiaKgM2,
      clutchTorqueNm: 0,
      slipRad: engineOmega - wheelAngularVelocity * totalRatio,
      synchronizeEngineToWheels: false,
    };
  }

  const slipRad = engineOmega - wheelAngularVelocity * totalRatio;

  // Wheel side referred into engine space. Efficiency is applied to the *road load*
  // rather than to the inertia: driveline losses make the road harder to push, they
  // do not change how much mass there is.
  const wheelInertiaAtEngine = wheelInertiaKgM2 / (totalRatio * totalRatio);
  const externalTorqueAtEngine =
    externalWheelTorqueNm / (totalRatio * drivetrainEfficiency);

  // --- Try locked -----------------------------------------------------------
  const lumpedInertia = engineInertiaKgM2 + wheelInertiaAtEngine;
  const lockedAcceleration = (engineTorqueNm + externalTorqueAtEngine) / lumpedInertia;
  const torqueToHoldLock = engineTorqueNm - engineInertiaKgM2 * lockedAcceleration;

  const slippingEngineAcceleration =
    (engineTorqueNm - Math.sign(slipRad) * capacity) / engineInertiaKgM2;
  const slippingWheelAcceleration =
    (externalWheelTorqueNm + Math.sign(slipRad) * capacity * totalRatio * drivetrainEfficiency) /
    wheelInertiaKgM2;

  const projectedSlip =
    engineOmega +
    slippingEngineAcceleration * deltaSeconds -
    (wheelAngularVelocity + slippingWheelAcceleration * deltaSeconds) * totalRatio;

  const alreadySynchronised = Math.abs(slipRad) <= LOCK_EPSILON_RAD;
  // Sign flip means slip would cross zero inside this step, which the fixed timestep
  // cannot represent: the coupling would overshoot and ring around synchronisation.
  const wouldCrossZero = slipRad !== 0 && Math.sign(projectedSlip) !== Math.sign(slipRad);

  if ((alreadySynchronised || wouldCrossZero) && Math.abs(torqueToHoldLock) <= capacity) {
    return {
      state: DrivelineState.Locked,
      engineAccelerationRad: lockedAcceleration,
      wheelAccelerationRad: lockedAcceleration / totalRatio,
      clutchTorqueNm: torqueToHoldLock,
      slipRad: 0,
      synchronizeEngineToWheels: true,
    };
  }

  // --- Slipping -------------------------------------------------------------
  return {
    state: DrivelineState.Slipping,
    engineAccelerationRad: slippingEngineAcceleration,
    wheelAccelerationRad: slippingWheelAcceleration,
    clutchTorqueNm: Math.sign(slipRad) * capacity,
    slipRad,
    synchronizeEngineToWheels: false,
  };
}

/** Convert an engine-space angular velocity to the wheel speed a locked gear implies. */
export function wheelOmegaForEngineRpm(engineRpm: number, totalRatio: number): number {
  if (totalRatio === 0) return 0;
  return (engineRpm * RAD_PER_SECOND_PER_RPM) / totalRatio;
}

/** Convert a wheel angular velocity to the engine rpm a locked gear implies. */
export function engineRpmForWheelOmega(wheelAngularVelocity: number, totalRatio: number): number {
  const rpm = wheelAngularVelocity * totalRatio * RPM_PER_RAD_PER_SECOND;
  return rpm < 0 ? 0 : rpm;
}

/**
 * Engine speed a shift into `toGear` would land on, given the current speed in
 * `fromGear`. Used by the perfect-shift detector and shown by the debug HUD.
 */
export function projectShiftRpm(
  transmission: TransmissionSpec,
  fromGear: GearIndex,
  toGear: GearIndex,
  currentRpm: number,
): number {
  const from = resolveTotalRatio(transmission, fromGear);
  const to = resolveTotalRatio(transmission, toGear);
  if (from === 0 || to === 0) return currentRpm;
  return (currentRpm * to) / from;
}
