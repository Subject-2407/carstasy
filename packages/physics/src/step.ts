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
import {
  FIXED_TIMESTEP_SECONDS,
  GRAVITY_MS2,
  REFERENCE_AIR_TEMPERATURE_C,
  SLIPSTREAM_COOLING_LOSS_RATIO,
  airDensityTorqueFactor,
} from '@carstasy/game-data';
import { clamp01, normalizeZero } from '@carstasy/utilities';
import {
  advanceThrottle,
  canStartEngine,
  computeEngineTorque,
  crankRpm,
  deterministicSimRoll,
  engineStartCatchChance,
  evaluateEngineReliability,
  hasStalled,
  integrateEngineRpm,
  requiredCrankSeconds,
  starterRpm,
} from './engine.js';
import {
  advanceClutch,
  applyGearChange,
  clutchTargetForPedal,
  engineRpmForWheelOmega,
  resolveTotalRatio,
  solveDriveline,
  transmissionCanStall,
  transmissionHasClutchPedal,
  transmissionNeedsClutchToShift,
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
  effectiveChassisMass,
  effectiveWheelInertia,
  resolveWheelSpeed,
  settleFreeWheel,
  tyreDampingNPerMsPerSecond,
  tyreDampingNmPerRadPerSecond,
  wheelSideInertia,
} from './tyre.js';
import { resolveGrip, tractionLimitN } from './surface.js';
import {
  ENGINE_BOILOVER_MARGIN_C,
  brakeFade,
  brakeHeatW,
  coldHighRevWearStress,
  engineHeatDerate,
  engineHeatW,
  stepBrakeTemperature,
  stepEngineTemperature,
  stepTyreTemperature,
  tyreHeatW,
  tyreTemperatureGrip,
} from './thermal.js';
import {
  computeEnergyDraw,
  energyPowerScale,
  hasUsableEnergy,
  integrateEnergy,
} from './energy.js';
import { advanceBoost, boostHeatW, boostTorqueScale, shouldBlowOff, targetBoostBar } from './induction.js';
import { stepNitrous } from './nitrous.js';
import type { WearStress } from './degradation.js';
import type { ResolvedGrip, VehicleEnvironment } from './surface.js';
import {
  LANE_INTENT_MIN_SPEED_MS,
  SINGLE_LANE_ENVIRONMENT,
  computeDamagedSteeringDrift,
  laneChangeSpeedMs,
  lateralIntentFromSteer,
} from './lane.js';
import {
  DRIFT_MIN_SPEED_MS,
  TURNAROUND_HELD_STEER_FRACTION,
  TURNAROUND_LATERAL_SWEEP,
  TURNAROUND_REFERENCE_GRIP,
  TURNAROUND_SPEED_FLOOR_FRACTION,
  forwardSpeedMs,
  turnaroundExitSeconds,
  resolveMotionState,
  turnaroundRedirectAuthority,
  updateDirection,
} from './direction.js';
import type { VehicleSimState } from './state.js';
import { cloneVehicleSimState, killEngineState } from './state.js';
import {
  CLUTCH_CLOSED_THRESHOLD,
  REV_LIMITER_CLEAR_MARGIN_RPM,
  REV_LIMITER_GRACE_SECONDS,
  SHIFT_CLUTCH_USED_THRESHOLD,
  CarstasyMiss,
  evaluateShiftAndCarstasy,
} from './carstasy.js';
import type { ShiftEvaluationOutcome } from './carstasy.js';

/** Clutch engagement below this counts as open, for shift and stall purposes. */
const CLUTCH_OPEN_THRESHOLD = 0.12;

/** Clutch engagement ceiling below which the engine is still free-revving before bite. */
const CLUTCH_PRE_BITE_THRESHOLD = 0.2;

/** Minimum driver throttle input while declutched that counts as an intentional rev-match blip. */
const REV_MATCH_BLIP_THROTTLE_THRESHOLD = 0.1;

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
  /**
   * Set on the tick the ignition key was turned to crank a stopped engine without
   * immediately catching (e.g. worn/malfunctioned engine requiring cranking).
   */
  crankAttempted: boolean;
  /**
   * Set on the tick the engine was switched off at the key.
   *
   * Distinct from simply reading `!engineRunning`, and distinct from a stall: a car that
   * has been turned off deliberately should wind down rather than cough, and the two
   * arrive at the same state by different routes.
   */
  stopped: boolean;
  /** Set on the tick facing flipped. */
  facingFlipped: boolean;
  /** Shift quality grade and Carstasy state evaluation for this tick. */
  shift: ShiftEvaluationOutcome;

  /**
   * Signed distance moved across the road this tick, metres. Negative is up the screen.
   *
   * What replaced the old started/arrived pair. A vehicle's position across the road is
   * continuous now, so there is no request to accept and no destination to arrive at —
   * and *which lane* the car is in is something this module deliberately does not know
   * (see the header). The caller owns the road network, so the caller is what compares
   * lanes between ticks; the sim reports the movement it actually performed.
   */
  lateralMovedM: number;
  /**
   * Set when the vehicle is asking to move further across and the band will not let it.
   *
   * The sim cannot say *why* — the environment handed it an edge, not a reason. The
   * caller that resolved the road knows, and is the one that should tell the player.
   */
  laneChangeRefused: boolean;
  /** Lateral speed used this tick, m/s. Zero when the car is not crossing. */
  lateralSpeedMs: number;
  /**
   * Set when a turnaround was asked for and the road had no room to swing the car.
   *
   * Same division of labour as `laneChangeRefused`: the sim knows it would not fit, the
   * caller knows what the car is up against and is what tells the player.
   */
  turnaroundRefused: boolean;

  // --- Energy and heat ---------------------------------------------------

  /** Net energy leaving the store this second, MJ. Negative under regeneration. */
  energyDrawMjPerSecond: number;
  /** Efficiency in force right now, `0..1`. The debug panel's most useful number. */
  energyEfficiency: number;
  /** Set on the tick the store ran dry and the engine died with it. */
  energyStarved: boolean;
  /** Heat going into the coolant, the discs and the tyres this tick, watts. */
  engineHeatW: number;
  brakeHeatW: number;
  tyreHeatW: number;
  /** The three multipliers heat is currently costing, each `0..1`. */
  engineHeatDerate: number;
  brakeFadeScale: number;
  tyreTemperatureGrip: number;
  /** Combined multiplier actually applied to combustion torque this tick. */
  engineTorqueScale: number;
  /** Set on the tick a wastegate or blow-off valve should fire. */
  blowOff: boolean;
  /** Set on the tick nitrous delivery starts. */
  nitrousTriggered: boolean;
  /** Fraction of drag removed by sheltering behind another vehicle, `0..1`. */
  slipstreamFraction: number;
  /**
   * Per-subsystem stress over this tick, for whoever owns the damage.
   *
   * A measurement, not a decision. The sim reports what the car was put through and the
   * authority decides what that costs — the same division `collision.ts` keeps, and the
   * reason accumulating wear is not in here.
   */
  wear: WearStress;
}

export interface StepResult {
  state: VehicleSimState;
  telemetry: StepTelemetry;
}

/** Margin above idle RPM below which an automatic coupling opens while coasting off-throttle. */
const AUTO_COUPLING_COAST_MARGIN_RPM = 50;

/**
 * True when a clutchless gearbox (`automatic`, `dual_clutch`, `cvt`) should keep its
 * coupling open so the idle governor never drags RPM below idle or accelerates a coasting
 * car in tall gears.
 */
