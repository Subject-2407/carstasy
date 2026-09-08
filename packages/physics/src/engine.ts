/**
 * The engine model (P1-T1).
 *
 * Produces crankshaft torque from RPM and throttle, plus the three things that make
 * an engine feel alive rather than like a motor: engine braking on a closed
 * throttle, an idle governor that holds idle without the driver's help, and a rev
 * limiter that cuts fuel at the redline.
 *
 * The torque curve is the **only** source of engine character. There are no ad-hoc
 * multipliers here: if the car should pull harder at 3000 rpm, that is an edit to the
 * curve in `@carstasy/game-data`, not a coefficient in this file. Keeping that
 * discipline is what makes "add a vehicle" a data change (CLAUDE.md §7).
 */

import type { EngineSpec } from '@carstasy/shared-types';
import { clamp01, moveTowards, normalizeZero, samplePiecewiseLinear } from '@carstasy/utilities';

/** rad/s to rpm. Held as a constant so the conversion is one multiply in the loop. */
const RPM_PER_RAD_PER_SECOND = 30 / Math.PI;

/**
 * How far below the redline RPM must fall before the limiter releases.
 *
 * Without hysteresis the limiter would chatter on and off every tick at exactly the
 * redline, producing a buzz rather than the distinct stutter a limiter should have.
 */
const REV_LIMITER_RELEASE_BAND_RPM = 250;

/**
 * RPM below idle at which the governor saturates.
 *
 * Also sets its proportional gain, as `idleGovernorTorqueNm / span`.
 */
const IDLE_GOVERNOR_SPAN_RPM = 250;

/** Wide-open-throttle torque at a given RPM, N*m. */
export function sampleWideOpenTorque(engine: EngineSpec, rpm: number): number {
  return samplePiecewiseLinear(
    engine.torqueCurve,
    rpm,
    (point) => point.rpm,
    (point) => point.torqueNm,
  );
}

/** Crankshaft power at a given RPM, watts. */
export function computePowerW(engine: EngineSpec, rpm: number, throttle = 1): number {
  return (sampleWideOpenTorque(engine, rpm) * throttle * rpm * Math.PI) / 30;
}

export interface EngineTorqueInput {
  rpm: number;
  /** Throttle actually reaching the engine, after response lag. `0..1`. */
  throttle: number;
  engineRunning: boolean;
  /** Whether the limiter was already cutting fuel last tick, for hysteresis. */
  revLimiterLatched: boolean;
  /**
   * Multiplier on combustion torque, from everything outside the curve itself.
   *
   * Boost, heat derate, thin air on a hot day, a nearly-empty tank. All of them are the
   * same kind of statement — "this engine cannot make all of what it could today" — so
   * they arrive as one number rather than as four separate branches in here. The curve
   * remains the only source of engine *character* (see this module's header); this only
   * says how much of that character is available.
   *
   * Defaults to `1`, so every existing caller and fixture is unaffected.
   */
  torqueScale?: number;
  /**
   * Torque added on top, N*m. Nitrous, and nothing else so far.
   *
   * Added rather than multiplied because a shot of nitrous is a fixed quantity of
   * oxidiser and does not care how hard the engine was already working — which is also
   * why it is worth proportionally far more to a slow car than to a fast one.
   *
   * Cut by the rev limiter along with everything else: no amount of chemistry gets past
   * a fuel cut.
   */
  addedTorqueNm?: number;
}

export interface EngineTorqueTerms {
  /** Curve value at this RPM, before throttle. Useful for the debug HUD. */
  wideOpenTorqueNm: number;
  /** Combustion torque after throttle and fuel cut. */
  driveTorqueNm: number;
  /** Negative: pumping and friction losses on a closed throttle. */
  engineBrakingNm: number;
  /** Positive: the idle control system holding the engine alive. */
  idleGovernorNm: number;
  /** Sum of the above. */
  netTorqueNm: number;
  /** Latch state to carry into the next tick. */
  revLimiterLatched: boolean;
}

