/**
 * The follow camera (P1-T15).
 *
 * There is **no dynamic zoom** (CLAUDE.md §3). Pulling back at speed is the obvious
 * way to show more road, and it is exactly what breaks the pixel grid: any zoom other
 * than 1 puts a one-pixel line on a fractional number of device pixels. So speed is
 * communicated by shifting the camera *forward* instead — the faster you go, the more
 * of the road ahead is on screen and the less of the road behind.
 *
 * Two rules keep the art crisp, and they are easy to get backwards:
 *
 * - Smoothing is applied to the **target**, never to the final position. Smoothing a
 *   snapped value re-introduces the fractional offset the snap removed.
 * - The value handed to the renderer is snapped to whole native pixels, always.
 *
 * The smoothing here uses `Math.exp`, which is fine: this is presentation, not
 * simulation, and the camera is never part of the state the server arbitrates.
 */

import {
  CAMERA_FOLLOW_SMOOTHING,
  CAMERA_LOOKAHEAD_FULL_SPEED_MS,
  CAMERA_LOOKAHEAD_MAX_PX,
  CAMERA_LOOKAHEAD_SMOOTHING,
  PIXELS_PER_METER,
  metresToPixels,
} from '@carstasy/game-data';
import { clamp01, expDamp, snapToPixel } from '@carstasy/utilities';
import { surfaceHeight, surfaceWidth } from './viewport.js';

export interface CameraTarget {
  /** World position of the followed entity, metres. */
  positionM: number;
  /** Signed velocity, m/s. Sign gives the direction to look. */
  velocityMs: number;
  /** Ground height at the target, metres. */
  altitudeM: number;
  /** Which way the followed entity is pointing, 1 for right, -1 for left. */
  facing: number;
}

export interface CameraState {
  /** Un-snapped scroll position in native pixels. Smoothing acts on this. */
  readonly targetX: number;
  readonly targetY: number;
  /** Current look-ahead offset in native pixels, smoothed. */
  readonly lookAheadPx: number;
  /** Snapped scroll position, the only value the renderer should use. */
  readonly scrollX: number;
  readonly scrollY: number;
}

export interface CameraOptions {
  /**
   * Native pixels from the left edge where the followed entity sits at rest, when
   * facing right.
   *
   * Defaults to a third of the *current* frame rather than a fixed number, because the
   * frame follows the window (`game/viewport.ts`). A fixed anchor on a wider frame
   * would leave the car closer and closer to the left edge as the window grew, which is
   * the opposite of what showing more road should do.
   */
  restAnchorX?: number;
  /** Native pixels from the top edge for the ground line. */
  groundAnchorY?: number;
  /** Clamp scroll to the world, when the region extent is known. */
  worldMinM?: number;
  worldMaxM?: number;
}

/**
 * Look-ahead offset in native pixels for a given speed.
 *
 * Ramps with the square root of normalised speed rather than linearly, so the shift is
 * noticeable at ordinary road speeds instead of only appearing near the top end —
 * where a linear ramp puts almost all of its travel.
 */
export function lookAheadForSpeed(velocityMs: number): number {
  const normalised = clamp01(Math.abs(velocityMs) / CAMERA_LOOKAHEAD_FULL_SPEED_MS);
  const eased = Math.sqrt(normalised);
  const magnitude = eased * CAMERA_LOOKAHEAD_MAX_PX;
  return velocityMs < 0 ? -magnitude : magnitude;
}

export class FollowCamera {
  private targetX = 0;
  private targetY = 0;
  private lookAheadPx = 0;
  private readonly fixedRestAnchorX: number | null;
  private readonly fixedGroundAnchorY: number | null;
  private readonly worldMinM: number | null;
  private readonly worldMaxM: number | null;
  private initialised = false;

  constructor(options: CameraOptions = {}) {
    this.fixedRestAnchorX = options.restAnchorX ?? null;
    this.fixedGroundAnchorY = options.groundAnchorY ?? null;
    this.worldMinM = options.worldMinM ?? null;
    this.worldMaxM = options.worldMaxM ?? null;
  }

  /**
   * A third in from the left leaves most of the frame as road ahead, which is where a
   * driver looks. Read per call, not cached, so it tracks a resized window.
   */
  private get restAnchorX(): number {
    return this.fixedRestAnchorX ?? Math.round(surfaceWidth() / 3);
  }

  /** Ground low on the screen: the interesting things are above it. */
  private get groundAnchorY(): number {
    return this.fixedGroundAnchorY ?? Math.round(surfaceHeight() * 0.72);
  }

  /** Jump straight to the target without smoothing, e.g. on spawn or a scene change. */
  snapTo(target: CameraTarget): void {
    this.lookAheadPx = lookAheadForSpeed(target.velocityMs);
    this.targetX = this.desiredX(target);
    this.targetY = this.desiredY(target);
    this.initialised = true;
  }

  private desiredX(target: CameraTarget): number {
    const anchorX = target.facing === -1 ? surfaceWidth() - this.restAnchorX : this.restAnchorX;
    return metresToPixels(target.positionM) - anchorX + this.lookAheadPx;
  }

  private desiredY(target: CameraTarget): number {
    return -this.groundAnchorY - metresToPixels(target.altitudeM);
  }

  /**
   * Advance the camera. `deltaSeconds` is real frame time: the camera is presentation,
   * so it moves with the display rather than with the simulation clock.
   */
  update(target: CameraTarget, deltaSeconds: number): CameraState {
    if (!this.initialised) this.snapTo(target);

    // Look-ahead is smoothed separately and more slowly than the follow itself.
    // Sharing one rate makes the camera lurch on every throttle lift, because the
    // offset then chases speed as fast as it chases position.
    this.lookAheadPx = expDamp(
      this.lookAheadPx,
      lookAheadForSpeed(target.velocityMs),
      CAMERA_LOOKAHEAD_SMOOTHING,
      deltaSeconds,
    );

    this.targetX = expDamp(this.targetX, this.desiredX(target), CAMERA_FOLLOW_SMOOTHING, deltaSeconds);
    this.targetY = expDamp(this.targetY, this.desiredY(target), CAMERA_FOLLOW_SMOOTHING, deltaSeconds);

    let scrollX = this.targetX;
    if (this.worldMinM !== null) {
      scrollX = Math.max(scrollX, metresToPixels(this.worldMinM));
    }
    if (this.worldMaxM !== null) {
      scrollX = Math.min(scrollX, metresToPixels(this.worldMaxM) - surfaceWidth());
    }

    return {
      targetX: this.targetX,
      targetY: this.targetY,
      lookAheadPx: this.lookAheadPx,
      // Snapped last, and only here. Everything above works in continuous space.
      scrollX: snapToPixel(scrollX),
      scrollY: snapToPixel(this.targetY),
    };
  }

  /** World metres currently visible, for chunk streaming in P2-T5. */
  visibleRangeM(scrollX: number): { fromM: number; toM: number } {
    return {
      fromM: scrollX / PIXELS_PER_METER,
      toM: (scrollX + surfaceWidth()) / PIXELS_PER_METER,
    };
  }
}
