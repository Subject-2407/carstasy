/**
 * World metres to pixels, in one place.
 *
 * There are three vertical quantities in this game and they do not point the same way,
 * which is exactly the kind of thing that produces a bug nobody can see the shape of:
 *
 * - `lateralM` is depth across the scene, **down-positive**. Bigger is nearer the
 *   camera. It is which lane or pavement something is on.
 * - `altitudeM` is height above the ground plane, **up-positive**. A ramp, a bridge.
 * - Screen y is down-positive.
 *
 * So a world-space object sits at `lateral - altitude` pixels, and every one of those
 * signs is a separate opportunity to be wrong. Converting anywhere else is how a road
 * ends up five hundred pixels below the viewport, which the Phase 1 scene's comments
 * record happening.
 *
 * **The ground plane's screen row is the container's job, not this module's.** Every
 * world-space object — street, buildings, avatar, car, the inside of a garage — is
 * positioned in plain world pixels, and whatever container holds it is placed at
 * `GROUND_SCREEN_Y`. Adding the ground row here as well was the first version, and it
 * double-counted the moment anything was drawn into a container that already carried
 * it. One rule, applied in one place, is the only version that survives a second
 * coordinate space turning up.
 *
 * Depth ordering falls out of the same number for free, and that is worth more than it
 * looks: sorting by `lateralM` means a car in the near lane draws over one in the far
 * lane, an avatar on the far pavement draws behind the traffic, and nothing has to
 * maintain a table of what goes in front of what.
 */

import { NATIVE_HEIGHT, PIXELS_PER_METER, metresToPixels } from '@carstasy/game-data';
import { lerp, snapToPixel } from '@carstasy/utilities';

/**
 * Screen row the ground plane — world y of zero — is drawn at, in native pixels.
 *
 * Low, because the interesting things are above it: the road, the pavements and the
 * near lane occupy the space below, and the buildings, the skyline and the sky get
 * everything above. Applied to the *container*, once.
 */
export const GROUND_SCREEN_Y = Math.round(NATIVE_HEIGHT * 0.6);

/** A point in the world, as the renderer needs it. */
export interface WorldPoint {
  /** Along the street, metres. */
  xM: number;
  /** Across the scene, metres. Down-positive, toward the camera. */
  lateralM: number;
  /** Above the ground plane, metres. Up-positive. */
  altitudeM?: number;
}

/** Vertical position inside a world-space container, un-snapped. */
export function localY(point: Pick<WorldPoint, 'lateralM' | 'altitudeM'>): number {
  return metresToPixels(point.lateralM) - metresToPixels(point.altitudeM ?? 0);
}

/** Horizontal position inside a world-space container, un-snapped. */
export function localX(point: Pick<WorldPoint, 'xM'>): number {
  return metresToPixels(point.xM);
}

/** Both, snapped to whole pixels — the only form that should reach a display object. */
export function localPosition(point: WorldPoint): { x: number; y: number } {
  return { x: snapToPixel(localX(point)), y: snapToPixel(localY(point)) };
}

/**
 * The camera state a moving entity needs to place itself without jittering against it.
 *
 * `targetX`/`targetY` are the camera's continuous, un-snapped position; `scrollX`/
 * `scrollY` are the whole-pixel value actually applied to the world containers.
 */
export interface CameraSnapshot {
  targetX: number;
  targetY: number;
  scrollX: number;
  scrollY: number;
}

/**
 * Both, snapped *relative to the camera*, for anything that moves under its own
 * simulation rather than sitting still in the world.
 *
 * `localPosition` rounds a world position on its own, which is exactly right for
 * static scenery: the camera's own rounding is the only one in the chain, every fixed
 * object shares it, and the whole world quantises together — invisibly, because
 * nothing moves relative to anything else.
 *
 * A moving entity is different. Its world position and the camera's rounded (and,
 * while following, lagged) scroll are two *independently* rounded numbers, and they
 * drift apart from each other as both change — occasionally by a whole pixel, in
 * either direction, at a moment that depends on both. The faster the entity moves the
 * more often that happens, which is why it reads as the car vibrating against a
 * background that is not: the background shares the one camera rounding uniformly,
 * and the car does not. Rounding the entity's position *relative to the camera's own
 * un-snapped target* instead removes the second rounding: the container the entity
 * sits in still carries the camera's ordinary snapped offset (`scrollX`/`scrollY`),
 * and adding it back here only changes how the entity's own local position composes
 * with that offset, not what the offset is.
 */
