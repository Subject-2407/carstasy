/**
 * Parallax layout: where each layer draws, in whole native pixels (P2-T4).
 *
 * Pure arithmetic, no Phaser. The renderer next door binds these numbers to display
 * objects; keeping the arithmetic separate is what makes it testable, and it is also
 * the clearest possible statement of **invariant 9** — every function here takes a
 * camera position and a layer, and not one of them can see an entity's coordinates.
 * Parallax moves artwork. It does not move the world.
 *
 * Everything comes out snapped to whole pixels. A layer at factor 0.3 lands on a
 * fractional offset for almost every camera position, and an unsnapped tile sprite
 * shimmers along its whole length as the camera drifts — the exact artefact the
 * nearest-neighbour contract exists to prevent (SRS §30A.5).
 */

import { GAMEPLAY_PARALLAX_FACTOR, isForeground } from '@carstasy/region-schema';
import { surfaceHeight, surfaceWidth } from './viewport.js';
import type { ParallaxLayer } from '@carstasy/region-schema';
import type { ParallaxLayerId } from '@carstasy/shared-types';
import { normalizeZero, snapToPixel } from '@carstasy/utilities';

/**
 * Phaser depth spacing between layers.
 *
 * Wide on purpose. A scene needs to order things *within* a layer — road under
 * markings under vehicles under smoke — and a step of 1000 gives it room to do that
 * with plain small numbers, without ever colliding with the layer above.
 */
export const LAYER_DEPTH_STEP = 1000;

export interface ParallaxPlacement {
  id: ParallaxLayerId;
  /** Phaser depth for everything drawn on this layer. */
  depth: number;
  /**
   * Where this layer's origin sits on screen, native pixels, already snapped.
   *
   * Add an object's *world* pixel position to this to get its screen position. The
   * world position is never modified.
   */
  offsetX: number;
  offsetY: number;
  /**
   * Scroll offset for tiling artwork, native pixels, already snapped.
   *
   * The negation of `offsetX`, because a tile sprite is pinned to the viewport and
   * its texture slides the other way.
   */
  tileOffsetX: number;
  tileOffsetY: number;
  /** Whether this layer draws in front of gameplay entities (SRS §30A.8). */
  foreground: boolean;
}

/** Layers in draw order, back to front. */
export function sortedLayers(layers: readonly ParallaxLayer[]): readonly ParallaxLayer[] {
  return [...layers].sort((a, b) => a.depth - b.depth);
}

/** The Phaser depth a layer's contents are drawn at. */
export function layerDepth(layer: ParallaxLayer): number {
  return layer.depth * LAYER_DEPTH_STEP;
}

/** Vertical parallax is opt-in; a layer that declares none is fixed vertically. */
export function verticalFactor(layer: ParallaxLayer): number {
  return layer.verticalFactor ?? 0;
}

/**
 * How far a drifting layer's texture has slid by a given elapsed time, whole pixels.
 *
 * Snapped, not accumulated: computed from the total elapsed time on every call rather
 * than added to a running float. A per-frame `offset += rate * delta` on a rate of a
 * few pixels a second drifts out of step with real time as frame deltas vary, and
 * rounding a running total re-rounds an already-rounded value — this way the drift is
 * an exact function of elapsed seconds and lands on the same pixel however the frames
 * happened to fall.
 */
export function layerDriftPx(layer: ParallaxLayer, elapsedSeconds: number): number {
  return normalizeZero(snapToPixel((layer.driftPxPerSecond ?? 0) * elapsedSeconds));
}

/** Where one layer sits for a given camera position and elapsed time. */
export function placeLayer(
  layer: ParallaxLayer,
  cameraXPx: number,
  cameraYPx: number,
  elapsedSeconds = 0,
): ParallaxPlacement {
  /*
   * `normalizeZero` is not fussiness. Negating a product with a zero factor gives
   * `-0`, which compares equal to `0` everywhere except where it matters: it survives
   * into a display object's position, into a serialized frame, and into any `Object.is`
   * comparison a cache or a dirty check happens to use.
   */
  const offsetX = normalizeZero(snapToPixel(-cameraXPx * layer.factor));
  const offsetY = normalizeZero(snapToPixel(-cameraYPx * verticalFactor(layer)));
  return {
    id: layer.id,
    depth: layerDepth(layer),
    offsetX,
    offsetY,
    /*
     * Drift is added to the tile offset only, never to `offsetX`. A drifting layer's
     * *artwork* slides; its placed objects do not, or a cloud layer that also held a
     * building would walk the building down the street.
     */
    tileOffsetX: normalizeZero(-offsetX + layerDriftPx(layer, elapsedSeconds)),
    tileOffsetY: normalizeZero(-offsetY),
    foreground: isForeground(layer),
  };
}

/** Where every layer sits, in draw order. */
export function layoutParallax(
  layers: readonly ParallaxLayer[],
  cameraXPx: number,
  cameraYPx: number,
  elapsedSeconds = 0,
): readonly ParallaxPlacement[] {
  return sortedLayers(layers).map((layer) =>
    placeLayer(layer, cameraXPx, cameraYPx, elapsedSeconds),
  );
}

/**
 * The world-pixel range a layer must cover to fill the viewport.
 *
 * What culling on a slow layer needs. An object at world x `w` on a layer of factor
 * `f` appears at `w - cameraX * f`, so it is on screen exactly when `w` falls in
 * `[cameraX * f, cameraX * f + viewport]` — which for a distant layer is a *much*
 * narrower slice of the world than the camera's own range, and is why a skyline needs
 * so few tiles.
 */
export function layerCoverageRangePx(
  layer: ParallaxLayer,
  cameraXPx: number,
  viewportWidthPx: number = surfaceWidth(),
): { fromPx: number; toPx: number } {
  const from = cameraXPx * layer.factor;
  return { fromPx: from, toPx: from + viewportWidthPx };
}

/** Whether a world-space object on a layer is inside the viewport. */
export function isVisibleOnLayer(
  layer: ParallaxLayer,
  cameraXPx: number,
  worldXPx: number,
  widthPx: number,
  viewportWidthPx: number = surfaceWidth(),
): boolean {
  const range = layerCoverageRangePx(layer, cameraXPx, viewportWidthPx);
  return worldXPx + widthPx >= range.fromPx && worldXPx <= range.toPx;
}

/**
 * How many copies of a tile of this width are needed to cover the viewport.
 *
 * One more than the viewport strictly needs, so there is always a tile in hand as the
 * seam scrolls in from the edge.
 */
export function tileCountFor(tileWidthPx: number, viewportWidthPx: number = surfaceWidth()): number {
  if (tileWidthPx <= 0) return 0;
  return Math.ceil(viewportWidthPx / tileWidthPx) + 1;
}

/**
 * The viewport, in native pixels. Handy for a renderer sizing its tile sprites.
 *
 * A function since the frame started following the window (`game/viewport.ts`) — a
 * frozen object captured at module load would have pinned every tile sprite in the game
 * to the reference frame and left a strip of sky down the side of a wide window.
 */
export function viewportPx(): { width: number; height: number } {
  return { width: surfaceWidth(), height: surfaceHeight() };
}

/** The factor a layer must have to be the gameplay layer. Re-exported for readability. */
export { GAMEPLAY_PARALLAX_FACTOR };
