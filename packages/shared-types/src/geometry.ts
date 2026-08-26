/**
 * Geometry primitives.
 *
 * World space is metres, x to the right, y **downward** (screen-aligned, matching
 * Phaser and the region data). Conversion to native pixels is `PIXELS_PER_METER`
 * from `@carstasy/game-data` — never a local constant.
 */

export interface Vec2 {
  x: number;
  y: number;
}

/** Axis-aligned bounding box in world metres. `x`/`y` is the top-left corner. */
export interface Aabb {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A rectangle in *native pixels*, used for sprite canvases and atlas frames. */
export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A point in *native pixels*, used for origins and attachment points. */
export interface PixelPoint {
  x: number;
  y: number;
}
