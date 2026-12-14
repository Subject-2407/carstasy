import { describe, expect, it } from 'vitest';
import { LANE_SPACING_M, NATIVE_HEIGHT, PIXELS_PER_METER } from '@carstasy/game-data';
import {
  DEPTH_BIAS,
  GROUND_SCREEN_Y,
  ROAD_LIGHT_POOL_DEPTH,
  depthFor,
  groundScreenYFor,
  groundSurfaceDepthFor,
  interpolatePose,
  localPosition,
  localPositionOnCamera,
  localX,
  localY,
} from '../src/world/world-geometry.js';
import { hudTopPx } from '../src/ui/hud-layout.js';

describe('the three vertical quantities point different ways', () => {
  it('puts a nearer lateral position further down the screen', () => {
    // Down-positive, toward the camera. Bigger is nearer.
    expect(localY({ lateralM: 0 })).toBe(0);
    expect(localY({ lateralM: LANE_SPACING_M })).toBe(LANE_SPACING_M * PIXELS_PER_METER);
    expect(localY({ lateralM: -3 })).toBe(-3 * PIXELS_PER_METER);
  });

  it('puts altitude *up* the screen, opposite to lateral', () => {
    /*
     * The sign that is easiest to get wrong, because both end up as screen y. A car on
     * a flyover in the near lane has both, and they cancel rather than add.
     */
    expect(localY({ lateralM: 0, altitudeM: 2 })).toBe(-2 * PIXELS_PER_METER);
    expect(localY({ lateralM: 2, altitudeM: 2 })).toBe(0);
  });

  it('leaves the ground row to the container, not the conversion', () => {
    /*
     * The first version added `GROUND_SCREEN_Y` here as well, and it double-counted the
     * moment anything was drawn into a container that already carried it — which is
     * exactly what happened when interiors turned up with a coordinate space of their
     * own. One rule, applied in one place.
     */
    expect(localY({ lateralM: 0 })).toBe(0);
    expect(GROUND_SCREEN_Y).toBe(Math.round(NATIVE_HEIGHT * 0.6));
  });
});

describe('the bottom HUD is the floor the world stands on', () => {
  it('lands an area’s nearest surface exactly on the top of the HUD', () => {
    // The two extremes of the LA ring: a two-lane beach road with pavements either
    // side, and a six-lane boulevard with the same. Both meet the HUD, neither
    // overflows past it.
    for (const nearestSurfaceYM of [3.625, 8.625, 0]) {
      const groundY = groundScreenYFor(nearestSurfaceYM);
      expect(groundY + Math.round(nearestSurfaceYM * PIXELS_PER_METER)).toBe(hudTopPx());
      expect(groundY).toBeLessThanOrEqual(hudTopPx());
    }
  });

  it('gives a deeper area a higher ground row, by exactly the extra depth', () => {
    /*
     * The whole point of fitting per area: a fixed row cannot be right for both. What
     * a wider street costs is sky, not the outermost lane — which is what used to end
     * up behind the HUD.
     */
    const shallow = groundScreenYFor(3.625);
    const deep = groundScreenYFor(8.625);
    expect(deep).toBeLessThan(shallow);
    expect(shallow - deep).toBe(Math.round(8.625 * PIXELS_PER_METER) - Math.round(3.625 * PIXELS_PER_METER));
  });

  it('returns a whole pixel row, because the world is drawn on integers', () => {
    // 1.9 m is 30.4 px — the kind of depth that would otherwise put every static
    // object in the area on a fractional row and make the whole street shimmer.
    expect(Number.isInteger(groundScreenYFor(1.9))).toBe(true);
  });
});

describe('converting along the street', () => {
  it('converts x at the canonical scale and snaps what reaches the screen', () => {
    expect(localX({ xM: 10 })).toBe(10 * PIXELS_PER_METER);
    const at = localPosition({ xM: 10.03, lateralM: 1.01 });
    expect(Number.isInteger(at.x)).toBe(true);
    expect(Number.isInteger(at.y)).toBe(true);
  });
});

describe('depth is lateral position', () => {
  it('draws a nearer lane over a further one', () => {
    /*
     * Free ordering: a car in the near lane covers one in the far lane, an avatar on the
     * far pavement draws behind the traffic, and nothing maintains a table of what goes
     * in front of what.
     */
    expect(depthFor(LANE_SPACING_M * 3)).toBeGreaterThan(depthFor(0));
    expect(depthFor(0)).toBeGreaterThan(depthFor(-3));
  });

  it('keeps every depth positive, pavements and frontages included', () => {
    for (const lateralM of [-8, -4, -2.5, 0, 5, 10]) {
      expect(depthFor(lateralM), `${lateralM}`).toBeGreaterThan(0);
    }
  });

  it('leaves room to stack a lane’s parts without reaching the next centimetre', () => {
    const biases = Object.values(DEPTH_BIAS);
    for (const bias of biases) {
      // A whole centimetre of lateral is 1 depth unit; every bias fits inside one.
      expect(Math.abs(bias)).toBeLessThan(100);
    }
    // And the order is surface, marking, kerb, building, prop, entity, effect.
    expect(biases).toEqual([...biases].sort((a, b) => a - b));
  });

  it('separates a car from the road it is on', () => {
    const laneY = LANE_SPACING_M * 3;
    expect(depthFor(laneY, DEPTH_BIAS.entity)).toBeGreaterThan(
      depthFor(laneY, DEPTH_BIAS.surface),
    );
    expect(depthFor(laneY, DEPTH_BIAS.entity)).toBeGreaterThan(
      depthFor(laneY, DEPTH_BIAS.marking),
    );
  });

  it('places road light pools above all kerbs/lanes and below standing objects', () => {
    // Even the nearest lane/kerb/sidewalk sorts under road light reflections so kerbs never block them.
    for (const surfaceM of [-3, 0, LANE_SPACING_M, LANE_SPACING_M * 6, 8.5]) {
      expect(groundSurfaceDepthFor(surfaceM, DEPTH_BIAS.surface)).toBeGreaterThan(0);
      expect(ROAD_LIGHT_POOL_DEPTH).toBeGreaterThan(
        groundSurfaceDepthFor(surfaceM, DEPTH_BIAS.kerb + 2),
      );
    }
    // Standing objects (buildings, streetlights, car shadows, cars) always draw above road reflections.
    expect(depthFor(-4, DEPTH_BIAS.building)).toBeGreaterThan(ROAD_LIGHT_POOL_DEPTH);
    expect(depthFor(-2, DEPTH_BIAS.prop)).toBeGreaterThan(ROAD_LIGHT_POOL_DEPTH);
    expect(depthFor(0, DEPTH_BIAS.shadow)).toBeGreaterThan(ROAD_LIGHT_POOL_DEPTH);
    expect(depthFor(0, DEPTH_BIAS.entity)).toBeGreaterThan(ROAD_LIGHT_POOL_DEPTH);
  });
});

