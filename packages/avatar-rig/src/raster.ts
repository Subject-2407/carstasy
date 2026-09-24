/**
 * The avatar rig's rasteriser: a small 3D mannequin, projected, shaded and outlined.
 *
 * A person seen at three-quarters is not a flat shape. The near shoulder is wider than
 * the far one, the chest turns away from the light, the far arm vanishes behind the torso
 * at some angles and not at others, and a collar opens towards the viewer. Faking that in
 * 2D means one hand-drawn special case per angle; modelling it means none. So the rig is
 * a mannequin of analytic primitives, and every pixel is an orthographic ray cast into it:
 *
 *  - **Spheres** (swept into chains, for limbs), **ellipsoids** (skull, jaw, bust, feet)
 *    and a **loft** (the torso: a stack of horizontal ellipses whose depth and width follow
 *    measured curves). All three have exact ray intersections and exact normals, so the
 *    shading is a property of the geometry rather than of a guess.
 *  - A **part** is a union of primitives with one material. A garment is a part built from
 *    the body's own primitives, inflated by its ease and cut by a clip in body space —
 *    which is also what makes a hem a hem: the ray that misses the cloth hits the body
 *    underneath, and the ray that enters a sleeve opening sees its inside.
 *  - A depth buffer resolves the parts, in real depth. Nothing is ordered by hand.
 *
 * Then the passes pixel art is read by, on the resolved image: a selective outline in each
 * material's darkest step, a contact shadow where something nearer sits between a pixel
 * and the light, and a contour where a surface crosses one much further behind it.
 *
 * World space is canvas pixels: `x` right, `y` **up** from the contact line, `z` towards
 * the viewer. Deterministic: pixel-centre sampling and closed-form intersections only.
 */

import { getRamp, rampStepId } from '@carstasy/game-data';

export type Vec3 = readonly [number, number, number];

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const lerp3 = (a: Vec3, b: Vec3, t: number): Vec3 => add(a, scale(sub(b, a), t));
export function normalise(a: Vec3): Vec3 {
  const length = Math.hypot(a[0], a[1], a[2]);
  return length === 0 ? [0, 0, 1] : [a[0] / length, a[1] / length, a[2] / length];
}

// ---------------------------------------------------------------------------
// Primitives
// ---------------------------------------------------------------------------

interface RayHit {
  z: number;
  normal: Vec3;
}

export interface Primitive {
  /** Screen-space bounds, world x and y (y up). */
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  /** Front and back intersections of the ray through (x, y) travelling into the screen. */
  intersect(x: number, y: number): { front: RayHit; back: RayHit } | null;
  contains(p: Vec3): boolean;
}

export function sphere(centre: Vec3, radius: number): Primitive {
  const [cx, cy, cz] = centre;
  const r2 = radius * radius;
  return {
    minX: cx - radius,
    maxX: cx + radius,
    minY: cy - radius,
    maxY: cy + radius,
    intersect(x, y) {
      const dx = x - cx;
      const dy = y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 > r2) return null;
      const dz = Math.sqrt(r2 - d2);
      return {
        front: { z: cz + dz, normal: [dx / radius, dy / radius, dz / radius] },
        back: { z: cz - dz, normal: [-dx / radius, -dy / radius, dz / radius] },
      };
    },
    contains(p) {
      const d = sub(p, centre);
      return dot(d, d) <= r2;
    },
  };
}

