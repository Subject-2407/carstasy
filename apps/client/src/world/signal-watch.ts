/**
 * Noticing when a vehicle crosses a stop line on red.
 *
 * A hook, not a rule. Nothing consumes what this reports — there is no wanted level, no
 * fine and no police in the game yet — and the point of building it now is that the
 * *detection* belongs with the signal work while the geometry is fresh, whereas the
 * consequence belongs with whatever system eventually wants one. A later feature reads
 * the event; it does not have to re-derive where a stop line is or which junction a car
 * was passing.
 *
 * Pure, and deliberately so. It takes two positions and a clock and returns what
 * happened between them, which means it is testable without Phaser, without a scene and
 * without a car — and it means the server can run exactly the same check against the
 * same authored junctions when P3 makes it the authority (invariant 1: a violation is a
 * result, and results are the server's).
 *
 * ## Why it is a *crossing* test and not a position test
 *
 * "Is the car past the stop line while the light is red" is the obvious formulation and
 * it is wrong twice over: it fires every frame for as long as the car is in the
 * junction, and it fires for a car that entered legally on green and is still clearing
 * the box when the light changes — which is not an offence anywhere. Asking instead
 * whether the line was crossed *between the previous position and this one* answers
 * once, at the moment it happened, and only for a car that was still behind the line
 * when the light was already red.
 */

import { signalAt, stopLineM } from '@carstasy/region-schema';
import type { Intersection } from '@carstasy/region-schema';
import type { Facing, SignalAspect } from '@carstasy/shared-types';

/** What a vehicle did at a junction it should have stopped at. */
export interface SignalViolation {
  intersectionId: string;
  signalId: string;
  /** The aspect that was showing as the line was crossed. */
  aspect: SignalAspect;
  /** Where the stop line is, area-local metres. */
  atM: number;
  facing: Facing;
  /** How fast the vehicle was going, km/h, for whatever later grades severity. */
  speedKph: number;
}

/** One vehicle's movement over a single frame. */
export interface SignalWatchStep {
  fromM: number;
  toM: number;
  facing: Facing;
  speedKph: number;
  /** The clock the signals run on — the same one the renderer passes to `signalAt`. */
  seconds: number;
}

/**
 * Every stop line the step crossed against a red or amber aspect.
 *
 * Amber counts. It means "stop unless stopping is unsafe", so crossing it is a
 * judgement rather than an offence — the aspect is reported and the caller decides.
 * Reporting only red would throw away the information needed to make that distinction
 * later.
 *
 * Junctions with no signal are skipped: an unsignalled cross street has a stop line
 * painted for the geometry, not a rule to break.
 */
export function signalViolations(
  intersections: readonly Intersection[],
  step: SignalWatchStep,
): readonly SignalViolation[] {
  if (step.fromM === step.toM) return [];
  const low = Math.min(step.fromM, step.toM);
  const high = Math.max(step.fromM, step.toM);
  const violations: SignalViolation[] = [];

  for (const intersection of intersections) {
    const signal = intersection.signal;
    if (signal === undefined) continue;

    const atM = stopLineM(intersection, step.facing);
    /*
     * Half-open, so a car sitting exactly on the line is not reported every frame it
     * idles there, and a car that moves through it is reported exactly once. Which end
     * is open depends on which way it is travelling.
     */
    const crossed = step.toM > step.fromM ? atM > low && atM <= high : atM >= low && atM < high;
    if (!crossed) continue;

    const aspect = signalAt(signal, step.seconds).aspect;
    if (aspect === 'green') continue;

    violations.push({
      intersectionId: intersection.id,
      signalId: signal.id,
      aspect,
      atM,
      facing: step.facing,
      speedKph: step.speedKph,
    });
  }

  return violations;
}
