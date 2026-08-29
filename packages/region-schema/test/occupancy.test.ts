import { describe, expect, it } from 'vitest';
import { LANE_SPACING_M } from '@carstasy/game-data';
import {
  isInLane,
  isWrongWay,
  laneAt,
  laneAtPosition,
  laneCentreY,
  laneChangeTargets,
  laneOffset,
  neighbourLane,
  resolveLaneChange,
} from '../src/index.js';
import type { LanePlacement, Lane, Road } from '../src/index.js';
import { validRegion } from './fixture.js';

const definition = validRegion();
const main = definition.roads[0] as Road;
const [inner, outer] = main.lanes as readonly [Lane, Lane];

/** The sedan's rating, which is what the launch car actually has to work with. */
const SEDAN_HANDLING = 42;

const at = (lane: Lane): LanePlacement => ({ road: main, lane });

const request = (overrides: Partial<Parameters<typeof resolveLaneChange>[0]> = {}) => ({
  from: at(outer),
  towards: -1 as const,
  handling: SEDAN_HANDLING,
  category: 'sedan' as const,
  travelDirection: 1 as const,
  ...overrides,
});

describe('lane occupancy', () => {
  it('places a y in the lane whose band contains it', () => {
    expect(laneAt(main, 0)?.id).toBe(inner.id);
    expect(laneAt(main, LANE_SPACING_M)?.id).toBe(outer.id);
    expect(laneAt(main, LANE_SPACING_M * 0.6)?.id).toBe(outer.id);
  });

  it('reports being off the road rather than guessing the nearest lane', () => {
    // A spinning car crosses a kerb. "Nowhere" is a real answer, and silently
    // snapping to the closest lane would hide it from every system that cares.
    expect(laneAt(main, -5)).toBeNull();
    expect(laneAt(main, 20)).toBeNull();
  });

  it('gives a boundary y to the lower-indexed lane, so occupancy never flickers', () => {
    const boundary = LANE_SPACING_M / 2;
    expect(laneAt(main, boundary)?.id).toBe(inner.id);
  });

  it('searches only roads whose extent contains the x', () => {
    // The side road starts at 380 m and sits at baseline 6 m; the main road ends at 400.
    expect(laneAtPosition(definition, 100, 6)).toBeNull();
    expect(laneAtPosition(definition, 390, 6)?.lane.id).toBe('road_side_0');
    expect(laneAtPosition(definition, 100, 0)?.lane.id).toBe(inner.id);
  });

  it('measures signed offset from the centreline', () => {
    expect(laneOffset(at(inner), 0.4)).toBeCloseTo(0.4, 10);
    expect(laneOffset(at(outer), 0)).toBeCloseTo(-LANE_SPACING_M, 10);
    // The band is half a spacing either side of the centreline: 0.625 m.
    expect(isInLane(at(inner), 0.4)).toBe(true);
    expect(isInLane(at(inner), 0.7)).toBe(false);
  });

  it('knows when a vehicle is travelling against its lane', () => {
    // `road_main_0` runs left; a car travelling right in it is on the wrong side.
    expect(isWrongWay(at(inner), 1)).toBe(true);
    expect(isWrongWay(at(inner), -1)).toBe(false);
  });
});

describe('neighbouring lanes', () => {
  it('finds the lane one index along', () => {
    expect(neighbourLane(at(outer), -1)?.id).toBe(inner.id);
    expect(neighbourLane(at(inner), 1)?.id).toBe(outer.id);
  });

  it('returns nothing past the edge of the road', () => {
    expect(neighbourLane(at(inner), -1)).toBeNull();
    expect(neighbourLane(at(outer), 1)).toBeNull();
  });

  it('skips a gap in the indices, because a central reservation is a gap', () => {
    const gapped: Road = {
      ...main,
      lanes: [inner, { ...outer, index: 3 }],
    };
    expect(neighbourLane({ road: gapped, lane: inner }, 1)?.index).toBe(3);
  });
});

describe('lane changes are authorised by the data, not by geometry', () => {
  it('allows a change between linked neighbouring lanes', () => {
    const result = resolveLaneChange(request());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.target.lane.id).toBe(inner.id);
    expect(result.targetY).toBe(laneCentreY(main, inner));
  });

  it('refuses when there is no lane that way', () => {
    const result = resolveLaneChange(request({ from: at(inner), towards: -1 }));
    expect(result).toEqual({ ok: false, reason: 'no_such_lane' });
  });

  it('refuses when the lanes are side by side but not linked', () => {
    /*
     * The rule the whole "lanes are data" position rests on. Two lanes 1.25 m apart
     * may have a kerb, a barrier or an oncoming carriageway between them, and distance
     * cannot tell you which — only the region author can.
     */
    const unlinked: Road = { ...main, lanes: [inner, { ...outer, links: [] }] };
    const result = resolveLaneChange(request({ from: { road: unlinked, lane: unlinked.lanes[1]! } }));
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('not_linked');
    expect(result.target?.lane.id).toBe(inner.id);
  });

  it('refuses when the target lane does not admit the vehicle category', () => {
    const busLane: Road = {
      ...main,
      lanes: [{ ...inner, allowedVehicleCategories: ['van', 'truck'] }, outer],
    };
    const result = resolveLaneChange(
      request({ from: { road: busLane, lane: busLane.lanes[1]! }, category: 'sedan' }),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('category_barred');
  });

  it('gates the change on the vehicle handling rating', () => {
    // `road_main_1` asks for 30. The sedan's 42 clears it; a barge does not.
    const allowed = resolveLaneChange(request({ handling: 30 }));
    expect(allowed.ok).toBe(true);

    const refused = resolveLaneChange(request({ handling: 29 }));
    expect(refused.ok).toBe(false);
    if (refused.ok) return;
    expect(refused.reason).toBe('insufficient_handling');
    expect(refused.requiredHandling).toBe(30);
  });

  it('never treats a junction link as a lane change', () => {
    // A junction is somewhere you turn, not somewhere you drift sideways into.
    const result = resolveLaneChange({
      from: { road: definition.roads[1]!, lane: definition.roads[1]!.lanes[0]! },
      towards: -1,
      handling: 100,
      category: 'sedan',
      travelDirection: 1,
    });
    expect(result.ok).toBe(false);
  });

  it('permits pulling out into oncoming traffic, and says so', () => {
    /*
     * Not a refusal. Overtaking into the oncoming lane is a real decision a driver
     * gets to make and regret; the schema reports it so the HUD can warn and traffic
     * can react, rather than quietly forbidding it.
     */
    const result = resolveLaneChange(request({ travelDirection: 1 }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entersOncoming).toBe(true);
  });

  it('resolves both directions into the three numbers the simulation wants', () => {
    /*
     * The shape `packages/physics` is handed. A `null` covers every refusal reason at
     * once, which is exactly right: the sim has no business knowing whether it was a
     * barrier or the car's handling, only that it is not going that way.
     */
    const fromOuter = laneChangeTargets(request());
    expect(fromOuter.upY).toBe(laneCentreY(main, inner));
    expect(fromOuter.downY).toBeNull();

    const fromInner = laneChangeTargets(request({ from: at(inner) }));
    expect(fromInner.upY).toBeNull();
    expect(fromInner.downY).toBe(laneCentreY(main, outer));

    const barge = laneChangeTargets(request({ handling: 10 }));
    expect(barge.upY).toBeNull();
  });
});
