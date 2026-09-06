import { describe, expect, it } from 'vitest';
import {
  DEFAULT_INTERSECTION_MOUTH_M,
  INTERSECTION_KERB_RETURN_M,
  SIGNAL_ALL_RED_SECONDS,
  SIGNAL_CROSS_AMBER_SECONDS,
  STOP_LINE_SETBACK_M,
} from '@carstasy/game-data';
import type { Intersection, TrafficSignal } from '../src/index.js';
import {
  JUNCTION_TEXTURES,
  SIGNAL_DIGIT_ASSET_IDS,
  approachAspectAt,
  armApproach,
  crossAspectAt,
  hasArm,
  inClearance,
  inMouth,
  intersectionAssetIds,
  intersectionClearance,
  intersectionMouth,
  intersectionsInSpan,
  isFourWay,
  nextIntersection,
  pedestrianMayCross,
  junctionSurfaceAssetId,
  signalAssetIds,
  signalAt,
  signalBloomAssetId,
  signalCountdown,
  roadApproach,
  signalCycleSeconds,
  signalKerbFor,
  signalLensAssetId,
  stopLineM,
} from '../src/index.js';

/** Green 30, amber 4, red 26 — the shape every junction on the boulevard runs. */
const SIGNAL: TrafficSignal = {
  id: 'signal_test',
  assetId: 'env_test_traffic_signal_01',
  phases: [
    { aspect: 'green', seconds: 30 },
    { aspect: 'amber', seconds: 4 },
    { aspect: 'red', seconds: 26 },
  ],
  offsetSeconds: 0,
};

function junctionAt(xM: number, overrides: Partial<Intersection> = {}): Intersection {
  return {
    id: `junction_${xM}`,
    roadId: 'road_test',
    xM,
    widthM: DEFAULT_INTERSECTION_MOUTH_M,
    arms: ['far', 'near'],
    nodeId: `node_${xM}`,
    crossingPathIds: [],
    ...overrides,
  };
}

describe('junction geometry', () => {
  it('centres the mouth on the junction and pads it by the kerb returns', () => {
    const junction = junctionAt(100);
    expect(intersectionMouth(junction)).toEqual({ startM: 96.5, endM: 103.5 });
    expect(intersectionClearance(junction)).toEqual({
      startM: 96.5 - INTERSECTION_KERB_RETURN_M,
      endM: 103.5 + INTERSECTION_KERB_RETURN_M,
    });
  });

  it('puts a stop line on the approach side, whichever way the traffic runs', () => {
    /*
     * Never assumes a direction (invariant 4). A car heading +x meets the mouth's near
     * edge first and stops before it; one heading -x meets the far edge and stops after
     * it, which is a larger x, not a smaller one.
     */
    const junction = junctionAt(100);
    expect(stopLineM(junction, 1)).toBe(96.5 - STOP_LINE_SETBACK_M);
    expect(stopLineM(junction, -1)).toBe(103.5 + STOP_LINE_SETBACK_M);
  });

  it('tells the inside of a mouth from the inside of its clearance', () => {
    const junction = junctionAt(100);
    expect(inMouth(junction, 100)).toBe(true);
    expect(inMouth(junction, 104.5)).toBe(false);
    // …but the kerb return still reaches there, which is why nothing may stand on it.
    expect(inClearance(junction, 104.5)).toBe(true);
    expect(inClearance(junction, 106)).toBe(false);
  });

  it('reads its arms', () => {
    expect(isFourWay(junctionAt(10))).toBe(true);
    expect(isFourWay(junctionAt(10, { arms: ['far'] }))).toBe(false);
    expect(hasArm(junctionAt(10, { arms: ['near'] }), 'far')).toBe(false);
    expect(hasArm(junctionAt(10, { arms: ['near'] }), 'near')).toBe(true);
  });

  it('selects by clearance, so a junction on a seam is drawn by both chunks', () => {
    const junctions = [junctionAt(50), junctionAt(200), junctionAt(400)];
    // A chunk ending at 195.5 m stops short of the 196.5 m mouth but reaches into the
    // kerb return, which starts at 195 — so it has to draw that junction.
    expect(intersectionsInSpan(junctions, 0, 195.5).map((j) => j.xM)).toEqual([50, 200]);
    expect(intersectionsInSpan(junctions, 0, 194.5).map((j) => j.xM)).toEqual([50]);
    expect(intersectionsInSpan(junctions, 250, 350)).toEqual([]);
  });

  it('finds the junction ahead, skipping the one already passed', () => {
    const junctions = [junctionAt(50), junctionAt(200), junctionAt(400)];
    expect(nextIntersection(junctions, 100, 1)?.xM).toBe(200);
    expect(nextIntersection(junctions, 100, -1)?.xM).toBe(50);
    /*
     * Standing inside a junction, its own stop line is behind you: the answer is the
     * *next* one, not the one you are in. A traffic AI that got this wrong would brake
     * for a line it had already crossed.
     */
    expect(nextIntersection(junctions, 200, 1)?.xM).toBe(400);
    expect(nextIntersection(junctions, 500, 1)).toBeNull();
  });
});