function shouldDecoupleAutoClutch(
  engineRunning: boolean,
  gear: number,
  velocityMs: number,
  wheelAngularVelocity: number,
  engineRpm: number,
  throttle: number,
  brake: number,
  autoShiftReleaseActive: boolean,
  transmission: VehicleModel['transmission'],
  engine: VehicleModel['engine'],
): boolean {
  // A dead engine cannot build hydraulic/actuation pressure to couple an automatic gearbox;
  // pressing throttle while rolling with a stalled engine must never lock the wheels into it.
  if (!engineRunning || gear === NEUTRAL_GEAR || autoShiftReleaseActive) return true;
  const syncRpm = engineRpmForWheelOmega(
    wheelAngularVelocity,
    resolveTotalRatio(transmission, gear),
  );
  const coastingBelowIdle =
    throttle < 0.05 &&
    (Math.abs(velocityMs) < 1.2 ||
      (engine.idleRpm > 0 && syncRpm < engine.idleRpm + AUTO_COUPLING_COAST_MARGIN_RPM));
  if (coastingBelowIdle) return true;
  if (brake > 0.1 && (engineRpm < engine.idleRpm + 250 || syncRpm < engine.idleRpm + 250)) {
    return true;
  }
  return false;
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

  const ambientTemperatureC = environment.ambientTemperatureC ?? REFERENCE_AIR_TEMPERATURE_C;

  /*
   * Tyre temperature is read from the *start* of the tick and folded into grip before
   * anything else in the step exists. That ordering is not incidental: five separate
   * things read `grip.peakFrictionCoefficient` — the published state, the tyre force,
   * the traction limit, the turnaround authority and the lane-change rate — and a
   * temperature applied to only some of them would leave the number on the HUD
   * describing a grip the car never had.
   *
   * One tick of latency, like `previousAccelerationMs2` and the perfect-shift reward
   * before it. Heat is computed at the end of the step from what the step produced, and
   * feeding it back into the same step would need a second pass.
   */
  const tyreGripFactor = tyreTemperatureGrip(state.tyreTemperatureC, model.thermal);
  const grip = resolveGrip(tyres, environment, {
    gripScale: tyreGripFactor,
    slidingGripScale: model.differential.slideStabilityScale,
  });
  state.surface = grip.surface;
  state.gripCoefficient = grip.peakFrictionCoefficient;

  /*
   * Which phase of a turnaround was under way as of the *start* of this tick — read
   * once, up front, and reused throughout, because `direction.ts` has not run yet this
   * tick and drive torque, the clutch and lateral intent all need the answer before it
   * does. The two phases are deliberately not interchangeable:
   *
   * - The **arc** is the manoeuvre acting on the car. Drive is cut, the clutch is held
   *   out and the brakes come on by themselves: the player committed to this and it
   *   costs them the speed it costs.
   * - The **exit** is the player catching it again. Throttle, brake, clutch and gears
   *   all answer to them from the moment the sprite comes round, with the tyres helping
   *   as much as grip allows — which is the difference between recovering a slide and
   *   watching one play back at you.
   */
  const turnaroundArcActive = state.direction.turnaroundArcRemainingSeconds > 0;
  const turnaroundExitActive =
    !turnaroundArcActive && state.direction.turnaroundSlipRemainingSeconds > 0;
  const turnaroundActive = turnaroundArcActive || turnaroundExitActive;

  // Snapshot before `updateDirection` clears them on the tick the manoeuvre ends.
  const turnaroundEntrySpeedMs = state.direction.turnaroundEntrySpeedMs;

  /*
   * Absolute grip against a fixed reference, *not* against what these tyres could
   * manage on a perfect day. Measured against itself a tyre is always about as good as
   * itself, so better rubber barely moved the figure and fitting it did nothing to how
   * the car turned around. See `TURNAROUND_REFERENCE_GRIP`.
   */
  const handlingInstability = chassis.handlingInstability ?? 0;
  const turnaroundGripStrength =
    (grip.peakFrictionCoefficient / TURNAROUND_REFERENCE_GRIP) *
    (1 - handlingInstability * 0.25);

  /*
   * A real U-turn scrubs off speed but does not brake to a dead stop — there is still
   * a car's worth of momentum carrying it through the apex. The floor is relative to
   * the speed at the moment the manoeuvre was committed (`turnaroundEntrySpeedMs`),
   * not to whatever is left by this tick, or it would chase the braking down to zero
   * right along with it.
   */
  const turnaroundBrakeFloorMs = turnaroundEntrySpeedMs * TURNAROUND_SPEED_FLOOR_FRACTION;
  const turnaroundBraking =
    turnaroundArcActive && Math.abs(state.velocityMs) > turnaroundBrakeFloorMs;

  // --- 1. Driver intent ----------------------------------------------------

  state.effectiveThrottle = advanceThrottle(state.effectiveThrottle, input.throttle, engine, dt);
  const previousClutchEngagement = state.clutchEngagement;
  /*
   * The clutch is held out for the arc, driven rather than left to the player — the
   * braking that slows the car is automatic there too, and someone holding the
   * steer-and-modifier combo has no reason to expect they also needed to be managing
   * the clutch through a manoeuvre that is braking itself. Without it the car is
   * dragged down in whatever gear it was cruising in, and the engine goes with it.
   *
   * It comes back the moment the car flips. The exit is the player's to drive, and the
   * clutch is half of what they drive it with — holding it out through the slide would
   * hand them a throttle connected to nothing at the exact moment they need it.
   */
  const hasClutchPedal = transmissionHasClutchPedal(transmission.type);
  const needsClutchToShift = transmissionNeedsClutchToShift(transmission.type);
  const canStall = transmissionCanStall(transmission.type);
  const shiftDurationSeconds = transmission.shiftDurationSeconds ?? 0;
  const previousShiftActuationSeconds = state.shiftActuationRemainingSeconds;

  state.shiftActuationRemainingSeconds = Math.max(0, state.shiftActuationRemainingSeconds - dt);

  const autoShiftReleaseActive =
    !hasClutchPedal &&
    shiftDurationSeconds > 0 &&
    state.shiftActuationRemainingSeconds > shiftDurationSeconds * 0.5;
  const autoCouplingPedal =
    !hasClutchPedal &&
    shouldDecoupleAutoClutch(
      state.engineRunning,
      state.gear,
      state.velocityMs,
      state.wheelAngularVelocity,
      state.engineRpm,
      input.throttle,
      input.brake,
      autoShiftReleaseActive,
      transmission,
      engine,
    )
      ? 1
      : 0;
  const effectiveClutchPedal = turnaroundArcActive
    ? 1
    : hasClutchPedal
      ? input.clutch
      : autoCouplingPedal;
  state.clutchEngagement = advanceClutch(
    state.clutchEngagement,
    effectiveClutchPedal,
    transmission,
    dt,
  );

  // Measure how long the *driver* holds the clutch open — once the pedal is released,
  // the car's own hydraulic engagement cushion (`clutchEngagementSeconds`) finishes
  // closing the plate without penalising slow commuter clutches against `maxClutchOpenSeconds`.
  const clutchIsOpen = state.clutchEngagement < CLUTCH_OPEN_THRESHOLD;
  const clutchPedalHeldOpen = clutchTargetForPedal(effectiveClutchPedal) < CLUTCH_OPEN_THRESHOLD;
  if (!clutchIsOpen) {
    state.clutchOpenSeconds = 0;
  } else if (clutchPedalHeldOpen) {
    state.clutchOpenSeconds += dt;
  }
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
  const txCondition = clamp01(transmission.condition ?? 1);
  let gearChanged = gearChange.changed;
  let gearChangeRefused = gearChange.refused;
  let gearChangeCrunched = false;

  // Modern electronically controlled automatics / DCTs / CVTs have TCU over-rev
  // protection that refuses a downshift if the target gear would spin past redline.
  // 3-pedal manuals and mechanical sequentials remain unprotected (money-shiftable).
  if (
    !hasClutchPedal &&
    gearChanged &&
    gearChange.gear >= 1 &&
    (state.gear === NEUTRAL_GEAR || gearChange.gear < state.gear)
  ) {
    const projectedRpm = engineRpmForWheelOmega(
      state.wheelAngularVelocity,
      resolveTotalRatio(transmission, gearChange.gear),
    );
    if (projectedRpm > engine.redlineRpm * 1.02) {
      gearChanged = false;
      gearChangeRefused = true;
    }
  }

  // Severely damaged gearboxes (>75% dmg) can refuse and crunch gear engagement.
  if (gearChanged && gearChange.gear !== NEUTRAL_GEAR && txCondition < 0.25) {
    const refuseChance = clamp01((0.25 - txCondition) / 0.25) * 0.55;
    if (deterministicSimRoll(state.tick, 0x47524546, gearChange.gear) < refuseChance) {
      gearChanged = false;
      gearChangeRefused = true;
      gearChangeCrunched = true;
    }
  }

  if (gearChanged) {
    state.shiftFromGear = state.gear;
    state.rpmAtShift = state.engineRpm;
    state.secondsSinceShift = 0;
    // Recorded now, because by the time the shift is judged the clutch has closed
    // again and there is no way to tell whether it was ever used.
    state.shiftUsedClutch =
      !needsClutchToShift || state.clutchEngagement <= SHIFT_CLUTCH_USED_THRESHOLD;
    state.shiftLiftedThrottle = !needsClutchToShift || input.throttle <= 0.65;
    state.shiftHitRevLimiter = state.gearHitRevLimiter;
    state.gearHitRevLimiter = false;
    state.revLimiterSecondsInGear = 0;
    state.rpmRateAtShift = Math.max(0, state.engineRpmRatePerSecond);
    state.shiftPreBiteEngineRpm = state.engineRpm;
    state.shiftBlippedThrottle =
      state.clutchEngagement <= CLUTCH_PRE_BITE_THRESHOLD &&
      input.throttle >= REV_MATCH_BLIP_THROTTLE_THRESHOLD;
    gearChangeCrunched = needsClutchToShift && !state.shiftUsedClutch;
    // Measure this shift's clutch time, not the previous one's.
    state.shiftClutchOpenSeconds = state.clutchOpenSeconds;
    state.gear = gearChange.gear;
    if (!hasClutchPedal && state.gear !== NEUTRAL_GEAR) {
      // Engaging a gear on a clutchless / torque-converter box must never rigidly lock
      // the crank below idle while off-throttle (which would slam idle RPM down or let
      // the idle governor accelerate a coasting car in tall gears).
      const nextSyncRpm = engineRpmForWheelOmega(
        state.wheelAngularVelocity,
        resolveTotalRatio(transmission, state.gear),
      );
      if (
        (state.shiftFromGear === NEUTRAL_GEAR && Math.abs(state.velocityMs) < 1.2) ||
        (input.throttle < 0.05 &&
          engine.idleRpm > 0 &&
          nextSyncRpm < engine.idleRpm + AUTO_COUPLING_COAST_MARGIN_RPM)
      ) {
        state.clutchEngagement = 0;
      }
    }
    if (!needsClutchToShift && shiftDurationSeconds > 0 && state.gear !== NEUTRAL_GEAR) {
      state.shiftActuationRemainingSeconds = shiftDurationSeconds;
    }
  } else if (
    state.shiftFromGear !== NEUTRAL_GEAR &&
    state.clutchEngagement < CLUTCH_CLOSED_THRESHOLD
  ) {
    if (input.throttle <= 0.65) {
      state.shiftLiftedThrottle = true;
    }
    if (
      state.clutchEngagement <= CLUTCH_PRE_BITE_THRESHOLD &&
      input.throttle >= REV_MATCH_BLIP_THROTTLE_THRESHOLD
    ) {
      state.shiftBlippedThrottle = true;
    }
  }

  // Worn synchros/dogs (>65% transmission dmg) can pop out of gear into neutral under load.
  if (
    !gearChanged &&
    txCondition < 0.35 &&
    state.gear !== NEUTRAL_GEAR &&
    state.engineRunning &&
    state.effectiveThrottle > 0.45 &&
    state.tick % 15 === 0
  ) {
    const popChance = clamp01((0.35 - txCondition) / 0.35) * 0.24;
    if (deterministicSimRoll(state.tick, 0x47504f50, state.gear) < popChance) {
      state.gear = NEUTRAL_GEAR;
      state.shiftFromGear = NEUTRAL_GEAR;
      gearChanged = true;
      gearChangeCrunched = true;
    }
  }

  /*
   * Lane intent, read off the steering axis rather than an edge of its own — except
   * during a turnaround, which takes the lateral axis over completely: the direction
   * was chosen once at commit, not read from the steering axis tick to tick.
   *
   * It stays that one direction for the whole manoeuvre, arc and exit alike, because a
   * U-turn *crosses the road* — it ends on the far side, in the opposite lane, which is
   * the entire point of turning around. The "opposite" turn on the way out is opposite
   * relative to the *car*, and the car is now facing the other way, so it is the same
   * direction across the road: enter turning one way, leave turning the other, both of
   * them carrying you further over. Reversing it here instead traced the entry leg back
   * on itself and put the car down roughly where it started, an S rather than the "<"
   * this is meant to look like.
   *
   * Held rather than edged, so a hold crosses several lanes: each arrival clears
   * `changingLane`, and the next tick re-reads the environment — which by then resolves
   * the next lane along — and targets that. A change already in flight ignores the axis,
   * so every intermediate lane's rules still apply on the way through instead of the car
   * sliding across a whole carriageway in one uninterrupted move.
   */
  const laneEnvironment = environment.lane ?? SINGLE_LANE_ENVIRONMENT;
  /*
   * Outside the manoeuvre the axis is plain car-relative, as it always was. What keeps
   * the car from snapping straight is the unwind residual below, not any special
   * treatment of the axis.
   */
  const steerIntent = lateralIntentFromSteer(input.steer, state.velocityMs, state.facing);

  /*
   * What is left of the turn once the manoeuvre lets go: the car comes out of a U-turn
   * with the wheels still wound on, and nothing straightens them but the driver. So this
   * does not fade on a timer — leave the axis alone and the car goes on carving the way
   * it came out of the turn for as long as the road allows.
   */
  const unwindFraction =
    state.direction.turnaroundUnwindSeconds /
    turnaroundExitSeconds(model.ratings.handling, turnaroundGripStrength);
  const residualIntent = turnaroundActive
    ? 0
    : state.direction.turnaroundLateralDirection *
      (Math.abs(state.velocityMs) < LANE_INTENT_MIN_SPEED_MS ? 0 : 1);

  /*
   * Three ways out, and they are genuinely three — see `steerHeldThroughFlip`.
   *
   *  - Still holding from before the flip: the car keeps crossing the same way, at a
   *    fraction of the pace. A tighter "<", which is what tightening means — the legs
   *    diverge less. Not a reversal: sending the car back across folds the exit leg over
   *    the entry leg, and two legs on top of each other are not a sharper "<" but a
   *    hairpin.
   *  - Let go: the leftover is all there is and it keeps carving, so the "<" goes on
   *    opening for as long as the road allows.
   *  - A fresh grip after letting go: ordinary car-relative steering, the leftover
   *    already dropped in `direction.ts`.
   */
  const holdingThroughFlip = state.direction.steerHeldThroughFlip && steerIntent !== 0;
  const damagedDrift = turnaroundArcActive
    ? 0
    : computeDamagedSteeringDrift({
        instability: handlingInstability,
        velocityMs: state.velocityMs,
        tick: state.tick,
      });
  const baseLateralIntent = turnaroundActive
    ? state.direction.turnaroundLateralDirection
    : residualIntent !== 0 && (holdingThroughFlip || steerIntent === 0)
      ? residualIntent * (holdingThroughFlip ? TURNAROUND_HELD_STEER_FRACTION : 1)
      : steerIntent;
  const rawLateralIntent = baseLateralIntent + damagedDrift;
  const lateralIntent =
    rawLateralIntent > 1 ? 1 : rawLateralIntent < -1 ? -1 : rawLateralIntent;

  /*
   * The ignition has its own control. It used to share `interact`, on the reasoning that
   * there is nothing else to interact with while driving — which stopped being true the
   * moment `interact` also meant "get out of the car", and the two then did opposite
   * things on the same button.
   *
   * **It is a key, and a key turns both ways.** For a long time this could only ever
   * *start* an engine: there was no path in the whole simulation from running to not
   * running except stalling it, so a parked car idled forever and the control appeared
   * to do nothing to anyone who had not first botched a clutch.
   *
   * The two directions are not symmetrical, and pretending they were is the trap here.
   * Switching off happens the moment the key turns, so it reads the **edge** — a toggle
   * on the level would flip once per tick for as long as the key was down. Starting
   * cannot read the edge, because the conditions for it are not all true yet on the tick
   * the key moves: the clutch pedal takes about a third of a second to travel far enough
   * for `canStartEngine` to allow a crank, so an edge-only starter is refused on its one
   * attempt and nothing happens at all.
   *
   * So the edge decides the *direction* and `ignitionCranking` carries it: turn the key
   * on a running engine and it stops, turn it on a dead one and the starter cranks for
   * as long as you hold it. That is also what stops the two fighting — without the latch,
   * the level would restart the engine on the tick after the shut-off killed it.
   *
   * A crank that catches does **not** end the crank, and that is not an oversight. The
   * earliest tick `canStartEngine` allows one is the tick the clutch passes the
   * threshold, and at that point it is still feeding enough torque into a stationary car
   * in first to drag the engine straight back under `stallRpm` — it fires and dies in the
   * same tick. Holding the key through that is what a real starter does and what the
   * player is already doing; the guard below simply refuses to crank an engine that is
   * running, so there is nothing to stop.
   */
  const ignitionTurned = input.startEngine && !state.ignitionHeld;
  state.ignitionHeld = input.startEngine;

  let started = false;
  let stopped = false;
  let crankAttempted = false;
  if (ignitionTurned && state.engineRunning) {
    /*
     * Switching off is never refused. A running engine can always be killed — that is
     * what an ignition *is* — and the conditions below guard the other direction only,
     * where they stop a restart launching the car forward. Doing it in gear at speed is
     * allowed and lands the car in the state a stall already produces, so nothing
     * downstream meets anything it has not seen before.
     *
     * The key goes all the way back to off, so the car loses its power as well as its
     * engine. That is the difference between this and a stall, which leaves the key in
     * run: a stalled car keeps its headlights on the battery and a switched-off one goes
     * dark, and one bit could not have said both.
     */
    killEngineState(state, { keepElectrical: false });
    stopped = true;
  } else if (ignitionTurned) {
    /*
     * Turning the key the other way passes through run to reach the starter, so the car
     * has power from the moment the key moves — before the engine catches, and even if
     * it never does. A crank refused because the clutch is out still leaves the lamps
     * lit, which is both what a real car does and the only feedback the player gets that
     * the key did anything at all.
     */
    state.electricalOn = true;
    state.ignitionCranking = true;
  }
  if (!input.startEngine) {
    state.ignitionCranking = false;
    state.ignitionCrankSeconds = 0;
  }

  const starterAllowed =
    state.ignitionCranking &&
    hasUsableEnergy(state.energyMj) &&
    (!canStall
      ? !state.engineRunning
      : canStartEngine(state.engineRunning, state.gear, state.clutchEngagement));

  if (starterAllowed) {
    const neededCrankS = requiredCrankSeconds(engine);
    const catchChance = engineStartCatchChance(engine);
    let caught = false;

    if (neededCrankS <= 0 && catchChance >= 1) {
      caught = true;
    } else {
      state.ignitionCrankSeconds += dt;
      // Turnover speed while the starter motor is spinning the crank.
      state.engineRpm = Math.max(state.engineRpm, crankRpm(engine));
      if (state.ignitionCrankSeconds >= neededCrankS) {
        state.ignitionCrankSeconds = 0;
        if (
          catchChance > 0 &&
          (catchChance >= 1 || deterministicSimRoll(state.tick, 0x53544152) < catchChance)
        ) {
          caught = true;
        }
      }
    }

    if (caught) {
      state.engineRunning = true;
      state.engineRpm = starterRpm(engine);
      state.revLimiterLatched = false;
      state.gearHitRevLimiter = false;
      state.revLimiterSecondsInGear = 0;
      state.ignitionCrankSeconds = 0;
      state.engineMisfireRemainingSeconds = 0;
      started = true;
    } else if (ignitionTurned) {
      crankAttempted = true;
    }
  } else if (!state.ignitionCranking || state.engineRunning) {
    state.ignitionCrankSeconds = 0;
  }

  // --- 2. Engine -----------------------------------------------------------

  /*
   * Boost is state, not a multiplier looked up from rpm. That single decision is what
   * makes forced induction a trade rather than a free upgrade: below the compressor's
   * threshold there is none, above it there is a wait, and the length of that wait is
   * the difference between a small turbo and a large one (`induction.ts`).
   */
  const boostTargetBar = state.engineRunning
    ? targetBoostBar(model.induction, state.engineRpm, state.effectiveThrottle)
    : 0;
  const blowOff = shouldBlowOff(
    model.induction,
    state.boostBar,
    state.effectiveThrottle,
    previous.effectiveThrottle,
  );
  state.boostBar = advanceBoost(state.boostBar, boostTargetBar, model.induction, dt);

  const nitrous = stepNitrous(
    model.nitrous,
    {
      requested: input.nitrous,
      charge: state.nitrousCharge,
      engineRpm: state.engineRpm,
      engineRunning: state.engineRunning,
      throttle: state.effectiveThrottle,
    },
    state.nitrousActive,
    dt,
  );
  state.nitrousCharge = nitrous.charge;
  state.nitrousActive = nitrous.active;

  /*
   * An empty tank kills the engine through the sim's existing stall mechanism rather
   * than through an engine mode of its own. `computeEngineTorque`'s dead-engine branch
   * still returns engine braking, `resolveMotionState` still reports `Stalled`, and the
   * audio, the HUD and the direction state machine all agree about what happened without
   * any of them needing to know it was fuel.
   */
  const energyStarved = state.engineRunning && !hasUsableEnergy(state.energyMj);
  if (energyStarved) killEngineState(state, { keepElectrical: true });

  const reliability = evaluateEngineReliability(engine, {
    engineRunning: state.engineRunning,
    rpm: state.engineRpm,
    throttle: state.effectiveThrottle,
    tick: state.tick,
    misfireRemainingSeconds: state.engineMisfireRemainingSeconds,
    deltaSeconds: dt,
  });
  state.engineMisfireRemainingSeconds = reliability.misfireRemainingSeconds;
  const boilOverStalled =
    state.engineRunning &&
    state.engineTemperatureC >= model.thermal.engineDerateFullC + ENGINE_BOILOVER_MARGIN_C &&
    state.tick % 30 === 0 &&
    deterministicSimRoll(state.tick, 0x424f494c) < 0.35;
  const damageStalled = reliability.stalled || boilOverStalled;
  if (damageStalled) {
    killEngineState(state, { keepElectrical: true });
  }

  /*
   * Engine combustion torque scaling: boost, heat derate, ambient air density, limp mode,
   * plus electronic governors (factory top-speed limiter, traction control, and torque
   * management during clutchless shift actuation). The curve remains the sole source of
   * engine character.
   */
  const heatDerate = engineHeatDerate(state.engineTemperatureC, model.thermal);
  const energyScale = energyPowerScale(state.energyMj, model.energy);
  const airScale = airDensityTorqueFactor(model.powertrain, ambientTemperatureC);

  let speedLimiterScale = 1;
  if (
    engine.speedLimiterKph !== undefined &&
    engine.speedLimiterKph !== null &&
    engine.speedLimiterKph > 0
  ) {
    const limiterMs = engine.speedLimiterKph / 3.6;
    const forwardMs = forwardSpeedMs(state.velocityMs, state.facing);
    if (forwardMs >= limiterMs) {
      speedLimiterScale = 0;
    } else if (forwardMs > limiterMs - 1.5) {
      speedLimiterScale = (limiterMs - forwardMs) / 1.5;
    }
  }

  const tcsThreshold = tyres.peakSlipRatio * 1.15;
  const tcsScale =
    model.electronics?.tractionControl && state.slipRatio > tcsThreshold
      ? Math.max(0.25, 1 - (state.slipRatio - tcsThreshold) * 4)
      : 1;

  // Torque management briefly trims engine torque while an automatic/DCT/sequential box
  // swaps ratios on an upshift so revs drop cleanly instead of flaring against an open
  // coupling. Downshifts keep full throttle authority so the driver can rev-match blip.
  const isUpshiftInFlight = state.shiftFromGear >= 1 && state.gear > state.shiftFromGear;
  const shiftTorqueCutScale =
    state.shiftActuationRemainingSeconds > 0 && isUpshiftInFlight ? 0.15 : 1;

  const engineTorqueScale =
    heatDerate *
    energyScale *
    airScale *
    boostTorqueScale(model.induction, state.boostBar) *
    speedLimiterScale *
    tcsScale *
    shiftTorqueCutScale *
    reliability.torqueScale;

  const engineTerms = computeEngineTorque(engine, {
    rpm: state.engineRpm,
    throttle: state.effectiveThrottle,
    engineRunning: state.engineRunning,
    revLimiterLatched: state.revLimiterLatched,
    torqueScale: engineTorqueScale,
    addedTorqueNm: nitrous.torqueNm,
    misfiring: reliability.misfiring,
  });
  state.revLimiterLatched = engineTerms.revLimiterLatched;
  if (
    state.revLimiterLatched &&
    state.gear !== NEUTRAL_GEAR &&
    state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD
  ) {
    state.revLimiterSecondsInGear += dt;
    if (state.revLimiterSecondsInGear >= REV_LIMITER_GRACE_SECONDS) {
      state.gearHitRevLimiter = true;
    }
  } else if (!state.revLimiterLatched) {
    if (state.engineRpm < engine.redlineRpm - REV_LIMITER_CLEAR_MARGIN_RPM) {
      state.gearHitRevLimiter = false;
      state.revLimiterSecondsInGear = 0;
    } else if (!state.gearHitRevLimiter) {
      // Decay sub-grace limiter kisses when off-limiter so separate brief touches don't accumulate.
      state.revLimiterSecondsInGear = Math.max(0, state.revLimiterSecondsInGear - dt);
    }
  }

  // --- 3. Tyre force from the state at the start of the tick ---------------

  const slipstreamFraction = environment.slipstreamFraction ?? 0;
  const localAccelerationMs2 = state.previousAccelerationMs2 * state.facing;
  const axleLoads = computeAxleLoads(
    chassis,
    model.driveType,
    localAccelerationMs2,
    state.velocityMs,
    model.powertrain.placement,
    slipstreamFraction,
  );

  const localVelocityMs = forwardSpeedMs(state.velocityMs, state.facing);
  const wheelSurfaceSpeedMs = state.wheelAngularVelocity * tyres.radiusM;
  const slipRatio = computeSlipRatio(wheelSurfaceSpeedMs, localVelocityMs);

  /*
   * The differential's share applies to the driven axle **while it is being driven**,
   * and nowhere else.
   *
   * Two separate reasons, and missing either produces a car that is wrong in a way
   * nobody would think to look for:
   *
   * - It is not on the *other* axle at all. An open diff wastes grip through whichever
   *   driven wheel is lightest; the undriven pair does not care, so this is applied here
   *   rather than folded into `ResolvedGrip` — which five other things read.
   * - It is not in the *braking* path even on the driven axle. Each wheel has its own
   *   caliper, and the diff is simply not between them. Applying it to braking made an
   *   open-diff car stop eleven percent later than a locked one, which is not a thing
   *   that happens, and it showed up as a stock saloon needing fifty-three metres from
   *   100 km/h instead of forty-eight.
   *
   * Positive slip is the driven case: the wheel is turning faster than the road.
   */
  const drivenGripCoefficient =
    grip.peakFrictionCoefficient *
    (slipRatio > 0 ? model.differential.tractionFraction : 1);

  const tyreForceInput = {
    slipRatio,
    normalLoadN: axleLoads.drivenN,
    peakFrictionCoefficient: drivenGripCoefficient,
    peakSlipRatio: tyres.peakSlipRatio,
    postPeakFalloffSharpness: tyres.postPeakFalloffSharpness,
    slidingGripRatio: grip.slidingGripRatio,
  };
  const rawTractionForceN = computeLongitudinalForce(tyreForceInput);
  // Loose surfaces waste drive energy digging in (`grip.accelerationMultiplier`), while
  // dry asphalt stays at 1.0 and braking stays governed purely by surface friction.
  const localTractionForceN =
    rawTractionForceN > 0 ? rawTractionForceN * grip.accelerationMultiplier : rawTractionForceN;
  const tractionForceN = localTractionForceN * state.facing;

  state.slipRatio = slipRatio;
  state.tractionForceN = tractionForceN;

  /*
   * How much of the tyre's longitudinal budget this tick is already spending, computed
   * here — right after the force it describes — rather than down with the rest of the
   * telemetry, because the lateral integration below needs it before that point exists.
   */
  const limitN = tractionLimitN(grip, axleLoads.drivenN, model.differential.tractionFraction);
  const gripUtilisation = limitN <= 0 ? 0 : Math.abs(tractionForceN) / limitN;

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

  /*
   * A turnaround brakes hard into the corner — a driver executing one really would —
   * rather than leaving the car to shed speed on drag alone, but only down to its
   * speed floor: past that it lets off, the same way a real driver eases up once
   * they've scrubbed enough speed rather than dragging the car to a dead stop. This is
   * what makes grip decide whether the car reaches that floor by the time it flips,
   * not just a pre-set timer split: braking is already grip-limited
   * (`computeBrakeTorques`), so full pedal on good asphalt kills real speed well
   * within the arc, and the same pedal on ice barely touches it, leaving genuine
   * momentum for the slip phase to carry.
   */
  /*
   * Fade, from the disc temperature at the start of the tick. The most legible thing
   * the thermal model does: the pedal goes long on the seventh hard stop and comes back
   * a few seconds after backing off, and nobody has to be told why.
   */
  const brakeFadeScale = brakeFade(state.brakeTemperatureC, model.thermal);
  const absActive =
    (model.electronics?.abs ?? false) && !input.handbrake && !turnaroundBraking;
  const brakes = computeBrakeTorques(
    chassis,
    tyres,
    model.driveType,
    turnaroundBraking ? 1 : input.brake,
    input.handbrake,
    axleLoads.nonDrivenN,
    grip.peakFrictionCoefficient,
    brakeFadeScale,
    grip.slidingGripRatio,
    absActive,
  );

  // When ABS is active on a foot-brake stop, cap driven-axle brake torque at 95% of
  // peak braking grip (and relieve pressure further if the wheel slips past peak) so
  // the tyre stays near peak braking deceleration instead of locking up.
  let effectiveDrivenBrakeTorqueNm = brakes.drivenAxleTorqueNm;
  if (absActive && effectiveDrivenBrakeTorqueNm > 0) {
    const absMaxTorqueNm = grip.peakFrictionCoefficient * axleLoads.drivenN * tyres.radiusM * 0.95;
    if (effectiveDrivenBrakeTorqueNm > absMaxTorqueNm) {
      effectiveDrivenBrakeTorqueNm = absMaxTorqueNm;
    }
    if (slipRatio < -tyres.peakSlipRatio) {
      effectiveDrivenBrakeTorqueNm *= 0.65;
    }
  }

  const brakeTorqueNm = applyBrakeToWheel(
    state.wheelAngularVelocity,
    effectiveDrivenBrakeTorqueNm,
    wheelInertiaKgM2,
    dt,
  );

  // Drive is cut during the pre-flip arc and while spinning out of control.
  const driveEnabled = !turnaroundArcActive && state.direction.spinTurns === 0;

  const totalRatio = driveEnabled ? resolveTotalRatio(transmission, state.gear) : 0;

  /*
   * Tyre reaction plus brakes, as seen by the wheel. The reaction is negative because
   * the force the tyre applies to the *car* comes out of the wheel's rotation: a wheel
   * that pushes the car forward is itself being slowed by the road.
   */
  /*
   * The perfect-shift reward is applied here, as wheel torque in the direction the
   * gearbox is driving. Gated on the engine running, the clutch closed, and active
   * throttle commitment so recovered delivery never acts as a phantom wheel motor while
   * coasting, declutched or stalled.
   */
  const rewardActive =
    state.carstasyRewardSeconds > 0 &&
    state.engineRunning &&
    state.effectiveThrottle >= 0.2 &&
    state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD &&
    totalRatio !== 0 &&
    !gearChange.changed;
  const rewardTorqueNm = rewardActive
    ? state.carstasyRewardTorqueNm * Math.sign(totalRatio)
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


  const rpmBeforeIntegration = state.engineRpm;
  if (solution.synchronizeEngineToWheels && totalRatio !== 0) {
    // Rigid constraint: derive engine speed rather than integrating it, so the two
    // sides cannot drift apart tick by tick. Capped at 1.25x maxRpm so extreme money-
    // shifts still record severe over-rev stress without producing unphysical spikes.
    state.engineRpm = Math.min(
      engine.maxRpm * 1.25,
      engineRpmForWheelOmega(state.wheelAngularVelocity, totalRatio),
    );
  } else {
    state.engineRpm = integrateEngineRpm(
      state.engineRpm,
      solution.engineAccelerationRad * engine.inertiaKgM2,
      engine.inertiaKgM2,
      dt,
      engine,
    );
  }
  if (
    !gearChange.changed &&
    state.gear !== NEUTRAL_GEAR &&
    state.clutchEngagement >= CLUTCH_CLOSED_THRESHOLD &&
    dt > 0
  ) {
    const instantRate = (state.engineRpm - rpmBeforeIntegration) / dt;
    state.engineRpmRatePerSecond =
      state.engineRpmRatePerSecond * 0.75 + Math.max(0, instantRate) * 0.25;
  } else if (gearChange.changed || state.gear === NEUTRAL_GEAR) {
    state.engineRpmRatePerSecond = 0;
  }
  if (
    state.shiftFromGear !== NEUTRAL_GEAR &&
    state.clutchEngagement <= CLUTCH_PRE_BITE_THRESHOLD
  ) {
    state.shiftPreBiteEngineRpm = state.engineRpm;
  }

  // Body forces. The non-driven axle brakes the chassis directly, since its rotation
  // is not simulated.
  const dragForceN = computeDragForceN(chassis, state.velocityMs, 1 - slipstreamFraction);
  const rollingResistanceN = computeRollingResistanceN(
    chassis,
    tyres,
    state.velocityMs,
    grip.rollingResistanceMultiplier,
    dt,
  );
  const gradeForceN = computeGradeForceN(chassis, environment.slopeRatio);

  const nonDrivenBrakeForceN =
    state.velocityMs > 0
      ? -brakes.nonDrivenAxleForceN
      : state.velocityMs < 0
        ? brakes.nonDrivenAxleForceN
        : 0;

  /*
   * The tyres gathering up the slide: a force, summed with everything else, rather than
   * the velocity being written to a figure of its own.
   *
   * It used to blend the speed toward a fixed target and hold it there, which pinned
   * the whole slide to one number — the same slide every time, ignoring the throttle,
   * ignoring the brake, unmoved by anything the player did. As a force it is just
   * another term: grip pulls the car toward the way it now points, the player's
   * throttle pulls with it or their brake against it, drag scrubs the rest, and how
   * long the slide lasts falls out of how much speed there was to gather up — which is
   * to say, out of how fast they went into it.
   *
   * Bounded by the traction the tyres actually have (`limitN`) and scaled by authority,
   * so bald tyres or too much speed simply cannot gather it up in time. Gated on still
   * travelling the wrong way, so once the car is round this stops pushing and does not
   * become a mystery engine.
   *
   * It outlives the exit window by `turnaroundRecoverySeconds`, because the window ends
   * on a timer or a released key and neither knows whether the car is actually straight.
   * Without that tail a slide the window did not finish simply never resolved: with the
   * clutch down there is no engine braking either, and the car glided backwards for
   * twenty seconds on rolling resistance alone. Reverse switches it off — a player who
   * has selected reverse is asking to travel backwards, not asking to be rescued.
   */
  const turnaroundRecovering = state.direction.turnaroundRecoverySeconds > 0;
  const turnaroundRealignForceN =
    (turnaroundExitActive || turnaroundRecovering) &&
    state.direction.spinTurns === 0 &&
    localVelocityMs < 0 &&
    state.gear !== REVERSE_GEAR
      ? turnaroundRedirectAuthority(turnaroundEntrySpeedMs, turnaroundGripStrength) *
        limitN *
        state.facing
      : 0;

  const netForceN =
    tractionForceN +
    dragForceN +
    rollingResistanceN +
    gradeForceN +
    nonDrivenBrakeForceN +
    turnaroundRealignForceN;

  /*
   * The chassis's own counterpart to `wheelInertiaKgM2` above — see
   * `tyreDampingNPerMsPerSecond` for why the body needs the same semi-implicit
   * treatment the wheel already gets.
   *
   * Gated to near-rest rather than applied unconditionally. The instability it guards
   * against is specifically the one `resolveWheelSpeed`'s brake zero-crossing clamp can
   * cause: a wheel forced to exactly zero one tick and pulled away from it the next,
   * which is by construction a near-standstill event — `resolveWheelSpeed` only ever
   * fires there. Away from rest the chassis is never the marginal degree of freedom
   * (a heavily-modified launch was checked directly: this term is a fraction of a
   * percent of chassis mass above walking pace), and folding it in unconditionally
   * measurably softened ordinary wheelspin — enough to push a shift's resync slip past
   * `maxSlipRatio` and cost a shift the perfect-shift suite pins as landable. Scoping it
   * to the regime that actually needs it avoids that cost entirely.
   */
  const chassisMassKg = effectiveChassisMass(
    chassis.massKg,
    Math.abs(state.velocityMs) < REST_SNAP_SPEED_MS
      ? tyreDampingNPerMsPerSecond(tyreForceInput, state.velocityMs)
      : 0,
    dt,
  );
  const accelerationMs2 = normalizeZero(netForceN / chassisMassKg);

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
  /*
   * The second clause is stiction, and it is what keeps a stopped car stopped.
   *
   * Without it a car that had come to rest could be nudged back into motion by the
   * residual tyre force of a wheel that had not *quite* stopped in the same tick — a
   * velocity of order 1e-20 m/s, physically zero, but not zero, and therefore never
   * snapped again because the shrink test compares against a speed that is already
   * zero. The car then decayed asymptotically forever and the "comes fully to rest"
   * guarantee quietly stopped holding.
   *
   * The threshold is a ten-thousandth of a millimetre per second. Nothing real moves
   * that slowly, so treating it as static friction costs nothing: a car on any gradient
   * a road actually has accelerates straight past it within a tick.
   */
  const settlingToRest =
    Math.abs(nextVelocity) < REST_EPSILON_MS &&
    (Math.abs(nextVelocity) < Math.abs(state.velocityMs) || state.velocityMs === 0);

  state.velocityMs = crossesRest || settlingToRest ? 0 : nextVelocity;

  /*
   * A wheel with nothing driving it grips rather than creeping — see `settleFreeWheel`.
   *
   * **After** the body is integrated, not up with the rest of the wheel maths. Run
   * there it compares against the *previous* tick's road speed, and a wheel snapped to
   * a road speed the car no longer has gains a little rotation every tick instead of
   * losing it — the creep it exists to remove grew, very slowly, forever.
   */
  state.wheelAngularVelocity = settleFreeWheel(
    state.wheelAngularVelocity,
    forwardSpeedMs(state.velocityMs, state.facing),
    tyres.radiusM,
    totalRatio !== 0 && state.clutchEngagement > 0,
    REST_SNAP_SPEED_MS,
  );
  state.previousAccelerationMs2 = accelerationMs2;
  state.positionM += state.velocityMs * dt;

  /*
   * A barrier at the edge of the world: a hard stop, not a soft one. Without this the
   * car simply keeps integrating position past the last chunk the region ever streams
   * in, into a void nothing renders — the road not having ends is a renderer's problem
   * standing in for a physics one. `roadBounds` is `undefined` on the Phase 1 test
   * strip, which has no ends to speak of.
   */
  if (environment.roadBounds !== undefined) {
    const { minM, maxM } = environment.roadBounds;
    const boundedPositionM = Math.min(Math.max(state.positionM, minM), maxM);
    if (boundedPositionM !== state.positionM) state.velocityMs = 0;
    state.positionM = boundedPositionM;
  }

  /*
   * Lateral motion, integrated with this tick's velocity rather than last tick's,
   * because the cap on lateral speed is a fraction of the forward speed and a car that
   * has just stopped must stop crossing on the same tick it stops moving.
   *
   * Driven straight off the axis: the car goes where it is pushed and *stays there* when
   * the key comes up. There is no target to finish travelling to, which is the whole
   * difference from the lane-to-lane version — sitting between two lanes is now a place
   * a car can be, and the road's rules are re-resolved from wherever it ends up.
   */
  /*
   * A turnaround sweeps across far harder than a lane change does, and needs saying so
   * explicitly: `laneChangeSpeedMs` is tuned for easing between lanes at a few tenths of
   * a metre per second, and asking that same rate to swing a car through 180° produced a
   * "U-turn" that crossed about a metre — less than one lane — over its whole length. On
   * screen that is a straight line with a kink in it, not the "<" the manoeuvre is meant
   * to draw. The car is at full lock here, and the manoeuvre's own hard braking is
   * already eating most of the lateral budget through the friction circle
   * (`TRACTION_COUPLING_RATIO`), which is right in principle but compounds against a
   * baseline that was never meant to carry this.
   *
   * A multiplier on the resolved rate rather than a separate calculation, so everything
   * that shapes an ordinary lane change still shapes this: handling, grip, speed and
   * traction already spent all scale it exactly as before — ice is still hopeless, hard
   * braking still blunts it — just from a ceiling that suits the manoeuvre.
   */
  const aeroLoadFraction =
    chassis.massKg > 0 ? axleLoads.aeroLoadN / (chassis.massKg * GRAVITY_MS2) : 0;
  const lateralRateMs = laneChangeSpeedMs({
    handling: model.ratings.handling,
    velocityMs: state.velocityMs,
    peakFrictionCoefficient: grip.peakFrictionCoefficient,
    referenceFrictionCoefficient: tyres.peakFrictionCoefficient,
    longitudinalGripUtilisation: gripUtilisation,
    aeroLoadFraction,
  });
  /*
   * The sweep eases back to the ordinary lane-change rate across the unwind rather than
   * dropping to it the tick the manoeuvre ends, which was a visible step in the middle
   * of the exit curve — the car crossing at one rate and then abruptly another while
   * still plainly in the same turn.
   */
  const sweepMultiplier = turnaroundActive
    ? TURNAROUND_LATERAL_SWEEP
    : 1 + (TURNAROUND_LATERAL_SWEEP - 1) * unwindFraction;
  const lateralSpeedMs =
    lateralIntent === 0 ? 0 : lateralRateMs * sweepMultiplier * Math.abs(lateralIntent);

  const lateralBefore = state.lateralM;
  let laneChangeRefused = false;
  const minLat = laneEnvironment.lateralMinY;
  const maxLat = laneEnvironment.lateralMaxY;
  const steerLateralDelta =
    lateralSpeedMs > 0 ? Math.sign(lateralIntent) * lateralSpeedMs * dt : 0;
  const knockbackLateralDelta = state.lateralKnockbackMs * dt;
  const totalLateralDelta = steerLateralDelta + knockbackLateralDelta;

  if (totalLateralDelta !== 0) {
    const wanted = state.lateralM + totalLateralDelta;
    const clamped =
      minLat === null || maxLat === null ? wanted : Math.min(Math.max(wanted, minLat), maxLat);
    // Asking to go further than the carriageway allows: the caller knows why, not us.
    laneChangeRefused = lateralSpeedMs > 0 && clamped === state.lateralM;
    if (clamped !== wanted) {
      // Hit carriageway boundary while sliding sideways — absorb remaining knockback.
      state.lateralKnockbackMs = 0;
    }
    state.lateralM = clamped;
  }

  // Decay lateral collision knockback smoothly via tyre lateral grip.
  if (Math.abs(state.lateralKnockbackMs) > 0.02) {
    const lateralDampingRate = 5.5 + Math.max(0.2, state.gripCoefficient) * 3.0;
    state.lateralKnockbackMs = normalizeZero(
      state.lateralKnockbackMs * Math.exp(-lateralDampingRate * dt),
    );
  } else {
    state.lateralKnockbackMs = 0;
  }

  state.lateralVelocityMs = normalizeZero((state.lateralM - lateralBefore) / dt);
  // No destination any more, so the two stay level. Kept in the state because leaving a
  // vehicle still puts the avatar down relative to it, and both must agree.
  state.targetLateralM = state.lateralM;

  // --- 6. Stall, direction and reporting -----------------------------------

  let stalled = energyStarved || damageStalled;
  if (canStall && hasStalled(engine, state.engineRpm, state.engineRunning)) {
    killEngineState(state, { keepElectrical: true, zeroRpm: true });
    stalled = true;
  }

  /*
   * How much road is left in the direction a turnaround would throw the car. Resolved
   * here because the band is the caller's answer about which lanes this vehicle may
   * use; `direction.ts` is deliberately kept ignorant of the road network.
   *
   * A `null` edge is *unknown*, not zero: it means the caller has not described a road
   * here at all — the Phase 1 test strip, most unit fixtures — and having no idea where
   * the edges are is no grounds for refusing the manoeuvre. Only a band that actually
   * says where the road ends can say the car has run out of it.
   */
  const turnaroundSweep = Math.sign(input.steer) * state.facing;
  const turnaroundEdgeY =
    turnaroundSweep > 0 ? laneEnvironment.lateralMaxY : laneEnvironment.lateralMinY;
  const lateralRoomM =
    turnaroundEdgeY === null ? Number.POSITIVE_INFINITY : Math.abs(turnaroundEdgeY - state.lateralM);

  const directionResult = updateDirection(state.direction, {
    steer: input.steer,
    velocityMs: state.velocityMs,
    gear: state.gear,
    slipRatio: state.slipRatio,
    spinImpulseTurns: 0,
    deltaSeconds: dt,
    turnaroundModifier: input.turnaroundModifier,
    handlingRating: model.ratings.handling,
    gripStrength: turnaroundGripStrength,
    lateralRoomM,
    lateralRateMs,
    handlingInstability,
  });
  state.direction = directionResult.state;
  state.facing = directionResult.state.facing;

  const handbrakeSlide =
    brakes.nonDrivenAxleLocked &&
    input.handbrake &&
    Math.abs(state.velocityMs) >= DRIFT_MIN_SPEED_MS;

  state.motionState = resolveMotionState({
    velocityMs: state.velocityMs,
    gear: state.gear,
    slipRatio: state.slipRatio,
    brakePedal: input.brake,
    engineRunning: state.engineRunning,
    turningAround: directionResult.turningAround,
    drifting: directionResult.drifting || handbrakeSlide,
    spinTurns: state.direction.spinTurns,
  });

  const shift = evaluateShiftAndCarstasy(state, model, input, {
    gearChanged: gearChange.changed,
    previousClutchEngagement,
    deltaSeconds: dt,
    engineTorqueScale,
    preLockupEngineRpm: state.shiftPreBiteEngineRpm,
    previousShiftActuationSeconds,
  });
  state.carstasyRewardSeconds = shift.rewardSecondsRemaining;
  state.carstasyRewardTorqueNm = shift.rewardWheelTorqueNm;
  state.shiftTorqueDeficitNms = shift.accumulatedDeficitNms;
  state.carstasyCount = shift.totalCarstasyCount;

  // A crisp Carstasy upshift on a turbocharged build keeps the compressor spooled
  // across the gear change instead of dumping into full lag.
  if (shift.carstasyAwarded && model.induction.peakBoostBar > 0) {
    const syncBoost = targetBoostBar(model.induction, state.engineRpm, 1);
    state.boostBar = Math.max(state.boostBar, syncBoost * 0.8);
  }

  // Disarm once the shift is actually finished (graded on completion, crunched, or
  // downshifted). Do not disarm mid-flight while the clutch is still open so everyday
  // shifts (`normal` / `good` / `perfect` / `bad`) always receive a grade on release.
  if (
    shift.carstasyAwarded ||
    shift.grade !== null ||
    shift.carstasyMissReason === CarstasyMiss.NotAnUpshift
  ) {
    state.shiftFromGear = NEUTRAL_GEAR;
  }

  // --- 7. Energy and heat --------------------------------------------------

  /*
   * Last in the tick, and deliberately so. Every input these need — how much torque the
   * engine actually made, how hard the brakes were working, how much the tyres slipped —
   * only exists once the rest of the step has run, and the results are read at the start
   * of the *next* tick. That is the same one-tick-latency idiom `previousAccelerationMs2`
   * and the perfect-shift reward already use, and it is what keeps the step a single
   * straight-line pass rather than something that has to iterate to a fixed point.
   */
  const brakingPowerW =
    Math.abs(brakeTorqueNm * state.wheelAngularVelocity) +
    Math.abs(brakes.nonDrivenAxleForceN * state.velocityMs);

  // Exclude nitrous's added torque from baseline combustion draw: nitrous accounts for
  // its own extra fuel draw and heat via `nitrous.extraDrawMjPerSecond` and `nitrous.heatW`.
  const combustionTorqueNm = Math.max(0, engineTerms.driveTorqueNm - nitrous.torqueNm);
  const energyTerms = computeEnergyDraw(model.energy, {
    driveTorqueNm: combustionTorqueNm,
    wideOpenTorqueNm: engineTerms.wideOpenTorqueNm,
    engineRpm: state.engineRpm,
    engineRunning: state.engineRunning,
    brakingPowerW,
    extraDrawMjPerSecond: nitrous.extraDrawMjPerSecond,
  });
  state.energyMj = integrateEnergy(
    state.energyMj,
    model.energy,
    energyTerms.drawMjPerSecond,
    dt,
  );

  const engineHeatWatts = engineHeatW(
    energyTerms.fuelPowerW,
    energyTerms.crankPowerW,
    boostHeatW(model.induction, state.boostBar),
    nitrous.heatW,
  );
  // Dirty air in a leader's wake trims ram-air cooling to the radiator and brake ducts.
  const coolingAirflowMs =
    Math.abs(state.velocityMs) *
    Math.max(0, 1 - clamp01(slipstreamFraction) * SLIPSTREAM_COOLING_LOSS_RATIO);

  state.engineTemperatureC = stepEngineTemperature(model.thermal, {
    temperatureC: state.engineTemperatureC,
    heatW: engineHeatWatts,
    ambientC: ambientTemperatureC,
    speedMs: coolingAirflowMs,
    deltaSeconds: dt,
  });

  const brakeHeatWatts = brakeHeatW(
    brakeTorqueNm,
    state.wheelAngularVelocity,
    brakes.nonDrivenAxleForceN,
    state.velocityMs,
  );
  state.brakeTemperatureC = stepBrakeTemperature(
    model.thermal,
    state.brakeTemperatureC,
    brakeHeatWatts,
    ambientTemperatureC,
    coolingAirflowMs,
    dt,
  );

  /*
   * Slip speed, not slip ratio: heat is energy, and energy is force times the distance
   * the rubber actually dragged over the road. A wheel spinning at 3 m/s under 6 kN is
   * putting 18 kW into itself, which is why a burnout heats tyres in seconds and a
   * motorway cruise takes minutes.
   */
  const slipSpeedMs = Math.abs(
    state.wheelAngularVelocity * tyres.radiusM - forwardSpeedMs(state.velocityMs, state.facing),
  );
  const tyreHeatWatts = tyreHeatW(
    localTractionForceN,
    slipSpeedMs,
    rollingResistanceN,
    state.velocityMs,
  );
  state.tyreTemperatureC = stepTyreTemperature(
    model.thermal,
    state.tyreTemperatureC,
    tyreHeatWatts,
    ambientTemperatureC,
    state.velocityMs,
    dt,
  );

  const engineDerateSpan = model.thermal.engineDerateFullC - model.thermal.engineDerateStartC;
  const brakeFadeSpan = model.thermal.brakeFadeFullC - model.thermal.brakeFadeStartC;
  const baseHeatStress =
    engineDerateSpan > 0
      ? clamp01((state.engineTemperatureC - model.thermal.engineDerateStartC) / engineDerateSpan)
      : 0;
  // Severe boil-over past engineDerateFullC accelerates mechanical wear up to 3x.
  const severeOverheatBoost =
    state.engineTemperatureC > model.thermal.engineDerateFullC
      ? clamp01((state.engineTemperatureC - model.thermal.engineDerateFullC) / 15) * 2
      : 0;
  const coldRevStress =
    coldHighRevWearStress(
      state.engineTemperatureC,
      state.engineRpm,
      engine.redlineRpm,
      model.thermal,
    ) * 0.06;
  const wear: WearStress = {
    engineHeatStress: baseHeatStress + severeOverheatBoost + coldRevStress,
    brakeHeatStress:
      brakeFadeSpan > 0
        ? clamp01((state.brakeTemperatureC - model.thermal.brakeFadeStartC) / brakeFadeSpan)
        : 0,
    clutchSlipEnergyJ: Math.abs(solution.clutchTorqueNm * solution.slipRad) * dt,
    tyreScrubM: slipSpeedMs * dt,
    overRevRpm: Math.max(0, state.engineRpm - engine.redlineRpm),
    severeOverRevRpm: Math.max(0, state.engineRpm - engine.maxRpm),
    gearCrunched: gearChangeCrunched,
  };

  state.tick = previous.tick + 1;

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
      gripUtilisation,
      accelerationMs2,
      grip,
      gearChanged,
      gearChangeRefused,
      gearChangeCrunched,
      stalled,
      started,
      crankAttempted,
      stopped,
      facingFlipped: directionResult.facingFlipped,
      shift,
      lateralMovedM: state.lateralM - lateralBefore,
      laneChangeRefused,
      lateralSpeedMs,
      turnaroundRefused: directionResult.turnaroundRefused,
      energyDrawMjPerSecond: energyTerms.drawMjPerSecond,
      energyEfficiency: energyTerms.efficiency,
      energyStarved,
      engineHeatW: engineHeatWatts,
      brakeHeatW: brakeHeatWatts,
      tyreHeatW: tyreHeatWatts,
      engineHeatDerate: heatDerate,
      brakeFadeScale,
      tyreTemperatureGrip: tyreGripFactor,
      engineTorqueScale,
      blowOff,
      nitrousTriggered: nitrous.triggered,
      slipstreamFraction,
      wear,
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
