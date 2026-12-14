import { describe, expect, it } from 'vitest';
import {
  CAMERA_LOOKAHEAD_FULL_SPEED_MS,
  CAMERA_LOOKAHEAD_MAX_PX,
  CAMERA_DYNAMIC_BODY_ROW,
  CAMERA_DYNAMIC_REST_ZOOM,
  CAMERA_DYNAMIC_ZOOM_MIN,
  CAMERA_SHAKE_MAX_PX,
  CAMERA_VEHICLE_ANCHOR_FRACTION,
  CAMERA_ZOOM,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  NATIVE_HEIGHT,
  NATIVE_WIDTH,
  VIEW_WIDTH_M,
  metresToPixels,
} from '@carstasy/game-data';
import { REVERSE_GEAR } from '@carstasy/shared-types';
import {
  FollowCamera,
  driveSignals,
  dynamicZoomFor,
  lookAheadForSpeed,
  shakeAmplitudeFor,
  shakeRateFor,
  speedPullBack,
  zoomHeadroomPx,
  zoomOverscanPx,
} from '../src/game/camera.js';
import type { CameraTarget } from '../src/game/camera.js';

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
    expect(
      Math.abs(view.scrollX - (metresToPixels(100) - Math.round(NATIVE_WIDTH * CAMERA_VEHICLE_ANCHOR_FRACTION))),
    ).toBeLessThan(3);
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

  it('frames behind the car when Reverse is selected, for both facing directions', () => {
    const restRight = new FollowCamera();
    restRight.snapTo({ ...target(100, 0, 1), gear: 1 });
    const forwardRight = restRight.update({ ...target(100, 0, 1), gear: 1 }, frame);

    const revRight = new FollowCamera();
    revRight.snapTo({ ...target(100, 0, 1), gear: REVERSE_GEAR });
    const reverseRight = revRight.update({ ...target(100, 0, 1), gear: REVERSE_GEAR }, frame);

    // Facing right in Reverse: car shifts to the right side of the screen (smaller scrollX) to show road behind.
    expect(reverseRight.scrollX).toBeLessThan(forwardRight.scrollX);

    const restLeft = new FollowCamera();
    restLeft.snapTo({ ...target(100, 0, -1), gear: 1 });
    const forwardLeft = restLeft.update({ ...target(100, 0, -1), gear: 1 }, frame);

    const revLeft = new FollowCamera();
    revLeft.snapTo({
      ...target(100, 0, -1),
      dynamics: { engineRpm: 1000, redlineRpm: 6500, throttle: 0, clutchEngagement: 1, slipRatio: 0, gear: REVERSE_GEAR },
    });
    const reverseLeft = revLeft.update(
      {
        ...target(100, 0, -1),
        dynamics: { engineRpm: 1000, redlineRpm: 6500, throttle: 0, clutchEngagement: 1, slipRatio: 0, gear: REVERSE_GEAR },
      },
      frame,
    );

    // Facing left in Reverse: car shifts to the left side of the screen (larger scrollX) to show road behind.
    expect(reverseLeft.scrollX).toBeGreaterThan(forwardLeft.scrollX);
    // Symmetric with forward facing the opposite way.
    expect(reverseRight.scrollX).toBe(forwardLeft.scrollX);
    expect(reverseLeft.scrollX).toBe(forwardRight.scrollX);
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

  it('never zooms in the default mode', () => {
    const camera = new FollowCamera();
    camera.snapTo(target(0));
    for (let i = 0; i < 120; i++) {
      const view = camera.update(target(i * 0.5, 30), frame);
      expect(view.zoom).toBe(CAMERA_ZOOM);
      expect(view.shakeX).toBe(0);
      expect(view.shakeY).toBe(0);
    }
  });

  it('produces speed wind in default (fixed) camera mode as well as dynamic mode', () => {
    const fixedCam = new FollowCamera();
    fixedCam.mode = 'default';
    fixedCam.snapTo(target(0, 60));
    const fixedFast = fixedCam.update(target(10, 60), frame);
    expect(fixedFast.wind).toBeGreaterThan(0);

    const dynCam = new FollowCamera();
    dynCam.mode = 'dynamic';
    dynCam.snapTo(target(0, 60));
    const dynFast = dynCam.update(target(10, 60), frame);
    expect(fixedFast.wind).toBeCloseTo(dynFast.wind, 6);

    // Zero wind when walking (vehicleWeight = 0) or parked.
    const parked = fixedCam.update(target(10, 0), frame);
    expect(parked.wind).toBe(0);
    const walking = fixedCam.update({ ...target(10, 60), vehicleWeight: 0 }, frame);
    expect(walking.wind).toBe(0);
  });
});

