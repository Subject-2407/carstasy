import { describe, expect, it } from 'vitest';
import { NATIVE_WIDTH } from '@carstasy/game-data';
import type { ParallaxLayer } from '@carstasy/region-schema';
import {
  GAMEPLAY_PARALLAX_FACTOR,
  LAYER_DEPTH_STEP,
  isVisibleOnLayer,
  layerCoverageRangePx,
  layerDepth,
  layerDriftPx,
  layoutParallax,
  placeLayer,
  sortedLayers,
  tileCountFor,
} from '../src/game/parallax-layout.js';

/** The six-layer set Los Angeles uses, straight from SRS §30A.3. */
const LAYERS: readonly ParallaxLayer[] = [
  { id: 'sky', depth: 0, factor: 0 },
  { id: 'skyline_far', depth: 1, factor: 0.1, assetId: 'bg_la_skyline', tile: true },
  { id: 'buildings_mid', depth: 2, factor: 0.3 },
  { id: 'buildings_main', depth: 3, factor: 0.7 },
  { id: 'gameplay', depth: 4, factor: 1 },
  { id: 'foreground', depth: 5, factor: 1.15 },
];

const byId = (id: string): ParallaxLayer => LAYERS.find((layer) => layer.id === id) as ParallaxLayer;

describe('layer ordering and depth', () => {
  it('sorts back to front by declared depth, not by array order', () => {
    const shuffled = [LAYERS[4]!, LAYERS[0]!, LAYERS[5]!, LAYERS[2]!];
    expect(sortedLayers(shuffled).map((layer) => layer.id)).toEqual([
      'sky',
      'buildings_mid',
      'gameplay',
      'foreground',
    ]);
  });

  it('spaces layers widely enough for a scene to order things within one', () => {
    // Road under markings under vehicles under smoke all have to fit between two
    // layers without ever reaching the next one.
    expect(layerDepth(byId('gameplay'))).toBe(4 * LAYER_DEPTH_STEP);
    expect(layerDepth(byId('foreground')) - layerDepth(byId('gameplay'))).toBe(LAYER_DEPTH_STEP);
  });
});

describe('parallax is visual only (invariant 9)', () => {
  it('moves the gameplay layer exactly opposite the camera', () => {
    /*
     * The numeric statement of the invariant. At factor 1 the offset is the exact
     * negation of the camera scroll, so a world-space object added at its world pixel
     * position lands where its coordinates say — which is what "world coordinates are
     * untouched" means in practice.
     */
    const placement = placeLayer(byId('gameplay'), 1234, -260);
    expect(placement.offsetX).toBe(-1234);
    expect(GAMEPLAY_PARALLAX_FACTOR).toBe(1);
  });

  it('leaves a zero-factor layer fixed to the viewport', () => {
    expect(placeLayer(byId('sky'), 99999, -260).offsetX).toBe(0);
  });

  it('takes only a camera position — it has no way to see an entity', () => {
    // Not a runtime assertion so much as a statement of the signature: every argument
    // is a camera or a layer, so there is nothing an entity could be smuggled in as.
    expect(placeLayer.length).toBe(3);
    expect(layoutParallax.length).toBe(3);
  });
});

describe('integer snapping', () => {
  it('snaps every layer offset to a whole pixel', () => {
    /*
     * A factor of 0.3 lands on a fraction for almost every camera position. Unsnapped,
     * a tile sprite shimmers along its whole length as the camera drifts — the exact
     * artefact the nearest-neighbour contract exists to prevent (SRS §30A.5).
     */
    for (const cameraX of [0, 1, 7, 13, 101, 1237, 45_678]) {
      for (const placement of layoutParallax(LAYERS, cameraX, -260)) {
        expect(Number.isInteger(placement.offsetX), `${placement.id} at ${cameraX}`).toBe(true);
        expect(Number.isInteger(placement.offsetY), `${placement.id} at ${cameraX}`).toBe(true);
      }
    }
  });

  it('snaps the mid layer to the pixel its float offset rounds to', () => {
    // 0.3 x 1237 is 371.1.
    expect(placeLayer(byId('buildings_mid'), 1237, 0).offsetX).toBe(-371);
  });

  it('gives a tile sprite the negation of the container offset', () => {
    // A container slides with the world; a tile sprite is pinned and its texture
    // slides the other way. Both come from the same snapped number, so they cannot
    // drift apart by a pixel.
    const placement = placeLayer(byId('skyline_far'), 1237, 0);
    expect(placement.tileOffsetX).toBe(-placement.offsetX);
  });
});

describe('vertical parallax is opt-in', () => {
  it('holds a layer vertically fixed unless it declares a vertical factor', () => {
    // Horizontal is the primary system in a side-view game (SRS §30A.4), so a layer
    // that says nothing about vertical gets none rather than inheriting its horizontal.
    expect(placeLayer(byId('skyline_far'), 0, -260).offsetY).toBe(0);
    expect(placeLayer({ ...byId('skyline_far'), verticalFactor: 0.25 }, 0, -260).offsetY).toBe(65);
  });
});

