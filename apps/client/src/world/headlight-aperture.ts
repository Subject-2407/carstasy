/**
 * Pure pixel-geometry extraction for vehicle headlight apertures.
 *
 * Headless (no Phaser / DOM dependency) so any car or aftermarket headlight sprite's
 * lens contour can be measured deterministically and unit-tested directly.
 */

export interface HeadlightContourRow {
  /** Row Y in the vehicle sprite canvas. */
  y: number;
  /** Frontmost (rightmost) lit lens X pixel on this row. */
  frontX: number;
  /** Normalised brightness of the lens on this row (0..1). */
  intensity: number;
}

export interface HeadlightAperture {
  frontX: number;
  minFrontX: number;
  topY: number;
  bottomY: number;
  centerY: number;
  heightPx: number;
  contour: readonly HeadlightContourRow[];
}

/**
 * Extract the front-edge lens silhouette from a right-facing vehicle headlight sprite.
 *
 * Operates on raw RGBA pixel data so every car (and every aftermarket headlight part)
 * gets a beam shaped to its exact drawn lens without per-car hardcoding.
 */
export function extractHeadlightAperture(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): HeadlightAperture | null {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;

  const scan = (minLuminance: number): HeadlightContourRow[] => {
    const rows: HeadlightContourRow[] = [];
    for (let y = 0; y < height; y++) {
      let rowFrontX = -1;
      let rowPeakLum = 0;
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x * 4;
        const a = rgba[idx + 3]!;
        if (a < 128) continue;
        const lum = (0.299 * rgba[idx]! + 0.587 * rgba[idx + 1]! + 0.114 * rgba[idx + 2]!) / 255;
        if (lum < minLuminance) continue;
        if (x > rowFrontX) rowFrontX = x;
        if (lum > rowPeakLum) rowPeakLum = lum;
      }
      if (rowFrontX >= 0) {
        rows.push({ y, frontX: rowFrontX, intensity: rowPeakLum });
      }
    }
    return rows;
  };

  // Prefer the actual glowing glass lens over dark ink borders/housings; fall back to any
  // opaque pixel for heavily smoked/tinted lamps.
  let contour = scan(0.32);
  if (contour.length === 0) contour = scan(0);
  if (contour.length === 0) return null;

  let frontX = -Infinity;
  let minFrontX = Infinity;
  for (const row of contour) {
    if (row.frontX > frontX) frontX = row.frontX;
    if (row.frontX < minFrontX) minFrontX = row.frontX;
  }

  const topY = contour[0]!.y;
  const bottomY = contour[contour.length - 1]!.y;
  return {
    frontX,
    minFrontX,
    topY,
    bottomY,
    centerY: (topY + bottomY) / 2,
    heightPx: bottomY - topY + 1,
    contour,
  };
}
