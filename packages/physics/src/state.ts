/**
 * Vehicle simulation state.
 *
 * `VehicleSimState` **extends** the canonical `VehicleDynamicState` from
 * `@carstasy/shared-types` rather than duplicating it. The canonical
 * fields are what the server broadcasts and the HUD reads; the extra fields here are
 * the sim's own bookkeeping — latches, timers and pending intents that the network
 * does not need but that the *simulation* must carry from tick to tick, or a replay
 * would not reproduce.
 *
 * That last point is the whole reason this type exists. Anything the step function
 * reads and writes has to live in the state, including things that feel like
 * implementation details: the rev limiter latch, how long the clutch has been open,
 * which gear a shift came from. Leave one out and the sim stops being a pure function
 * of (state, input), and the replay test in P1-T7 stops being meaningful.
 */

import {
  DrivelineState,
  Facing,
  NEUTRAL_GEAR,
  VehicleMotionState,
} from '@carstasy/shared-types';
import type { GearIndex, VehicleDynamicState, VehicleModel } from '@carstasy/shared-types';
import { REFERENCE_AIR_TEMPERATURE_C } from '@carstasy/game-data';
import { createStateHasher } from '@carstasy/utilities';
import type { DirectionState } from './direction.js';
import { createDirectionState } from './direction.js';

export interface VehicleSimState extends VehicleDynamicState {
  /**
   * World y a lane change in flight is heading for, metres.
   *
   * Equal to `lateralM` when the vehicle is settled in its lane. Carried in the state
   * because a lane change spans many ticks and the step must be able to resume one it
   * did not start — without it a replay would abandon every change part way across.
   */
  targetLateralM: number;

  /** Effective lateral velocity across the carriageway from steering and knockback, m/s. */
  lateralVelocityMs: number;

  /** Decaying lateral velocity imparted by a side collision, m/s. */
  lateralKnockbackMs: number;

  /** Whether the rev limiter was cutting fuel last tick. Carries the hysteresis. */
  revLimiterLatched: boolean;

  /**
   * Whether the ignition control was down on the previous tick.
   *
   * The ignition is a *toggle*, so it has to act on the moment the key turns rather than
   * on the key being turned — held down for a second at 60 Hz it would otherwise start
   * and stop the engine sixty times and land on whichever parity the frame count gave
   * it. The edge is found here rather than in the input layer because `InputFrame` is a
   * description of what the player is doing right now, and "is this the first tick of
   * that" is a fact about the two ticks, which is exactly the kind of thing this state
   * exists to carry (see the note at the top of the file).
   */
  ignitionHeld: boolean;

  /**
   * Whether the key is currently being held in the crank position.
   *
   * The two directions of an ignition are not symmetrical and this is what keeps them
   * apart. Switching *off* happens the instant the key turns. Starting takes as long as
   * it takes: the clutch pedal alone needs about a third of a second to travel far
   * enough for `canStartEngine` to allow it, so a starter that fired only on the edge
   * would be refused on the one tick it tried and do nothing at all — which is what a
   * player stamping the clutch and pressing the key would see.
   *
   * So a key-turn decides its direction once, at the edge, and a crank then persists for
   * as long as the key is held. Without this the level would immediately try to restart
   * the engine the shut-off had just killed, sixty times a second.
   */
  ignitionCranking: boolean;

  /** Seconds the starter has been cranking during the current catch cycle. */
  ignitionCrankSeconds: number;

  /** Seconds remaining in an active damage-induced engine misfire sputter. */
  engineMisfireRemainingSeconds: number;

  /**
   * Longitudinal acceleration from the previous tick, m/s^2.
   *
   * Load transfer needs an acceleration, and acceleration needs the load. Carrying
   * last tick's value breaks the circularity without an iteration inside the step.
   */
  previousAccelerationMs2: number;

  /** Seconds the clutch has been below the engagement threshold, right now. */
  clutchOpenSeconds: number;

  /**
   * Longest the clutch was open during the gear change in flight, seconds.
   *
   * Latched, because `clutchOpenSeconds` resets the instant the clutch starts
   * re-engaging — and re-engagement is exactly when the shift is judged. Reading the
   * live counter at that moment always reported zero, so every shift looked
   * instantaneous regardless of how long the driver sat on the pedal.
   */
  shiftClutchOpenSeconds: number;

  /**
   * Gear the current shift came from, or `NEUTRAL_GEAR` when no shift is in flight.
   *
   * The perfect-shift check needs to know what was left as well as what was entered,
   * because the reward is for the *transition*, not for a gear.
   */
  shiftFromGear: GearIndex;
  /** Seconds since the last gear change. */
  secondsSinceShift: number;
  /** Engine speed at the instant the last shift was requested. */
  rpmAtShift: number;

