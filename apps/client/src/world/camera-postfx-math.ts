/**
 * Pure headless math for the camera PostFX pass (car-focused directional motion blur +
 * zoom-out adaptive edge smoothing).
 *
 * Kept separate from Phaser's WebGL runtime so every curve, threshold, and UV projection
 * is deterministic and directly unit-testable in Node.
 */

import { clamp01 } from '@carstasy/utilities';
import type { MotionBlurQuality } from '../game/player-settings.js';
import type { StreakWindow } from './speed-streaks.js';

/** Speed below which directional motion blur stays completely off, m/s (~54 km/h). */
export const MOTION_BLUR_MIN_SPEED_MS = 15;

/** Speed at which directional motion blur reaches full strength, m/s (~270 km/h). */
export const MOTION_BLUR_FULL_SPEED_MS = 75;

/** Peak horizontal blur span in native screen pixels per quality tier. */
export const MOTION_BLUR_MAX_PX: Readonly<Record<MotionBlurQuality, number>> = Object.freeze({
  off: 0,
  low: 11,
  high: 20,
});

/** Extra blur multiplier while a Carstasy surge is active. */
export const MOTION_BLUR_CARSTASY_BOOST = 1.25;

/** Zoom below which adaptive smooth minification & edge AA activate. */
export const EDGE_SMOOTH_ZOOM_THRESHOLD = 0.99;

/** Zoom at which adaptive edge smoothing reaches full strength. */
export const EDGE_SMOOTH_FULL_ZOOM = 0.78;

/** Minimum signed blur span (native pixels) above which the car silhouette mask updates. */
export const MOTION_BLUR_MASK_MIN_PX = 0.25;

/** Maximum simultaneous masked vehicles rendered into dedicated PostFX silhouette slots. */
export const MAX_BLUR_MASK_VEHICLES = 4;

/**
 * Whether the offscreen pixel-exact car mask should be rendered this frame.
 */
export function shouldUpdateCarMask(
  blurPx: number,
  inside: boolean,
  hasFocusCar: boolean,
): boolean {
  return !inside && hasFocusCar && Math.abs(blurPx) > MOTION_BLUR_MASK_MIN_PX;
}

/**
 * WebGL framebuffer UV rectangle (`uMin, vBottom, uMax, vTop`) covering a car's offscreen
 * sprite canvas (`canvasW × canvasH`, anchored at `originX, originY`) positioned at
 * `(originLayoutX, originLayoutY)` in 1:1 layout pixels.
 *
 * Values are intentionally unclamped so the shader maps screen UVs linearly into the car's
 * offscreen texture even if a bumper extends slightly past a viewport edge.
 */
export interface CarMaskRectUv {
  readonly uMin: number;
  readonly vBottom: number;
  readonly uMax: number;
  readonly vTop: number;
}

export function computeCarMaskRectUv(
  originLayoutX: number,
  originLayoutY: number,
  canvasW: number,
  canvasH: number,
  originX: number,
  originY: number,
  view: StreakWindow,
  surfaceW: number,
  surfaceH: number,
): CarMaskRectUv {
  const safeW = Math.max(1, surfaceW);
  const safeH = Math.max(1, surfaceH);
  const left = originLayoutX - originX;
  const top = originLayoutY - originY;
  const right = left + canvasW;
  const bottom = top + canvasH;

  const uMin = ((left - view.viewX) * view.zoom) / safeW;
  const uMax = ((right - view.viewX) * view.zoom) / safeW;
  // WebGL V runs bottom (0) to top (1), opposite top-down layout Y.
  const vTop = 1 - ((top - view.viewY) * view.zoom) / safeH;
  const vBottom = 1 - ((bottom - view.viewY) * view.zoom) / safeH;

  return { uMin, vBottom, uMax, vTop };
}

/**
 * Signed horizontal motion blur span in native screen pixels (`0` when off/slow/indoors).
 * Sign matches travel direction so trails flow naturally behind passing scenery.
 */
export function computeMotionBlurPx(
  velocityMs: number,
  quality: MotionBlurQuality,
  carstasyActive: boolean,
  inside: boolean,
): number {
  if (inside || quality === 'off') return 0;
  const speed = Math.abs(velocityMs);
  if (speed <= MOTION_BLUR_MIN_SPEED_MS) return 0;

  const t = clamp01(
    (speed - MOTION_BLUR_MIN_SPEED_MS) / (MOTION_BLUR_FULL_SPEED_MS - MOTION_BLUR_MIN_SPEED_MS),
  );
  // Smooth progressive ramp (t^1.4) so town driving stays crisp and highway speeds glide.
  const curved = Math.pow(t, 1.4);
  const boost = carstasyActive ? MOTION_BLUR_CARSTASY_BOOST : 1;
  const magnitude = curved * MOTION_BLUR_MAX_PX[quality] * boost;
  return velocityMs >= 0 ? magnitude : -magnitude;
}

/**
 * Signed horizontal motion blur span for a vehicle moving at `vehicleVelocityMs` as seen
 * from a camera tracking `cameraVelocityMs`.
 *
 * Driven purely by relative velocity (`cameraVelocityMs - vehicleVelocityMs`):
 * - The focused car (`v_car == v_cam`) gets `0` (100% sharp).
 * - Another speeding car pacing at nearly the same speed (`|v_cam - v_car| <= min speed`)
 *   also gets `0` (sharp).
 * - A parked car (`v_car == 0`) matches the static road blur (`computeMotionBlurPx(v_cam)`).
 * - A slower, faster, or oncoming car blurs proportionally to its relative speed.
 */
