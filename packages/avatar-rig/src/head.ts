/**
 * The head: one smooth surface, and a face drawn onto it from designed parts.
 *
 * The first head was a skull, a jaw, a cheek, a chin and a brow as five separate
 * ellipsoids. Turned to three-quarters their unions showed as lumps and dents — a jaw that
 * bulged, a cheek that caved — and the features were single pixels dropped on landmarks, so
 * an eye was a dark bar and a lip could land on the edge of the cheek. That read as
 * disfigured, and it was.
 *
 * There is no nose. At this size it is two or three pixels whichever way it is drawn, and
 * every version read as a smudge or a growth rather than a nose; eyes, brows and a mouth on
 * a well-shaped head carry a face without one, as they do in most pixel art at this scale.
 *
 * So the head is now a **loft**, like the torso: a stack of horizontal ellipses from the
 * chin to the crown whose depth and width follow one measured profile. A loft has no seams
 * to show. Face shape is a set of offsets to that profile's width at five bands — forehead,
 * cheekbone, jaw, chin — plus a length scale for the lower face, and every preset is a
 * small, checked set of those numbers. There are no sliders: a slider can combine a narrow
 * jaw with a long face and a wide chin, and a preset cannot.
 *
 * The features are **templates**, a few pixels each, designed for this size and view and
 * placed where their landmark lands on the surface. The far eye has its own, narrower
 * templates, because a turned head foreshortens it; a template that is merely clipped
 * reads as an eye with a piece missing.
 *
 * Coordinates are the rig's: `a` forward, `b` up, `c` towards the right, in fractions of
 * stature, in the head's own frame (which turns `headTurn` further than the body).
 */

import type { AvatarGender, BrowStyle, EyeShape, FaceShape, MouthStyle, SkinDetail } from './look.js';
import { ellipsoid, hash3, loft } from './raster.js';
import type { LoftSection, Primitive, RigImage, RigRaster, Vec3 } from './raster.js';

type Pair = readonly [number, number];
/** `[b, front, back, halfWidth]`. */
type Section = readonly [number, number, number, number];

// ---------------------------------------------------------------------------
// Profile
// ---------------------------------------------------------------------------

/**
 * An oval adult head. Below the cheekbones the width falls steadily to the chin — a quarter
 * of it is gone by the mouth line, half by the jaw — which is what draws a jawline: turned
 * towards the camera, that taper is the diagonal from the far cheek down to the point of the
 * chin. A jaw that holds its width reads as a flat vertical side, a block rather than a face.
 *
 * The cranium matches the ellipsoid hair and headwear are built on (`skull` in the figure's
 * proportions), so a cap sits on the head rather than near it.
 */
const MALE_HEAD_PROFILE: readonly Section[] = [
  [1.001, 0.0, -0.012, 0.006],
  [0.996, 0.02, -0.034, 0.026],
  [0.988, 0.034, -0.047, 0.037],
  [0.975, 0.044, -0.055, 0.044],
  [0.96, 0.05, -0.059, 0.047],
  [0.948, 0.052, -0.059, 0.047],
  [0.936, 0.049, -0.057, 0.046],
  [0.922, 0.05, -0.052, 0.046],
  [0.91, 0.052, -0.044, 0.042],
  [0.898, 0.052, -0.032, 0.036],
  [0.886, 0.05, -0.021, 0.029],
  [0.876, 0.047, -0.008, 0.022],
  [0.868, 0.04, 0.002, 0.015],
  [0.862, 0.028, 0.008, 0.007],
];

/**
 * How much wider than life the head is drawn: 12%. At about fifteen pixels tall a head of
 * true proportions leaves the eyes three pixels apart and reads as narrow and pinched; a
 * slightly broader face is the one exaggeration that makes it read as a face.
 */
const HEAD_WIDTH_SCALE = 1.12;

const MALE_HEAD: readonly Section[] = MALE_HEAD_PROFILE.map(([b, front, back, half]) => [b, front, back, half * HEAD_WIDTH_SCALE] as const);

/** Narrower through the jaw and chin, a little smaller overall. */
const FEMALE_HEAD: readonly Section[] = MALE_HEAD.map(([b, front, back, half]) => {
  const lower = b < 0.9 ? (0.9 - b) / 0.04 : 0;
  return [b, front * 0.97 - lower * 0.002, back * 0.97, half * 0.95 - lower * 0.003] as const;
});

/**
 * Face shapes, as width offsets at the forehead, cheekbones, jaw and chin, and a length
 * scale for everything below the eyes. The offsets are drawn a little past life, as the
 * shoe heights are: a real square jaw is a few millimetres wider than an oval one, which is
 * under a pixel here, and a preset nobody can see is not a choice.
 */
