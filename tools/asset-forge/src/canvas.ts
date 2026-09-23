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
 * All coordinates are integers in the canvas's own space, and everything clips silently
 * at the edge: a generator computing a shape from proportions will occasionally land a
 * pixel one outside, and throwing would make every generator carry bounds checks it
 * does not need.
 *
 * ## Drawing space and device space
 *
 * A canvas has a `scale`. Coordinates handed to it are in **drawing space** — the space
 * the generator was written in — and the pixels it rasterises are `scale` times finer.
 * At `scale: 1`, which is everything unless it says otherwise, the two are the same
 * thing and none of this is visible.
 *
 * It exists because the world's scale doubled to 64 px/m and the street furniture and
 * the parallax were drawn for 32. Doubling the *output* of those generators would have
 * been a pixel-doubling — every edge twice as coarse next to a car with four times the
 * detail. Doubling their *coordinates* instead means the shape is rasterised again at
 * the new resolution: a circle is a true circle of twice the radius rather than a circle
 * of blocks, a diagonal is a finer staircase, and a profile follows its own curve
 * instead of its own staircase. Only a pixel plotted individually is genuinely doubled,
 * because a single pixel has no shape to re-rasterise.
 *
 * It is not a substitute for redrawing this art. What it buys is correct world sizes and
 * honest geometry today, and one number to turn when somebody redraws the details.
 */

import { getPaletteColour, getRamp, rampColour } from '@carstasy/game-data';
import type { PaletteColour } from '@carstasy/game-data';

export class PixelCanvas {
  /** Width in drawing space: what a generator reasons in. */
  readonly width: number;
  /** Height in drawing space. */
  readonly height: number;
  /** How many rasterised pixels there are per unit of drawing space. */
  readonly scale: number;
  /** Width of the image that is actually written out. */
  readonly pixelWidth: number;
  /** Height of the image that is actually written out. */
  readonly pixelHeight: number;
  /** Row-major RGBA, in device space. */
  private readonly pixels: Uint8Array;