describe('camera framing', () => {
  const foot = (positionM: number, facing = 1): CameraTarget => ({
    positionM,
    velocityMs: 3,
    altitudeM: 0,
    facing,
    vehicleWeight: 0,
  });

  it('centres the avatar on foot, whichever way it faces', () => {
    for (const facing of [1, -1]) {
      const camera = new FollowCamera();
      camera.snapTo(foot(100, facing));
      const view = camera.update(foot(100, facing), frame);
      expect(Math.abs(metresToPixels(100) - view.scrollX - NATIVE_WIDTH / 2)).toBeLessThan(2);
    }
  });

  it('puts a car in the corner behind it', () => {
    const anchor = Math.round(NATIVE_WIDTH * CAMERA_VEHICLE_ANCHOR_FRACTION);
    const right = new FollowCamera();
    right.snapTo({ ...foot(100, 1), velocityMs: 0, vehicleWeight: 1 });
    const viewRight = right.update({ ...foot(100, 1), velocityMs: 0, vehicleWeight: 1 }, frame);
    expect(Math.abs(metresToPixels(100) - viewRight.scrollX - anchor)).toBeLessThan(2);

    const left = new FollowCamera();
    left.snapTo({ ...foot(100, -1), velocityMs: 0, vehicleWeight: 1 });
    const viewLeft = left.update({ ...foot(100, -1), velocityMs: 0, vehicleWeight: 1 }, frame);
    expect(Math.abs(metresToPixels(100) - viewLeft.scrollX - (NATIVE_WIDTH - anchor))).toBeLessThan(2);
  });

  it('leans toward the cursor but never lets the body leave the frame', () => {
    const camera = new FollowCamera();
    camera.freeLook = true;
    camera.setCursor(0);
    camera.snapTo(foot(100));
    const centred = camera.update(foot(100), frame);
    expect(Math.abs(metresToPixels(100) - centred.scrollX - NATIVE_WIDTH / 2)).toBeLessThan(2);

    camera.setCursor(5); // clamped to the right edge
    let view = centred;
    for (let i = 0; i < 240; i++) view = camera.update(foot(100), frame);
    const bodyX = metresToPixels(100) - view.scrollX;
    expect(bodyX).toBeLessThan(NATIVE_WIDTH / 2);
    expect(bodyX).toBeGreaterThan(0);
  });

  it('zooms by hand under free look across the whole range, and no further', () => {
    const camera = new FollowCamera();
    camera.freeLook = true;
    camera.snapTo(foot(0));
    camera.stepManualZoom(-100);
    let view = camera.update(foot(0), frame);
    for (let i = 0; i < 900; i++) view = camera.update(foot(0), frame);
    expect(view.zoom).toBeCloseTo(CAMERA_ZOOM_MIN, 3);
    camera.stepManualZoom(100);
    for (let i = 0; i < 900; i++) view = camera.update(foot(0), frame);
    expect(view.zoom).toBeCloseTo(CAMERA_ZOOM_MAX, 3);
  });

  it('ignores the wheel unless free look is on', () => {
    const camera = new FollowCamera();
    camera.snapTo(foot(0));
    camera.stepManualZoom(10);
    let view = camera.update(foot(0), frame);
    for (let i = 0; i < 300; i++) view = camera.update(foot(0), frame);
    expect(view.zoom).toBe(CAMERA_ZOOM);
  });

  it('scales the dynamic zoom under free look, and hands it back on release', () => {
    const driving = (v: number) => ({ ...foot(0), velocityMs: v, vehicleWeight: 1 });
    const settle = (camera: FollowCamera, v: number) => {
      let view = camera.update(driving(v), frame);
      for (let i = 0; i < 900; i++) view = camera.update(driving(v), frame);
      return view.zoom;
    };
    const camera = new FollowCamera();
    camera.mode = 'dynamic';
    camera.snapTo(driving(0));
    const own = settle(camera, 0);
    camera.freeLook = true;
    camera.stepManualZoom(-3);
    const scaled = settle(camera, 0);
    expect(scaled).toBeCloseTo(own / 1.08 ** 3, 3);
    // Still dynamic underneath: speed still pulls it back.
    expect(settle(camera, 40)).toBeLessThan(scaled);
    // Released, it eases back to the mode's own zoom, and the next look starts clean.
    camera.freeLook = false;
    expect(settle(camera, 0)).toBeCloseTo(own, 3);
    camera.freeLook = true;
    expect(settle(camera, 0)).toBeCloseTo(own, 3);
  });

  it('centres the car under free look, whichever mode is underneath', () => {
    for (const mode of ['default', 'dynamic'] as const) {
      const camera = new FollowCamera();
      camera.mode = mode;
      camera.freeLook = true;
      camera.setCursor(0, 0);
      const car = { ...foot(100), velocityMs: 0, vehicleWeight: 1 };
      camera.snapTo(car);
      const view = camera.update(car, frame);
      expect(Math.abs(metresToPixels(100) - view.scrollX - NATIVE_WIDTH / 2), mode).toBeLessThan(2);
    }
  });

  it('zooms by ratio, so a notch feels the same anywhere in the range', () => {
    const camera = new FollowCamera();
    camera.freeLook = true;
    camera.snapTo(foot(0));
    camera.stepManualZoom(1);
    let view = camera.update(foot(0), frame);
    for (let i = 0; i < 900; i++) view = camera.update(foot(0), frame);
    expect(view.zoom).toBeCloseTo(1.08, 3);
  });
});