describe('foreground occlusion (SRS §30A.8)', () => {
  it('marks layers faster than gameplay as drawing in front', () => {
    const placements = layoutParallax(LAYERS, 0, 0);
    const foreground = placements.filter((placement) => placement.foreground).map((p) => p.id);
    expect(foreground).toEqual(['foreground']);
  });

  it('honours an explicit declaration, for an arch that occludes despite moving slowly', () => {
    const arch: ParallaxLayer = { ...byId('buildings_mid'), occludesGameplay: true };
    expect(placeLayer(arch, 0, 0).foreground).toBe(true);
  });
});

describe('coverage and culling', () => {
  it('narrows the world slice a distant layer has to cover', () => {
    /*
     * Why a skyline needs so few tiles. With the camera 10 km along, the gameplay
     * layer needs the world from 10 km; the 0.1 layer needs it from 1 km, and has
     * travelled a tenth as far since the start.
     */
    const near = layerCoverageRangePx(byId('gameplay'), 10_000);
    const far = layerCoverageRangePx(byId('skyline_far'), 10_000);
    expect(near.fromPx).toBe(10_000);
    expect(far.fromPx).toBe(1_000);
    expect(far.toPx - far.fromPx).toBe(NATIVE_WIDTH);
  });

  it('culls an object once it leaves its layer’s slice', () => {
    const mid = byId('buildings_mid');
    /*
     * Camera at 1000 px: the 0.3 layer shows world 300 px through 300 + NATIVE_WIDTH.
     * Written from the constant because the viewport doubled with the render scale, and
     * a hardcoded right edge silently stopped being the right edge.
     */
    const left = 300;
    const right = left + NATIVE_WIDTH;
    expect(isVisibleOnLayer(mid, 1000, left + 20, 64)).toBe(true);
    expect(isVisibleOnLayer(mid, 1000, right - 10, 64)).toBe(true);
    expect(isVisibleOnLayer(mid, 1000, left - 200, 64)).toBe(false);
    expect(isVisibleOnLayer(mid, 1000, right + 200, 64)).toBe(false);
  });

  it('keeps an object that straddles the left edge', () => {
    // A 200 px building starting just off screen is still half on it.
    expect(isVisibleOnLayer(byId('gameplay'), 1000, 900, 200)).toBe(true);
  });

  it('always keeps one tile in hand beyond the viewport', () => {
    expect(tileCountFor(NATIVE_WIDTH)).toBe(2);
    expect(tileCountFor(128)).toBe(Math.ceil(NATIVE_WIDTH / 128) + 1);
    expect(tileCountFor(0)).toBe(0);
  });
});

describe('layer drift', () => {
  const clouds: ParallaxLayer = {
    id: 'clouds',
    depth: 1,
    factor: 0.04,
    assetId: 'env_hollywood_cloud_01',
    tile: true,
    driftPxPerSecond: -3,
  };

  it('is zero for a layer that declares none', () => {
    // Drift is opt-in. Every layer that existed before the cloud bank must be unmoved.
    expect(layerDriftPx({ id: 'gameplay', depth: 4, factor: 1 }, 12.5)).toBe(0);
  });

  it('lands on whole pixels only', () => {
    // Sub-pixel drift smears the art, which is the one thing the nearest-neighbour
    // contract exists to prevent (CLAUDE.md invariant 8). A fractional *rate* is fine
    // and simply steps less often; a fractional offset is not.
    for (const seconds of [0.1, 0.37, 1.02, 9.99, 61.5]) {
      expect(Number.isInteger(layerDriftPx(clouds, seconds))).toBe(true);
      expect(Number.isInteger(layerDriftPx({ ...clouds, driftPxPerSecond: -0.7 }, seconds))).toBe(true);
    }
  });

  it('is an exact function of elapsed time, not an accumulator', () => {
    /*
     * Computed from total elapsed time on every call. A per-frame `offset += rate *
     * delta` drifts out of step with real time as frame deltas vary, and rounding a
     * running total re-rounds an already-rounded value — this way the offset lands on
     * the same pixel however the frames happened to fall.
     */
    expect(layerDriftPx(clouds, 10)).toBe(-30);
    expect(layerDriftPx(clouds, 10)).toBe(layerDriftPx(clouds, 10));
    // Reached in one jump or in a hundred, the answer is the same.
    let stepped = 0;
    for (let frame = 1; frame <= 100; frame++) stepped = layerDriftPx(clouds, frame * 0.1);
    expect(stepped).toBe(layerDriftPx(clouds, 10));
  });

  it('drifts the texture and never the layer’s placed objects', () => {
    /*
     * A drifting layer's *artwork* slides; anything placed on it does not, or a cloud
     * layer that also held a building would walk the building down the street. So drift
     * reaches `tileOffsetX` and nothing else.
     */
    const still = placeLayer(clouds, 640, 0, 0);
    const drifted = placeLayer(clouds, 640, 0, 10);
    expect(drifted.offsetX).toBe(still.offsetX);
    expect(drifted.offsetY).toBe(still.offsetY);
    expect(drifted.tileOffsetX).toBe(still.tileOffsetX - 30);
  });

  it('defaults to no drift when a caller passes no clock', () => {
    // Every existing call site passes two arguments; none of them may start moving.
    expect(placeLayer(clouds, 640, 0).tileOffsetX).toBe(placeLayer(clouds, 640, 0, 0).tileOffsetX);
  });

  it('normalises a zero offset, so -0 never reaches a display object', () => {
    expect(Object.is(layerDriftPx(clouds, 0), 0)).toBe(true);
  });
});
