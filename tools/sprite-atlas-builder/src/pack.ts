/**
 * Shelf packing (P2-T14).
 *
 * A pure rectangle packer: sizes in, positions out. No images, no files, so the part
 * that has to be deterministic is also the part that is trivial to test.
 *
 * **Shelf, not MaxRects.** MaxRects packs tighter, and for this content the difference
 * is a few per cent: the sprites are pixel art on a handful of shared canvas sizes, so
 * sorting by height groups them into rows that are already nearly full. A shelf packer
 * is fifty lines and obviously correct; the tighter algorithm would be four hundred and
 * would need its own tests to believe.
 *
 * Determinism matters more than density here. An atlas whose layout shifts between
 * builds invalidates every cached page for every player, and turns a change to one
 * sprite into a change to every frame's coordinates. Inputs are therefore sorted by
 * height and then by id — never by insertion order, which is a property of whatever
 * walked the directory.
 */

/** A rectangle to place. */
export interface PackInput {
  id: string;
  width: number;
  height: number;
}

/** Where it went. */
export interface PackedRect extends PackInput {
  x: number;
  y: number;
}

export interface PackOptions {
  /** Page width, native pixels. Height grows to fit. */
  pageWidth?: number;
  /**
   * Transparent gutter around every frame, native pixels.
   *
   * One pixel. With nearest-neighbour sampling and integer-only scaling a gutter is
   * strictly unnecessary, and it is here anyway because "integer-only" is a property of
   * the *current* renderer: the first time anything samples between texels — a shader,
   * a screen-space effect, a device that rounds a viewport oddly — a zero-gutter atlas
   * bleeds the neighbouring sprite's edge into every frame, and the symptom is a single
   * stray pixel that nobody can reproduce.
   */
  padding?: number;
  /** Refuse to grow the page past this height. */
  maxPageHeight?: number;
  /**
   * Narrow the finished page to the width actually used. On by default.
   *
   * `pageWidth` is a *limit*, not a size. A category with a dozen frames fills one
   * short shelf and would otherwise carry a kilobyte-wide texture that is mostly
   * nothing — which costs real memory on the devices least able to spare it.
   */
  shrinkToFit?: boolean;
}

export const DEFAULT_PAGE_WIDTH = 512;
export const DEFAULT_PADDING = 1;
export const DEFAULT_MAX_PAGE_HEIGHT = 4096;

export interface PackResult {
  width: number;
  height: number;
  rects: readonly PackedRect[];
  /** Fraction of the page covered by frames, ignoring gutters. Diagnostics only. */
  occupancy: number;
}

export class PackError extends Error {}

/**
 * Place every rectangle on a page.
 *
 * Sorted tallest first so each shelf is set by its first item and the rest slot in
 * beneath its ceiling; sorting by id breaks ties, which is what makes two runs over the
 * same set produce byte-identical output.
 */
export function packRects(inputs: readonly PackInput[], options: PackOptions = {}): PackResult {
  const pageWidth = options.pageWidth ?? DEFAULT_PAGE_WIDTH;
  const padding = options.padding ?? DEFAULT_PADDING;
  const maxHeight = options.maxPageHeight ?? DEFAULT_MAX_PAGE_HEIGHT;

  if (inputs.length === 0) return { width: 0, height: 0, rects: [], occupancy: 0 };

  const sorted = [...inputs].sort((a, b) => b.height - a.height || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  for (const input of sorted) {
    if (input.width + padding * 2 > pageWidth) {
      throw new PackError(
        `"${input.id}" is ${input.width} px wide, which does not fit a ${pageWidth} px page`,
      );
    }
  }

  const rects: PackedRect[] = [];
  let shelfY = 0;
  let shelfHeight = 0;
  let cursorX = 0;

  for (const input of sorted) {
    const boxWidth = input.width + padding * 2;
    const boxHeight = input.height + padding * 2;

    if (cursorX + boxWidth > pageWidth) {
      shelfY += shelfHeight;
      shelfHeight = 0;
      cursorX = 0;
    }

    rects.push({ ...input, x: cursorX + padding, y: shelfY + padding });
    cursorX += boxWidth;
    if (boxHeight > shelfHeight) shelfHeight = boxHeight;
  }

  const height = shelfY + shelfHeight;
  if (height > maxHeight) {
    throw new PackError(`packed page is ${height} px tall, past the ${maxHeight} px limit`);
  }

  const usedWidth = rects.reduce((widest, rect) => Math.max(widest, rect.x + rect.width), 0) + padding;
  const width = (options.shrinkToFit ?? true) ? Math.min(pageWidth, usedWidth) : pageWidth;

  const covered = rects.reduce((total, rect) => total + rect.width * rect.height, 0);

  return {
    width,
    height,
    // Sorted by id so the manifest reads the same however the packer walked them.
    rects: [...rects].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    occupancy: height === 0 || width === 0 ? 0 : covered / (width * height),
  };
}

/**
 * Round a page height up to the next power of two.
 *
 * Offered, not applied. Some GPUs still want power-of-two textures and some drivers
 * are slower without; a page that is 260 px tall wastes half its memory rounding to
 * 512, which on a small atlas is worse than the alignment is worth. The caller decides.
 */
export function nextPowerOfTwo(value: number): number {
  if (value <= 1) return 1;
  return 2 ** Math.ceil(Math.log2(value));
}
