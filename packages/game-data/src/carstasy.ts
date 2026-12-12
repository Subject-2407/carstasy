/**
 * Global "Carstasy!" state balance defaults and derivation helpers.
 *
 * Everyday shift grades (`Bad` / `Normal` / `Good` / `Perfect`) are observational
 * feedback around the powerband. The **Carstasy state** is the hidden peak-execution
 * tier above a Perfect Shift, requiring strict RPM, clutch, throttle, traction, and
 * thermal discipline.
 *
 * Gameplay rules live here once so tuning global Carstasy difficulty applies to every
 * vehicle automatically, while specification-dependent bounds (`optimalRpmFraction`,
 * `maxSlipRatio`) derive from each vehicle's own torque curve, gear ratios, and tyres.
 */

import type {
  CarstasySpec,
  EngineSpec,
  TransmissionSpec,
  TyreSpec,
} from '@carstasy/shared-types';
import { clamp, samplePiecewiseLinear } from '@carstasy/utilities';

/**
 * Global gameplay margin past a tyre's `peakSlipRatio` before wheelspin disqualifies
 * the Carstasy state. Combined with each build's own `tyres.peakSlipRatio` so economy,
 * sport, race, and loose-surface rubber each get a physically honest threshold.
 */
export const CARSTASY_PEAK_SLIP_MARGIN = 1.15;

/**
 * Canonical game-wide Carstasy state defaults (excluding `optimalRpmFraction` and
 * `maxSlipRatio`, which derive from each vehicle's own torque curve, ratios, and tyres).
 */
export const DEFAULT_CARSTASY_SPEC: Readonly<Omit<CarstasySpec, 'optimalRpmFraction'>> =
  Object.freeze({
    /** Tight +/-2.5% unmarked Carstasy bullseye inside the green 2x everyday powerband. */
    rpmToleranceFraction: 0.025,
    /** Maximum seconds the clutch may stay open before the shift misses Carstasy. */
    maxClutchOpenSeconds: 0.25,
    /** Minimum throttle commitment on engagement so coasting cannot farm recovery. */
    minThrottleOnEngage: 0.6,
    /** Fallback slip cap when no `TyreSpec` is supplied (0.12 economy peak * 1.15). */
    maxSlipRatio: Number((0.12 * CARSTASY_PEAK_SLIP_MARGIN).toFixed(4)),
    /** Baseline fraction of shift torque-delivery loss recovered during Carstasy state. */
    torqueRecoveryFraction: 0.7,
    /** Duration over which the Carstasy torque-recovery state lasts, seconds. */
    rewardDurationSeconds: 0.8,
  });

/** Derive the Carstasy wheelspin ceiling from a build's fitted tyre spec. */
export function deriveMaxCarstasySlipRatio(tyres: Pick<TyreSpec, 'peakSlipRatio'>): number {
  return Number((tyres.peakSlipRatio * CARSTASY_PEAK_SLIP_MARGIN).toFixed(4));
}

/**
 * Derive the mean wheel-torque crossover RPM across adjacent forward gears as a fraction
 * of redline, clamped inside `(0.55, 0.998 - tolerance)` so the shift window never sits
 * past the rev limiter.
 */
export function deriveOptimalShiftFraction(
  engine: EngineSpec,
  transmission: TransmissionSpec,
  rpmToleranceFraction: number = DEFAULT_CARSTASY_SPEC.rpmToleranceFraction,
): number {
  const ratios = transmission.forwardRatios;
  if (ratios.length < 2 || engine.redlineRpm <= 0) return 0.95;

  const sampleTorque = (rpm: number): number =>
    samplePiecewiseLinear(
      engine.torqueCurve,
      rpm,
      (point) => point.rpm,
      (point) => point.torqueNm,
    );

  let sum = 0;
  let count = 0;
  const startRpm = Math.max(engine.idleRpm + 500, engine.redlineRpm * 0.4);
  for (let i = 0; i < ratios.length - 1; i++) {
    const a = ratios[i] as number;
    const b = ratios[i + 1] as number;
    if (a <= 0 || b <= 0) continue;
    let crossing = engine.redlineRpm;
    for (let rpm = startRpm; rpm <= engine.redlineRpm; rpm += 25) {
      const inCurrent = sampleTorque(rpm) * a;
      const inNext = sampleTorque(rpm * (b / a)) * b;
      if (inNext >= inCurrent) {
        crossing = rpm;
        break;
      }
    }
    sum += crossing;
    count++;
  }

  if (count === 0) return 0.95;
  const meanFraction = sum / count / engine.redlineRpm;
  const upperBound = Math.max(0.75, 0.998 - rpmToleranceFraction);
  return clamp(meanFraction, 0.55, upperBound);
}

/**
 * Build a vehicle's `CarstasySpec` from the global gameplay defaults and its own
 * engine, gearbox, and tyre specifications, with optional per-vehicle overrides.
 */
export function createCarstasySpec(
  engine: EngineSpec,
  transmission: TransmissionSpec,
  tyres?: Pick<TyreSpec, 'peakSlipRatio'>,
  overrides: Partial<CarstasySpec> = {},
): CarstasySpec {
  const rpmToleranceFraction =
    overrides.rpmToleranceFraction ?? DEFAULT_CARSTASY_SPEC.rpmToleranceFraction;
  const optimalRpmFraction =
    overrides.optimalRpmFraction ??
    deriveOptimalShiftFraction(engine, transmission, rpmToleranceFraction);
  const maxSlipRatio =
    overrides.maxSlipRatio ??
    (tyres !== undefined
      ? deriveMaxCarstasySlipRatio(tyres)
      : DEFAULT_CARSTASY_SPEC.maxSlipRatio);

  return Object.freeze({
    ...DEFAULT_CARSTASY_SPEC,
    ...overrides,
    rpmToleranceFraction,
    optimalRpmFraction,
    maxSlipRatio,
  });
}