const FACE_SHAPES: Record<FaceShape, { forehead: number; cheek: number; jaw: number; chin: number; length: number; chinFront: number }> = {
  oval: { forehead: 0, cheek: 0, jaw: 0, chin: 0, length: 1, chinFront: 0 },
  round: { forehead: 0.003, cheek: 0.006, jaw: 0.01, chin: 0.012, length: 0.9, chinFront: -0.003 },
  square: { forehead: 0.003, cheek: 0.002, jaw: 0.013, chin: 0.016, length: 1, chinFront: 0.001 },
  heart: { forehead: 0.007, cheek: 0.005, jaw: -0.007, chin: -0.01, length: 1.03, chinFront: 0.002 },
  long: { forehead: -0.004, cheek: -0.004, jaw: -0.004, chin: -0.002, length: 1.16, chinFront: 0.001 },
  diamond: { forehead: -0.006, cheek: 0.009, jaw: -0.006, chin: -0.008, length: 1.05, chinFront: 0.003 },
};

/** Where the lower face is scaled from: the eye line. */
const EYE_LINE = 0.936;

export interface HeadProfile {
  /** Front, back and half-width of the head at height `b`, or `null` outside it. */
  at(b: number): { front: number; back: number; half: number } | null;
  bottom: number;
  top: number;
  /** The head's surface along forward at height `b` and lateral `c`. */
  surfaceA(b: number, c: number): number;
}

export function headProfile(gender: AvatarGender, shape: FaceShape): HeadProfile {
  const base = gender === 'male' ? MALE_HEAD : FEMALE_HEAD;
  const mod = FACE_SHAPES[shape];
  const sorted = [...base].sort((p, q) => p[0] - q[0]);
  const front = spline(sorted.map((s) => [s[0], s[1]] as Pair));
  const back = spline(sorted.map((s) => [s[0], s[2]] as Pair));
  const half = spline(sorted.map((s) => [s[0], s[3]] as Pair));
  const widen = spline([
    [0.862, mod.chin * 0.5],
    [0.874, mod.chin],
    [0.89, mod.jaw],
    [0.924, mod.cheek],
    [0.962, mod.forehead],
    [0.99, mod.forehead * 0.5],
    [1.001, 0],
  ]);
  const chinPush = spline([
    [0.862, mod.chinFront],
    [0.876, mod.chinFront],
    [0.895, 0],
  ]);
  const bottom0 = (sorted[0] as Section)[0];
  const top = (sorted[sorted.length - 1] as Section)[0];
  const bottom = EYE_LINE - (EYE_LINE - bottom0) * mod.length;
  /** Undo the length scale: a height on this face to a height on the oval it was drawn from. */
  const source = (b: number): number => (b >= EYE_LINE ? b : EYE_LINE - (EYE_LINE - b) / mod.length);

  const at = (b: number): { front: number; back: number; half: number } | null => {
    if (b < bottom || b > top) return null;
    const s = source(b);
    return { front: front(s) + chinPush(s), back: back(s), half: Math.max(0.002, half(s) + widen(s)) };
  };
  return {
    at,
    bottom,
    top,
    surfaceA(b, c) {
      const s = at(b);
      if (s === null) return 0;
      const centre = (s.front + s.back) / 2;
      const depth = (s.front - s.back) / 2;
      return centre + depth * Math.sqrt(Math.max(0, 1 - (c / s.half) ** 2));
    },
  };
}

/** The head as a loft primitive, optionally grown (for a beard). */
export function headLoft(
  profile: HeadProfile,
  root: Vec3,
  forward: Vec3,
  side: Vec3,
  H: number,
  lift: number,
  grow = 0,
): Primitive {
  return loft(root, forward, side, H * (profile.bottom - grow + lift), H * (profile.top + grow + lift), (y): LoftSection | null => {
    const s = profile.at(y / H - lift);
    if (s === null) return null;
    return { centre: (H * (s.front + s.back)) / 2, depth: (H * (s.front - s.back)) / 2 + H * grow, width: H * (s.half + grow) };
  });
}

// ---------------------------------------------------------------------------
// Ears
// ---------------------------------------------------------------------------

export function earPrims(profile: HeadProfile, Bh: (a: number, b: number, c?: number) => Vec3, axes: readonly [Vec3, Vec3, Vec3], H: number, lift: number): Primitive[] {
  const s = profile.at(0.922);
  const half = s === null ? 0.046 : s.half;
  return [-1, 1].map((k) => ellipsoid(Bh(-0.01, 0.922 + lift, k * (half - 0.002)), axes, [H * 0.012, H * 0.019, H * 0.007]));
}

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------

