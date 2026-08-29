/**
 * The parallax renderer (P2-T4).
 *
 * Binds the layout next door to Phaser display objects. It builds one container per
 * region layer, plus a tile sprite for any layer that declares tileable artwork, and
 * moves them each frame from the camera position.
 *
 * Every object is `setScrollFactor(0)` — pinned to the viewport — and positioned by
 * hand. Phaser's own scroll factor would do the parallax arithmetic for us, and it is
 * not used, deliberately: it multiplies the scroll by a float and leaves the result
 * fractional, which puts a one-pixel line on a fraction of a device pixel and makes a
 * distant skyline shimmer as the camera drifts. Doing the multiply ourselves means the
 * snap happens after it, once, on the value that reaches the screen.
 *
 * **Parallax is visual only** (CLAUDE.md invariant 9). Objects are added at their
 * ordinary *world* pixel positions and the container carries the offset; nothing here
 * writes to an entity's coordinates, and a building on the mid-distance layer collides
 * exactly where its region data says it does.
 */

import Phaser from 'phaser';
import type { ParallaxLayer } from '@carstasy/region-schema';
import type { ParallaxLayerId } from '@carstasy/shared-types';
import {
  VIEWPORT_PX,
  layerDepth,
  placeLayer,
  sortedLayers,
  tileCountFor,
} from './parallax-layout.js';

export interface ParallaxLayerView {
  readonly layer: ParallaxLayer;
  /**
   * Where world-space objects for this layer go.
   *
   * Add a child at its world pixel position; the container supplies the parallax
   * offset. Children therefore keep world coordinates, which is the whole point.
   */
  readonly container: Phaser.GameObjects.Container;
  /** Tiling artwork, when the layer declares a tileable asset and it has loaded. */
  readonly tile: Phaser.GameObjects.TileSprite | null;
  readonly depth: number;
}

export interface ParallaxRendererOptions {
  /** Texture key to use for a layer, when it is not simply the layer's `assetId`. */
  textureFor?: (layer: ParallaxLayer) => string | null;
  /** Viewport size, native pixels. Defaults to the canonical 640 x 360. */
  viewportWidthPx?: number;
  viewportHeightPx?: number;
}

export class ParallaxRenderer {
  private readonly views = new Map<ParallaxLayerId, ParallaxLayerView>();
  private readonly order: readonly ParallaxLayer[];
  private readonly viewportWidthPx: number;
  private readonly viewportHeightPx: number;

  constructor(
    private readonly scene: Phaser.Scene,
    layers: readonly ParallaxLayer[],
    options: ParallaxRendererOptions = {},
  ) {
    this.order = sortedLayers(layers);
    this.viewportWidthPx = options.viewportWidthPx ?? VIEWPORT_PX.width;
    this.viewportHeightPx = options.viewportHeightPx ?? VIEWPORT_PX.height;

    for (const layer of this.order) {
      const depth = layerDepth(layer);

      const container = scene.add.container(0, 0).setScrollFactor(0).setDepth(depth);

      let tile: Phaser.GameObjects.TileSprite | null = null;
      const key = options.textureFor?.(layer) ?? layer.assetId ?? null;
      /*
       * A layer with an asset that has not loaded gets a container and no tile rather
       * than an error. Missing art must never stop the engine: the Content track is
       * allowed to trail the Engine track, and a region whose skyline has not been
       * drawn yet should still be drivable.
       */
      if (key !== null && scene.textures.exists(key)) {
        tile = scene.add
          .tileSprite(0, 0, this.viewportWidthPx, this.viewportHeightPx, key)
          .setOrigin(0, 0)
          .setScrollFactor(0)
          // Behind the layer's own placed objects, but within the same layer.
          .setDepth(depth - 1);
        if (layer.yOffsetPx !== undefined) tile.setY(layer.yOffsetPx);
      }

      this.views.set(layer.id, { layer, container, tile, depth });
    }
  }

  /** Every layer, back to front. */
  get layers(): readonly ParallaxLayerView[] {
    return this.order.map((layer) => this.views.get(layer.id) as ParallaxLayerView);
  }

  view(id: ParallaxLayerId): ParallaxLayerView | null {
    return this.views.get(id) ?? null;
  }

  /**
   * Put a display object on a layer at its world pixel position.
   *
   * The object keeps the coordinates it was given. Nothing in this class ever changes
   * them — the *container* moves, and that is the difference between a depth effect
   * and a bug in the collision system.
   */
  place(id: ParallaxLayerId, object: Phaser.GameObjects.GameObject): boolean {
    const view = this.views.get(id);
    if (view === undefined) return false;
    view.container.add(object);
    return true;
  }

  /**
   * How many copies of a tile of the given width this layer needs to cover the view.
   *
   * Exposed for a layer built from discrete placed segments rather than one tile
   * sprite — an LA skyline assembled from a handful of building blocks, say.
   */
  tilesNeeded(tileWidthPx: number): number {
    return tileCountFor(tileWidthPx, this.viewportWidthPx);
  }

  /**
   * Move every layer for the current camera position.
   *
   * Takes the camera's already-snapped scroll, so the only rounding in the chain is
   * the one inside `placeLayer`, applied to each layer's own multiplied offset.
   */
  update(cameraScrollXPx: number, cameraScrollYPx: number): void {
    for (const layer of this.order) {
      const view = this.views.get(layer.id);
      if (view === undefined) continue;
      const placement = placeLayer(layer, cameraScrollXPx, cameraScrollYPx);
      view.container.setPosition(placement.offsetX, placement.offsetY);
      if (view.tile !== null) {
        view.tile.tilePositionX = placement.tileOffsetX;
        view.tile.tilePositionY = placement.tileOffsetY;
      }
    }
  }

  destroy(): void {
    for (const view of this.views.values()) {
      view.tile?.destroy();
      view.container.destroy(true);
    }
    this.views.clear();
  }
}
