/**
 * The fixed-timestep integrator: one tick of vehicle simulation.
 *
 * `stepVehicle(state, input, model, environment)` is a **pure function**. Everything
 * it reads is an argument and everything it writes is in the returned state. No module
 * state, no clock, no randomness. That is what makes the replay gate in P1-T7 possible
 * and what lets the client predict a tick the server will later re-run and agree with.
 *
 * Order within a tick, and why:
 *
 *  1. Pedals and gear selection — the driver's intent, resolved first.
 *  2. Engine torque at the current speed.
 *  3. Tyre force from last tick's wheel and body speeds.
 *  4. Driveline solve, coupling engine to wheels.
 *  5. Integrate wheel, body and engine.
 *  6. Derive facing, motion state and the reported values.
 *
 * Forces come from the *start* of the tick and are applied across it — semi-implicit
 * Euler. At 60 Hz the error is invisible, and unlike anything higher-order it stays a
 * single straight-line pass with no substepping, which keeps the arithmetic identical
 * on both ends of the network.
 */

import {
  DrivelineState,
  NEUTRAL_GEAR,
  REVERSE_GEAR,
} from '@carstasy/shared-types';
import type { InputFrame, VehicleModel } from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS } from '@carstasy/game-data';
import { clamp01, normalizeZero } from '@carstasy/utilities';
import {
  advanceThrottle,
  canStartEngine,
  computeEngineTorque,
  hasStalled,
  integrateEngineRpm,
  starterRpm,
} from './engine.js';
import {
  advanceClutch,
  applyGearChange,
  engineRpmForWheelOmega,
  resolveTotalRatio,
  solveDriveline,
} from './driveline.js';
import {
  applyBrakeToWheel,
  computeBrakeTorques,
  computeDragForceN,
  computeGradeForceN,
  computeRollingResistanceN,
} from './chassis.js';
import {
  computeAxleLoads,
  computeLongitudinalForce,
  computeSlipRatio,
  effectiveWheelInertia,
  resolveWheelSpeed,
  tyreDampingNmPerRadPerSecond,
  wheelSideInertia,
} from './tyre.js';
import { resolveGrip, tractionLimitN } from './surface.js';
import type { ResolvedGrip, VehicleEnvironment } from './surface.js';
import { SINGLE_LANE_ENVIRONMENT, laneChangeSpeedMs, stepLateral } from './lane.js';
import { forwardSpeedMs, resolveMotionState, updateDirection } from './direction.js';
import type { VehicleSimState } from './state.js';
import { cloneVehicleSimState } from './state.js';
import { SHIFT_CLUTCH_USED_THRESHOLD, evaluatePerfectShift } from './perfect-shift.js';
import type { PerfectShiftOutcome } from './perfect-shift.js';

/** Clutch engagement below this counts as open, for shift and stall purposes. */
const CLUTCH_OPEN_THRESHOLD = 0.12;

/**
 * Speed below which a zero crossing is treated as coming to rest, m/s.
 *
 * Generous enough to absorb a tick of braking overshoot, small enough that a genuine
 * reversal — a collision, or engaging reverse while still rolling — is not swallowed.
 */
const REST_SNAP_SPEED_MS = 0.35;

/** Speed below which a still-decelerating car is simply considered stopped, m/s. */
const REST_EPSILON_MS = 1e-4;

/**
 * Extra detail about a tick, for the debug HUD, audio and VFX.
 *
 * Returned separately rather than stored on the state: none of it needs to survive to
 * the next tick, and putting it in the state would mean hashing it in the determinism
 * gate and broadcasting it over the network for no reason.
 */
export interface StepTelemetry {
  engineDriveTorqueNm: number;
  engineBrakingNm: number;
  idleGovernorNm: number;
  clutchTorqueNm: number;
  clutchSlipRad: number;
  wheelTorqueNm: number;
  brakeTorqueNm: number;
  /** Wheel torque contributed by an active perfect-shift reward, N*m. */
  rewardTorqueNm: number;
  dragForceN: number;
  rollingResistanceN: number;
  drivenAxleLoadN: number;
  nonDrivenAxleLoadN: number;
  tractionLimitN: number;
  /** `0..1+`; above 1 the tyres are past their peak and sliding. */
  gripUtilisation: number;
  accelerationMs2: number;
  grip: ResolvedGrip;
  /** Set on the tick a gear change was applied. */
  gearChanged: boolean;
  /** Set when a gear change was requested and refused. */
  gearChangeRefused: boolean;
  /**
   * Set when a gear was changed without using the clutch. The change still happens —
   * the player is never stuck — but it cannot be a perfect shift, and the audio layer
   * should make it sound like the mistake it is.
   */
  gearChangeCrunched: boolean;
  /** Set on the tick the engine stalled. */
  stalled: boolean;
  /** Set on the tick the engine was started. */
  started: boolean;
  /** Set on the tick facing flipped. */
  facingFlipped: boolean;
  perfectShift: PerfectShiftOutcome;