describe('signalAt', () => {
  it('walks the phases in order and reports how long is left of each', () => {
    expect(signalCycleSeconds(SIGNAL)).toBe(60);
    expect(signalAt(SIGNAL, 0)).toEqual({
      aspect: 'green',
      secondsRemaining: 30,
      phaseSeconds: 30,
      phaseIndex: 0,
    });
    expect(signalAt(SIGNAL, 29.5).aspect).toBe('green');
    expect(signalAt(SIGNAL, 30).aspect).toBe('amber');
    expect(signalAt(SIGNAL, 34).aspect).toBe('red');
    expect(signalAt(SIGNAL, 59.9).aspect).toBe('red');
  });

  it('wraps, so the same second of any cycle reads the same', () => {
    for (const second of [0, 7, 31, 45]) {
      expect(signalAt(SIGNAL, second)).toEqual(signalAt(SIGNAL, second + 60 * 137));
    }
  });

  it('handles a clock before zero rather than reading off the front of the list', () => {
    /*
     * A negative modulo returns a negative index, and the phase walk then falls through
     * to the fallback and shows red — which is a light that is silently wrong rather
     * than a crash. An offset can legitimately push a reading before zero.
     */
    expect(signalAt(SIGNAL, -1).aspect).toBe('red');
    expect(signalAt(SIGNAL, -1).secondsRemaining).toBeCloseTo(1, 6);
    expect(signalAt(SIGNAL, -61)).toEqual(signalAt(SIGNAL, -1));
  });

  it('shifts by its offset, which is what stops a street changing in unison', () => {
    const offset: TrafficSignal = { ...SIGNAL, offsetSeconds: 30 };
    expect(signalAt(offset, 0).aspect).toBe('amber');
    expect(signalAt(offset, 4).aspect).toBe('red');
  });

  it('shows red rather than dividing by zero on a signal with no phases', () => {
    // Invalid data the validator rejects — but a renderer that reaches one has to draw
    // something, and red is the only safe answer.
    const empty: TrafficSignal = { ...SIGNAL, phases: [] };
    expect(signalAt(empty, 12).aspect).toBe('red');
    expect(signalCycleSeconds(empty)).toBe(0);
  });
});

