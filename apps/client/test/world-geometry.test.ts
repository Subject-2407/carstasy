import { describe, expect, it } from 'vitest';
import { LANE_SPACING_M, NATIVE_HEIGHT, PIXELS_PER_METER } from '@carstasy/game-data';
import {
  DEPTH_BIAS,
  GROUND_SCREEN_Y,
  depthFor,
  localPosition,
  localX,
  localY,
} from '../src/world/world-geometry.js';

describe('the three vertical quantities point different ways', () => {
  it('puts a nearer lateral position further down the screen', () => {
    // Down-positive, toward the camera. Bigger is nearer.
    expect(localY({ lateralM: 0 })).toBe(0);
    expect(localY({ lateralM: LANE_SPACING_M })).toBe(20);
    expect(localY({ lateralM: -3 })).toBe(-48);
  });

  it('puts altitude *up* the screen, opposite to lateral', () => {
    /*
     * The sign that is easiest to get wrong, because both end up as screen y. A car on
     * a flyover in the near lane has both, and they cancel rather than add.
     */
    expect(localY({ lateralM: 0, altitudeM: 2 })).toBe(-32);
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
});
