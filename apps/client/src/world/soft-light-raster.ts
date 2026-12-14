/**
 * Headless procedural soft-cone light rasterizers (white RGB + smooth alpha).
 *
 * Replaces hard polygon `ctx.clip()` cones with continuous longitudinal and transverse
 * penumbra falloffs so headlight beams and streetlamp cones fade organically into the air
 * without razor-sharp geometric edges.
 *
 * Zero Phaser / DOM dependencies so every falloff curve can be unit-tested directly.
 */

import type { HeadlightAperture } from './headlight-aperture.js';

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

/** Hermite smoothstep mapping `x` from `[edge0, edge1]` into `[0, 1]`. */
export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

/**
 * Compute a smooth transverse penumbra multiplier (`0..1`) for a coordinate `pos`
 * relative to a cone span `[minEdge, maxEdge]`.
 *
 * `minFeather` and `maxFeather` specify what fraction of the span (`0..0.5`) smoothly
 * fades from the interior to `0` at each boundary, eliminating hard clip lines.
 */
export function softConeTransverseWeight(
  pos: number,
  minEdge: number,
  maxEdge: number,
  minFeather: number,
  maxFeather: number,
): number {
  const span = maxEdge - minEdge;
  if (span <= 0) return 0;
  const t = (pos - minEdge) / span;
  if (t <= 0 || t >= 1) return 0;

  const left = minFeather > 0 ? smoothstep(0, minFeather, t) : 1;
  const right = maxFeather > 0 ? smoothstep(0, maxFeather, 1 - t) : 1;
  // Gaussian-like bell with a generous bright core and ultra-smooth asymptotic edge falloff.
  const centered = (t - 0.5) * 2; // -1..1
  const gauss = Math.exp(-2.15 * centered * centered);
  return left * right * (0.28 + 0.72 * gauss);
}

export interface HeadlightBeamRasterOptions {
  width: number;
  height: number;
  contourPadPx: number;
  beamReachPx: number;
  lensCenterY: number;
  lensHalfHeightPx: number;
  farTopY: number;
  farBottomY: number;
  mountHeightPx: number;
  aperture?: HeadlightAperture | null;
}

/**
 * Rasterize a right-facing vehicle headlight cone with soft top/bottom penumbra edges,
 * smooth inverse-distance throw, and optional sprite-derived lens contour shaping.
 */