describe('dynamic mode', () => {
  const car = (velocityMs: number, extra: Partial<CameraTarget> = {}): CameraTarget => ({
    positionM: 50,
    velocityMs,
    altitudeM: 0,
    facing: 1,
    vehicleWeight: 1,
    dynamics: { engineRpm: 3000, redlineRpm: 7000, throttle: 0, clutchEngagement: 1, slipRatio: 0 },
    ...extra,
  });

  const zoomOf = (target: CameraTarget, acceleration = 0, kick = 0) =>
    dynamicZoomFor(driveSignals(target, acceleration, kick));
  const shakeOf = (target: CameraTarget, acceleration = 0, kick = 0) =>
    shakeAmplitudeFor(driveSignals(target, acceleration, kick));
  const floored = (throttle = 1) => ({
    engineRpm: 5000,
    redlineRpm: 7000,
    throttle,
    clutchEngagement: 1,
    slipRatio: 0,
  });

  const kmh = (value: number) => value / 3.6;

  it('is set mainly by speed: close at rest, at the cap at full speed', () => {
    expect(zoomOf(car(0))).toBeCloseTo(CAMERA_DYNAMIC_REST_ZOOM, 6);
    expect(zoomOf(car(kmh(360)))).toBeCloseTo(CAMERA_DYNAMIC_ZOOM_MIN, 6);
    for (let v = 0; v < 100; v += 5) expect(zoomOf(car(v + 5))).toBeLessThan(zoomOf(car(v)));
  });

  it('pulls back progressively, most of it in the upper speeds', () => {
    const early = zoomOf(car(0)) - zoomOf(car(kmh(100)));
    const late = zoomOf(car(kmh(200))) - zoomOf(car(kmh(300)));
    expect(late).toBeGreaterThan(early);
    // Moving from the first few km/h, so a town drive is not static.
    expect(zoomOf(car(kmh(50)))).toBeLessThan(zoomOf(car(0)) - 0.03);
    expect(speedPullBack(0)).toBe(0);
    expect(speedPullBack(1)).toBe(1);
  });

  it('lets the driver nudge it, never by as much as speed moves it', () => {
    const at100 = zoomOf(car(kmh(100)));
    const speedStep = at100 - zoomOf(car(kmh(200)));
    const pushing = zoomOf(car(kmh(100), { dynamics: floored() }), 4);
    const braking = zoomOf(car(kmh(100)), -8);
    expect(pushing).toBeLessThan(at100);
    expect(braking).toBeGreaterThan(at100);
    expect(at100 - pushing).toBeLessThan(speedStep);
    expect(braking - at100).toBeLessThan(speedStep);
  });

  it('never pulls back past its own cap, whatever the car is doing', () => {
    for (let v = -110; v <= 110; v += 7) {
      for (const throttle of [0, 1]) {
        for (const clutchEngagement of [0, 1]) {
          const dynamics = { engineRpm: 7000, redlineRpm: 7000, throttle, clutchEngagement, slipRatio: 1 };
          for (const acceleration of [-15, 0, 15]) {
            for (const kick of [0, 1]) {
              const zoom = zoomOf(car(v, { dynamics }), acceleration, kick);
              expect(zoom).toBeGreaterThanOrEqual(CAMERA_DYNAMIC_ZOOM_MIN);
              expect(zoom).toBeLessThanOrEqual(CAMERA_ZOOM_MAX);
            }
          }
        }
      }
    }
    expect(CAMERA_DYNAMIC_ZOOM_MIN).toBeGreaterThan(CAMERA_ZOOM_MIN);
  });

  it('trembles progressively with speed: still in town, soft on the motorway, violent at the top', () => {
    expect(shakeOf(car(0))).toBe(0);
    expect(shakeOf(car(kmh(50)))).toBeLessThan(0.5); // rounds away to nothing
    expect(shakeOf(car(kmh(100)))).toBeLessThan(1);
    expect(shakeOf(car(kmh(200)))).toBeLessThan(CAMERA_SHAKE_MAX_PX * 0.35);
    expect(shakeOf(car(kmh(300)))).toBeGreaterThan(CAMERA_SHAKE_MAX_PX * 0.6);
    expect(shakeOf(car(kmh(360)))).toBeCloseTo(CAMERA_SHAKE_MAX_PX, 6);
    // Progressive: the second hundred adds more than the first, the third more than that.
    const d1 = shakeOf(car(kmh(100))) - shakeOf(car(0));
    const d2 = shakeOf(car(kmh(200))) - shakeOf(car(kmh(100)));
    const d3 = shakeOf(car(kmh(300))) - shakeOf(car(kmh(200)));
    expect(d2).toBeGreaterThan(d1);
    expect(d3).toBeGreaterThan(d2);
  });

  it('trembles faster the faster it goes', () => {
    const rate = (v: number) => shakeRateFor(driveSignals(car(v), 0));
    expect(rate(kmh(360))).toBeGreaterThan(rate(kmh(200)));
    expect(rate(kmh(200))).toBeGreaterThan(rate(kmh(50)));
    expect(rate(kmh(360)) / rate(0)).toBeCloseTo(6, 6);
  });

  it('adds a felt but smaller shake for what the driver does', () => {
    const at100 = shakeOf(car(kmh(100)));
    expect(shakeOf(car(kmh(100)), -8)).toBeGreaterThan(at100 + 1); // a hard stop
    expect(shakeOf(car(kmh(100)), 0, 1)).toBeGreaterThan(at100 + 0.8); // a gear change
    expect(shakeOf(car(kmh(100), { dynamics: floored() }), 4)).toBeGreaterThan(at100 + 0.5); // flooring it
    // Nothing a driver does at 100 km/h shakes it like 330 km/h does.
    const everything = shakeOf(car(kmh(100), { dynamics: { ...floored(), slipRatio: 1 } }), -8, 1);
    expect(everything).toBeLessThan(shakeOf(car(kmh(330))));
  });

  it('ignores revving in neutral: nothing reaches the wheels', () => {
    const revving = (gear: number) =>
      car(0, { dynamics: { engineRpm: 6500, redlineRpm: 7000, throttle: 1, clutchEngagement: 1, slipRatio: 0, gear } });
    expect(driveSignals(revving(0), 0).push).toBe(0);
    // No pull-back at all: the limiter may tighten it a touch, never loosen it.
    expect(zoomOf(revving(0))).toBeGreaterThanOrEqual(zoomOf(car(0)));
    expect(shakeOf(revving(0))).toBe(0);
    // The same pedal in first gear, clutch up, is a launch.
    expect(driveSignals(revving(1), 0).push).toBeGreaterThan(0);
    expect(zoomOf(revving(1))).toBeLessThan(zoomOf(revving(0)));
  });

  it('never shakes the world for walking', () => {
    const walker = car(6, { vehicleWeight: 0, dynamics: null });
    expect(shakeOf(walker, 5)).toBe(0);
  });

  it('kicks on a gear change and lets it die away', () => {
    const camera = new FollowCamera();
    camera.mode = 'dynamic';
    const inGear = (gear: number) => car(20, { dynamics: { ...floored(0), gear } });
    camera.snapTo(inGear(2));
    const settled = camera.update(inGear(2), frame);
    const changed = camera.update(inGear(3), frame);
    let later = changed;
    for (let i = 0; i < 60; i++) later = camera.update(inGear(3), frame);
    // The kick pulls the zoom target back; the zoom eases toward it, so compare the trend.
    expect(changed.zoom).toBeLessThanOrEqual(settled.zoom);
    expect(later.zoom).toBeGreaterThan(changed.zoom - 0.5);
  });

  it('keeps the shake whole-pixel and the window inside what is drawn', () => {
    // Floored at 85 m/s the zoom is below 1, so this exercises the overscan and the headroom.
    const flooredCar = (extra: Partial<CameraTarget> = {}) =>
      car(85, { dynamics: { engineRpm: 5000, redlineRpm: 7000, throttle: 1, clutchEngagement: 1, slipRatio: 0 }, ...extra });
    const camera = new FollowCamera();
    camera.mode = 'dynamic';
    camera.snapTo(flooredCar());
    const overscan = zoomOverscanPx(NATIVE_WIDTH);
    const headroom = zoomHeadroomPx(NATIVE_HEIGHT);
    let zoomedOut = false;
    for (let i = 0; i < 300; i++) {
      // Gaining 3 m/s^2, as a floored car does.
      const view = camera.update(
        flooredCar({ positionM: 50 + i * 0.75, velocityMs: 85 + (i * 3) / 60, screenYPx: 200 + (i % 50) * 10 }),
        frame,
      );
      zoomedOut ||= view.zoom < 1;
      expect(Number.isInteger(view.shakeX)).toBe(true);
      expect(Number.isInteger(view.shakeY)).toBe(true);
      expect(view.viewX).toBeGreaterThanOrEqual(-overscan - 1e-6);
      expect(view.viewX + NATIVE_WIDTH / view.zoom).toBeLessThanOrEqual(NATIVE_WIDTH + overscan + 1e-6);
      expect(view.viewY).toBeGreaterThanOrEqual(-headroom - 1e-6);
      // Never below the floor, which with no floor given is the bottom of the frame.
      expect(view.viewY + NATIVE_HEIGHT / view.zoom).toBeLessThanOrEqual(NATIVE_HEIGHT + 1e-6);
      expect(view.wind).toBeGreaterThan(0);
    }
    expect(zoomedOut).toBe(true);
  });

  it('keeps the body in place and the floor down when zoomed out', () => {
    const camera = new FollowCamera();
    camera.freeLook = true;
    camera.stepManualZoom(-100);
    const still = car(0, { dynamics: null });
    camera.snapTo(still);
    let view = camera.update(still, frame);
    for (let i = 0; i < 900; i++) view = camera.update(still, frame);
    expect(view.zoom).toBeCloseTo(CAMERA_ZOOM_MIN, 3);
    // The window is wider and taller than the frame, and extends above its top.
    expect(view.viewY).toBeLessThan(0);
    expect(view.viewX).toBeLessThan(0);
  });

  it('streams the whole window when zoomed out', () => {
    const camera = new FollowCamera();
    const range = camera.visibleRangeM(metresToPixels(100), { viewX: -400, zoom: 0.6 });
    expect(range.fromM).toBeCloseTo(100 - 400 / 64, 6);
    expect(range.toM - range.fromM).toBeCloseTo(NATIVE_WIDTH / 0.6 / 64, 6);
  });

  it('follows the body up and down while zoomed in', () => {
    const at = (screenYPx: number) => {
      const camera = new FollowCamera();
      camera.mode = 'dynamic';
      camera.snapTo(car(0, { screenYPx }));
      let view = camera.update(car(0, { screenYPx }), frame);
      for (let i = 0; i < 240; i++) view = camera.update(car(0, { screenYPx }), frame);
      return view;
    };
    const upper = at(650);
    const lower = at(750);
    expect(upper.viewY).toBeLessThan(lower.viewY);
    // Held low, so the view looks up: the body lands on its row, where the frame allows it.
    const row = NATIVE_HEIGHT * CAMERA_DYNAMIC_BODY_ROW;
    expect(Math.abs(lower.zoom * (750 - lower.viewY) - row)).toBeLessThan(3);
    expect(row).toBeGreaterThan(NATIVE_HEIGHT / 2);
    // Near the top of the frame it keeps looking up, into the drawn headroom above it...
    expect(at(20).viewY).toBeLessThan(0);
    // ...and stops at the headroom rather than leaving what is drawn.
    expect(at(-5000).viewY).toBeGreaterThanOrEqual(-zoomHeadroomPx(NATIVE_HEIGHT));
  });

  it('never moves vertically in the default mode', () => {
    const camera = new FollowCamera();
    camera.snapTo(car(0, { screenYPx: 300 }));
    expect(camera.update(car(0, { screenYPx: 300 }), frame).viewY).toBe(0);
  });

  it('leans up and down toward the cursor under free look', () => {
    const lean = (y: number) => {
      const camera = new FollowCamera();
      camera.freeLook = true;
      camera.stepManualZoom(20);
      camera.setCursor(0, y);
      camera.snapTo(car(0, { screenYPx: 600 }));
      let view = camera.update(car(0, { screenYPx: 600 }), frame);
      for (let i = 0; i < 600; i++) view = camera.update(car(0, { screenYPx: 600 }), frame);
      return view;
    };
    const up = lean(-1);
    const down = lean(1);
    expect(up.viewY).toBeLessThan(down.viewY);
    // The body stays on screen both ways.
    for (const view of [up, down]) {
      const screenY = view.zoom * (600 - view.viewY);
      expect(screenY).toBeGreaterThan(0);
      expect(screenY).toBeLessThan(NATIVE_HEIGHT);
    }
  });

  it('applies decaying impulse shake and respects shakeEnabled', () => {
    const camera = new FollowCamera();
    camera.snapTo(car(0));
    camera.addImpulseShake(8, 0.2);

    let maxShake = 0;
    for (let i = 0; i < 12; i++) {
      const view = camera.update(car(0), frame);
      maxShake = Math.max(maxShake, Math.abs(view.shakeX), Math.abs(view.shakeY));
    }
    expect(maxShake).toBeGreaterThan(0);

    // After duration elapses, shake decays cleanly back to zero.
    for (let i = 0; i < 20; i++) camera.update(car(0), frame);
    const settled = camera.update(car(0), frame);
    expect(settled.shakeX).toBe(0);
    expect(settled.shakeY).toBe(0);

    // When disabled via settings, impulse shake is suppressed.
    camera.shakeEnabled = false;
    camera.addImpulseShake(10, 0.3);
    const muted = camera.update(car(0), frame);
    expect(muted.shakeX).toBe(0);
    expect(muted.shakeY).toBe(0);
  });
});