describe('crossAspectAt', () => {
  it('holds the cross street on red for the whole of the boulevard’s green and amber', () => {
    for (const second of [0, 10, 29, 30, 33]) {
      expect(crossAspectAt(SIGNAL, second), `${second}s`).toBe('red');
    }
  });

  it('keeps every aspect red for the clearance either side of the changeover', () => {
    /*
     * The all-red is the reason this is derived rather than simply inverted. Without it
     * the cross street goes green on the same tick the boulevard goes red, and the
     * first thing P10-T7's traffic does is drive into the side of itself.
     */
    // The boulevard goes red at 34 s.
    expect(crossAspectAt(SIGNAL, 34 + SIGNAL_ALL_RED_SECONDS / 2)).toBe('red');
    expect(crossAspectAt(SIGNAL, 34 + SIGNAL_ALL_RED_SECONDS + 0.1)).toBe('green');
    // …and back to red for the last second before the boulevard's green returns.
    expect(crossAspectAt(SIGNAL, 60 - SIGNAL_ALL_RED_SECONDS / 2)).toBe('red');
  });

  it('ambers the cross street out before the boulevard moves again', () => {
    const atAmber = 60 - SIGNAL_ALL_RED_SECONDS - SIGNAL_CROSS_AMBER_SECONDS / 2;
    expect(crossAspectAt(SIGNAL, atAmber)).toBe('amber');
  });

  it('never releases the cross street when the boulevard’s red is only a pedestrian phase', () => {
    // A red shorter than the clearance and the cross amber together cannot fit a green
    // in, and answering "green for a negative second" would be worse than answering no.
    const brief: TrafficSignal = {
      ...SIGNAL,
      phases: [
        { aspect: 'green', seconds: 30 },
        { aspect: 'amber', seconds: 4 },
        { aspect: 'red', seconds: SIGNAL_ALL_RED_SECONDS + SIGNAL_CROSS_AMBER_SECONDS },
      ],
    };
    for (let second = 34; second < 38; second += 0.5) {
      expect(crossAspectAt(brief, second), `${second}s`).not.toBe('green');
    }
  });

  it('lets people cross exactly when the traffic they are crossing is stopped', () => {
    // One function, not a second opinion about it: a walk signal and a green light at
    // the same junction can only disagree if something derives them separately.
    for (const second of [0, 15, 33, 40, 50, 59]) {
      expect(pedestrianMayCross(SIGNAL, second)).toBe(crossAspectAt(SIGNAL, second) === 'green');
    }
  });
});

describe('signalCountdown', () => {
  it('rounds up, so the display reaches zero as the aspect changes and not before', () => {
    expect(signalCountdown(signalAt(SIGNAL, 0))).toBe(30);
    expect(signalCountdown(signalAt(SIGNAL, 29.9))).toBe(1);
    expect(signalCountdown(signalAt(SIGNAL, 29.999))).toBe(1);
    // A light showing 0 while still red is the one thing a countdown must never do.
    expect(signalCountdown(signalAt(SIGNAL, 30))).toBe(4);
  });

  it('clamps to the two digits the head has room for', () => {
    const long: TrafficSignal = { ...SIGNAL, phases: [{ aspect: 'green', seconds: 300 }] };
    expect(signalCountdown(signalAt(long, 0))).toBe(99);
  });
});

describe('the four approaches', () => {
  it('names the approach a vehicle is using, whichever way it came in', () => {
    expect(roadApproach(1)).toBe('forward');
    expect(roadApproach(-1)).toBe('backward');
    expect(armApproach('far')).toBe('far');
    expect(armApproach('near')).toBe('near');
  });

  it('answers each of the four separately, so a vehicle asks about its own light', () => {
    /*
     * The query P10-T7 makes: a car knows which way it is going, not that the boulevard
     * runs one program and the cross street its complement. Both boulevard approaches
     * share an aspect and both arms share the other, which is an ordinary two-phase
     * junction — and is exactly what makes "one side red, the other side can go" true.
     */
    for (const seconds of [0, 15, 33, 40, 50]) {
      const main = signalAt(SIGNAL, seconds).aspect;
      const cross = crossAspectAt(SIGNAL, seconds);
      expect(approachAspectAt(SIGNAL, 'forward', seconds)).toBe(main);
      expect(approachAspectAt(SIGNAL, 'backward', seconds)).toBe(main);
      expect(approachAspectAt(SIGNAL, 'far', seconds)).toBe(cross);
      expect(approachAspectAt(SIGNAL, 'near', seconds)).toBe(cross);
    }
  });

  it('never shows green to a boulevard approach and a cross approach at once', () => {
    // The property the derived complement exists to guarantee. Two independently
    // authored programs at one junction is how a green light and a walk signal end up
    // lit together; this cannot.
    for (let seconds = 0; seconds < 60; seconds += 0.25) {
      const boulevard = approachAspectAt(SIGNAL, 'forward', seconds) === 'green';
      const cross = approachAspectAt(SIGNAL, 'far', seconds) === 'green';
      expect(boulevard && cross, `${seconds}s`).toBe(false);
    }
  });
});