/** An ellipsoid with orthonormal `axes` and one radius along each. */
export function ellipsoid(centre: Vec3, axes: readonly [Vec3, Vec3, Vec3], radii: Vec3): Primitive {
  const reach = [0, 1].map((component) =>
    Math.sqrt(axes.reduce((sum, axis, i) => sum + (axis[component] as number) ** 2 * (radii[i] as number) ** 2, 0)),
  ) as [number, number];
  const local = (p: Vec3): Vec3 => [
    dot(sub(p, centre), axes[0]) / radii[0],
    dot(sub(p, centre), axes[1]) / radii[1],
    dot(sub(p, centre), axes[2]) / radii[2],
  ];
  // The ray direction is (0, 0, -1) in world space.
  const dir: Vec3 = [-axes[0][2] / radii[0], -axes[1][2] / radii[1], -axes[2][2] / radii[2]];
  const a = dot(dir, dir);
  const normalAt = (q: Vec3): Vec3 =>
    normalise(add(add(scale(axes[0], q[0] / radii[0]), scale(axes[1], q[1] / radii[1])), scale(axes[2], q[2] / radii[2])));
  return {
    minX: centre[0] - reach[0],
    maxX: centre[0] + reach[0],
    minY: centre[1] - reach[1],
    maxY: centre[1] + reach[1],
    intersect(x, y) {
      // Start the ray in the ellipsoid's plane of depth; `t` is then measured from there.
      const o = local([x, y, centre[2]]);
      const b = 2 * dot(o, dir);
      const c = dot(o, o) - 1;
      const disc = b * b - 4 * a * c;
      if (disc < 0) return null;
      const root = Math.sqrt(disc);
      const t0 = (-b - root) / (2 * a);
      const t1 = (-b + root) / (2 * a);
      const at = (t: number): Vec3 => add(o, scale(dir, t));
      const front = normalAt(at(t0));
      const back = normalAt(at(t1));
      return {
        front: { z: centre[2] - t0, normal: front },
        back: { z: centre[2] - t1, normal: [-back[0], -back[1], Math.abs(back[2])] },
      };
    },
    contains(p) {
      const q = local(p);
      return dot(q, q) <= 1;
    },
  };
}

/** One horizontal slice of a loft: an ellipse `depth` deep along `forward`, `width` wide across. */
export interface LoftSection {
  /** Centre of the slice along the forward axis, px from the loft's root. */
  centre: number;
  /** Half-depth along forward, px. */
  depth: number;
  /** Half-width across, px. */
  width: number;
}

/**
 * A stack of horizontal ellipses: the torso.
 *
 * Every ray the rig casts is horizontal — the camera never pitches — so at any pixel row the
 * loft is exactly one ellipse and the hit is a quadratic. The vertical part of the normal
 * comes from how fast the section changes with height, which is what turns a chest into a
 * surface that faces the light and a waist into one that faces away from it.
 */
export function loft(
  root: Vec3,
  forward: Vec3,
  side: Vec3,
  bottom: number,
  top: number,
  sectionOf: (y: number) => LoftSection | null,
): Primitive {
  // Every pixel of a row asks for the same slice, and the normal asks for its neighbours
  // half a pixel up and down: a slice is computed once per height, not once per pixel.
  const slices = new Map<number, LoftSection | null>();
  const sectionAt = (y: number): LoftSection | null => {
    let slice = slices.get(y);
    if (slice === undefined) {
      slice = sectionOf(y);
      slices.set(y, slice);
    }
    return slice;
  };
  let reach = 0;
  for (let y = bottom; y <= top; y += 1) {
    const s = sectionAt(y);
    if (s !== null) reach = Math.max(reach, Math.abs(s.centre) + Math.max(s.depth, s.width));
  }
  const horizontal = (x: number, z: number): [number, number] => {
    const dx = x - root[0];
    const dz = z - root[2];
    return [dx * forward[0] + dz * forward[2], dx * side[0] + dz * side[2]];
  };
  const implicit = (a: number, c: number, s: LoftSection): number => ((a - s.centre) / s.depth) ** 2 + (c / s.width) ** 2;
  return {
    minX: root[0] - reach,
    maxX: root[0] + reach,
    minY: bottom,
    maxY: top,
    intersect(x, y) {
      if (y < bottom || y > top) return null;
      const s = sectionAt(y);
      if (s === null || s.depth <= 0 || s.width <= 0) return null;
      const [a0, c0] = horizontal(x, root[2]);
      const p = forward[2] / s.depth;
      const q = (a0 - s.centre) / s.depth;
      const m = side[2] / s.width;
      const n = c0 / s.width;
      const A = p * p + m * m;
      const B = 2 * (p * q + m * n);
      const C = q * q + n * n - 1;
      const disc = B * B - 4 * A * C;
      if (disc < 0) return null;
      const root2 = Math.sqrt(disc);
      const zFront = root[2] + (-B + root2) / (2 * A);
      const zBack = root[2] + (-B - root2) / (2 * A);
      const normalAt = (z: number): Vec3 => {
        const [a, c] = horizontal(x, z);
        const below = sectionAt(y - 0.5) ?? s;
        const above = sectionAt(y + 0.5) ?? s;
        const dFda = (2 * (a - s.centre)) / s.depth ** 2;
        const dFdc = (2 * c) / s.width ** 2;
        const dFdy = implicit(a, c, above) - implicit(a, c, below);
        return normalise([
          dFda * forward[0] + dFdc * side[0],
          dFdy,
          dFda * forward[2] + dFdc * side[2],
        ]);
      };
      const front = normalAt(zFront);
      const back = normalAt(zBack);
      return {
        front: { z: zFront, normal: front },
        back: { z: zBack, normal: [-back[0], -back[1], Math.abs(back[2])] },
      };
    },
    contains(pt) {
      if (pt[1] < bottom || pt[1] > top) return false;
      const s = sectionAt(pt[1]);
      if (s === null) return false;
      const [a, c] = horizontal(pt[0], pt[2]);
      return implicit(a, c, s) <= 1;
    },
  };
}