export function localPositionOnCamera(
  point: WorldPoint,
  camera: CameraSnapshot,
): { x: number; y: number } {
  return {
    x: camera.scrollX + snapToPixel(localX(point) - camera.targetX),
    y: camera.scrollY + snapToPixel(localY(point) - camera.targetY),
  };
}

/** The fields of a moving sim state that render-time interpolation blends. */
export interface InterpolatablePose {
  positionM: number;
  lateralM: number;
  altitudeM: number;
}

/**
 * Past this many metres of change between two ticks, treat it as a teleport rather
 * than motion and show the current tick outright.
 *
 * Spawning, boarding or leaving a car, and walking through a door all move an entity
 * many times further than this in one tick; nothing that is actually driving or
 * walking ever does, even at the fastest gear and the shortest tick.
 */
const TELEPORT_THRESHOLD_M = 3;

/**
 * Blend a render-time pose between the last two simulated ticks.
 *
 * The simulation advances in whole fixed-length ticks (60 Hz); the display does not,
 * and the two line up only by coincidence. Drawing the latest tick's position outright
 * means an entity holds still for however many render frames land between ticks and
 * then jumps to the next one — smooth exactly at 60 Hz and visibly stepped at any
 * higher refresh rate. Blending by the fixed-step clock's leftover fraction
 * (`FixedStepClock.alpha`) instead means every render frame shows *somewhere between*
 * the last two simulated positions, which is where the entity actually is by the time
 * that frame reaches the screen.
 *
 * A jump past `TELEPORT_THRESHOLD_M` skips the blend and shows `current` straight
 * away — sliding an entity across a teleport over one frame would look like the exact
 * bug this function exists to prevent, just on a much larger scale.
 */
export function interpolatePose(
  previous: InterpolatablePose,
  current: InterpolatablePose,
  alpha: number,
): InterpolatablePose {
  const teleported =
    Math.abs(current.positionM - previous.positionM) > TELEPORT_THRESHOLD_M ||
    Math.abs(current.lateralM - previous.lateralM) > TELEPORT_THRESHOLD_M ||
    Math.abs(current.altitudeM - previous.altitudeM) > TELEPORT_THRESHOLD_M;
  if (teleported) return current;

  return {
    positionM: lerp(previous.positionM, current.positionM, alpha),
    lateralM: lerp(previous.lateralM, current.lateralM, alpha),
    altitudeM: lerp(previous.altitudeM, current.altitudeM, alpha),
  };
}

/**
 * Draw depth for something at a given lateral position.
 *
 * Scaled by a hundred so a caller can nudge a few steps either way — a shadow under a
 * car, smoke over it — without ever reaching the next centimetre of depth. Offset so
 * the negative lateral positions that pavements and building frontages live at still
 * come out positive, because a negative depth is one more thing to reason about.
 */
export function depthFor(lateralM: number, bias = 0): number {
  return Math.round((lateralM + 32) * 100) + bias;
}

/** Depth biases within one lateral position, so a lane's parts stack predictably. */
export const DEPTH_BIAS = Object.freeze({
  /** Road surface, under everything else at its depth. */
  surface: -40,
  /** Lane markings and crossings, painted on the surface. */
  marking: -30,
  /** Kerbs and pavement. */
  kerb: -20,
  /** A building standing on the ground at this depth. */
  building: -10,
  /** Props: lights, poles, signs. */
  prop: 0,
  /** Vehicles and avatars. */
  entity: 10,
  /** Effects over an entity. */
  effect: 20,
});

/**
 * Native pixels per metre, re-exported.
 *
 * Here so a renderer that already imports this module for the conversions does not
 * also reach into `game-data` for the scale and risk someone writing 16.
 */
export { PIXELS_PER_METER, metresToPixels };
