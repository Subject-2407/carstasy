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
 * **Parallax is visual only**. Objects are added at their
 * ordinary *world* pixel positions and the container carries the offset; nothing here
 * writes to an entity's coordinates, and a building on the mid-distance layer collides
 * exactly where its region data says it does.
 */

import Phaser from 'phaser';
import type { ParallaxLayer } from '@carstasy/region-schema';
import type { ParallaxLayerId } from '@carstasy/shared-types';
import {
  layerDepth,
  placeLayer,
  sortedLayers,
  tileCountFor,
  viewportPx,
} from './parallax-layout.js';
import { clampTileSpriteVerticalWrap } from '../world/tile-sprite-wrap.js';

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
  /**
   * The texture key `tile` was built from, remembered rather than read back off it.
   *
   * A `TileSprite`'s own `.texture` is **not its artwork**: it is an internal canvas
   * the sprite renders its own fill pattern into, registered under a private key
   * (`TileSprite.js` line 240). The artwork is `displayTexture`, which is private. So
   * there is no supported way to ask a tile sprite what it is drawing, and the only
   * correct answer is the one we had when we created it.
   */
  readonly textureKey: string | null;
  /**
   * Emissive companion artwork, when the layer declares one and it has loaded.
   *
   * The same texture geometry as `tile` and moved in lockstep with it, drawn additively
   * on top: the Hollywood Sign floodlit, the lit windows of the boulevard. A scene turns
   * it on when the region's lighting profile says the artificial lights are on, and
   * that is the only difference between this layer by day and by night — there is no
   * second hillside asset.
   */
  readonly emissive: Phaser.GameObjects.TileSprite | null;
  readonly depth: number;
}

export interface ParallaxRendererOptions {
  /** Texture key to use for a layer, when it is not simply the layer's `assetId`. */
  textureFor?: (layer: ParallaxLayer) => string | null;
  /**
   * Where a layer's origin sits vertically on screen, native pixels.
   *
   * Defaults to the layer's own `yOffsetPx`. A scene overrides it for the layers that
   * hold world-space objects: those are positioned in world coordinates, and the
   * ground plane has to land on the same screen row for all of them or a building
   * stands beside its own pavement.
   */
  baseYFor?: (layer: ParallaxLayer) => number;
  /** Viewport size, native pixels. Defaults to the frame the window currently gives. */
  viewportWidthPx?: number;
  viewportHeightPx?: number;
  /**
   * How far past each side of the frame the tiles are drawn, native pixels. A camera
   * that can zoom out below 1:1 shows more than one frame's width, and a tile exactly
   * as wide as the frame would leave bare background down both sides of the view.
   */
  overscanPx?: number;
}

export class ParallaxRenderer {
  private readonly views = new Map<ParallaxLayerId, ParallaxLayerView>();
  private readonly baseY = new Map<ParallaxLayerId, number>();
  private readonly order: readonly ParallaxLayer[];
  private viewportWidthPx: number;
  private viewportHeightPx: number;
  private overscanPx: number;