  constructor(width: number, height: number, scale = 1) {
    if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
      throw new Error(`PixelCanvas: bad size ${width}x${height}`);
    }
    if (!Number.isInteger(scale) || scale < 1) {
      throw new Error(`PixelCanvas: scale must be a positive integer, got ${scale}`);
    }
    this.width = width;
    this.height = height;
    this.scale = scale;
    this.pixelWidth = width * scale;
    this.pixelHeight = height * scale;
    // Zero-filled: fully transparent, and transparent pixels keep RGB 0 so the
    // validator never sees a coloured-but-invisible pixel.
    this.pixels = new Uint8Array(this.pixelWidth * this.pixelHeight * 4);
  }

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  /** Whether a *device* coordinate is on the canvas. */
  private insideDevice(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.pixelWidth && y < this.pixelHeight;
  }

  /**
   * Write one rasterised pixel. The bottom of everything else.
   *
   * **Rounds, rather than trusting its caller.** The class contract has always said
   * coordinates are integers, and it was a precondition nobody enforced: a generator
   * computing a centre as `width / 2` on an odd-width canvas hands this an `x` of 17.5,
   * and `(y * pixelWidth + x) * 4` is then still a whole number — just one two pixels
   * along and shifted two bytes into it. So the red channel lands in the previous
   * pixel's blue and the alpha in the next pixel's red, which shows up as off-palette
   * colours and partial alpha scattered through an otherwise correct sprite. That is a
   * validator failure at the end of a long run, a long way from the division that caused
   * it, and rounding here makes the whole class of it impossible.
   */
  private writeDevice(x: number, y: number, colour: PaletteColour | null): void {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.insideDevice(x, y)) return;
    const i = (y * this.pixelWidth + x) * 4;
    this.pixels[i] = colour === null ? 0 : colour.r;
    this.pixels[i + 1] = colour === null ? 0 : colour.g;
    this.pixels[i + 2] = colour === null ? 0 : colour.b;
    this.pixels[i + 3] = colour === null ? 0 : 255;
  }

  /**
   * Set one pixel of drawing space to a palette colour. Out-of-bounds writes are dropped.
   *
   * At a scale above one this fills a block, because a single plotted pixel is the one
   * thing with no shape to rasterise more finely. Every op that *does* know its shape —
   * a circle, a line, a profile — works in device space instead and comes out finer.
   */
  set(x: number, y: number, colour: PaletteColour): this {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.inside(x, y)) return this;
    for (let dy = 0; dy < this.scale; dy++) {
      for (let dx = 0; dx < this.scale; dx++) {
        this.writeDevice(x * this.scale + dx, y * this.scale + dy, colour);
      }
    }
    return this;
  }

  /** Set one pixel by palette id. */
  plot(x: number, y: number, colourId: string): this {
    return this.set(x, y, getPaletteColour(colourId));
  }

  /**
   * Set one *rasterised* pixel by palette id — a pixel of the image that is written out,
   * not of the space the generator reasons in.
   *
   * At `scale: 1` this is exactly `plot`. Above it, it is the way a generator authored at
   * a coarser scale gets texture at the real resolution: shapes with geometry — a
   * profile, a circle, a line — already rasterise finely because they work in device
   * space, and the one thing that does not is a pixel plotted on its own, which `set`
   * has to expand into a block because a single pixel has no shape to re-rasterise.
   *
   * That is the whole of the remaining "detail density" gap the authored-scale bridge
   * leaves behind (`AUTHORED_PIXELS_PER_METER`), and for anything whose texture *is*
   * individual pixels — scrub on a hillside, haze, grain, stars — it is the difference
   * between a fine stipple and a field of 2x2 blocks. A generator that scatters noise
   * should scatter it here and keep its geometry in drawing space.
   */
  plotDevice(x: number, y: number, colourId: string): this {
    this.writeDevice(Math.round(x), Math.round(y), getPaletteColour(colourId));
    return this;
  }

  /** Whether a *rasterised* pixel has been drawn. The device-space `isOpaque`. */
  isOpaqueDevice(x: number, y: number): boolean {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.insideDevice(x, y)) return false;
    return this.pixels[(y * this.pixelWidth + x) * 4 + 3] !== 0;
  }

  /** Clear one pixel back to transparent. */
  clear(x: number, y: number): this {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.inside(x, y)) return this;
    for (let dy = 0; dy < this.scale; dy++) {
      for (let dx = 0; dx < this.scale; dx++) {
        this.writeDevice(x * this.scale + dx, y * this.scale + dy, null);
      }
    }
    return this;
  }

  /** Read a pixel. Returns `null` outside the canvas or where nothing is drawn. */
  get(x: number, y: number): { r: number; g: number; b: number } | null {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.inside(x, y)) return null;
    const i = (y * this.scale * this.pixelWidth + x * this.scale) * 4;
    if (this.pixels[i + 3] === 0) return null;
    return { r: this.pixels[i] as number, g: this.pixels[i + 1] as number, b: this.pixels[i + 2] as number };
  }

  /**
   * A copy of this canvas rotated about its centre, nearest-neighbour.
   *
   * Deliberately the crude sample, because it is what the hardware does to a texture
   * with `NEAREST` filtering — and the only reason this exists outside the renderer is
   * that **wheels are rotated at runtime** (`wheel-view.ts`), so whether a rim survives
   * being turned is a property of the drawing that the forge can check and the preview
   * can show. A prettier resample here would flatter the sprite and hide exactly the
   * artefacts both callers exist to catch.
   */
  rotated(degrees: number): PixelCanvas {
    const out = new PixelCanvas(this.width, this.height, this.scale);
    // Device space, so a rotation turns the rasterised image rather than the blocks.
    const cx = (this.pixelWidth - 1) / 2;
    const cy = (this.pixelHeight - 1) / 2;
    const radians = (degrees * Math.PI) / 180;
    const cos = Math.cos(-radians);
    const sin = Math.sin(-radians);
    for (let y = 0; y < out.pixelHeight; y++) {
      for (let x = 0; x < out.pixelWidth; x++) {
        const dx = x - cx;
        const dy = y - cy;
        const sx = Math.round(cx + dx * cos - dy * sin);
        const sy = Math.round(cy + dx * sin + dy * cos);
        if (!this.insideDevice(sx, sy)) continue;
        const i = (sy * this.pixelWidth + sx) * 4;
        if (this.pixels[i + 3] === 0) continue;
        out.writeDevice(x, y, {
          r: this.pixels[i] as number,
          g: this.pixels[i + 1] as number,
          b: this.pixels[i + 2] as number,
          hex: '',
        } as unknown as PaletteColour);
      }
    }
    return out;
  }

  /**
   * Copy one pixel from another canvas, if there is one there.
   *
   * The only way to write a colour that did not come from a palette id — and it keeps
   * the guarantee in the class header intact, because the source is palette-locked
   * too. Compositing, scaling and rotating are all this in a loop, and giving them one
   * primitive is what stops each of them reaching past the API for raw pixel access.
   */
  copyFrom(x: number, y: number, source: PixelCanvas, sourceX: number, sourceY: number): this {
    if (!this.inside(x, y)) return this;
    const pixel = source.get(sourceX, sourceY);
    if (pixel === null) return this;
    this.set(x, y, { ...pixel, hex: '' } as unknown as PaletteColour);
    return this;
  }

  isOpaque(x: number, y: number): boolean {
    x = Math.round(x);
    y = Math.round(y);
    if (!this.inside(x, y)) return false;
    // Any rasterised pixel in the block counts: at a scale above one a shape can cover
    // part of a drawing-space pixel without covering its top-left corner.
    for (let dy = 0; dy < this.scale; dy++) {
      for (let dx = 0; dx < this.scale; dx++) {
        const i = ((y * this.scale + dy) * this.pixelWidth + x * this.scale + dx) * 4;
        if (this.pixels[i + 3] !== 0) return true;
      }
    }
    return false;
  }

  /** Filled axis-aligned rectangle. `width`/`height` may be zero, drawing nothing. */
  fillRect(x: number, y: number, width: number, height: number, colourId: string): this {
    const colour = getPaletteColour(colourId);
    // Rounded here as well as in `set`, because a fractional `width` would otherwise
    // decide the loop bound and drop the last column on half the calls.
    x = Math.round(x);
    y = Math.round(y);
    width = Math.round(width);
    height = Math.round(height);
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
    /*
     * Walked in device space rather than drawing space, so at a scale above one the
     * staircase is the finer one the higher resolution allows instead of the same
     * staircase with bigger steps. This is most of what separates re-rasterising art
     * from doubling it.
     */
    const k = this.scale;
    let x = x0 * k;
    let y = y0 * k;
    const endX = x1 * k;
    const endY = y1 * k;
    const dx = Math.abs(endX - x);
    const dy = Math.abs(endY - y);
    const stepX = x < endX ? 1 : -1;
    const stepY = y < endY ? 1 : -1;
    let error = dx - dy;

    for (;;) {
      for (let n = 0; n < k; n++) this.writeDevice(x, y + n, colour);
      if (x === endX && y === endY) break;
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
    cx = Math.round(cx);
    cy = Math.round(cy);
    radius = Math.round(radius);
    const k = this.scale;
    // A disc of twice the radius at twice the resolution, not a disc of double pixels.
    const r = radius * k;
    const limit = r * r + r;
    const dcx = cx * k + (k - 1) / 2;
    const dcy = cy * k + (k - 1) / 2;
    for (let y = -r - k; y <= r + k; y++) {
      for (let x = -r - k; x <= r + k; x++) {
        if (x * x + y * y <= limit) {
          this.writeDevice(Math.round(dcx + x), Math.round(dcy + y), colour);
        }
      }
    }
    return this;
  }

  /** Circle outline, one pixel thick. */
  strokeCircle(cx: number, cy: number, radius: number, colourId: string): this {
    const colour = getPaletteColour(colourId);
    cx = Math.round(cx);
    cy = Math.round(cy);
    radius = Math.round(radius);
    const k = this.scale;
    const r = radius * k;
    const outer = r * r + r;
    // One drawing-space pixel thick, whatever the scale: a hoop, not a ring of blocks.
    const innerR = r - k;
    const inner = innerR * innerR + innerR;
    const dcx = cx * k + (k - 1) / 2;
    const dcy = cy * k + (k - 1) / 2;
    for (let y = -r - k; y <= r + k; y++) {
      for (let x = -r - k; x <= r + k; x++) {
        const distance = x * x + y * y;
        if (distance <= outer && distance > inner) {
          this.writeDevice(Math.round(dcx + x), Math.round(dcy + y), colour);
        }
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
    const k = this.scale;
    /*
     * Sampled once per *device* column. The profile functions are continuous — they are
     * computed from proportions — so asking them for their value at a half pixel gives a
     * genuinely finer curve rather than the same curve twice as coarse.
     */
    for (let dx = fromX * k; dx <= (toX + 1) * k - 1; dx++) {
      const x = dx / k;
      const top = Math.round(topAt(x) * k);
      const bottom = Math.round(bottomAt(x) * k + k - 1);
      for (let dy = top; dy <= bottom; dy++) this.writeDevice(dx, dy, colour);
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
    const flipped = new PixelCanvas(this.width, this.height, this.scale);
    // Device space: a mirror has to move every rasterised pixel, not every block.
    for (let y = 0; y < this.pixelHeight; y++) {
      for (let x = 0; x < this.pixelWidth; x++) {
        const source = (y * this.pixelWidth + x) * 4;
        const target = (y * this.pixelWidth + (this.pixelWidth - 1 - x)) * 4;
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
    /*
     * Counted in *drawing* space, like `contentBounds`, so that a caller comparing it
     * against `width * height` is comparing two numbers in the same units. A count of
     * rasterised pixels would quadruple the moment a generator declared a scale, and
     * every coverage threshold in the tests would have quietly stopped meaning anything.
     */
    let count = 0;
    for (let y = 0; y < this.height; y++) {
      for (let x = 0; x < this.width; x++) {
        if (this.isOpaque(x, y)) count++;
      }
    }
    return count;
  }

  /** Rasterised pixels that are not transparent. The count that maps to file size. */
  devicePixelCount(): number {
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