describe('placing a moving entity against the camera', () => {
  it('collapses to an ordinary single snap when the camera has no lag of its own', () => {
    // A stationary room camera: `targetX` equal to `scrollX`, nothing smoothed.
    const camera = { targetX: 250, targetY: 0, scrollX: 250, scrollY: 0 };
    const plain = localPosition({ xM: 10.03, lateralM: 1.01 });
    const onCamera = localPositionOnCamera({ xM: 10.03, lateralM: 1.01 }, camera);
    expect(onCamera).toEqual(plain);
  });

  /*
   * The bug this exists to fix: rounding a moving entity's world position and the
   * camera's own (lagged) scroll *independently* produces two numbers that drift apart
   * as both change, because a smoothed camera's lag behind the thing it follows is
   * essentially never a whole number of pixels. The faster the entity moves, the more
   * often the two roundings land on opposite sides of a pixel boundary — which is what
   * reads as the car vibrating against a background that is not. Rounding the entity's
   * position relative to the camera's *un-snapped* target removes the second rounding
   * and the drift with it.
   */
  it('stays put on screen relative to a camera lagging behind it at constant speed', () => {
    // A non-integer lag distance — the case a smoothed follow camera actually produces.
    const lagPx = 37.5;
    const oldRelativePositions = new Set<number>();
    const newRelativePositions = new Set<number>();

    for (let step = 0; step < 2000; step++) {
      // A car advancing sub-pixel amounts per tick, the way a fast one does at 60 Hz.
      const worldPx = step * 0.4;
      const targetX = worldPx - lagPx;
      const scrollX = Math.round(targetX);

      // What independently snapping the entity's own position produced before this fix.
      oldRelativePositions.add(Math.round(worldPx) - scrollX);

      const camera = { targetX, targetY: 0, scrollX, scrollY: 0 };
      const at = localPositionOnCamera({ xM: worldPx / PIXELS_PER_METER, lateralM: 0 }, camera);
      newRelativePositions.add(at.x - scrollX);
    }

    // The old approach visibly jitters between at least two different relative offsets…
    expect(oldRelativePositions.size).toBeGreaterThan(1);
    // …while the new one holds a single, constant offset the whole time.
    expect(newRelativePositions.size).toBe(1);
    expect([...newRelativePositions][0]).toBe(Math.round(lagPx));
  });
});

describe('interpolating a render-time pose between ticks', () => {
  const previous = { positionM: 10, lateralM: 2, altitudeM: 0 };
  const current = { positionM: 11, lateralM: 2.05, altitudeM: 0 };

  it('sits exactly on the previous tick at alpha 0 and the current tick at alpha 1', () => {
    expect(interpolatePose(previous, current, 0)).toEqual(previous);
    expect(interpolatePose(previous, current, 1)).toEqual(current);
  });

  it('blends part way between the two ticks in between', () => {
    const halfway = interpolatePose(previous, current, 0.5);
    expect(halfway.positionM).toBeCloseTo(10.5);
    expect(halfway.lateralM).toBeCloseTo(2.025);
  });

  /*
   * The other half of the fix this session: without this, a render frame that lands
   * between two simulated ticks would draw the *previous* tick's position outright
   * whenever nothing moved since, and blend toward the *next* one as ticks land — at
   * 60 Hz that is one render frame's worth of stale position and then a jump, visibly
   * stepped motion on any display faster than the simulation.
   */
  it('would otherwise redraw the previous tick verbatim between simulation ticks', () => {
    // Zero would be the *old* behaviour: nothing interpolated, previous drawn as-is.
    expect(interpolatePose(previous, current, 0)).not.toEqual(current);
    // A frame landing a third of the way to the next tick shows a position nowhere
    // in either tick's own recorded state — proof it is genuinely blending, not
    // rounding to one endpoint or the other.
    const partial = interpolatePose(previous, current, 1 / 3);
    expect(partial.positionM).toBeGreaterThan(previous.positionM);
    expect(partial.positionM).toBeLessThan(current.positionM);
  });

  it('shows the current tick outright across a teleport instead of sliding across it', () => {
    // Boarding a car, leaving a building, or spawning all move an entity many times
    // further in one tick than driving or walking ever does.
    const beforeBoarding = { positionM: 90, lateralM: -1.6, altitudeM: 0 };
    const afterBoarding = { positionM: 112, lateralM: 3.75, altitudeM: 0 };
    expect(interpolatePose(beforeBoarding, afterBoarding, 0.5)).toEqual(afterBoarding);
  });
});