/**
 * Total crankshaft torque this tick, before the clutch takes its share.
 *
 * Engine braking scales with the *closed* fraction of the throttle rather than
 * applying always, so trailing throttle blends smoothly between drive and overrun
 * instead of stepping at zero.
 */
export function computeEngineTorque(
  engine: EngineSpec,
  input: EngineTorqueInput,
): EngineTorqueTerms {
  const { rpm, engineRunning } = input;
  const throttle = clamp01(input.throttle);
  const wideOpenTorqueNm = sampleWideOpenTorque(engine, rpm);

  if (!engineRunning) {
    // A dead engine is still a mass being dragged around by the driveline: it
    // resists, which is why a stalled car in gear brakes rather than coasting.
    return {
      wideOpenTorqueNm,
      driveTorqueNm: 0,
      engineBrakingNm: -engine.engineBrakingNmPer1000Rpm * (rpm / 1000),
      idleGovernorNm: 0,
      netTorqueNm: -engine.engineBrakingNmPer1000Rpm * (rpm / 1000),
      revLimiterLatched: false,
    };
  }

  const revLimiterLatched = input.revLimiterLatched
    ? rpm > engine.redlineRpm - REV_LIMITER_RELEASE_BAND_RPM
    : rpm >= engine.redlineRpm;

  const torqueScale = input.torqueScale ?? 1;
  const addedTorqueNm = input.addedTorqueNm ?? 0;
  const driveTorqueNm = revLimiterLatched
    ? 0
    : wideOpenTorqueNm * throttle * torqueScale + addedTorqueNm;

  const engineBrakingNm = normalizeZero(
    -engine.engineBrakingNmPer1000Rpm * (rpm / 1000) * (1 - throttle),
  );

  /*
   * The idle governor is a proportional controller with feed-forward, not a fixed ramp.
   *
   * The feed-forward term cancels exactly as much engine braking as the engine is
   * making right now, so the proportional term is the only thing left at equilibrium
   * and idle settles on `idleRpm` *by construction*. A plain ramp instead balances
   * against the braking torque, so its resting speed depends on the braking constant —
   * raising `engineBrakingNmPer1000Rpm` from 9 to 22 dropped the idle from 752 to 704
   * rpm and would silently shift again with every future tuning change.
   *
   * Authority is still capped, and that cap is what keeps the car stallable: the
   * governor holds idle in neutral, but a clutch dumped in gear demands far more torque
   * than it has.
   */
  const proportionalGain = engine.idleGovernorTorqueNm / IDLE_GOVERNOR_SPAN_RPM;
  const governorDemandNm =
    Math.abs(engineBrakingNm) + proportionalGain * (engine.idleRpm - rpm);
  const idleGovernorNm =
    clamp01(governorDemandNm / engine.idleGovernorTorqueNm) *
    engine.idleGovernorTorqueNm *
    (1 - throttle);

  return {
    wideOpenTorqueNm,
    driveTorqueNm,
    engineBrakingNm,
    idleGovernorNm,
    netTorqueNm: driveTorqueNm + engineBrakingNm + idleGovernorNm,
    revLimiterLatched,
  };
}

/**
 * Move the throttle plate toward the pedal.
 *
 * Rate-limited rather than exponentially smoothed: `moveTowards` uses only exact
 * arithmetic and reaches its target in a predictable number of fixed steps, whereas
 * `Math.exp` is not guaranteed bit-identical across JavaScript engines and would put
 * client prediction and server authority on diverging paths.
 */
export function advanceThrottle(
  current: number,
  pedal: number,
  engine: EngineSpec,
  deltaSeconds: number,
): number {
  if (engine.throttleResponseSeconds <= 0) return clamp01(pedal);
  return moveTowards(current, clamp01(pedal), deltaSeconds / engine.throttleResponseSeconds);
}