  constructor(
    private readonly scene: Phaser.Scene,
    layers: readonly ParallaxLayer[],
    options: ParallaxRendererOptions = {},
  ) {
    this.order = sortedLayers(layers);
    this.viewportWidthPx = options.viewportWidthPx ?? viewportPx().width;
    this.viewportHeightPx = options.viewportHeightPx ?? viewportPx().height;
    this.overscanPx = options.overscanPx ?? 0;

    for (const layer of this.order) {
      const depth = layerDepth(layer);
      this.baseY.set(layer.id, options.baseYFor?.(layer) ?? layer.yOffsetPx ?? 0);

      const container = scene.add.container(0, 0).setScrollFactor(0).setDepth(depth);

      /*
       * A layer with an asset that has not loaded gets a container and no tile rather
       * than an error. Missing art must never stop the engine: the Content track is
       * allowed to trail the Engine track, and a region whose skyline has not been
       * drawn yet should still be drivable.
       */
      const makeTile = (key: string | null, depthOffset: number): Phaser.GameObjects.TileSprite | null => {
        if (key === null || !scene.textures.exists(key)) return null;
        /*
         * Sized to the source image's height rather than the viewport's. A tile sprite
         * stretched to full height repeats its texture vertically as well, and a
         * skyline stacked three deep up the screen is not a skyline.
         */
        const sourceHeight = scene.textures.get(key).getSourceImage().height;
        const tileSprite = scene.add
          .tileSprite(-this.overscanPx, 0, this.viewportWidthPx + 2 * this.overscanPx, sourceHeight, key)
          .setOrigin(0, 0)
          .setScrollFactor(0)
          // Behind the layer's own placed objects, but within the same layer.
          .setDepth(depth - 1 + depthOffset);
        clampTileSpriteVerticalWrap(tileSprite);
        return tileSprite;
      };

      const key = options.textureFor?.(layer) ?? layer.assetId ?? null;
      const tile = makeTile(key, 0);
      const emissive = makeTile(layer.emissiveAssetId ?? null, 0.5);
      if (emissive !== null) {
        // Additive, so it reads as light coming *out* of the panel rather than as a
        // decal stuck on it, and off until a scene says otherwise.
        emissive.setBlendMode(Phaser.BlendModes.ADD).setVisible(false);
      }

      this.views.set(layer.id, { layer, container, tile, textureKey: key, emissive, depth });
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
   * Depth-sort one layer's contents.
   *
   * A Phaser `Container` renders its children in **insertion order** and ignores their
   * depth until it is asked to sort — which is not what a container looks like it does,
   * and the symptom is silent: everything appears, in the wrong order, with no error.
   * Here it put the avatar and the car underneath the road, because they were added
   * before the first chunk streamed in.
   *
   * Called every frame for the gameplay layer, because depth *is* lateral position and
   * a car changing lane changes its depth continuously.
   */
  sortByDepth(id: ParallaxLayerId): void {
    this.views.get(id)?.container.sort('depth');
  }

  /**
   * Move every layer for the current camera position.
   *
   * Takes the camera's already-snapped scroll, so the only rounding in the chain is
   * the one inside `placeLayer`, applied to each layer's own multiplied offset.
   *
   * `elapsedSeconds` is the scene's own clock, and it only reaches layers that declare
   * a `driftPxPerSecond` — the cloud bank, so far. Passing total elapsed time rather
   * than a frame delta is what keeps the drift an exact function of time instead of an
   * accumulating float (see `layerDriftPx`).
   */
  update(cameraScrollXPx: number, cameraScrollYPx: number, elapsedSeconds = 0): void {
    for (const layer of this.order) {
      const view = this.views.get(layer.id);
      if (view === undefined) continue;
      const placement = placeLayer(layer, cameraScrollXPx, cameraScrollYPx, elapsedSeconds);
      const baseY = this.baseY.get(layer.id) ?? 0;
      view.container.setPosition(placement.offsetX, placement.offsetY + baseY);
      // The tile is pinned and its texture slides; the container moves and its children
      // do not. All three take the same base row so they cannot disagree — and the
      // emissive companion takes the identical offsets as its own panel, which is what
      // keeps a lit window on its window.
      for (const tile of [view.tile, view.emissive]) {
        if (tile === null) continue;
        tile.setY(placement.offsetY + baseY);
        // The tile starts `overscanPx` left of the frame, so its texture starts that much
        // earlier too — the art at any frame column is what it was without overscan.
        tile.tilePositionX = placement.tileOffsetX - this.overscanPx;
        tile.tilePositionY = placement.tileOffsetY;
      }
    }
  }

  /**
   * Tint one layer's base artwork, leaving its emissive companion alone.
   *
   * Standing in for P4-T4's ambient light. The companion must never be tinted: it is the
   * light source, and multiplying a light by the darkness it is supposed to be pushing
   * back is how a lit sign ends up dimmer at midnight than at noon.
   */
  setLayerTint(id: ParallaxLayerId, tint: number): void {
    this.views.get(id)?.tile?.setTint(tint);
  }

  /**
   * How far up one layer's emissive companion is, `0..1`.
   *
   * A level rather than a flag, so the lit windows on a skyline come up with the
   * streetlights under them instead of every distant office switching on in the same
   * frame. Zero still hides the tile rather than drawing it transparent: an invisible
   * tile sprite costs nothing and a fully transparent one is still a draw call and a
   * full-width blend.
   */
  setLayerEmissive(id: ParallaxLayerId, level: number): void {
    const emissive = this.views.get(id)?.emissive;
    if (emissive === null || emissive === undefined) return;
    const clamped = Math.min(1, Math.max(0, level));
    emissive.setVisible(clamped > 0).setAlpha(clamped);
  }

  /**
   * Make a layer's tile re-read its texture, for artwork that is repainted at runtime.
   *
   * The sky is a canvas texture the scene rewrites when the hour changes
   * (`rendering/sky-gradient.ts`). A `TileSprite` does not notice on its own: in WebGL
   * it snapshots the source into its own fill canvas and uploads that, so new pixels in
   * the same source canvas keep drawing as the old ones until something marks it dirty.
   * `setTexture` is the supported way to do that, and it is a no-op for every layer
   * whose art comes from a file and never changes.
   *
   * **It must be given the key from `textureKey`, never `tile.texture.key`.** Those are
   * different textures, and the difference crashes: a `TileSprite`'s `.texture` is the
   * internal canvas it renders *itself* into, and `setFrame` zeroes that canvas's width
   * on the line before it calls `drawImage` on the new frame's source. Pointing the
   * sprite at its own output therefore hands `drawImage` a zero-width canvas and throws
   * `InvalidStateError`. The artwork lives in the private `displayTexture`, which is
   * why the key is remembered at construction instead of read back.
   */
  refreshLayerTexture(id: ParallaxLayerId): void {
    const view = this.views.get(id);
    if (view === undefined || view.tile === null || view.textureKey === null) return;
    view.tile.setTexture(view.textureKey);
    clampTileSpriteVerticalWrap(view.tile);
  }

  /**
   * Re-seat every layer's base row, and nothing else.
   *
   * The cheap half of `resize`, and it exists because the HUD's hide animation moves the
   * world's floor a pixel at a time for a fifth of a second. `resize` is the wrong tool
   * for that: it also re-sizes every tile sprite, which is pointless when the frame has
   * not changed width, and the scene's own resize path goes on to rebuild the sky
   * texture and hand every streamed chunk back — a frame's worth of work, sixty times
   * over, to move the street down by a hundred pixels.
   *
   * Nothing is repositioned here. `update` reads `baseY` every frame anyway, so the next
   * one puts every container and tile on the new row for free.
   */
  reseat(baseYFor: (layer: ParallaxLayer) => number): void {
    for (const layer of this.order) {
      if (!this.views.has(layer.id)) continue;
      this.baseY.set(layer.id, baseYFor(layer));
    }
  }

  /**
   * Re-fit every tile to a frame that changed size, and re-seat the rows they sit on.
   *
   * A `TileSprite` is a fixed-size window onto a repeating texture, so a frame that grew
   * wider leaves a strip of background down the edge of every layer until each tile is
   * widened to match. The height is deliberately *not* touched: a tile is sized to its
   * source image's height on purpose (see `makeTile`), and stretching it to the frame
   * would stack a skyline three deep up the screen.
   *
   * `baseYFor` is re-read rather than remembered because the rows it returns are derived
   * from the ground row, and the ground row is measured down from the HUD — which sits
   * at the bottom of a frame that just moved.
   */
  resize(
    viewportWidthPx: number,
    viewportHeightPx: number,
    baseYFor?: (layer: ParallaxLayer) => number,
    overscanPx: number = this.overscanPx,
  ): void {
    this.viewportWidthPx = viewportWidthPx;
    this.viewportHeightPx = viewportHeightPx;
    this.overscanPx = overscanPx;
    for (const layer of this.order) {
      const view = this.views.get(layer.id);
      if (view === undefined) continue;
      if (baseYFor !== undefined) this.baseY.set(layer.id, baseYFor(layer));
      for (const tile of [view.tile, view.emissive]) {
        if (tile === null) continue;
        tile.setX(-overscanPx).setSize(viewportWidthPx + 2 * overscanPx, tile.height);
      }
    }
  }

  destroy(): void {
    for (const view of this.views.values()) {
      view.tile?.destroy();
      view.emissive?.destroy();
      view.container.destroy(true);
    }
    this.views.clear();
  }
}