/** Spheres swept along a segment, radius interpolated through `radii`. Spaced finely enough to read as a tube. */
export function chain(a: Vec3, b: Vec3, radii: readonly number[], spacing = 0.5): Primitive[] {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const count = Math.max(1, Math.ceil(length / spacing));
  const out: Primitive[] = [];
  for (let i = 0; i <= count; i++) {
    const t = i / count;
    out.push(sphere(lerp3(a, b, t), radiusAlong(radii, t)));
  }
  return out;
}

export function radiusAlong(radii: readonly number[], t: number): number {
  if (radii.length === 1) return radii[0] as number;
  const position = Math.max(0, Math.min(1, t)) * (radii.length - 1);
  const index = Math.min(radii.length - 2, Math.floor(position));
  const f = position - index;
  return (radii[index] as number) * (1 - f) + (radii[index + 1] as number) * f;
}

// ---------------------------------------------------------------------------
// Materials and parts
// ---------------------------------------------------------------------------

/**
 * A shade ramp and how its steps are spent. Step 0 is always the outline; `n` thresholds
 * on the diffuse term select steps `1..n+1`.
 */
export interface Material {
  ramp: string;
  thresholds: readonly number[];
}

export const SKIN_THRESHOLDS: readonly number[] = [-0.02, 0.32, 0.7, 0.92];
export const CLOTH_THRESHOLDS: readonly number[] = [0.05, 0.55, 0.88];
export const HAIR_THRESHOLDS: readonly number[] = [0.1, 0.6, 0.9];

/** What a part's detail callback is told about the pixel it is shading. */
export interface SurfacePoint {
  /** World point hit. */
  p: Vec3;
  /** Canvas pixel. */
  px: number;
  py: number;
  normal: Vec3;
  interior: boolean;
}

export interface PartSpec {
  layer: string;
  material: Material;
  primitives: readonly Primitive[];
  /** Keep only surface points this returns true for. A hem, a hairline, a neckline. */
  clip?: (p: Vec3) => boolean;
  /** Step offset for the whole part. */
  stepOffset?: number;
  /** Adjust the shaded step: seams, hems, texture. */
  detail?: (point: SurfacePoint, step: number) => number;
  /** Whether the inside of the part may show through an opening. Garments yes, skin no. */
  hollow?: boolean;
  /** Depth added before resolving, px. How a garment wins a tie against the body it wraps. */
  bias?: number;
  noOutline?: boolean;
}

/** Key light: from the front-right, above, and towards the viewer. Mirrored with the sprite. */
export const LIGHT: Vec3 = normalise([0.52, 0.62, 0.58]);

