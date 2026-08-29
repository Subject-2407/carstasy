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
import { snapToPixel } from '@carstasy/utilities';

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
