/**
 * Parallax layer definitions (SRS §30A).
 *
 * **Parallax is visual only** (CLAUDE.md invariant 9). A layer's factor changes where
 * its artwork is *drawn* relative to camera movement and nothing else. Roads, lanes,
 * paths, buildings, vehicles, avatars and collision geometry all stay in ordinary
 * world coordinates whatever layer they happen to be painted on.
 *
 * The layer set is per-region (SRS §30A.3), so a region can have its own depth
 * structure without the renderer knowing anything about that region.
 */

import type { ParallaxLayerId } from '@carstasy/shared-types';

/**
 * The factor that means "moves exactly with the world".
 *
 * Every region must declare precisely one layer at this factor. It is the anchor the
 * whole system is defined against: layers below it are further away, layers above it
 * are nearer, and gameplay entities are drawn on it in unmodified world coordinates.
 */
export const GAMEPLAY_PARALLAX_FACTOR = 1;

export interface ParallaxLayer {
  id: ParallaxLayerId;
  /**
   * Draw order, ascending back to front. Must be unique within a region, so the
   * order is stated rather than emerging from array position.
   */
  depth: number;
  /**
   * Horizontal parallax factor (SRS §30A.2). `0` is fixed to the camera, `1` moves
   * with the world, above `1` is nearer than the world. An artistic control, not a
   * physically accurate perspective.
   */
  factor: number;
  /**
   * Vertical parallax factor (SRS §30A.4), for skylines and elevated structures.
   * Defaults to `0`: vertical parallax is opt-in because horizontal is the primary
   * system in a side-view game.
   */
  verticalFactor?: number;
  /** Tileable artwork for the layer. Absent on a layer built from placed objects. */
  assetId?: string;
  /** Whether `assetId` repeats horizontally to fill the region. */
  tile?: boolean;
  /**
   * Emissive companion artwork for this layer: everything on it that lights up after
   * dark, on the same canvas at the same offset.
   *
   * Drawn additively over `assetId` when the region's lighting profile says artificial
   * lights are on — the Hollywood Sign floodlit, the lit windows of the boulevard, the
   * warning lamp on the Mt Lee mast. One panel and one overlay rather than a day
   * version and a night version of a hillside (CLAUDE.md invariant 7).
   *
   * Declared rather than derived, even though the forge names it predictably: the
   * client would otherwise have to speculatively request a companion for every layer
   * and take a 404 on the ones that have none, and the bake could not list it in the
   * manifest at all.
   */
  emissiveAssetId?: string;
  /**
   * Texture drift for a tiled layer, native pixels per second, independent of the
   * camera (SRS §30A.9).
   *
   * What makes a cloud bank move while the car is parked. Positive drifts the artwork
   * left, the way wind reads in a side view. The renderer snaps the accumulated offset
   * to whole pixels before it reaches the screen, so a fractional rate is legitimate
   * and simply steps less often — sub-pixel drift would smear the art and is what
   * invariant 8 forbids.
   *
   * Only meaningful with `tile`: a layer of placed objects has no texture to slide.
   */
  driftPxPerSecond?: number;
  /** Vertical placement of the artwork in native pixels, from the top of the view. */
  yOffsetPx?: number;
  /**
   * For a layer a renderer paints as a *gradient* rather than from an asset — the sky
   * — the row its brightest step lands on.
   *
   * This is the area's visual horizon, and it is emphatically **not** its ground row.
   * The sky ends where the most distant silhouette begins, which in Hollywood is the
   * crest of the hills about a quarter of the way down the frame; running the gradient
   * all the way to the facade line instead puts five of the ramp's six steps behind
   * the hillside and leaves the visible sky as one flat dark band — which was the exact
   * symptom the gradient was introduced to fix.
   *
   * Absent means "a quarter of the viewport", which is a reasonable horizon for an area
   * that has not been tuned.
   */
  gradientHorizonPx?: number;
  /**
   * Whether this layer draws in front of gameplay entities (SRS §30A.8).
   * Derived from `factor` by default; declared when a layer needs to occlude despite
   * moving slower, such as a foreground arch.
   */
  occludesGameplay?: boolean;
}

/** The layer everything at world scale is drawn on. */
export function gameplayLayer(layers: readonly ParallaxLayer[]): ParallaxLayer | undefined {
  return layers.find((layer) => layer.factor === GAMEPLAY_PARALLAX_FACTOR);
}

/** Whether a layer draws in front of the gameplay layer (SRS §30A.8). */
export function isForeground(layer: ParallaxLayer): boolean {
  return layer.occludesGameplay ?? layer.factor > GAMEPLAY_PARALLAX_FACTOR;
}

/**
 * Where a layer's artwork sits for a given camera position, in native pixels.
 *
 * The whole of parallax, in two multiplications. Note what it does *not* touch: it
 * takes a camera position and returns a draw offset, and has no access to and no
 * opinion about any entity's world coordinates.
 */
export function parallaxOffsetPx(
  layer: ParallaxLayer,
  cameraXPx: number,
  cameraYPx: number,
): { x: number; y: number } {
  return {
    x: -cameraXPx * layer.factor,
    y: -cameraYPx * (layer.verticalFactor ?? 0),
  };
}
