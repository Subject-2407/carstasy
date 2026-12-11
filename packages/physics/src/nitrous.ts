/**
 * Nitrous.
 *
 * The only part in the game whose advantage runs out, and that is the whole reason it
 * is interesting. Every other upgrade is a purchase; this one is a decision made at
 * roughly 200 km/h about whether the next four seconds are the right four seconds.
 *
 * Modelled as **added crank torque** rather than as a multiplier, because a shot of
 * nitrous is a fixed quantity of oxidiser and does not care how hard the engine was
 * already working. That also means it is worth proportionally far more to a slow car
 * than to a fast one, which is the correct shape: it is the cheap way to make a modest
 * car briefly frightening.
 *
 * It is armed rather than free: below `minRpm` there is not enough engine speed to take
 * it, and with the bottle empty there is nothing to take. Both refusals are silent in
 * the sim and loud in the UI, which is the right division — the sim reports what
 * happened, the client explains it.
 */

import type { NitrousSpec } from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';

export interface NitrousInput {
  /** Whether the driver is asking for it this tick. */
  requested: boolean;
  charge: number;
  engineRpm: number;
  engineRunning: boolean;
  /** Effective throttle opening, `0..1`. Defaults to `1` for direct unit callers. */
  throttle?: number;
}

export interface NitrousTerms {
  active: boolean;
  /** Charge remaining after this tick, `0..1`. */
  charge: number;
  /** Extra crank torque this tick, N*m. */
  torqueNm: number;
  /** Extra heat into the engine, watts. */
  heatW: number;
  /** Extra energy drawn from the tank, MJ/s — the engine is drinking harder too. */
  extraDrawMjPerSecond: number;
  /** Set on the tick delivery starts, for the one-shot hiss. */
  triggered: boolean;
}

/** A vehicle with no bottle fitted. Every term zero, no branching at the call site. */
export const NO_NITROUS: Readonly<NitrousTerms> = Object.freeze({
  active: false,
  charge: 0,
  torqueNm: 0,
  heatW: 0,
  extraDrawMjPerSecond: 0,
  triggered: false,
});

/**
 * Resolve one tick of the system.
 *
 * `wasActive` is passed in rather than derived so the caller keeps the state and this
 * stays a pure function of its arguments — the same discipline as every other module
 * here, and what makes the whole step replayable.
 */
export function stepNitrous(
  spec: NitrousSpec | null,
  input: NitrousInput,
  wasActive: boolean,
  deltaSeconds: number,
): NitrousTerms {
  if (spec === null || spec.durationSeconds <= 0) return NO_NITROUS;

  const charge = clamp01(input.charge);
  const throttle = input.throttle ?? 1;
  const armed =
    input.requested &&
    input.engineRunning &&
    charge > 0 &&
    input.engineRpm >= spec.minRpm &&
    throttle >= 0.25;

  if (!armed) {
    return {
      active: false,
      charge,
      torqueNm: 0,
      heatW: 0,
      extraDrawMjPerSecond: 0,
      triggered: false,
    };
  }

  const spent = deltaSeconds / spec.durationSeconds;
  return {
    active: true,
    charge: Math.max(0, charge - spent),
    torqueNm: spec.torqueGainNm,
    heatW: spec.heatKw * 1000,
    extraDrawMjPerSecond: spec.extraDrawMjPerSecond,
    triggered: !wasActive,
  };
}