/**
 * Integrate crankshaft speed, in RPM.
 *
 * RPM rather than rad/s is integrated directly because RPM is the value the state,
 * the network and the HUD all carry; converting back and forth every tick would add
 * rounding for no benefit.
 *
 * `inertiaKgM2` is the *effective* inertia: the crank alone when the clutch is open,
 * or the whole driveline referred to the crank when it is locked.
 */
export function integrateEngineRpm(
  rpm: number,
  netTorqueNm: number,
  inertiaKgM2: number,
  deltaSeconds: number,
  engine: EngineSpec,
): number {
  if (inertiaKgM2 <= 0) return rpm;
  const next = rpm + (netTorqueNm / inertiaKgM2) * RPM_PER_RAD_PER_SECOND * deltaSeconds;
  // The hard ceiling is a backstop above the redline; the limiter should get there
  // first. Clamping at zero keeps a dying engine from integrating to negative RPM.
  return next < 0 ? 0 : next > engine.maxRpm ? engine.maxRpm : next;
}

/** Whether a running engine has been dragged below the speed it can sustain. */
export function hasStalled(engine: EngineSpec, rpm: number, engineRunning: boolean): boolean {
  return engineRunning && rpm < engine.stallRpm;
}

/**
 * Whether the starter may be used.
 *
 * Requires the driveline disconnected, so restarting cannot launch the car forward.
 */
export function canStartEngine(
  engineRunning: boolean,
  gear: number,
  clutchEngagement: number,
): boolean {
  return !engineRunning && (gear === 0 || clutchEngagement < 0.15);
}

/**
 * RPM the starter cranks to. The governor pulls it the rest of the way to idle.
 *
 * Must clear `stallRpm`, or starting the engine would immediately re-stall it. A
 * fraction of idle alone is not enough: on an engine whose stall speed is a large
 * fraction of idle, half of idle lands below it.
 */
export function starterRpm(engine: EngineSpec): number {
  return Math.max(engine.stallRpm * 1.25, engine.idleRpm * 0.55);
}

// ---------------------------------------------------------------------------
// Derived characteristics, for tuning and for the garage screen
// ---------------------------------------------------------------------------

export interface PowerBand {
  peakTorqueRpm: number;
  peakTorqueNm: number;
  peakPowerRpm: number;
  peakPowerW: number;
  /** Lowest RPM still making the given fraction of peak torque. */
  bandStartRpm: number;
  /** Highest RPM still making the given fraction of peak torque. */
  bandEndRpm: number;
}

/**
 * Locate the power band by sweeping the curve.
 *
 * Swept rather than solved because the curve is authored data of arbitrary shape.
 * The 50 rpm step is far finer than the band boundaries need to be.
 */
export function analysePowerBand(engine: EngineSpec, bandFraction = 0.9): PowerBand {
  let peakTorqueNm = 0;
  let peakTorqueRpm = engine.idleRpm;
  let peakPowerW = 0;
  let peakPowerRpm = engine.idleRpm;

  for (let rpm = engine.idleRpm; rpm <= engine.redlineRpm; rpm += 50) {
    const torque = sampleWideOpenTorque(engine, rpm);
    if (torque > peakTorqueNm) {
      peakTorqueNm = torque;
      peakTorqueRpm = rpm;
    }
    const power = (torque * rpm * Math.PI) / 30;
    if (power > peakPowerW) {
      peakPowerW = power;
      peakPowerRpm = rpm;
    }
  }

  const threshold = peakTorqueNm * bandFraction;
  let bandStartRpm = peakTorqueRpm;
  let bandEndRpm = peakTorqueRpm;
  for (let rpm = engine.idleRpm; rpm <= engine.redlineRpm; rpm += 50) {
    if (sampleWideOpenTorque(engine, rpm) >= threshold) {
      if (rpm < bandStartRpm) bandStartRpm = rpm;
      if (rpm > bandEndRpm) bandEndRpm = rpm;
    }
  }

  return { peakTorqueRpm, peakTorqueNm, peakPowerRpm, peakPowerW, bandStartRpm, bandEndRpm };
}