  /**
   * Whether the clutch was genuinely disengaged when the last shift was made.
   *
   * Recorded at the moment of the shift, because by the time the shift is judged the
   * clutch has closed again and the evidence is gone. A gear change made with the
   * clutch still clamped is a crunch: the sim allows it, so the player is never stuck,
   * but it cannot be a perfect shift. Without this the mechanic could be farmed by
   * tapping the shift control and ignoring the clutch entirely, which would hollow out
   * the core skill.
   */
  shiftUsedClutch: boolean;

  /**
   * Whether the driver eased off wide-open throttle while the clutch was open during a
   * 3-pedal manual shift. Prevents flat-foot powershifting from earning Carstasy on
   * street manuals; always `true` on clutchless gearboxes with ECU torque management.
   */
  shiftLiftedThrottle: boolean;

  /**
   * Whether the engine touched the rev limiter during the current pull in this gear.
   * Latched so bouncing off fuel cut cannot park the RPM inside the Carstasy bullseye;
   * clears on a gear change or once RPM drops well below the shift band.
   */
  gearHitRevLimiter: boolean;

  /**
   * Snapshot of `gearHitRevLimiter` when the current shift began (also latched if the
   * engine bounces off the rev limiter while the shift is in flight).
   */
  shiftHitRevLimiter: boolean;

  /** Seconds spent continuously on the rev limiter in the current gear, for brief grace. */
  revLimiterSecondsInGear: number;

  /** Smoothed coupled-in-gear RPM climb rate, rpm/s. Used to keep shift windows human-scale on high-power builds. */
  engineRpmRatePerSecond: number;

  /** Snapshot of `engineRpmRatePerSecond` when the current shift was initiated, rpm/s. */
  rpmRateAtShift: number;

  /**
   * Engine RPM captured right before the clutch begins biting during a shift in flight.
   * Used for genuine rev-match grading so clutch drag during 0.20 -> 0.85 lockup cannot
   * falsely satisfy a downshift rev-match without the driver blipping the throttle.
   */
  shiftPreBiteEngineRpm: number;

  /** Whether the driver actively blipped the throttle while the clutch was open during the shift. */
  shiftBlippedThrottle: boolean;

  /**
   * Wheel torque the active "Carstasy!" state is adding, N*m.
   *
   * Applied on the tick *after* it is granted. The reward is computed at the end of a
   * step from state that step produced, so feeding it back into the same step would
   * need a second pass; one tick of latency at 60 Hz is imperceptible and keeps the
   * step a single straight-line pass.
   */
  carstasyRewardTorqueNm: number;

  /**
   * Wheel-torque delivery missed during the gear change in flight, N*m*s.
   *
   * This is the quantity the perfect-shift reward is drawn from, which is what keeps
   * the mechanic honest: it returns a fraction of a measured loss rather than
   * inventing power.
   */
  shiftTorqueDeficitNms: number;

  /** Seconds remaining in a clutchless/automatic shift actuation window; `0` when settled. */
  shiftActuationRemainingSeconds: number;

  /** Facing, turnaround and spin bookkeeping. */
  direction: DirectionState;

  /** Ticks simulated. The sim clock — never a wall clock. */
  tick: number;
}

