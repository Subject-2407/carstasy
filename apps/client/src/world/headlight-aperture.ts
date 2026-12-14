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
  /** Leftmost lit lens pixel X in the vehicle sprite canvas. */
  minX: number;
  /** Horizontal midpoint of the lit lens (`(minX + frontX) / 2`). */
  centerX: number;
  /** Full horizontal span of the lit lens in native px. */
  widthPx: number;
  topY: number;
  bottomY: number;
  centerY: number;
  heightPx: number;
  /** Mean peak luminance across lit contour rows (`0..1`). */
  meanIntensity: number;
  /** Total lit pixels belonging to the lens shape. */
  litPixelCount: number;
  contour: readonly HeadlightContourRow[];
}

export interface LensGlowProfile {
  /** Local offset from vehicle ground-contact origin (right-facing, native px). */
  offsetPx: { x: number; y: number };
  /** Horizontal scale for `VFX_TEXTURES.roadPool` (256px base width). */
  scaleX: number;
  /** Vertical scale for `VFX_TEXTURES.roadPool` (64px base height). */
  scaleY: number;
  /** Base additive alpha before ambient/yaw modulation. */
  alpha: number;
}

const ROAD_POOL_BASE_W = 256;
const ROAD_POOL_BASE_H = 64;

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

/**
 * Derive a compact, shape-proportional lens halo from a measured headlight aperture.
 *
 * Keeps the glow tight around the drawn housing (never a huge orb) while scaling width,
 * height, and intensity naturally for slim LED slits vs taller halogen/SUV lamps.
 */
export function computeHeadlightLensGlow(
  aperture: HeadlightAperture | null,
  vehicleOrigin: { x: number; y: number },
  fallbackOffsetPx: { x: number; y: number },
): LensGlowProfile {
  if (aperture === null) {
    return {
      offsetPx: { x: fallbackOffsetPx.x, y: fallbackOffsetPx.y },
      scaleX: 48 / ROAD_POOL_BASE_W,
      scaleY: 26 / ROAD_POOL_BASE_H,
      alpha: 0.36,
    };
  }

  // Tight halo wrapping the lens: scales gently with lens dimensions, clamped so it never bloats.
  const glowWidthPx = clamp(22 + aperture.widthPx * 1.75 + aperture.heightPx * 0.45, 32, 68);
  const glowHeightPx = clamp(14 + aperture.heightPx * 1.75, 20, 42);

  // Calibrate intensity from both lens brightness and fill density so tiny/dim lamps stay subtle
  // and full bright lenses read crisp without blowing out the front bumper.
  const boxArea = Math.max(1, aperture.widthPx * aperture.heightPx);
  const fillRatio = clamp(aperture.litPixelCount / boxArea, 0.25, 1);
  const sizeFactor = clamp(Math.sqrt(aperture.litPixelCount) / 9.5, 0.72, 1.18);
  const lumFactor = clamp(0.65 + aperture.meanIntensity * 0.42, 0.72, 1.08);
  const alpha = clamp(0.34 * sizeFactor * lumFactor * (0.85 + fillRatio * 0.15), 0.24, 0.44);

  // Bias slightly toward the front glass edge so the glow hugs the emitted face of the housing.
  const glowX = aperture.centerX + (aperture.frontX - aperture.centerX) * 0.35;
  return {
    offsetPx: {
      x: glowX - vehicleOrigin.x,
      y: aperture.centerY - vehicleOrigin.y,
    },
    scaleX: glowWidthPx / ROAD_POOL_BASE_W,
    scaleY: glowHeightPx / ROAD_POOL_BASE_H,
    alpha,
  };
}

/**
 * Extract the front-edge lens silhouette from a right-facing vehicle headlight sprite.
 *
 * Operates on raw RGBA pixel data so every car (and every aftermarket headlight part)
 * gets a beam and lens glow shaped to its exact drawn lens without per-car hardcoding.
 */