  /** Set on the tick a lane change was accepted and began. */
  laneChangeStarted: boolean;
  /**
   * Set when a lane change was asked for and there was nowhere to go.
   *
   * The sim cannot say *why* — the environment handed it a `null`, not a reason. The
   * caller that resolved the lane knows, and is the one that should tell the player.
   */
  laneChangeRefused: boolean;
  /** Set on the tick the vehicle settled into the lane it was heading for. */
  laneChangeArrived: boolean;
  /** Lateral speed used this tick, m/s. Zero when settled. */
  lateralSpeedMs: number;
}

export interface StepResult {
  state: VehicleSimState;
  telemetry: StepTelemetry;
}

export function stepVehicle(
  previous: VehicleSimState,
  input: InputFrame,
  model: VehicleModel,
  environment: VehicleEnvironment,
  deltaSeconds: number = FIXED_TIMESTEP_SECONDS,
): StepResult {
  const state = cloneVehicleSimState(previous);
  const { chassis, engine, transmission, tyres } = model;
  const dt = deltaSeconds;

  const grip = resolveGrip(tyres, environment);
  state.surface = grip.surface;
  state.gripCoefficient = grip.peakFrictionCoefficient;

  // --- 1. Driver intent ----------------------------------------------------

  state.effectiveThrottle = advanceThrottle(state.effectiveThrottle, input.throttle, engine, dt);
  const previousClutchEngagement = state.clutchEngagement;
  state.clutchEngagement = advanceClutch(state.clutchEngagement, input.clutch, transmission, dt);

  const clutchIsOpen = state.clutchEngagement < CLUTCH_OPEN_THRESHOLD;
  state.clutchOpenSeconds = clutchIsOpen ? state.clutchOpenSeconds + dt : 0;
  // Latched separately: the live counter is zero by the time a shift is judged.
  if (state.clutchOpenSeconds > state.shiftClutchOpenSeconds) {
    state.shiftClutchOpenSeconds = state.clutchOpenSeconds;
  }

  const gearChange = applyGearChange(transmission, state.gear, state.velocityMs, {
    shiftUp: input.shiftUp,
    shiftDown: input.shiftDown,
    toggleReverse: input.toggleReverse,
  });

  state.secondsSinceShift += dt;
  let gearChangeCrunched = false;
  if (gearChange.changed) {
    state.shiftFromGear = state.gear;
    state.rpmAtShift = state.engineRpm;
    state.secondsSinceShift = 0;
    // Recorded now, because by the time the shift is judged the clutch has closed
    // again and there is no way to tell whether it was ever used.
    state.shiftUsedClutch = state.clutchEngagement <= SHIFT_CLUTCH_USED_THRESHOLD;
    gearChangeCrunched = !state.shiftUsedClutch;
    // Measure this shift's clutch time, not the previous one's.
    state.shiftClutchOpenSeconds = state.clutchOpenSeconds;
    state.gear = gearChange.gear;
  }

  /*
   * Lane intent, on the same edge-signal footing as a gear change. A press picks a
   * target; the crossing itself is integrated at the end of the tick, once this tick's
   * velocity is known, because a car's lateral speed is capped by its forward one.
   *
   * A change already in flight ignores further presses. Letting a second press retarget
   * mid-crossing would let a player walk across a carriageway without ever settling in
   * a lane, and every intermediate lane's rules — its limit, what it admits — would go
   * unapplied on the way through.
   */
  const laneEnvironment = environment.lane ?? SINGLE_LANE_ENVIRONMENT;
  const changingLane = state.targetLateralM !== state.lateralM;
  const laneRequested = input.laneUp !== input.laneDown;
  let laneChangeStarted = false;
  let laneChangeRefused = false;

  if (laneRequested && !changingLane) {
    const destination = input.laneUp ? laneEnvironment.laneUpY : laneEnvironment.laneDownY;
    if (destination === null) {
      laneChangeRefused = true;
    } else {
      state.targetLateralM = destination;
      laneChangeStarted = true;
    }
  } else if (laneRequested) {
    laneChangeRefused = true;
  }

  /*
   * The starter has its own control. It used to share `interact`, on the reasoning that
   * there is nothing else to interact with while driving — which stopped being true the
   * moment `interact` also meant "get out of the car", and the two then did opposite
   * things on the same button.
   */
  let started = false;
  if (input.startEngine && canStartEngine(state.engineRunning, state.gear, state.clutchEngagement)) {
    state.engineRunning = true;
    state.engineRpm = starterRpm(engine);
    state.revLimiterLatched = false;
    started = true;
  }

  // --- 2. Engine -----------------------------------------------------------

  const engineTerms = computeEngineTorque(engine, {
    rpm: state.engineRpm,
    throttle: state.effectiveThrottle,
    engineRunning: state.engineRunning,
    revLimiterLatched: state.revLimiterLatched,
  });
  state.revLimiterLatched = engineTerms.revLimiterLatched;

  // --- 3. Tyre force from the state at the start of the tick ---------------

  const localAccelerationMs2 = state.previousAccelerationMs2 * state.facing;
  const axleLoads = computeAxleLoads(
    chassis,
    model.driveType,
    localAccelerationMs2,
    state.velocityMs,
  );

  const localVelocityMs = forwardSpeedMs(state.velocityMs, state.facing);
  const wheelSurfaceSpeedMs = state.wheelAngularVelocity * tyres.radiusM;
  const slipRatio = computeSlipRatio(wheelSurfaceSpeedMs, localVelocityMs);

  const tyreForceInput = {
    slipRatio,
    normalLoadN: axleLoads.drivenN,
    peakFrictionCoefficient: grip.peakFrictionCoefficient,
    peakSlipRatio: tyres.peakSlipRatio,
    postPeakFalloffSharpness: tyres.postPeakFalloffSharpness,
    slidingGripRatio: grip.slidingGripRatio,
  };
  const localTractionForceN = computeLongitudinalForce(tyreForceInput);
  const tractionForceN = localTractionForceN * state.facing;

  state.slipRatio = slipRatio;
  state.tractionForceN = tractionForceN;

  /*
   * The wheel is a stiff subsystem: small inertia, very steep tyre force. Folding the
   * linearised tyre slope into the wheel's inertia takes the step semi-implicitly,
   * which is what stops slip oscillating across zero every tick at 60 Hz.
   */
  const baseWheelInertia = wheelSideInertia(tyres, transmission.drivelineInertiaKgM2);
  const wheelInertiaKgM2 = effectiveWheelInertia(
    baseWheelInertia,
    tyreDampingNmPerRadPerSecond(tyreForceInput, tyres.radiusM, state.velocityMs),
    dt,
  );

  // --- 4. Driveline --------------------------------------------------------

  const brakes = computeBrakeTorques(
    chassis,
    tyres,
    model.driveType,
    input.brake,
    input.handbrake,
    axleLoads.nonDrivenN,
    grip.peakFrictionCoefficient,
  );

  const brakeTorqueNm = applyBrakeToWheel(
    state.wheelAngularVelocity,
    brakes.drivenAxleTorqueNm,
    wheelInertiaKgM2,
    dt,
  );

  const directionUpdatePreview = state.direction.turnaroundRemainingSeconds > 0;
  // Drive is cut during a turnaround: the car is pivoting, not driving.
  const driveEnabled = !directionUpdatePreview;

  const totalRatio = driveEnabled ? resolveTotalRatio(transmission, state.gear) : 0;

  /*
   * Tyre reaction plus brakes, as seen by the wheel. The reaction is negative because
   * the force the tyre applies to the *car* comes out of the wheel's rotation: a wheel
   * that pushes the car forward is itself being slowed by the road.
   */
  /*
   * The perfect-shift reward is applied here, as wheel torque in the direction the
   * gearbox is driving. Adding it at the wheel rather than at the crank is deliberate:
   * it is recovered *delivery*, not extra engine output, so it must not show up on the
   * tachometer as power the engine never made (SRS 12.5).
   */
  const rewardTorqueNm =
    state.perfectShiftRewardSeconds > 0 && totalRatio !== 0
      ? state.perfectShiftRewardTorqueNm * Math.sign(totalRatio)
      : 0;

  const externalWheelTorqueNm =
    -localTractionForceN * tyres.radiusM + brakeTorqueNm + rewardTorqueNm;

  const solution = solveDriveline({
    totalRatio,
    clutchEngagement: state.clutchEngagement,
    clutchTorqueCapacityNm: transmission.clutchTorqueCapacityNm,
    drivetrainEfficiency: transmission.drivetrainEfficiency,
    engineRpm: state.engineRpm,
    engineTorqueNm: engineTerms.netTorqueNm,
    engineInertiaKgM2: engine.inertiaKgM2,
    wheelAngularVelocity: state.wheelAngularVelocity,
    externalWheelTorqueNm,
    wheelInertiaKgM2,
    deltaSeconds: dt,
  });

  state.drivelineState = solution.state;

  // --- 5. Integrate --------------------------------------------------------

  const braking = brakes.drivenAxleTorqueNm > 0;
  state.wheelAngularVelocity = resolveWheelSpeed(
    state.wheelAngularVelocity,
    state.wheelAngularVelocity + solution.wheelAccelerationRad * dt,
    braking,
  );

  if (solution.synchronizeEngineToWheels && totalRatio !== 0) {
    // Rigid constraint: derive engine speed rather than integrating it, so the two
    // sides cannot drift apart tick by tick.
    state.engineRpm = engineRpmForWheelOmega(state.wheelAngularVelocity, totalRatio);
  } else {
    state.engineRpm = integrateEngineRpm(
      state.engineRpm,
      solution.engineAccelerationRad * engine.inertiaKgM2,
      engine.inertiaKgM2,
      dt,
      engine,
    );
  }

  // Body forces. The non-driven axle brakes the chassis directly, since its rotation
  // is not simulated.
  const dragForceN = computeDragForceN(chassis, state.velocityMs);
  const rollingResistanceN = computeRollingResistanceN(
    chassis,
    tyres,
    state.velocityMs,
    grip.rollingResistanceMultiplier,
  );
  const gradeForceN = computeGradeForceN(chassis, environment.slopeRatio);

  const nonDrivenBrakeForceN =
    state.velocityMs > 0
      ? -brakes.nonDrivenAxleForceN
      : state.velocityMs < 0
        ? brakes.nonDrivenAxleForceN
        : 0;

  const netForceN =
    tractionForceN + dragForceN + rollingResistanceN + gradeForceN + nonDrivenBrakeForceN;
  const accelerationMs2 = normalizeZero(netForceN / chassis.massKg);

  const nextVelocity = state.velocityMs + accelerationMs2 * dt;

  /*
   * Coming to rest needs its own case. Resistive forces overshoot through zero within a
   * tick, so without this a stopping car shivers between tiny positive and negative
   * velocities forever instead of stopping.
   *
   * The `state.velocityMs !== 0` guard is load-bearing and was missing at first:
   * `Math.sign(0)` is `0`, so from a standstill *any* motion looks like a sign change
   * and got snapped straight back to zero — the car could never pull away under a small
   * force at all, which killed both rolling downhill and launching in reverse. Once
   * stopped, the next tick recomputes forces from rest and moves again if anything is
   * genuinely pushing.
   */
  const crossesRest =
    state.velocityMs !== 0 &&
    Math.sign(nextVelocity) !== Math.sign(state.velocityMs) &&
    Math.abs(nextVelocity) < REST_SNAP_SPEED_MS;

  /*
   * A decelerating car can also approach zero asymptotically without ever crossing it,
   * leaving a residue of a fraction of a micron per second that the crossing test never
   * catches. Requiring the speed to be *shrinking* keeps this from ever pinning a car
   * that is pulling away.
   */
  const settlingToRest =
    Math.abs(nextVelocity) < REST_EPSILON_MS && Math.abs(nextVelocity) < Math.abs(state.velocityMs);

  state.velocityMs = crossesRest || settlingToRest ? 0 : nextVelocity;
  state.previousAccelerationMs2 = accelerationMs2;
  state.positionM += state.velocityMs * dt;

  /*
   * Lateral motion, integrated with this tick's velocity rather than last tick's,
   * because the cap on lateral speed is a fraction of the forward speed and a car that
   * has just stopped must stop crossing on the same tick it stops moving.
   */
  const lateralSpeedMs =
    state.targetLateralM === state.lateralM
      ? 0
      : laneChangeSpeedMs({
          handling: model.ratings.handling,
          velocityMs: state.velocityMs,
          peakFrictionCoefficient: grip.peakFrictionCoefficient,
          referenceFrictionCoefficient: tyres.peakFrictionCoefficient,
        });
  const lateral = stepLateral(state.lateralM, state.targetLateralM, lateralSpeedMs, dt);
  const laneChangeArrived = lateral.arrived && state.lateralM !== state.targetLateralM;
  state.lateralM = lateral.lateralM;

  // --- 6. Stall, direction and reporting -----------------------------------

  let stalled = false;
  if (hasStalled(engine, state.engineRpm, state.engineRunning)) {
    state.engineRunning = false;
    state.engineRpm = 0;
    state.revLimiterLatched = false;
    stalled = true;
  }

  const directionResult = updateDirection(state.direction, {
    steer: input.steer,
    velocityMs: state.velocityMs,
    gear: state.gear,
    slipRatio: state.slipRatio,
    spinImpulseTurns: 0,
    deltaSeconds: dt,
  });
  state.direction = directionResult.state;
  state.facing = directionResult.state.facing;

  state.motionState = resolveMotionState({
    velocityMs: state.velocityMs,
    gear: state.gear,
    slipRatio: state.slipRatio,
    brakePedal: input.brake,
    engineRunning: state.engineRunning,
    turningAround: directionResult.turningAround,
    spinTurns: state.direction.spinTurns,
  });

  const perfectShift = evaluatePerfectShift(state, model, input, {
    gearChanged: gearChange.changed,
    previousClutchEngagement,
    deltaSeconds: dt,
  });
  state.perfectShiftRewardSeconds = perfectShift.rewardSecondsRemaining;
  state.perfectShiftRewardTorqueNm = perfectShift.rewardWheelTorqueNm;
  state.shiftTorqueDeficitNms = perfectShift.accumulatedDeficitNms;
  state.perfectShiftCount = perfectShift.totalCount;

  // Disarm once judged, so a landed or missed shift is not re-judged next tick.
  if (perfectShift.awarded || perfectShift.missReason !== null) {
    state.shiftFromGear = NEUTRAL_GEAR;
  }

  state.tick = previous.tick + 1;

  const limitN = tractionLimitN(grip, axleLoads.drivenN);

  return {
    state,
    telemetry: {
      engineDriveTorqueNm: engineTerms.driveTorqueNm,
      engineBrakingNm: engineTerms.engineBrakingNm,
      idleGovernorNm: engineTerms.idleGovernorNm,
      clutchTorqueNm: solution.clutchTorqueNm,
      clutchSlipRad: solution.slipRad,
      wheelTorqueNm: externalWheelTorqueNm,
      brakeTorqueNm,
      rewardTorqueNm,
      dragForceN,
      rollingResistanceN,
      drivenAxleLoadN: axleLoads.drivenN,
      nonDrivenAxleLoadN: axleLoads.nonDrivenN,
      tractionLimitN: limitN,
      gripUtilisation: limitN <= 0 ? 0 : Math.abs(tractionForceN) / limitN,
      accelerationMs2,
      grip,
      gearChanged: gearChange.changed,
      gearChangeRefused: gearChange.refused,
      gearChangeCrunched,
      stalled,
      started,
      facingFlipped: directionResult.facingFlipped,
      perfectShift,
      laneChangeStarted,
      laneChangeRefused,
      laneChangeArrived,
      lateralSpeedMs,
    },
  };
}

/**
 * Run a whole input stream. Used by the determinism tests and by client-side
 * reconciliation, which replays unacknowledged inputs after a server correction.
 */
export function stepVehicleSequence(
  initial: VehicleSimState,
  inputs: readonly InputFrame[],
  model: VehicleModel,
  environment: VehicleEnvironment,
  deltaSeconds: number = FIXED_TIMESTEP_SECONDS,
): VehicleSimState {
  let state = initial;
  for (const input of inputs) {
    state = stepVehicle(state, input, model, environment, deltaSeconds).state;
  }
  return state;
}

/** Whether the driveline is currently transmitting any torque at all. */
export function isDrivelineEngaged(state: VehicleSimState): boolean {
  return (
    state.drivelineState !== DrivelineState.Open &&
    state.gear !== NEUTRAL_GEAR
  );
}

/** Whether the selected gear would drive the car backwards. */
export function isReverseSelected(state: VehicleSimState): boolean {
  return state.gear === REVERSE_GEAR;
}

/** Throttle actually reaching the engine, clamped for display. */
export function displayThrottle(state: VehicleSimState): number {
  return clamp01(state.effectiveThrottle);
}