export function rasterizeSoftHeadlightBeam(options: HeadlightBeamRasterOptions): Uint8ClampedArray {
  const {
    width,
    height,
    contourPadPx,
    beamReachPx,
    lensCenterY,
    lensHalfHeightPx,
    farTopY,
    farBottomY,
    mountHeightPx,
    aperture,
  } = options;

  const out = new Uint8ClampedArray(width * height * 4);
  const nearTopY = lensCenterY - lensHalfHeightPx;
  const nearBottomY = lensCenterY + lensHalfHeightPx;

  // Pre-build a per-row lens front X and intensity lookup for near-field contour shaping.
  const rowFrontX = new Float32Array(height).fill(contourPadPx);
  const rowIntensity = new Float32Array(height).fill(0);
  if (aperture !== null && aperture !== undefined && aperture.contour.length > 0) {
    for (const row of aperture.contour) {
      const cy = Math.round(lensCenterY + (row.y - aperture.centerY));
      if (cy >= 0 && cy < height) {
        rowFrontX[cy] = Math.max(0, contourPadPx + (row.frontX - aperture.frontX));
        rowIntensity[cy] = Math.max(0.35, row.intensity);
      }
    }
    // Fill rows above/below the lens with nearest contour front X so near-field feathering is continuous.
    const first = aperture.contour[0]!;
    const last = aperture.contour[aperture.contour.length - 1]!;
    const topStartY = Math.max(0, Math.round(lensCenterY + (first.y - aperture.centerY)));
    const bottomEndY = Math.min(height - 1, Math.round(lensCenterY + (last.y - aperture.centerY)));
    const topFrontX = Math.max(0, contourPadPx + (first.frontX - aperture.frontX));
    const bottomFrontX = Math.max(0, contourPadPx + (last.frontX - aperture.frontX));
    for (let y = 0; y < topStartY; y++) rowFrontX[y] = topFrontX;
    for (let y = bottomEndY + 1; y < height; y++) rowFrontX[y] = bottomFrontX;
  }

  const safeReach = Math.max(1, beamReachPx);
  const nearFieldReach = safeReach * 0.34;
  // Match near-field lens emission slope to the cone's actual vertical centreline tilt.
  const farCenterY = (farTopY + farBottomY) / 2;
  const beamSlope = (farCenterY - lensCenterY) / safeReach;

  for (let y = 0; y < height; y++) {
    const startX = rowFrontX[y]!;
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const dx = x - startX;
      // Soft feather behind the lens front so the emitter edge never looks cut with scissors.
      const behindFeather = dx < 0 ? smoothstep(-Math.max(4, lensHalfHeightPx * 0.85), 0, dx) : 1;
      if (behindFeather <= 0) continue;

      const u = clamp01(Math.max(0, dx) / safeReach);
      if (u >= 1) continue;

      // Smoothly expand cone from the lens aperture toward the far top/bottom scatter bounds.
      // Slightly sub-linear exponent gives a fuller beam immediately ahead of the bumper so
      // the cone envelopes the road reflection seamlessly instead of pinching into a thin ray.
      const expand = Math.pow(u, 0.78);
      const padNear = Math.max(8, lensHalfHeightPx * 1.15);
      const topEdge = nearTopY - padNear * (1 - expand) + (farTopY - nearTopY) * expand;
      const bottomEdge = nearBottomY + padNear * (1 - expand) + (farBottomY - nearBottomY) * expand;

      // Full-width smoothstep penumbra (0.48..0.5) paired with Gaussian core = zero visible edge line.
      const topFeather = 0.48;
      const bottomFeather = 0.5;
      const transverse = softConeTransverseWeight(y, topEdge, bottomEdge, topFeather, bottomFeather);
      if (transverse <= 0) continue;

      // Smooth inverse-distance throw with a long gentle tail fade to exact 0 at u = 1.
      const tailFade = smoothstep(1, 0.28, u);
      const distFalloff = (1 / (1 + 2.3 * u * u + 1.5 * u)) * tailFade;

      // Linearly interpolated near-field lens emission (no 1px stair-stepping).
      let nearBoost = 0;
      if (dx >= 0 && dx < nearFieldReach) {
        const srcYf = y - dx * beamSlope;
        const y0 = Math.floor(srcYf);
        const y1 = y0 + 1;
        const frac = srcYf - y0;
        const i0 = y0 >= 0 && y0 < height ? rowIntensity[y0]! : 0;
        const i1 = y1 >= 0 && y1 < height ? rowIntensity[y1]! : 0;
        const emit = i0 + (i1 - i0) * frac;
        if (emit > 0) {
          const nu = dx / nearFieldReach;
          nearBoost = 0.16 * emit * Math.pow(1 - nu, 2) * transverse;
        }
      }

      // Soft outer margin so alpha is always strictly 0 on top, bottom, and far-right borders.
      const borderMargin =
        smoothstep(0, 5, y) * smoothstep(0, 5, height - 1 - y) * smoothstep(0, 6, width - 1 - x);

      const alpha = clamp01((0.88 * distFalloff * transverse + nearBoost) * behindFeather * borderMargin);
      if (alpha <= 0.001) continue;

      const idx = rowOffset + x * 4;
      out[idx] = 255;
      out[idx + 1] = 255;
      out[idx + 2] = 255;
      out[idx + 3] = Math.round(alpha * 255);
    }
  }

  return out;
}

export interface LampConeRasterOptions {
  width: number;
  height: number;
  /** Half-width at the bulb (`y = 0`), as fraction of `width` (`0..0.5`). */
  topHalfWidthFrac?: number;
  /** Half-width at the road (`y = height`), as fraction of `width` (`0..0.5`). */
  bottomHalfWidthFrac?: number;
}

/**
 * Rasterize a downward streetlamp cone with soft Gaussian/smoothstep side penumbras
 * and natural vertical attenuation (zero hard trapezoid edges).
 */
export function rasterizeSoftLampCone(options: LampConeRasterOptions): Uint8ClampedArray {
  const { width, height } = options;
  const topHalfW = width * (options.topHalfWidthFrac ?? 0.09);
  const bottomHalfW = width * (options.bottomHalfWidthFrac ?? 0.49);
  const cx = width / 2;

  const out = new Uint8ClampedArray(width * height * 4);
  const safeH = Math.max(1, height - 1);

  for (let y = 0; y < height; y++) {
    const v = y / safeH;
    // Slight curved widening near the bulb so the upper cone feels rounded rather than pinched.
    const halfW = topHalfW + (bottomHalfW - topHalfW) * Math.pow(v, 0.86);

    // Vertical falloff: soft bulb bloom at top, smooth atmospheric fade to 0 at bottom.
    const topFade = smoothstep(0, 0.04, v);
    const bottomFade = smoothstep(1, 0.45, v);
    const vertical = (1 / (1 + 3.4 * v * v + 1.8 * v)) * bottomFade * (0.65 + 0.35 * topFade);

    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const normDist = Math.abs(x + 0.5 - cx) / Math.max(1, halfW);
      if (normDist >= 1) continue;

      // Soft radial-like horizontal penumbra (wide, smooth rolloff instead of a hard edge).
      const edge = smoothstep(1, 0.08, normDist);
      const core = Math.pow(1 - normDist * normDist, 1.5);
      const horizontal = edge * (0.42 + 0.58 * core);

      const alpha = clamp01(0.62 * vertical * horizontal);
      if (alpha <= 0.001) continue;

      const idx = rowOffset + x * 4;
      out[idx] = 255;
      out[idx + 1] = 255;
      out[idx + 2] = 255;
      out[idx + 3] = Math.round(alpha * 255);
    }
  }

  return out;
}