describe('signalKerbFor', () => {
  it('puts a head on the kerb its own traffic can see', () => {
    /*
     * Right-hand traffic: heading +x your right is the near pavement, heading -x it is
     * the far one. That does stand a mast in the foreground at every signalled junction,
     * and it is still the right answer — a signal on the wrong side of the road is not
     * furniture in the wrong place, it is a rule nobody can read.
     */
    expect(signalKerbFor('right', 1)).toBe('near');
    expect(signalKerbFor('right', -1)).toBe('far');
  });

  it('mirrors for a left-hand region, with no other change', () => {
    // The whole reason this is `Region.driveSide` data rather than a constant.
    expect(signalKerbFor('left', 1)).toBe('far');
    expect(signalKerbFor('left', -1)).toBe('near');
  });
});

describe('junction artwork', () => {
  it('derives a lens id from the head, keeping the variant index last', () => {
    expect(signalLensAssetId('env_hollywood_traffic_signal_01', 'red')).toBe(
      'env_hollywood_traffic_signal_lens_red_01',
    );
    expect(signalLensAssetId('env_hollywood_traffic_signal_02', 'green')).toBe(
      'env_hollywood_traffic_signal_lens_green_02',
    );
    // An id with no variant index still produces something loadable rather than `null`.
    expect(signalLensAssetId('env_odd_head', 'amber')).toBe('env_odd_head_lens_amber');
  });

  it('names a bloom the same way, so lens and spill cannot drift apart', () => {
    /*
     * Two overlays rather than one, because they are on different switches: the lens
     * burns all day and the bloom only appears when the streetlights do. A lamp haloed
     * at noon looks like a rendering error; one with no halo at midnight looks off.
     */
    expect(signalBloomAssetId('env_hollywood_traffic_signal_01', 'red')).toBe(
      'env_hollywood_traffic_signal_bloom_red_01',
    );
    expect(signalBloomAssetId('env_odd_head', 'green')).toBe('env_odd_head_bloom_green');
  });

  it('lists a head, its lenses, its blooms and the whole countdown font', () => {
    const ids = signalAssetIds(SIGNAL);
    expect(ids).toContain('env_test_traffic_signal_01');
    for (const aspect of ['red', 'amber', 'green'] as const) {
      expect(ids).toContain(`env_test_traffic_signal_lens_${aspect}_01`);
      expect(ids).toContain(`env_test_traffic_signal_bloom_${aspect}_01`);
    }
    expect(SIGNAL_DIGIT_ASSET_IDS.length).toBe(10);
    for (const digit of SIGNAL_DIGIT_ASSET_IDS) expect(ids).toContain(digit);
  });

  it('surfaces an arm in the district’s own material', () => {
    /*
     * A junction is part of the street it is cut into, and that street changes material
     * along its length. Deriving the arm's surface from whatever lane tile the district
     * names is what makes a concrete stretch have a concrete junction with nothing
     * authored per junction — and it is why the baked mouth panels went away.
     */
    expect(junctionSurfaceAssetId('road_asphalt_lane_01')).toBe('road_asphalt_junction_01');
    expect(junctionSurfaceAssetId('road_concrete_lane_02')).toBe('road_concrete_junction_01');
    expect(junctionSurfaceAssetId('road_chipseal_lane_01')).toBe('road_chipseal_junction_01');
    // Anything that is not a lane tile has no junction variant, and the renderer falls
    // back to the tile itself rather than asking for a texture that cannot exist.
    expect(junctionSurfaceAssetId('road_sidewalk_terrazzo_01')).toBeNull();
    expect(junctionSurfaceAssetId('env_hollywood_palm_01')).toBeNull();
  });

  it('asks for nothing at all in an area with no junctions', () => {
    // The five Los Angeles areas that have none must not preload a junction kit.
    expect(intersectionAssetIds([])).toEqual([]);
  });

  it('lists the road kit once, however many junctions share it', () => {
    const ids = intersectionAssetIds([
      junctionAt(100, { signal: SIGNAL }),
      junctionAt(400, { signal: { ...SIGNAL, id: 'signal_b' } }),
      junctionAt(700),
    ]);
    expect(new Set(ids).size).toBe(ids.length);
    for (const texture of Object.values(JUNCTION_TEXTURES)) expect(ids).toContain(texture);
  });
});
