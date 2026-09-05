import { describe, expect, it } from 'vitest';
import type { Intersection, TrafficSignal } from '@carstasy/region-schema';
import { stopLineM } from '@carstasy/region-schema';
import { signalViolations } from '../src/world/signal-watch.js';

/** Green for the first 30 s of every minute, amber to 34, red to 60. */
const SIGNAL: TrafficSignal = {
  id: 'signal_a',
  assetId: 'env_test_traffic_signal_01',
  phases: [
    { aspect: 'green', seconds: 30 },
    { aspect: 'amber', seconds: 4 },
    { aspect: 'red', seconds: 26 },
  ],
  offsetSeconds: 0,
};

const SIGNALLED: Intersection = {
  id: 'junction_a',
  roadId: 'road_main',
  xM: 100,
  widthM: 7,
  arms: ['far'],
  nodeId: 'node_a',
  signal: SIGNAL,
  crossingPathIds: [],
};

const { signal: _unused, ...withoutSignal } = SIGNALLED;
const UNSIGNALLED: Intersection = { ...withoutSignal, id: 'junction_b', xM: 300 };

const GREEN = 10;
const AMBER = 32;
const RED = 45;

/** Where a car heading `facing` has to stop at the signalled junction. */
const lineFor = (facing: 1 | -1): number => stopLineM(SIGNALLED, facing);

describe('signalViolations', () => {
  it('reports a car that crosses the line on red', () => {
    const line = lineFor(1);
    const found = signalViolations([SIGNALLED], {
      fromM: line - 1,
      toM: line + 1,
      facing: 1,
      speedKph: 50,
      seconds: RED,
    });
    expect(found.length).toBe(1);
    expect(found[0]?.intersectionId).toBe('junction_a');
    expect(found[0]?.aspect).toBe('red');
    expect(found[0]?.atM).toBe(line);
    expect(found[0]?.speedKph).toBe(50);
  });

  it('reports amber too, and says which it was', () => {
    /*
     * Amber means "stop unless stopping is unsafe", so crossing it is a judgement
     * rather than an offence. Reporting the aspect rather than filtering on it leaves
     * that decision to whatever eventually consumes this.
     */
    const line = lineFor(1);
    const found = signalViolations([SIGNALLED], {
      fromM: line - 1,
      toM: line + 1,
      facing: 1,
      speedKph: 60,
      seconds: AMBER,
    });
    expect(found[0]?.aspect).toBe('amber');
  });

  it('says nothing about a car crossing on green', () => {
    const line = lineFor(1);
    expect(
      signalViolations([SIGNALLED], {
        fromM: line - 1,
        toM: line + 1,
        facing: 1,
        speedKph: 50,
        seconds: GREEN,
      }),
    ).toEqual([]);
  });

  it('reports once, at the moment of crossing, not every frame in the junction', () => {
    /*
     * The bug the crossing formulation exists to avoid. "Is the car past the line while
     * the light is red" fires sixty times a second for as long as the car is in the
     * box — and it also fires for a car that entered legally on green and is still
     * clearing the junction when the light changes, which is not an offence anywhere.
     */
    const line = lineFor(1);
    const crossing = signalViolations([SIGNALLED], {
      fromM: line - 0.5,
      toM: line + 0.5,
      facing: 1,
      speedKph: 40,
      seconds: RED,
    });
    const alreadyThrough = signalViolations([SIGNALLED], {
      fromM: line + 0.5,
      toM: line + 1.5,
      facing: 1,
      speedKph: 40,
      seconds: RED,
    });
    expect(crossing.length).toBe(1);
    expect(alreadyThrough).toEqual([]);
  });

  it('never fires for a car idling exactly on the line', () => {
    // Half-open bounds. A car stopped with its nose on the paint is obeying the signal,
    // and reporting it every frame would be the most annoying possible failure.
    const line = lineFor(1);
    expect(
      signalViolations([SIGNALLED], {
        fromM: line,
        toM: line,
        facing: 1,
        speedKph: 0,
        seconds: RED,
      }),
    ).toEqual([]);
  });

  it('uses the stop line for the direction actually being driven', () => {
    /*
     * Never assumes a direction (invariant 4). A car heading -x meets the junction's
     * far edge first, so its line is at a larger x than the +x line — and crossing the
     * +x line while travelling -x is leaving the junction, not entering it.
     */
    const west = lineFor(-1);
    const found = signalViolations([SIGNALLED], {
      fromM: west + 1,
      toM: west - 1,
      facing: -1,
      speedKph: 55,
      seconds: RED,
    });
    expect(found.length).toBe(1);
    expect(found[0]?.facing).toBe(-1);
    expect(found[0]?.atM).toBe(west);
  });

  it('ignores an unsignalled junction, which has geometry but no rule to break', () => {
    expect(
      signalViolations([UNSIGNALLED], {
        fromM: 290,
        toM: 310,
        facing: 1,
        speedKph: 90,
        seconds: RED,
      }),
    ).toEqual([]);
  });

  it('catches every junction a long step jumped over', () => {
    // A frame drop, or a teleport the caller failed to guard: the answer is still every
    // line that was crossed, not the first one.
    const far: Intersection = { ...SIGNALLED, id: 'junction_c', xM: 200 };
    const found = signalViolations([SIGNALLED, far], {
      fromM: 0,
      toM: 400,
      facing: 1,
      speedKph: 120,
      seconds: RED,
    });
    expect(found.map((violation) => violation.intersectionId)).toEqual([
      'junction_a',
      'junction_c',
    ]);
  });

  it('says nothing when the car has not moved', () => {
    expect(
      signalViolations([SIGNALLED], { fromM: 50, toM: 50, facing: 1, speedKph: 0, seconds: RED }),
    ).toEqual([]);
  });
});