/** A vehicle parked, engine running, in neutral, facing right. */
export function createVehicleSimState(
  model: VehicleModel,
  overrides: Partial<VehicleSimState> = {},
): VehicleSimState {
  const base: VehicleSimState = {
    positionM: 0,
    altitudeM: 0,
    lateralM: 0,
    velocityMs: 0,
    facing: Facing.Right,

    engineRpm: model.engine.idleRpm,
    wheelAngularVelocity: 0,
    gear: NEUTRAL_GEAR,
    clutchEngagement: 1,
    drivelineState: DrivelineState.Open,
    effectiveThrottle: 0,

    slipRatio: 0,
    tractionForceN: 0,
    gripCoefficient: model.tyres.peakFrictionCoefficient,
    surface: 'asphalt',

    motionState: VehicleMotionState.Parked,
    engineRunning: true,
    electricalOn: true,
    carstasyRewardSeconds: 0,
    carstasyCount: 0,

    /*
     * A full tank and a cold car. Both are the honest default for a vehicle that has
     * just been spawned rather than resumed: an owned car is created with its persisted
     * `energyMj` and its last known temperatures written over these.
     *
     * Cold at the reference temperature rather than at the region's actual ambient,
     * because a state factory has no environment to read one from — and the first tick
     * moves them toward wherever the weather really is anyway.
     */
    energyMj: model.energy.capacityMj,
    boostBar: 0,
    engineTemperatureC: REFERENCE_AIR_TEMPERATURE_C,
    brakeTemperatureC: REFERENCE_AIR_TEMPERATURE_C,
    tyreTemperatureC: REFERENCE_AIR_TEMPERATURE_C,
    nitrousCharge: model.nitrous === null ? 0 : 1,
    nitrousActive: false,

    targetLateralM: 0,
    lateralVelocityMs: 0,
    lateralKnockbackMs: 0,
    revLimiterLatched: false,
    ignitionHeld: false,
    ignitionCranking: false,
    ignitionCrankSeconds: 0,
    engineMisfireRemainingSeconds: 0,
    previousAccelerationMs2: 0,
    clutchOpenSeconds: 0,
    shiftClutchOpenSeconds: 0,
    shiftFromGear: NEUTRAL_GEAR,
    secondsSinceShift: 999,
    rpmAtShift: 0,
    shiftUsedClutch: false,
    shiftLiftedThrottle: true,
    gearHitRevLimiter: false,
    shiftHitRevLimiter: false,
    revLimiterSecondsInGear: 0,
    engineRpmRatePerSecond: 0,
    rpmRateAtShift: 0,
    shiftPreBiteEngineRpm: 0,
    shiftBlippedThrottle: false,
    carstasyRewardTorqueNm: 0,
    shiftTorqueDeficitNms: 0,
    shiftActuationRemainingSeconds: 0,
    direction: createDirectionState(),
    tick: 0,
  };

  const state = { ...base, ...overrides, direction: { ...base.direction, ...overrides.direction } };

  /*
   * A car created with its engine off is created with the key out of it.
   *
   * Derived rather than defaulted so that every caller which already says "this one is
   * parked" gets a dark car without having to say it twice — and so the two can never be
   * spawned disagreeing. A *stall* never comes through here; it mutates a state that is
   * already running, which is exactly why it keeps its power.
   */
  if (overrides.facing !== undefined && overrides.direction?.facing === undefined) {
    state.direction.facing = overrides.facing;
  }
  if (overrides.electricalOn === undefined) state.electricalOn = state.engineRunning;
  return state;
}

/** Deep copy. Used by the replay tests and by client-side reconciliation rollback. */
export function cloneVehicleSimState(state: VehicleSimState): VehicleSimState {
  return { ...state, direction: { ...state.direction } };
}

/**
 * Stop a running engine in place, clearing rev-limiter and misfire latches.
 *
 * Shared by intentional key-off (`keepElectrical: false`), clutch stalls, fuel
 * starvation, damage-induced cut-outs, and collision impact stalls (`keepElectrical: true`,
 * leaving the key in RUN so lights/electrics stay live).
 */
export function killEngineState(
  state: VehicleSimState,
  options: { keepElectrical?: boolean; zeroRpm?: boolean } = {},
): void {
  state.engineRunning = false;
  if (options.keepElectrical === false) {
    state.electricalOn = false;
  }
  if (options.zeroRpm === true) {
    state.engineRpm = 0;
  }
  state.revLimiterLatched = false;
  state.gearHitRevLimiter = false;
  state.revLimiterSecondsInGear = 0;
  state.ignitionCranking = false;
  state.ignitionCrankSeconds = 0;
  state.engineMisfireRemainingSeconds = 0;
}

/**
 * Project a sim state down to the canonical network/HUD view.
 *
 * The sim's private bookkeeping is not broadcast: a latch and a timer are how *this*
 * simulation reaches its answer, not part of the answer.
 */
export function toDynamicState(state: VehicleSimState): VehicleDynamicState {
  return {
    positionM: state.positionM,
    altitudeM: state.altitudeM,
    lateralM: state.lateralM,
    velocityMs: state.velocityMs,
    facing: state.facing,
    engineRpm: state.engineRpm,
    wheelAngularVelocity: state.wheelAngularVelocity,
    gear: state.gear,
    clutchEngagement: state.clutchEngagement,
    drivelineState: state.drivelineState,
    effectiveThrottle: state.effectiveThrottle,
    slipRatio: state.slipRatio,
    tractionForceN: state.tractionForceN,
    gripCoefficient: state.gripCoefficient,
    surface: state.surface,
    motionState: state.motionState,
    engineRunning: state.engineRunning,
    electricalOn: state.electricalOn,
    carstasyRewardSeconds: state.carstasyRewardSeconds,
    carstasyCount: state.carstasyCount,
    energyMj: state.energyMj,
    boostBar: state.boostBar,
    engineTemperatureC: state.engineTemperatureC,
    brakeTemperatureC: state.brakeTemperatureC,
    tyreTemperatureC: state.tyreTemperatureC,
    nitrousCharge: state.nitrousCharge,
    nitrousActive: state.nitrousActive,
  };
}

