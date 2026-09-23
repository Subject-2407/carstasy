import { describe, expect, it } from 'vitest';
import {
  CAMERA_LOOKAHEAD_FULL_SPEED_MS,
  CAMERA_LOOKAHEAD_MAX_PX,
  CAMERA_ZOOM,
  NATIVE_WIDTH,
  VIEW_WIDTH_M,
  metresToPixels,
} from '@carstasy/game-data';
import { FollowCamera, lookAheadForSpeed } from '../src/game/camera.js';

const frame = 1 / 60;

describe('lookAheadForSpeed', () => {
  it('is zero at rest and maximal at full speed', () => {
    expect(lookAheadForSpeed(0)).toBe(0);
    expect(lookAheadForSpeed(CAMERA_LOOKAHEAD_FULL_SPEED_MS)).toBeCloseTo(
      CAMERA_LOOKAHEAD_MAX_PX,
      6,
    );
  });

  it('looks the way the car is travelling', () => {
    expect(lookAheadForSpeed(20)).toBeGreaterThan(0);
    expect(lookAheadForSpeed(-20)).toBeLessThan(0);
    expect(lookAheadForSpeed(-20)).toBeCloseTo(-lookAheadForSpeed(20), 9);
  });

  it('clamps beyond full speed rather than running off screen', () => {
    expect(lookAheadForSpeed(500)).toBeCloseTo(CAMERA_LOOKAHEAD_MAX_PX, 6);
  });

  it('ramps early rather than saving its travel for the top end', () => {
    // A linear ramp puts almost all of the shift near maximum speed, where a player
    // rarely is. Half speed should already have well over half the offset.
    const half = lookAheadForSpeed(CAMERA_LOOKAHEAD_FULL_SPEED_MS / 2);
    expect(half).toBeGreaterThan(CAMERA_LOOKAHEAD_MAX_PX * 0.6);
  });

  it('never exceeds a quarter of the screen', () => {
    // Any more and the car itself leaves the frame.
    expect(CAMERA_LOOKAHEAD_MAX_PX).toBeLessThanOrEqual(NATIVE_WIDTH / 4);
  });
});

describe('FollowCamera', () => {
  const target = (positionM: number, velocityMs = 0, facing = 1) => ({
    positionM,
    velocityMs,
    altitudeM: 0,
    facing,
  });

  it('always reports whole-pixel scroll', () => {
    /*
     * The rule the whole pixel-art contract rests on. Smoothing happens on the target;
     * only the snapped value reaches the renderer.
     */
    const camera = new FollowCamera();
    camera.snapTo(target(0));
    for (let i = 0; i < 300; i++) {
      const view = camera.update(target(10 + i * 0.137, 17.3), 1 / 60);
      expect(Number.isInteger(view.scrollX), `frame ${i}`).toBe(true);
      expect(Number.isInteger(view.scrollY), `frame ${i}`).toBe(true);
    }
  });

  it('smooths the target, not the snapped output', () => {
    // The un-snapped target must move in continuous space, or smoothing a rounded
    // value re-introduces the fractional error the rounding removed.
    const camera = new FollowCamera();
    camera.snapTo(target(0));
    const first = camera.update(target(10, 5), frame);
    expect(Number.isInteger(first.targetX)).toBe(false);
  });

  it('follows the target', () => {
    const camera = new FollowCamera();
    camera.snapTo(target(0));
    let view = camera.update(target(0), frame);
    const startScroll = view.scrollX;
    for (let i = 0; i < 240; i++) view = camera.update(target(100), frame);
    expect(view.scrollX).toBeGreaterThan(startScroll);
    // Settles near the anchor rather than overshooting.
    expect(Math.abs(view.scrollX - (metresToPixels(100) - Math.round(NATIVE_WIDTH / 3)))).toBeLessThan(3);
  });

  it('shifts its rest anchor to the right when facing left', () => {
    const cameraRight = new FollowCamera();
    cameraRight.snapTo(target(100, 0, 1));
    const viewRight = cameraRight.update(target(100, 0, 1), frame);

    const cameraLeft = new FollowCamera();
    cameraLeft.snapTo(target(100, 0, -1));
    const viewLeft = cameraLeft.update(target(100, 0, -1), frame);

    // When facing left, the car rests on the right side of the screen,
    // which means the camera scroll must be further to the left (smaller X).
    expect(viewLeft.scrollX).toBeLessThan(viewRight.scrollX);
  });

  it('shifts forward at speed, showing more road ahead', () => {
    const stationary = new FollowCamera();
    stationary.snapTo(target(50, 0));
    const parked = stationary.update(target(50, 0), frame);

    const moving = new FollowCamera();
    moving.snapTo(target(50, 35));
    const fast = moving.update(target(50, 35), frame);

    expect(fast.scrollX).toBeGreaterThan(parked.scrollX);
    expect(fast.lookAheadPx).toBeGreaterThan(parked.lookAheadPx);
  });

  it('shifts backward when reversing', () => {
    const camera = new FollowCamera();
    camera.snapTo(target(50, -10));
    expect(camera.update(target(50, -10), frame).lookAheadPx).toBeLessThan(0);
  });

  it('smooths the look-ahead more slowly than the follow, so a lift does not lurch', () => {
    const camera = new FollowCamera();
    camera.snapTo(target(0, 40));
    const before = camera.update(target(0, 40), frame).lookAheadPx;
    // Instantly off the throttle.
    const after = camera.update(target(0, 0), frame).lookAheadPx;
    expect(after).toBeLessThan(before);
    // But nowhere near collapsed in a single frame.
    expect(after).toBeGreaterThan(before * 0.9);
  });

  it('does not scroll past the start of the world', () => {
    const camera = new FollowCamera({ worldMinM: 0 });
    camera.snapTo(target(0));
    for (let i = 0; i < 120; i++) {
      const view = camera.update(target(0), frame);
      expect(view.scrollX).toBeGreaterThanOrEqual(0);
    }
  });

  it('reports the visible world range, for chunk streaming', () => {
    const camera = new FollowCamera();
    const range = camera.visibleRangeM(metresToPixels(100));
    expect(range.fromM).toBeCloseTo(100, 6);
    /*
     * The camera shows `VIEW_WIDTH_M` of world and nothing else decides it. Written from
     * the constant rather than from a number, because the number changed when the render
     * scale doubled and a literal here would have been a second, stale answer.
     */
    expect(range.toM - range.fromM).toBeCloseTo(VIEW_WIDTH_M, 6);
  });

  it('never applies zoom, which would break the pixel grid', () => {
    expect(CAMERA_ZOOM).toBe(1);
  });
});
