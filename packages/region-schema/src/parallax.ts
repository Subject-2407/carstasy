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
  /** Vertical placement of the artwork in native pixels, from the top of the view. */
  yOffsetPx?: number;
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
