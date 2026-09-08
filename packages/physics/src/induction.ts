/**
 * Boost, and waiting for it (Vehicle Feature Design §26).
 *
 * A turbocharger that simply multiplied the torque curve would be a strictly better
 * engine, which §7A forbids outright. What makes forced induction a *decision* is that
 * the boost is not there when you ask for it: below the compressor's threshold there is
 * none, and above it there is a wait whose length is the difference between a small
 * turbo and a large one.
 *
 * So boost is carried as **state**, spooling toward a target and bleeding away when the
 * throttle shuts. That one fact is what makes a laggy build genuinely worse out of a
 * slow corner and genuinely better down a straight — and what makes a supercharger,
 * which reaches its target almost instantly and costs belt drag instead, a real
 * alternative rather than a weaker turbo.
 *
 * A naturally aspirated engine has `peakBoostBar: 0` and every function here collapses
 * to "leave it alone", so nothing branches on whether a car is turbocharged.
 */

import type { InductionSpec } from '@carstasy/shared-types';
import { clamp01, moveTowards } from '@carstasy/utilities';

/**
 * Boost the compressor is currently being asked for, bar.
 *
 * Two gates, and they are different things. `spoolThresholdRpm` is whether there is
 * enough exhaust energy to drive the compressor at all, and it ramps in over the half
 * of the rev range above itself rather than switching on — a turbo that went from
 * nothing to everything at one specific rpm would feel like a light switch, and every
 * real one comes in over a band. Throttle is the driver's demand: lifting off tells
 * the wastegate to dump, which is what makes a lift-and-coast actually cost boost.
 */
export function targetBoostBar(spec: InductionSpec, rpm: number, throttle: number): number {
  if (spec.peakBoostBar <= 0) return 0;
  const band = Math.max(1, spec.spoolThresholdRpm * 0.5);
  const authority = clamp01((rpm - spec.spoolThresholdRpm) / band);
  return spec.peakBoostBar * authority * clamp01(throttle);
}

/**
 * Move boost one tick toward its target.
 *
 * Rate-limited rather than exponentially smoothed, for the same reason the throttle
 * plate is: `moveTowards` is exact arithmetic and reaches its target in a predictable
 * number of fixed steps, where `Math.exp` is not guaranteed bit-identical across
 * JavaScript engines and would put a client and a server on different boost pressures.
 *
 * Spool and bleed are separate rates because they are separate physical processes —
 * a large turbo takes over a second to wind up and dumps in a fraction of one.
 */
export function advanceBoost(
  currentBar: number,
  targetBar: number,
  spec: InductionSpec,
  deltaSeconds: number,
): number {
  if (spec.peakBoostBar <= 0) return 0;
  const rising = targetBar > currentBar;
  const seconds = rising ? spec.spoolSeconds : spec.bleedSeconds;
  if (seconds <= 0) return targetBar;
  return moveTowards(currentBar, targetBar, (spec.peakBoostBar / seconds) * deltaSeconds);
}

/**
 * Torque multiplier from the boost currently in the manifold.
 *
 * Linear in pressure between "none" and the part's own peak. The part decides how much
 * its full boost is worth; this decides how much of that the driver has right now.
 */
export function boostTorqueScale(spec: InductionSpec, boostBar: number): number {
  if (spec.peakBoostBar <= 0) return 1;
  const fraction = clamp01(boostBar / spec.peakBoostBar);
  return 1 + (spec.peakTorqueScale - 1) * fraction;
}

/** Heat the compressor is adding right now, watts. Scales with boost, not with time. */
export function boostHeatW(spec: InductionSpec, boostBar: number): number {
  if (spec.peakBoostBar <= 0) return 0;
  return spec.peakHeatKw * 1000 * clamp01(boostBar / spec.peakBoostBar);
}

/**
 * Whether a wastegate flutter or blow-off should fire this tick.
 *
 * An event rather than a state, and reported through telemetry rather than stored:
 * it is a one-shot sound and a puff of VFX, and nothing about the next tick depends on
 * whether it happened. The condition is the real one — meaningful boost in the
 * manifold and a throttle that has just shut on it.
 */
export function shouldBlowOff(
  spec: InductionSpec,
  boostBar: number,
  throttle: number,
  previousThrottle: number,
): boolean {
  return (
    spec.blowOff &&
    boostBar > spec.peakBoostBar * 0.35 &&
    throttle < 0.15 &&
    previousThrottle >= 0.35
  );
}