/**
 * A feature template: `[dx, dy, ink]` from its anchor pixel, in screen space for a head
 * facing right. Inks: `L` lid, `W` white, `I` iris, `S` socket shadow, `U` lower lid,
 * `B` brow, `b` thin brow, `D` mouth line, `P` upper lip, `O` lower lip, `R` blush, `K` lash.
 */
type Template = readonly (readonly [number, number, string])[];

/** The near eye: its inner corner is to the right, towards the centre of the face. */
const NEAR_EYES: Record<EyeShape, Template> = {
  almond: [[-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I']],
  round: [[-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I'], [1, 0, 'W'], [0, 1, 'U']],
  hooded: [[-1, -2, 'S'], [0, -2, 'S'], [1, -2, 'S'], [-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I']],
  narrow: [[-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'S'], [0, 0, 'I']],
  upturned: [[-2, -2, 'L'], [-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I']],
};

/**
 * The far eye. The head turns far enough towards the camera that both eyes read as eyes, so
 * this is nearly the near eye's size; a 1-pixel sliver of it read as a face with one eye.
 * Both look the way the head faces, so both keep the white on the left.
 */
const FAR_EYES: Record<EyeShape, Template> = {
  almond: [[-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I']],
  round: [[-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I'], [0, 1, 'U']],
  hooded: [[-1, -2, 'S'], [0, -2, 'S'], [1, -2, 'S'], [-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'W'], [0, 0, 'I']],
  narrow: [[-1, -1, 'L'], [0, -1, 'L'], [1, -1, 'L'], [-1, 0, 'S'], [0, 0, 'I']],
  upturned: [[-1, -1, 'L'], [0, -1, 'L'], [1, -2, 'L'], [-1, 0, 'W'], [0, 0, 'I']],
};

/** Brows, anchored two rows above the eye's lid line. Near brows run outer (left) to inner (right). */
const NEAR_BROWS: Record<BrowStyle, Template> = {
  straight: [[-1, 0, 'B'], [0, 0, 'B'], [1, 0, 'B']],
  arched: [[-1, 1, 'B'], [0, 0, 'B'], [1, 0, 'B']],
  thick: [[-1, 0, 'B'], [0, 0, 'B'], [1, 0, 'B'], [0, -1, 'B'], [1, -1, 'B']],
  thin: [[0, 0, 'b'], [1, 0, 'b']],
};
const FAR_BROWS: Record<BrowStyle, Template> = {
  straight: [[-1, 0, 'B'], [0, 0, 'B']],
  arched: [[-1, 0, 'B'], [0, 0, 'B'], [1, 1, 'B']],
  thick: [[-1, 0, 'B'], [0, 0, 'B'], [-1, -1, 'B']],
  thin: [[-1, 0, 'b'], [0, 0, 'b']],
};

const MOUTHS: Record<MouthStyle, Template> = {
  thin: [[-1, 0, 'D'], [0, 0, 'D']],
  medium: [[-1, 0, 'D'], [0, 0, 'D'], [1, 0, 'D'], [0, 1, 'O']],
  full: [[0, -1, 'P'], [-1, 0, 'D'], [0, 0, 'D'], [1, 0, 'D'], [-1, 1, 'O'], [0, 1, 'O']],
  wide: [[-2, 0, 'D'], [-1, 0, 'D'], [0, 0, 'D'], [1, 0, 'D'], [0, 1, 'O']],
};

export interface FaceSpec {
  skin: string;
  hairColour: string;
  iris: number;
  lips: number | null;
  gender: AvatarGender;
  eyes: EyeShape;
  brows: BrowStyle;
  mouth: MouthStyle;
  details: readonly SkinDetail[];
  stubble: boolean;
  eyewear: 'sunglasses' | 'glasses' | null;
}

const pad = (n: number): string => String(n).padStart(2, '0');

/** Each eye's distance from the centre line, fractions of stature. Set wider with the head. */
const EYE_SPACING = 0.023;

/**
 * Paint the face onto a resolved image.
 *
 * A template pixel lands only where the head's own skin is the visible surface, so hair,
 * a hat brim covers a feature exactly as it would cover the skin under it; and
 * a whole feature is dropped when its anchor is not visible at its own depth, which is how
 * the far eye goes round the curve of the face instead of floating in front of it.
 */
export function paintFace(
  image: RigImage,
  raster: RigRaster,
  face: FaceSpec,
  profile: HeadProfile,
  Bh: (a: number, b: number, c?: number) => Vec3,
  H: number,
  lift: number,
): void {
  const w = image.width;
  const skin = face.skin;
  const onSkin = (col: number, row: number): boolean => {
    const owner = raster.ownerAt(col, row);
    return owner !== null && owner.layer === 'body' && owner.ramp === skin && image.pixels[row * w + col] !== `${skin}_00`;
  };
  // The head frame's forward and side axes' pull towards the viewer, read off `Bh`.
  const origin = Bh(0, 0, 0);
  const forwardZ = (Bh(1, 0, 0)[2] - origin[2]) / H;
  const sideZ = (Bh(0, 0, 1)[2] - origin[2]) / H;
  /**
   * Screen pixel of a surface landmark, or null when it cannot be seen.
   *
   * Seen means two things: the surface there **faces the camera** — the far eye does at
   * three-quarters and does not in profile — and the head's own skin is what is drawn at
   * that pixel, so hair or a hat brim over it hides it. Facing is the head's own normal at
   * the landmark, not a depth comparison: in profile the near eye sits just inside the
   * silhouette, where the cheek bulging out towards the viewer is nearer than the eye is,
   * and a depth test hid it.
   */
  const landmark = (b: number, c: number, minFacing = 0.1): [number, number] | null => {
    const section = profile.at(b);
    if (section === null) return null;
    const a = profile.surfaceA(b, c);
    const centre = (section.front + section.back) / 2;
    const depth = (section.front - section.back) / 2;
    const ga = (a - centre) / (depth * depth);
    const gc = c / (section.half * section.half);
    const facing = (ga * forwardZ + gc * sideZ) / Math.hypot(ga, gc);
    if (facing < minFacing) return null;
    const p = Bh(a, b + lift, c);
    let col = Math.floor(p[0]);
    const row = Math.floor(raster.originY - p[1]);
    // A landmark on the silhouette itself — the near eye, in profile — moves one pixel in,
    // off the outline: the head is always drawn facing right, so in is to the left.
    if (image.pixels[row * w + col] === `${skin}_00`) col -= 1;
    const owner = raster.ownerAt(col, row);
    if (owner === null || owner.layer !== 'body' || owner.ramp !== skin) return null;
    return [col, row];
  };
  const lipStep = face.lips;
  const ink = (code: string): string => {
    switch (code) {
      case 'L':
        return `${skin}_00`;
      case 'K':
        return 'ink_02';
      case 'W':
        return 'white_00';
      case 'I':
        return `iris_${pad(face.iris)}`;
      case 'S':
      case 'U':
        return `${skin}_02`;
      case 'B':
        return `hair_${face.hairColour}_${face.brows === 'thick' ? '01' : '02'}`;
      case 'b':
        return `hair_${face.hairColour}_03`;
      case 'D':
        return lipStep === null ? `${skin}_01` : 'lip_00';
      case 'P':
        return lipStep === null ? `${skin}_02` : `lip_${pad(lipStep)}`;
      case 'O':
        return lipStep === null ? `${skin}_02` : `lip_${pad(Math.min(3, lipStep + 1))}`;
      case 'R':
        return 'lip_03';
      default:
        return `${skin}_02`;
    }
  };
  const stamp = (anchor: [number, number] | null, template: Template): void => {
    if (anchor === null) return;
    for (const [dx, dy, code] of template) {
      const col = anchor[0] + dx;
      const row = anchor[1] + dy;
      if (!onSkin(col, row)) continue;
      image.pixels[row * w + col] = ink(code);
    }
  };

  // Skin details go down first, so the features draw over them.
  const cheekBand = (b: number): boolean => b > 0.9 && b < 0.934;
  if (face.details.includes('freckles')) {
    forEachFacePixel(image, raster, skin, H, lift, (col, row, b) => {
      if (cheekBand(b) && hash3(col, row, 0, 21) > 0.8) image.pixels[row * w + col] = `${skin}_02`;
    });
  }
  if (face.stubble) {
    forEachFacePixel(image, raster, skin, H, lift, (col, row, b) => {
      if (b > 0.864 && b < 0.906 && (col + row) % 2 === 0) image.pixels[row * w + col] = `${skin}_02`;
    });
  }
  if (face.details.includes('blush')) stamp(landmark(0.915, 0.034), [[0, 0, 'R'], [1, 0, 'R']]);
  if (face.details.includes('age_lines')) {
    stamp(landmark(0.904, 0.02), [[0, 0, 'S'], [0, 1, 'S']]);
    stamp(landmark(0.968, 0.01), [[-1, 0, 'S'], [0, 0, 'S'], [1, 0, 'S']]);
  }
  if (face.details.includes('mole')) stamp(landmark(0.902, 0.03), [[0, 0, 'L']]);

  // Eyes, brows, nostril and mouth.
  const near = landmark(0.937, EYE_SPACING);
  const far = landmark(0.937, -EYE_SPACING);
  stamp(near, NEAR_EYES[face.eyes]);
  stamp(far, FAR_EYES[face.eyes]);
  if (face.gender === 'female') {
    // One lash pixel at each outer corner, rather than an inked lid: a full dark lid line
    // next to a dark brow reads as a single black bar.
    stamp(near, [[-2, -1, 'K']]);
    stamp(far, [[1, -1, 'K']]);
  }
  const browRow = face.eyes === 'hooded' ? -4 : -3;
  if (near !== null) stamp([near[0], near[1] + browRow], NEAR_BROWS[face.brows]);
  if (far !== null) stamp([far[0], far[1] + browRow], FAR_BROWS[face.brows]);
  // The mouth is on the centre line, so in profile it faces sideways: let it through.
  stamp(landmark(0.895, 0.002, -0.2), MOUTHS[face.mouth]);

  // Eyewear draws over face and hair alike, so it takes its own layer.
  if (face.eyewear !== null) {
    // Frames are a top rim and the outer sides only: at this size a full box around each
    // eye reads as goggles. Sunglasses fill the lens and drop the lower rim for the same reason.
    const lens = (eye: [number, number] | null, width: number): void => {
      if (eye === null) return;
      for (let dy = -2; dy <= 0; dy++) {
        for (let dx = -width; dx <= 1; dx++) {
          const index = (eye[1] + dy) * w + (eye[0] + dx);
          const rim = dy === -2;
          const side = dx === -width || dx === 1;
          if (face.eyewear === 'sunglasses') image.pixels[index] = rim ? 'ink_00' : dy === -1 && dx === 0 ? 'glass_03' : 'glass_00';
          else if (rim) image.pixels[index] = 'ink_01';
          else if (side && dy === -1) image.pixels[index] = 'ink_02';
          else continue;
          image.layers[index] = 'eyewear';
        }
      }
    };
    lens(near, 2);
    lens(far, 1);
    if (near !== null && far !== null) {
      for (let col = near[0] + 2; col < far[0] - 1; col++) {
        image.pixels[(near[1] - 2) * w + col] = 'ink_01';
        image.layers[(near[1] - 2) * w + col] = 'eyewear';
      }
    }
    // The arm runs back from the near lens towards the ear.
    if (near !== null) {
      for (let col = near[0] - 6; col < near[0] - 2; col++) {
        const index = (near[1] - 2) * w + col;
        if (raster.ownerAt(col, near[1] - 2) === null) continue;
        image.pixels[index] = 'ink_01';
        image.layers[index] = 'eyewear';
      }
    }
  }
}

function forEachFacePixel(
  image: RigImage,
  raster: RigRaster,
  skin: string,
  H: number,
  lift: number,
  visit: (col: number, row: number, b: number) => void,
): void {
  for (let row = 0; row < image.height; row++) {
    const b = (raster.originY - row - 0.5) / H - lift;
    if (b < 0.86 || b > 1.0) continue;
    for (let col = 0; col < image.width; col++) {
      const owner = raster.ownerAt(col, row);
      if (owner === null || owner.layer !== 'body' || owner.ramp !== skin) continue;
      const current = image.pixels[row * image.width + col];
      if (current === null || current === undefined || current.endsWith('_00')) continue;
      visit(col, row, b);
    }
  }
}

// ---------------------------------------------------------------------------

function spline(points: readonly Pair[]): (x: number) => number {
  const sorted = [...points].sort((p, q) => p[0] - q[0]);
  const n = sorted.length;
  return (x) => {
    const first = sorted[0] as Pair;
    const last = sorted[n - 1] as Pair;
    if (x <= first[0]) return first[1];
    if (x >= last[0]) return last[1];
    let i = 0;
    while (i < n - 2 && x > (sorted[i + 1] as Pair)[0]) i++;
    const p0 = sorted[Math.max(0, i - 1)] as Pair;
    const p1 = sorted[i] as Pair;
    const p2 = sorted[i + 1] as Pair;
    const p3 = sorted[Math.min(n - 1, i + 2)] as Pair;
    const t = (x - p1[0]) / (p2[0] - p1[0]);
    const t2 = t * t;
    const t3 = t2 * t;
    return 0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3);
  };
}
