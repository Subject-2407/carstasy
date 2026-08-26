/**
 * A palette-locked pixel canvas.
 *
 * Every drawing operation takes a palette *colour id*, not a colour. There is no way
 * to put an off-palette pixel on the canvas short of reaching past the API, which
 * means generated art passes `tools/asset-validator`'s palette rule by construction
 * rather than by discipline.
 *
 * Alpha is binary — 0 or 255, nothing between. That is the same contract the validator
 * enforces, and enforcing it here too means a generator cannot accidentally author an
 * anti-aliased edge by blending.
 *
 * All coordinates are integers in native pixels, and everything clips silently at the
 * canvas edge: a generator computing a shape from proportions will occasionally land a
 * pixel one outside, and throwing would make every generator carry bounds checks it
 * does not need.
 */

import { getPaletteColour, getRamp, rampColour } from '@carstasy/game-data';
import type { PaletteColour } from '@carstasy/game-data';

export class PixelCanvas {
  readonly width: number;
  readonly height: number;
  /** Row-major RGBA. */
  private readonly pixels: Uint8Array;

  constructor(width: number, height: number) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new Error(`PixelCanvas: bad size ${width}x${height}`);
    }
    this.width = width;
    this.height = height;
    // Zero-filled: fully transparent, and transparent pixels keep RGB 0 so the
    // validator never sees a coloured-but-invisible pixel.
    this.pixels = new Uint8Array(width * height * 4);
  }

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** Set one pixel to a palette colour. Out-of-bounds writes are dropped. */
  set(x: number, y: number, colour: PaletteColour): this {
    if (!this.inside(x, y)) return this;
    const i = (y * this.width + x) * 4;
    this.pixels[i] = colour.r;
    this.pixels[i + 1] = colour.g;
    this.pixels[i + 2] = colour.b;
    this.pixels[i + 3] = 255;
    return this;
  }

  /** Set one pixel by palette id. */
  plot(x: number, y: number, colourId: string): this {
    return this.set(x, y, getPaletteColour(colourId));
  }

  /** Clear one pixel back to transparent. */
  clear(x: number, y: number): this {
    if (!this.inside(x, y)) return this;
    const i = (y * this.width + x) * 4;
    this.pixels[i] = 0;
    this.pixels[i + 1] = 0;
    this.pixels[i + 2] = 0;
    this.pixels[i + 3] = 0;
    return this;
  }

  /** Read a pixel. Returns `null` outside the canvas or where nothing is drawn. */
  get(x: number, y: number): { r: number; g: number; b: number } | null {
    if (!this.inside(x, y)) return null;
    const i = (y * this.width + x) * 4;
    if (this.pixels[i + 3] === 0) return null;
    return { r: this.pixels[i] as number, g: this.pixels[i + 1] as number, b: this.pixels[i + 2] as number };
  }

  isOpaque(x: number, y: number): boolean {
    if (!this.inside(x, y)) return false;
    return this.pixels[(y * this.width + x) * 4 + 3] !== 0;
  }

  /** Filled axis-aligned rectangle. `width`/`height` may be zero, drawing nothing. */
  fillRect(x: number, y: number, width: number, height: number, colourId: string): this {
    const colour = getPaletteColour(colourId);
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        this.set(x + column, y + row, colour);
      }
    }
    return this;
  }

  /** Horizontal run of pixels. */
  hLine(x: number, y: number, length: number, colourId: string): this {
    return this.fillRect(x, y, length, 1, colourId);
  }

  /** Vertical run of pixels. */
  vLine(x: number, y: number, length: number, colourId: string): this {
    return this.fillRect(x, y, 1, length, colourId);
  }

  /**
   * Bresenham line. Integer arithmetic only, so the result is exact and identical on
   * every platform — and it produces no intermediate shades, unlike any line routine
   * that anti-aliases.
   */
  line(x0: number, y0: number, x1: number, y1: number, colourId: string): this {
    const colour = getPaletteColour(colourId);
    let x = x0;
    let y = y0;
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const stepX = x0 < x1 ? 1 : -1;
    const stepY = y0 < y1 ? 1 : -1;
    let error = dx - dy;

    for (;;) {
      this.set(x, y, colour);
      if (x === x1 && y === y1) break;
      const doubled = error * 2;
      if (doubled > -dy) {
        error -= dy;
        x += stepX;
      }
      if (doubled < dx) {
        error += dx;
        y += stepY;
      }
    }
    return this;
  }

  /**
   * Filled circle, by squared-distance test.
   *
   * Comparing squared distances keeps this in integers: no `sqrt`, so no rounding
   * differences, and the same disc on every platform.
   */
  fillCircle(cx: number, cy: number, radius: number, colourId: string): this {
    const colour = getPaletteColour(colourId);
    const limit = radius * radius + radius;
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
        if (x * x + y * y <= limit) this.set(cx + x, cy + y, colour);
      }
    }
    return this;
  }

  /** Circle outline, one pixel thick. */
  strokeCircle(cx: number, cy: number, radius: number, colourId: string): this {
    const colour = getPaletteColour(colourId);
    const outer = radius * radius + radius;
    const inner = (radius - 1) * (radius - 1) + (radius - 1);
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
        const distance = x * x + y * y;
        if (distance <= outer && distance > inner) this.set(cx + x, cy + y, colour);
      }
    }
    return this;
  }

  /**
   * Fill the area between a top and bottom edge, column by column.
   *
   * The workhorse for vehicle bodywork: a car side is exactly a top profile and a
   * bottom profile, and describing it that way keeps the shape in terms of the
   * proportions measured off a reference rather than a list of rectangles.
   */
  fillProfile(
    fromX: number,
    toX: number,
    topAt: (x: number) => number,
    bottomAt: (x: number) => number,
    colourId: string,
  ): this {
    const colour = getPaletteColour(colourId);
    for (let x = fromX; x <= toX; x++) {
      const top = Math.round(topAt(x));
      const bottom = Math.round(bottomAt(x));
      for (let y = top; y <= bottom; y++) this.set(x, y, colour);
    }
    return this;
  }

  /**
   * Outline every opaque pixel that borders transparency, in a ramp's darkest step.
   *
   * Pixel art reads by its outline. Doing it as a pass over the finished shape rather
   * than drawing borders by hand means the outline is always exactly one pixel and
   * always complete, however the shape was built.
   */
  outline(rampName: string, options: { skipContactRow?: boolean } = {}): this {
    const colour = rampColour(rampName, 0);
    const edges: [number, number][] = [];

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.isOpaque(x, y)) continue;
        const touchesShape =
          this.isOpaque(x - 1, y) ||
          this.isOpaque(x + 1, y) ||
          this.isOpaque(x, y - 1) ||
          this.isOpaque(x, y + 1);
        if (touchesShape) edges.push([x, y]);
      }
    }

    for (const [x, y] of edges) {
      /*
       * `skipContactRow` drops outline pixels that sit *directly beneath* the shape —
       * the row where a vehicle's tyres meet the road. The condition is
       * `isOpaque(x, y - 1)`: something above and nothing here. Inverting it, as the
       * first version did, suppresses the outline along the *roof* instead and leaves
       * the silhouette with no top edge at all, which is precisely the read that pixel
       * art depends on.
       */
      if (options.skipContactRow === true && this.isOpaque(x, y - 1)) continue;
      this.set(x, y, colour);
    }
    return this;
  }

  /**
   * Recolour every pixel of one ramp onto another, preserving each pixel's step.
   *
   * How a paint job is applied at bake time, and the reason vehicle bodywork is
   * authored in the neutral `bodybase` ramp: one drawing serves every colour, so paint
   * never duplicates an asset (SRS §43.1).
   */
  remapRamp(fromRamp: string, toRamp: string): this {
    const source = getRamp(fromRamp).colours;
    const byHex = new Map(source.map((colour, index) => [colour.hex, index]));

    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const pixel = this.get(x, y);
        if (pixel === null) continue;
        const hex = `#${[pixel.r, pixel.g, pixel.b]
          .map((channel) => channel.toString(16).padStart(2, '0'))
          .join('')}`;
        const step = byHex.get(hex);
        if (step === undefined) continue;
        this.set(x, y, rampColour(toRamp, step));
      }
    }
    return this;
  }

  /** Horizontal mirror. Used for the left-facing sprite (CLAUDE.md invariant 4). */
  mirrored(): PixelCanvas {
    const flipped = new PixelCanvas(this.width, this.height);
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        const source = (y * this.width + x) * 4;
        const target = (y * this.width + (this.width - 1 - x)) * 4;
        flipped.pixels[target] = this.pixels[source] as number;
        flipped.pixels[target + 1] = this.pixels[source + 1] as number;
        flipped.pixels[target + 2] = this.pixels[source + 2] as number;
        flipped.pixels[target + 3] = this.pixels[source + 3] as number;
      }
    }
    return flipped;
  }

  /** Bounding box of drawn pixels, or `null` when the canvas is empty. */
  contentBounds(): { x: number; y: number; width: number; height: number } | null {
    let minX = this.width;
    let minY = this.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (!this.isOpaque(x, y)) continue;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
    if (maxX < 0) return null;
    return { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
  }

  /** Number of drawn pixels. */
  opaqueCount(): number {
    let count = 0;
    for (let i = 3; i < this.pixels.length; i += 4) {
      if (this.pixels[i] !== 0) count++;
    }
    return count;
  }

  /** Raw RGBA, for the encoder. */
  toRgba(): Uint8Array {
    return this.pixels;
  }
}