export function computeRelativeMotionBlurPx(
  cameraVelocityMs: number,
  vehicleVelocityMs: number,
  quality: MotionBlurQuality,
  carstasyActive: boolean,
  inside: boolean,
): number {
  return computeMotionBlurPx(
    cameraVelocityMs - vehicleVelocityMs,
    quality,
    carstasyActive,
    inside,
  );
}

/** True when a projected car UV rectangle overlaps the visible `[0..1, 0..1]` framebuffer. */
export function isCarRectVisible(rect: CarMaskRectUv): boolean {
  return rect.uMax > 0 && rect.uMin < 1 && rect.vTop > 0 && rect.vBottom < 1;
}

/**
 * Whether a visible vehicle needs an offscreen mask slot this frame:
 * - The focused car needs one whenever the background is blurred (to keep it crisp).
 * - Any other vehicle needs one whenever its relative-speed blur differs meaningfully
 *   from the background's blur (parked cars match the background and need no slot).
 */
export function shouldMaskVehicle(
  isFocused: boolean,
  backgroundBlurPx: number,
  vehicleBlurPx: number,
  inside: boolean,
): boolean {
  if (inside) return false;
  if (isFocused) return Math.abs(backgroundBlurPx) > MOTION_BLUR_MASK_MIN_PX;
  return Math.abs(vehicleBlurPx - backgroundBlurPx) > MOTION_BLUR_MASK_MIN_PX;
}

/**
 * Whether loaded world textures should use `LINEAR` filtering to avoid nearest-neighbour
 * pixel dropping / shimmer while zoomed out below 1:1.
 */
export function shouldUseSmoothMinification(
  zoom: number,
  edgeSmoothingEnabled: boolean,
  inside: boolean,
): boolean {
  return edgeSmoothingEnabled && !inside && zoom < EDGE_SMOOTH_ZOOM_THRESHOLD;
}

/** Tolerance around whole-number presentation scales (1x, 2x, 3x) treated as exact integer. */
const INTEGER_SCALE_EPSILON = 0.015;

/** Subtle FXAA-lite edge smoothing baseline when browser/DPI scaling is fractional (e.g. 90%, 125%). */
export const FRACTIONAL_PRESENTATION_AA_STRENGTH = 0.55;

/**
 * Compute the physical-pixel-per-native-pixel presentation scale combining CSS canvas fit
 * (`displayWidth / surfaceWidth`) and browser/OS `devicePixelRatio` (browser zoom & DPI).
 */
export function computePresentationScale(
  displayWidth: number,
  surfaceWidth: number,
  devicePixelRatio: number,
): number {
  const cssScale = Math.max(1, displayWidth) / Math.max(1, surfaceWidth);
  const dpr = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  return cssScale * dpr;
}

/**
 * True when the browser is presenting the canvas at a non-integer scale (e.g. 90%, 110%,
 * 125%, 150% browser zoom, Windows 125% scaling, or a floored small window).
 */
export function isFractionalPresentationScale(presentationScale: number): boolean {
  if (!Number.isFinite(presentationScale) || presentationScale <= 0) return false;
  return Math.abs(presentationScale - Math.round(presentationScale)) > INTEGER_SCALE_EPSILON;
}

/**
 * Smooth `0..1` FXAA-lite edge smoothing strength when either:
 * - the in-game camera is zoomed out below `1.0x`, or
 * - the browser/OS presentation scale is fractional (e.g. 90% or 125% browser zoom).
 *
 * Returns `0` at exact integer presentation scale and `>= 0.99x` in-game zoom so 1:1
 * pixel art stays untouched.
 */
export function computeEdgeSmoothingStrength(
  zoom: number,
  edgeSmoothingEnabled: boolean,
  inside: boolean,
  presentationScale = 1,
): number {
  if (!edgeSmoothingEnabled || inside) return 0;

  let zoomStrength = 0;
  if (zoom < EDGE_SMOOTH_ZOOM_THRESHOLD) {
    const t = clamp01(
      (EDGE_SMOOTH_ZOOM_THRESHOLD - zoom) / (EDGE_SMOOTH_ZOOM_THRESHOLD - EDGE_SMOOTH_FULL_ZOOM),
    );
    // Smoothstep for zero visible pop when crossing the 0.99x boundary.
    zoomStrength = t * t * (3 - 2 * t);
  }

  const presentationStrength = isFractionalPresentationScale(presentationScale)
    ? FRACTIONAL_PRESENTATION_AA_STRENGTH
    : 0;

  return Math.max(zoomStrength, presentationStrength);
}

/**
 * Convert a 1:1 layout-frame vertical coordinate `layoutY` (top-down native pixels) into
 * WebGL framebuffer UV `v` (`0` = bottom, `1` = top), accounting for camera zoom & pan.
 */
export function layoutYToGlV(
  layoutY: number,
  view: StreakWindow,
  surfaceH: number,
): number {
  const screenY = (layoutY - view.viewY) * view.zoom;
  return clamp01(1 - screenY / Math.max(1, surfaceH));
}

/**
 * Convert a world-scene screen-space anchor (e.g. active car body centre) into WebGL
 * framebuffer UV coordinates (`u` left->right `0..1`, `v` bottom->top `0..1`), accounting
 * for the camera's zoom window (`viewX`, `viewY`, `zoom`).
 */
export function computeFocusUv(
  worldX: number,
  worldY: number,
  view: StreakWindow,
  surfaceW: number,
  surfaceH: number,
): { u: number; v: number } {
  const screenX = (worldX - view.viewX) * view.zoom;
  return {
    u: clamp01(screenX / Math.max(1, surfaceW)),
    v: layoutYToGlV(worldY, view, surfaceH),
  };
}