/**
 * Hash the complete state, including private bookkeeping.
 *
 * The determinism gate (P1-T7) compares these. Every field is included: a latch or a
 * timer that has diverged has *already* broken the simulation, even though the visible
 * state still matches, and catching it on the tick it happens is the whole point.
 * Floats are hashed by their raw bits, so a one-ulp drift fails.
 */
export function hashVehicleSimState(state: VehicleSimState): string {
  const hasher = createStateHasher();

  hasher.float(state.positionM);
  hasher.float(state.altitudeM);
  hasher.float(state.lateralM);
  hasher.float(state.targetLateralM);
  hasher.float(state.lateralVelocityMs);
  hasher.float(state.lateralKnockbackMs);
  hasher.float(state.velocityMs);
  hasher.int(state.facing);

  hasher.float(state.engineRpm);
  hasher.float(state.wheelAngularVelocity);
  hasher.int(state.gear);
  hasher.float(state.clutchEngagement);
  hasher.text(state.drivelineState);
  hasher.float(state.effectiveThrottle);

  hasher.float(state.slipRatio);
  hasher.float(state.tractionForceN);
  hasher.float(state.gripCoefficient);
  hasher.text(state.surface);

  hasher.text(state.motionState);
  hasher.bool(state.engineRunning);
  hasher.bool(state.electricalOn);
  hasher.float(state.carstasyRewardSeconds);
  hasher.int(state.carstasyCount);

  /*
   * Continuous quantities, so `float` and not `int` — `hasher.int` truncates with
   * `| 0`, and a litre of fuel or a tenth of a degree drifting apart between client and
   * server would be invisible to a hash that threw the fraction away.
   */
  hasher.float(state.energyMj);
  hasher.float(state.boostBar);
  hasher.float(state.engineTemperatureC);
  hasher.float(state.brakeTemperatureC);
  hasher.float(state.tyreTemperatureC);
  hasher.float(state.nitrousCharge);
  hasher.bool(state.nitrousActive);

  hasher.bool(state.revLimiterLatched);
  hasher.bool(state.ignitionHeld);
  hasher.bool(state.ignitionCranking);
  hasher.float(state.ignitionCrankSeconds);
  hasher.float(state.engineMisfireRemainingSeconds);
  hasher.float(state.previousAccelerationMs2);
  hasher.float(state.clutchOpenSeconds);
  hasher.float(state.shiftClutchOpenSeconds);
  hasher.int(state.shiftFromGear);
  hasher.float(state.secondsSinceShift);
  hasher.float(state.rpmAtShift);
  hasher.bool(state.shiftUsedClutch);
  hasher.bool(state.shiftLiftedThrottle);
  hasher.bool(state.gearHitRevLimiter);
  hasher.bool(state.shiftHitRevLimiter);
  hasher.float(state.revLimiterSecondsInGear);
  hasher.float(state.engineRpmRatePerSecond);
  hasher.float(state.rpmRateAtShift);
  hasher.float(state.shiftPreBiteEngineRpm);
  hasher.bool(state.shiftBlippedThrottle);
  hasher.float(state.carstasyRewardTorqueNm);
  hasher.float(state.shiftTorqueDeficitNms);
  hasher.float(state.shiftActuationRemainingSeconds);

  hasher.int(state.direction.facing);
  hasher.float(state.direction.turnaroundArcRemainingSeconds);
  hasher.float(state.direction.turnaroundSlipRemainingSeconds);
  hasher.int(state.direction.turnaroundLateralDirection);
  hasher.float(state.direction.turnaroundEntrySpeedMs);
  hasher.float(state.direction.turnaroundRecoverySeconds);
  hasher.float(state.direction.turnaroundUnwindSeconds);
  hasher.bool(state.direction.steerHeldThroughFlip);
  hasher.float(state.direction.counterSteerSeconds);
  hasher.float(state.direction.spinTurns);
  hasher.float(state.direction.spinPhaseTurns);
  hasher.bool(state.direction.turnaroundLatched);

  hasher.int(state.tick);

  return hasher.hex();
}