export function extractHeadlightAperture(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): HeadlightAperture | null {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;

  const scan = (
    minLuminance: number,
  ): { rows: HeadlightContourRow[]; minX: number; litPixelCount: number } => {
    const rows: HeadlightContourRow[] = [];
    let minX = Infinity;
    let litPixelCount = 0;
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
        litPixelCount++;
        if (x < minX) minX = x;
        if (x > rowFrontX) rowFrontX = x;
        if (lum > rowPeakLum) rowPeakLum = lum;
      }
      if (rowFrontX >= 0) {
        rows.push({ y, frontX: rowFrontX, intensity: rowPeakLum });
      }
    }
    return { rows, minX, litPixelCount };
  };

  // Prefer the actual glowing glass lens over dark ink borders/housings; fall back to any
  // opaque pixel for heavily smoked/tinted lamps.
  let scanned = scan(0.32);
  if (scanned.rows.length === 0) scanned = scan(0);
  if (scanned.rows.length === 0) return null;

  const { rows: contour, minX, litPixelCount } = scanned;
  let frontX = -Infinity;
  let minFrontX = Infinity;
  let lumSum = 0;
  for (const row of contour) {
    if (row.frontX > frontX) frontX = row.frontX;
    if (row.frontX < minFrontX) minFrontX = row.frontX;
    lumSum += row.intensity;
  }

  const topY = contour[0]!.y;
  const bottomY = contour[contour.length - 1]!.y;
  return {
    frontX,
    minFrontX,
    minX,
    centerX: (minX + frontX) / 2,
    widthPx: frontX - minX + 1,
    topY,
    bottomY,
    centerY: (topY + bottomY) / 2,
    heightPx: bottomY - topY + 1,
    meanIntensity: lumSum / contour.length,
    litPixelCount,
    contour,
  };
}

export interface HeadlightRoadPoolMetrics {
  /** Horizontal distance ahead of the headlight lens where the ray meets the road, native px. */
  aheadPx: number;
  /** Horizontal scale for `VFX_TEXTURES.roadPool` (256px base width). */
  scaleX: number;
  /** Vertical scale for `VFX_TEXTURES.roadPool` (64px base height). */
  scaleY: number;
}

/**
 * Compute where a headlight cone's downward ray lands on the asphalt (`groundY`) and the
 * compact road-reflection dimensions for either Low Beam or High Beam.
 *
 * Higher-mounted lamps (SUVs/trucks) and flatter high-beam rays naturally project their
 * road reflection further forward along the beam axis than dipped low beams.
 */
export function computeHeadlightRoadPool(
  mountHeightPx: number,
  beamReachPx: number,
  variant: 'low' | 'high',
): HeadlightRoadPoolMetrics {
  const h = Math.max(16, mountHeightPx);
  const reach = Math.max(120, beamReachPx);
  if (variant === 'high') {
    // High beam throws far down the road, so its road reflection lands much further ahead.
    return {
      aheadPx: Math.round(clamp(h * 3.2 + reach * 0.32, 300, 440)),
      scaleX: clamp(1.55 + reach / 1400, 1.8, 2.2),
      scaleY: 0.94,
    };
  }
  return {
    aheadPx: Math.round(clamp(h * 2.2 + reach * 0.16, 135, 210)),
    scaleX: clamp(1.02 + reach / 1500, 1.18, 1.4),
    scaleY: 0.72,
  };
}

export interface LampEmitterOffset {
  /** Horizontal offset from the sprite's bottom-centre origin (`width / 2`), native px. */
  offsetX: number;
  /** Vertical offset from the sprite's bottom edge (`height`), negative = upward, native px. */
  offsetY: number;
  /** Distance from the emitter down to the ground baseline (`-offsetY`), native px. */
  dropHeightPx: number;
}

/**
 * Locate the glowing luminaire centroid/bottom inside any streetlamp `_glow_` sprite
 * (bottom-centre origin `(width / 2, height)`).
 *
 * Works for centred globes, flat bars, and cantilevered overhanging arms (e.g.
 * `road_light_street_01`) with zero per-asset hardcoding.
 */
export function extractLampEmitterOffset(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): LampEmitterOffset | null {
  if (width <= 0 || height <= 0 || rgba.length < width * height * 4) return null;

  let weightSum = 0;
  let weightedX = 0;
  let weightedY = 0;
  let bottomY = -1;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      const a = rgba[idx + 3]!;
      if (a < 32) continue;
      const lum = (0.299 * rgba[idx]! + 0.587 * rgba[idx + 1]! + 0.114 * rgba[idx + 2]!) / 255;
      const w = (a / 255) * Math.max(0.15, lum);
      weightSum += w;
      weightedX += (x + 0.5) * w;
      weightedY += (y + 0.5) * w;
      if (y > bottomY) bottomY = y;
    }
  }

  if (weightSum <= 0 || bottomY < 0) return null;

  const centerX = weightedX / weightSum;
  const centerY = weightedY / weightSum;
  // Start the downward cone right at the lower half of the glowing bulb.
  const emitY = centerY * 0.55 + bottomY * 0.45;
  const dropHeightPx = Math.max(48, height - emitY);
  return {
    offsetX: Math.round(centerX - width / 2),
    offsetY: -Math.round(dropHeightPx),
    dropHeightPx: Math.round(dropHeightPx),
  };
}