/** Integer hash of a position, for texture that must not crawl between frames. */
export function hash3(x: number, y: number, z: number, salt = 0): number {
  let h = (Math.round(x) * 374761393 + Math.round(y) * 668265263 + Math.round(z) * 1440662683 + salt * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

// ---------------------------------------------------------------------------
// The rasteriser
// ---------------------------------------------------------------------------

interface Sample {
  part: number;
  z: number;
  step: number;
}

/** A resolved image: one palette id per pixel per layer, and which layer owns each pixel. */
export interface RigImage {
  width: number;
  height: number;
  /** Palette colour id per pixel, row-major, `null` where transparent. */
  pixels: (string | null)[];
  /** Owning layer per pixel. */
  layers: (string | null)[];
}

export class RigRaster {
  readonly width: number;
  readonly height: number;
  readonly originY: number;
  private readonly parts: PartSpec[] = [];
  private readonly samples: (Sample | null)[];
  private readonly depth: Float32Array;

  constructor(width: number, height: number, originY: number) {
    this.width = width;
    this.height = height;
    this.originY = originY;
    this.samples = new Array<Sample | null>(width * height).fill(null);
    this.depth = new Float32Array(width * height).fill(-Infinity);
  }

  /** World y (up) of a canvas row's pixel centre. */
  worldY(row: number): number {
    return this.originY - row - 0.5;
  }

  add(spec: PartSpec): void {
    const index = this.parts.length;
    this.parts.push(spec);
    const rampLength = getRamp(spec.material.ramp).colours.length;
    const bias = spec.bias ?? 0;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of spec.primitives) {
      minX = Math.min(minX, p.minX);
      maxX = Math.max(maxX, p.maxX);
      minY = Math.min(minY, p.minY);
      maxY = Math.max(maxY, p.maxY);
    }
    const col0 = Math.max(0, Math.floor(minX) - 1);
    const col1 = Math.min(this.width - 1, Math.ceil(maxX) + 1);
    const row0 = Math.max(0, Math.floor(this.originY - maxY) - 1);
    const row1 = Math.min(this.height - 1, Math.ceil(this.originY - minY) + 1);

    /*
     * Each primitive scans only its own few pixels, keeping the nearest hit per pixel in a
     * scratch buffer the size of the part; the part is then shaded and committed once. A
     * limb is a few hundred small spheres, and testing every one of them at every pixel of
     * the limb's bounding box was nearly all of the rig's time.
     *
     * Primitives are visited in order and a later one wins only when strictly nearer, so
     * the result is exactly what a per-pixel loop over the same list would produce.
     */
    const partW = col1 - col0 + 1;
    const partH = row1 - row0 + 1;
    const bestZ = new Float64Array(partW * partH).fill(-Infinity);
    const bestNormal: (Vec3 | null)[] = new Array<Vec3 | null>(partW * partH).fill(null);
    const bestInterior = new Uint8Array(partW * partH);
    for (const prim of spec.primitives) {
      const pc0 = Math.max(col0, Math.floor(prim.minX - 0.5));
      const pc1 = Math.min(col1, Math.ceil(prim.maxX - 0.5));
      const pr0 = Math.max(row0, Math.floor(this.originY - prim.maxY - 0.5));
      const pr1 = Math.min(row1, Math.ceil(this.originY - prim.minY - 0.5));
      for (let row = pr0; row <= pr1; row++) {
        const y = this.worldY(row);
        if (y < prim.minY || y > prim.maxY) continue;
        for (let col = pc0; col <= pc1; col++) {
          const x = col + 0.5;
          if (x < prim.minX || x > prim.maxX) continue;
          const hit = prim.intersect(x, y);
          if (hit === null) continue;
          const k = (row - row0) * partW + (col - col0);
          if (hit.front.z <= (bestZ[k] as number) && hit.back.z <= (bestZ[k] as number)) continue;
          const front: Vec3 = [x, y, hit.front.z];
          if (spec.clip === undefined || spec.clip(front)) {
            if (hit.front.z > (bestZ[k] as number)) {
              bestZ[k] = hit.front.z;
              bestNormal[k] = hit.front.normal;
              bestInterior[k] = 0;
            }
          } else if (spec.hollow === true) {
            const back: Vec3 = [x, y, hit.back.z];
            if (hit.back.z <= (bestZ[k] as number)) continue;
            const buried = spec.primitives.some((other) => other !== prim && other.contains(back));
            if (!buried && spec.clip(back)) {
              bestZ[k] = hit.back.z;
              bestNormal[k] = hit.back.normal;
              bestInterior[k] = 1;
            }
          }
        }
      }
    }

    for (let row = row0; row <= row1; row++) {
      const y = this.worldY(row);
      for (let col = col0; col <= col1; col++) {
        const x = col + 0.5;
        const k = (row - row0) * partW + (col - col0);
        const normal = bestNormal[k];
        if (normal === null || normal === undefined) continue;
        const best = { z: bestZ[k] as number, normal, interior: bestInterior[k] === 1 };

        const at = row * this.width + col;
        const z = best.z + bias;
        if (z <= (this.depth[at] as number)) continue;

        let step: number;
        if (best.interior) {
          step = 1;
        } else {
          const diffuse = dot(best.normal, LIGHT);
          step = 1;
          for (const threshold of spec.material.thresholds) if (diffuse >= threshold) step++;
        }
        step += spec.stepOffset ?? 0;
        if (spec.detail !== undefined) {
          step = spec.detail({ p: [x, y, best.z], px: col, py: row, normal: best.normal, interior: best.interior }, step);
        }
        step = Math.max(1, Math.min(rampLength - 1, step));
        this.depth[at] = z;
        this.samples[at] = { part: index, z, step };
      }
    }
  }

  /** Depth of the visible surface at a pixel, or `-Infinity`. */
  depthAt(col: number, row: number): number {
    if (col < 0 || row < 0 || col >= this.width || row >= this.height) return -Infinity;
    return this.depth[row * this.width + col] as number;
  }

  /** The layer and ramp that own a pixel. */
  ownerAt(col: number, row: number): { layer: string; ramp: string; z: number } | null {
    if (col < 0 || row < 0 || col >= this.width || row >= this.height) return null;
    const sample = this.samples[row * this.width + col];
    if (sample === null || sample === undefined) return null;
    const spec = this.parts[sample.part] as PartSpec;
    return { layer: spec.layer, ramp: spec.material.ramp, z: sample.z };
  }

  resolve(): RigImage {
    const w = this.width;
    const owner = (col: number, row: number): Sample | null =>
      col < 0 || row < 0 || col >= w || row >= this.height ? null : (this.samples[row * w + col] ?? null);

    const pixels: (string | null)[] = new Array<string | null>(w * this.height).fill(null);
    const layers: (string | null)[] = new Array<string | null>(w * this.height).fill(null);
    for (let row = 0; row < this.height; row++) {
      for (let col = 0; col < w; col++) {
        const sample = owner(col, row);
        if (sample === null) continue;
        const spec = this.parts[sample.part] as PartSpec;
        let step = sample.step;

        // Contact shadow: something much nearer between this pixel and the light.
        const toLight = [owner(col + 1, row - 1), owner(col, row - 1), owner(col + 1, row - 2)];
        if (toLight.some((s) => s !== null && s.part !== sample.part && s.z > sample.z + 2.5)) step -= 1;

        // Contour: the neighbour is the same colour but a long way behind.
        const around = [owner(col - 1, row), owner(col + 1, row), owner(col, row - 1), owner(col, row + 1)];
        if (
          around.some(
            (s) =>
              s !== null &&
              s.z < sample.z - 3.5 &&
              (this.parts[s.part] as PartSpec).material.ramp === spec.material.ramp,
          )
        ) {
          step = Math.min(step, 1);
        }

        if (spec.noOutline !== true && around.some((s) => s === null)) step = 0;

        pixels[row * w + col] = rampStepId(spec.material.ramp, Math.max(0, step));
        layers[row * w + col] = spec.layer;
      }
    }
    return { width: w, height: this.height, pixels, layers };
  }
}
