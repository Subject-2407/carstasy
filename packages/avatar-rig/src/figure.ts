/**
 * A person, built as a mannequin and drawn at any yaw.
 *
 * Every measurement is a **fraction of stature**, so one description serves a 1.60 m woman
 * and a 1.90 m man, and the same person at any `PIXELS_PER_METER`. The proportions are an
 * ordinary adult's: about seven and a half heads, crotch at half height, knee a little
 * above a quarter.
 *
 * Body space is `a` forward, `b` up, `c` towards the body's right, all in fractions of
 * stature. `yaw` turns the body about the vertical: 0° is a profile facing screen-right
 * (the right side towards the viewer), 45° is the three-quarter view people walk in, 90°
 * faces the camera. The left-facing sprites are the runtime's mirror, as for vehicles.
 */

import {
  PIXELS_PER_METER,
  getBottomStyle,
  getHairStyle,
  getHeadwearStyle,
  getOuterStyle,
  getShoeStyle,
  getTopStyle,
} from '@carstasy/game-data';
import type { AvatarLook } from './look.js';
import {
  CLOTH_THRESHOLDS,
  HAIR_THRESHOLDS,
  RigRaster,
  SKIN_THRESHOLDS,
  chain,
  ellipsoid,
  hash3,
  loft,
  normalise,
  radiusAlong,
  sphere,
} from './raster.js';
import type { LoftSection, Material, PartSpec, Primitive, RigImage, SurfacePoint, Vec3 } from './raster.js';
import { earPrims, headLoft, headProfile, paintFace } from './head.js';
import type { HeadProfile } from './head.js';

// ---------------------------------------------------------------------------
// Proportions
// ---------------------------------------------------------------------------

/** `[height, front, back, halfWidth]`, fractions of stature. */
type Section = readonly [number, number, number, number];
type Pair = readonly [number, number];

interface Proportions {
  hipY: number;
  hipHalf: number;
  ankleY: number;
  ankleHalf: number;
  shoulderY: number;
  shoulderHalf: number;
  thigh: number;
  shin: number;
  upperArm: number;
  forearm: number;
  hand: number;
  thighRadii: readonly number[];
  shinRadii: readonly number[];
  calf: number;
  deltoid: number;
  upperArmRadii: readonly number[];
  forearmRadii: readonly number[];
  neckRadius: number;
  torso: readonly Section[];
  bust: { a: number; b: number; c: number; radius: number } | null;
  skull: { a: number; b: number; depth: number; height: number; width: number };
}

const MALE: Proportions = {
  hipY: 0.52,
  hipHalf: 0.05,
  ankleY: 0.046,
  ankleHalf: 0.04,
  shoulderY: 0.792,
  shoulderHalf: 0.1,
  thigh: 0.238,
  shin: 0.24,
  upperArm: 0.186,
  forearm: 0.148,
  hand: 0.104,
  thighRadii: [0.058, 0.052, 0.041, 0.031],
  shinRadii: [0.031, 0.029, 0.023, 0.018],
  calf: 0.028,
  deltoid: 0.031,
  upperArmRadii: [0.032, 0.028, 0.022],
  forearmRadii: [0.022, 0.024, 0.02, 0.016],
  neckRadius: 0.03,
  torso: [
    [0.852, 0.02, -0.03, 0.03],
    [0.836, 0.034, -0.044, 0.056],
    [0.818, 0.048, -0.056, 0.082],
    [0.8, 0.06, -0.064, 0.098],
    [0.78, 0.066, -0.066, 0.103],
    [0.74, 0.074, -0.066, 0.098],
    [0.694, 0.068, -0.058, 0.09],
    [0.645, 0.06, -0.046, 0.082],
    [0.6, 0.058, -0.046, 0.08],
    [0.56, 0.06, -0.056, 0.084],
    [0.52, 0.058, -0.068, 0.092],
    [0.49, 0.05, -0.072, 0.094],
    [0.462, 0.036, -0.06, 0.086],
    [0.446, 0.016, -0.034, 0.06],
  ],
  bust: null,
  skull: { a: -0.004, b: 0.935, depth: 0.057, height: 0.066, width: 0.054 },
};

const FEMALE: Proportions = {
  hipY: 0.52,
  hipHalf: 0.056,
  ankleY: 0.044,
  ankleHalf: 0.036,
  shoulderY: 0.794,
  shoulderHalf: 0.088,
  thigh: 0.24,
  shin: 0.24,
  upperArm: 0.182,
  forearm: 0.143,
  hand: 0.098,
  thighRadii: [0.062, 0.054, 0.04, 0.029],
  shinRadii: [0.028, 0.028, 0.021, 0.016],
  calf: 0.026,
  deltoid: 0.026,
  upperArmRadii: [0.027, 0.024, 0.019],
  forearmRadii: [0.019, 0.021, 0.017, 0.014],
  neckRadius: 0.025,
  torso: [
    [0.852, 0.018, -0.026, 0.026],
    [0.836, 0.03, -0.038, 0.05],
    [0.818, 0.042, -0.05, 0.072],
    [0.8, 0.054, -0.056, 0.086],
    [0.78, 0.058, -0.058, 0.09],
    [0.74, 0.062, -0.058, 0.086],
    [0.694, 0.058, -0.052, 0.078],
    [0.645, 0.05, -0.042, 0.068],
    [0.608, 0.047, -0.042, 0.066],
    [0.57, 0.052, -0.054, 0.08],
    [0.53, 0.056, -0.072, 0.098],
    [0.496, 0.05, -0.08, 0.104],
    [0.468, 0.036, -0.068, 0.094],
    [0.446, 0.016, -0.04, 0.064],
  ],
  bust: { a: 0.052, b: 0.728, c: 0.04, radius: 0.034 },
  skull: { a: -0.004, b: 0.936, depth: 0.056, height: 0.064, width: 0.052 },
};

/** Linear interpolation through `[x, y]` samples, clamped at the ends. */
function piecewise(points: readonly Pair[], x: number): number {
  const first = points[0] as Pair;
  if (x <= first[0]) return first[1];
  for (let i = 1; i < points.length; i++) {
    const p = points[i - 1] as Pair;
    const q = points[i] as Pair;
    if (x <= q[0]) return p[1] + ((q[1] - p[1]) * (x - p[0])) / (q[0] - p[0]);
  }
  return (points[points.length - 1] as Pair)[1];
}

/** Catmull-Rom through samples, as a function of the first coordinate. Clamped at the ends. */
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

// ---------------------------------------------------------------------------
// Pose
// ---------------------------------------------------------------------------

/** Angles in degrees from hanging straight down, positive swinging forward. */
export interface Pose {
  /** Body yaw, degrees: 0 profile, 45 three-quarter, 90 facing the camera. */
  yaw: number;
  /** Where each foot is planted, forward of the plumb line, fractions of stature. */
  nearFoot: number;
  farFoot: number;
  /**
   * How far each heel is raised with the toe still down — the push-off at the end of a step
   * — fractions of stature. The foot pitches about its toe.
   */
  nearHeel: number;
  farHeel: number;
  /** How far each whole foot is off the ground, fractions of stature: a leg swinging through. */
  nearLift: number;
  farLift: number;
  /**
   * How far the upper body leans forward, degrees. Negative leans back, as into a seat.
   * Everything above the hip shears with it, and the head rides on the neck.
   */
  lean: number;
  nearUpperArm: number;
  nearForearm: number;
  farUpperArm: number;
  farForearm: number;
  /**
   * How far the arms hang out from the body, fractions of stature, reached at the wrist.
   * A relaxed arm clears the hip; one that does not presses the hand flat to the thigh.
   */
  armSplay: number;
  /** Finger curl, degrees past the line of the palm. Zero is a flat hand. */
  fingerCurl: number;
  /** Whole-body vertical offset, fractions of stature. */
  bob: number;
  /** Chest expansion, fractions of stature. */
  breath: number;
  /**
   * How much further than the body the head turns towards the camera, degrees. People
   * walking past look about them rather than straight down the pavement, and a face turned
   * a little more towards the viewer is what the three-quarter view is for.
   */
  headTurn: number;
}

/**
 * Standing at ease, three-quarter view.
 *
 * The feet are staggered on purpose. The camera is level — it has to be, to match the
 * side-view cars — so the ground has no depth on screen and a far foot planted beside the
 * near one lands directly behind it: two shoes drawn as one. Setting the near foot back and
 * the far foot forward is an ordinary relaxed stance, and it separates them by about a
 * foot's width at 45°.
 */
export const IDLE_POSE: Pose = {
  yaw: 45,
  nearFoot: -0.03,
  farFoot: 0.045,
  nearHeel: 0,
  farHeel: 0,
  nearLift: 0,
  farLift: 0,
  lean: 0,
  // Elbows soft, the near arm a touch further forward than the far one, so the pair do
  // not move as a mirror image.
  nearUpperArm: -3,
  nearForearm: 16,
  farUpperArm: -6,
  farForearm: 12,
  armSplay: 0.028,
  fingerCurl: 42,
  bob: 0,
  breath: 0,
  headTurn: 28,
};

// ---------------------------------------------------------------------------
// Materials
// ---------------------------------------------------------------------------

const skinMaterial = (ramp: string): Material => ({ ramp, thresholds: SKIN_THRESHOLDS });
const clothMaterial = (colour: string): Material => ({ ramp: `cloth_${colour}`, thresholds: CLOTH_THRESHOLDS });
const hairMaterial = (colour: string): Material => ({ ramp: `hair_${colour}`, thresholds: HAIR_THRESHOLDS });

export interface FigureContract {
  canvasWidth: number;
  canvasHeight: number;
  originX: number;
  originY: number;
}

// ---------------------------------------------------------------------------
// The figure
// ---------------------------------------------------------------------------

export function drawFigure(look: AvatarLook, pose: Pose, contract: FigureContract): RigImage {
  const P = look.gender === 'male' ? MALE : FEMALE;
  const H = look.heightM * PIXELS_PER_METER;
  const raster = new RigRaster(contract.canvasWidth, contract.canvasHeight, contract.originY);

  const yaw = (pose.yaw * Math.PI) / 180;
  const f: Vec3 = [Math.cos(yaw), 0, Math.sin(yaw)];
  const s: Vec3 = [-Math.sin(yaw), 0, Math.cos(yaw)];
  const up: Vec3 = [0, 1, 0];
  const root: Vec3 = [contract.originX, 0, 0];
  const lift = pose.bob;
  /**
   * How far forward the lean carries a point at height `b`, fractions of stature: a shear
   * about the hip. A shear rather than a rotation keeps every slice of the torso loft
   * horizontal, which is what its exact intersection depends on, and at the dozen or so
   * degrees anybody leans the two are indistinguishable.
   */
  const leanTan = Math.tan((pose.lean * Math.PI) / 180);
  const hipLevel = P.hipY + lift;
  const leanAt = (b: number): number => (b > hipLevel ? (b - hipLevel) * leanTan : 0);

  /** Body point (fractions) to world (px). */
  const B = (a: number, b: number, c = 0): Vec3 => {
    const al = a + leanAt(b);
    return [root[0] + H * (al * f[0] + c * s[0]), H * b, H * (al * f[2] + c * s[2])];
  };
  /** World (px) to body point (fractions). */
  const toBody = (p: Vec3): Vec3 => {
    const dx = p[0] - root[0];
    const b = p[1] / H;
    return [(dx * f[0] + p[2] * f[2]) / H - leanAt(b), b, (dx * s[0] + p[2] * s[2]) / H];
  };
  const R = (fraction: number): number => fraction * H;
  const radii = (list: readonly number[], ease = 0): number[] => list.map((v) => R(v + ease));
  const axes: readonly [Vec3, Vec3, Vec3] = [f, up, s];

  // The head has its own frame, turned about the same vertical axis by `headTurn` more than
  // the body. Everything on it — skull, face, hair, headwear, features — is placed in it.
  const headYaw = ((pose.yaw + pose.headTurn) * Math.PI) / 180;
  const hf: Vec3 = [Math.cos(headYaw), 0, Math.sin(headYaw)];
  const hs: Vec3 = [-Math.sin(headYaw), 0, Math.cos(headYaw)];
  // The head rides on the top of the neck: a lean carries it forward as one rigid piece.
  const headShift = H * leanAt(0.88 + lift);
  const headRoot: Vec3 = [root[0] + f[0] * headShift, 0, f[2] * headShift];
  const Bh = (a: number, b: number, c = 0): Vec3 => [
    headRoot[0] + H * (a * hf[0] + c * hs[0]),
    H * b,
    headRoot[2] + H * (a * hf[2] + c * hs[2]),
  ];
  const toHead = (p: Vec3): Vec3 => {
    const dx = p[0] - headRoot[0];
    const dz = p[2] - headRoot[2];
    return [(dx * hf[0] + dz * hf[2]) / H, p[1] / H, (dx * hs[0] + dz * hs[2]) / H];
  };
  const headAxes: readonly [Vec3, Vec3, Vec3] = [hf, up, hs];

  const skin = skinMaterial(look.skin);

  // --- skeleton, in body space --------------------------------------------------
  type Joint = Vec3; // body fractions
  const swing = (from: Joint, degrees: number, length: number, dc = 0): Joint => {
    const r = (degrees * Math.PI) / 180;
    return [from[0] + Math.sin(r) * length, from[1] - Math.cos(r) * length, from[2] + dc];
  };
  const knee = (hip: Joint, ankle: Joint): Joint => {
    const a = P.thigh;
    const b = P.shin;
    const dx = ankle[0] - hip[0];
    const dy = ankle[1] - hip[1];
    const d = Math.min(Math.hypot(dx, dy), a + b - 1e-6);
    const along = (a * a - b * b + d * d) / (2 * d);
    const off = Math.sqrt(Math.max(0, a * a - along * along));
    const ux = dx / d;
    const uy = dy / d;
    return [hip[0] + ux * along - uy * off, hip[1] + uy * along + ux * off, (hip[2] + ankle[2]) / 2];
  };

  const side = (near: boolean): number => (near ? 1 : -1);
  const hipJoint = (near: boolean): Joint => [0, P.hipY + lift, side(near) * P.hipHalf];
  const ankleJoint = (near: boolean): Joint => [
    near ? pose.nearFoot : pose.farFoot,
    P.ankleY + (near ? pose.nearLift : pose.farLift) + 0.8 * (near ? pose.nearHeel : pose.farHeel),
    side(near) * P.ankleHalf,
  ];
  /** How far the sole is off the ground at `t` along the foot, heel (0) to toe (1). */
  const footRaise = (near: boolean, t: number): number =>
    (near ? pose.nearLift : pose.farLift) + (near ? pose.nearHeel : pose.farHeel) * (1 - t);
  const kneeJoint = (near: boolean): Joint => knee(hipJoint(near), ankleJoint(near));
  const shoulderJoint = (near: boolean): Joint => [-0.008, P.shoulderY + lift, side(near) * P.shoulderHalf];
  const elbowJoint = (near: boolean): Joint =>
    swing(shoulderJoint(near), near ? pose.nearUpperArm : pose.farUpperArm, P.upperArm, side(near) * pose.armSplay * 0.55);
  const wristJoint = (near: boolean): Joint =>
    swing(elbowJoint(near), near ? pose.nearForearm : pose.farForearm, P.forearm, side(near) * pose.armSplay * 0.45);
  const forearmAngle = (near: boolean): number => (near ? pose.nearForearm : pose.farForearm);

  const W = (j: Joint): Vec3 => B(j[0], j[1], j[2]);

  // --- torso --------------------------------------------------------------------
  const front = spline(P.torso.map((t) => [t[0], t[1]] as Pair));
  const back = spline(P.torso.map((t) => [t[0], t[2]] as Pair));
  const halfWidth = spline(P.torso.map((t) => [t[0], t[3]] as Pair));
  const breath = (b: number): number => (b > 0.66 && b < 0.8 ? pose.breath : 0);
  const torsoTop = (P.torso[0] as Section)[0];
  const torsoBottom = (P.torso[P.torso.length - 1] as Section)[0];

  /** The front of the body including the bust, which a garment has to bridge. */
  const envelopeFront = (b: number): number => {
    let x = front(b) + breath(b);
    if (P.bust !== null) {
      const dy = (b - P.bust.b) / P.bust.radius;
      if (Math.abs(dy) < 1) x = Math.max(x, P.bust.a + P.bust.radius * Math.sqrt(1 - dy * dy) * 0.92);
    }
    return x;
  };

  const torsoLoft = (
    top: number,
    bottom: number,
    shape: (b: number) => { front: number; back: number; half: number },
  ): Primitive =>
    loft(root, f, s, H * (bottom + lift), H * (top + lift), (y): LoftSection | null => {
      const b = y / H - lift;
      const { front: fr, back: bk, half } = shape(b);
      if (fr <= bk || half <= 0) return null;
      return { centre: H * ((fr + bk) / 2 + leanAt(y / H)), depth: H * ((fr - bk) / 2), width: H * half };
    });

  const add = (spec: PartSpec): void => raster.add(spec);

  // --- body ---------------------------------------------------------------------
  const armPrims = (near: boolean): Primitive[] => {
    const sh = shoulderJoint(near);
    const el = elbowJoint(near);
    const wr = wristJoint(near);
    const angle = forearmAngle(near);
    // A resting hand: the palm continues the forearm and turns in towards the thigh, and the
    // fingers curl forward and in, in two joints, rather than hanging as a flat blade.
    const knuckles = swing(wr, angle + 6, P.hand * 0.5, side(near) * -0.004);
    const middle = swing(knuckles, angle + pose.fingerCurl * 0.5, P.hand * 0.25, side(near) * -0.003);
    const tips = swing(middle, angle + pose.fingerCurl * 1.3, P.hand * 0.2, side(near) * -0.003);
    const thumbA = swing(wr, angle + 34, P.hand * 0.14, side(near) * -0.006);
    const thumbB = swing(wr, angle + 30, P.hand * 0.48, side(near) * -0.01);
    const flatHand = (a: Joint, b: Joint, r: readonly number[]): Primitive[] => {
      const out: Primitive[] = [];
      const A = W(a);
      const Bw = W(b);
      const n = Math.max(1, Math.ceil(Math.hypot(Bw[0] - A[0], Bw[1] - A[1], Bw[2] - A[2]) / 0.5));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const radius = radiusAlong(r.map(R), t);
        out.push(ellipsoid(add3(A, scale3(sub3(Bw, A), t)), axes, [radius, radius, radius * 0.6]));
      }
      return out;
    };
    return [
      sphere(W([sh[0], sh[1], sh[2]]), R(P.deltoid)),
      ...chain(W(sh), W(el), radii(P.upperArmRadii)),
      ...chain(W(el), W(wr), radii(P.forearmRadii)),
      ...flatHand(wr, knuckles, [0.018, 0.019]),
      ...flatHand(knuckles, middle, [0.016, 0.014]),
      ...flatHand(middle, tips, [0.013, 0.009]),
      ...chain(W(thumbA), W(thumbB), radii([0.009, 0.007])),
    ];
  };

  /**
   * A leg ends at the groin; above that the torso is the body, and the round top of a thigh
   * would poke through a hem. Cut across the thigh itself, a little way down from the hip,
   * rather than at a height: a seated thigh is horizontal, and a height cut removes all of it.
   */
  const thighCut = (near: boolean): ((p: Vec3) => boolean) => {
    const hip = W(hipJoint(near));
    const kneeW = W(kneeJoint(near));
    const axis = sub3(kneeW, hip);
    const length = Math.hypot(axis[0], axis[1], axis[2]);
    const cut = add3(hip, scale3(axis, (0.03 * H) / length));
    return (p) => dot3(sub3(p, cut), axis) >= 0;
  };
  const belowHip = (p: Vec3): boolean => thighCut(true)(p) && thighCut(false)(p);
  const legClip = (near: boolean): ((p: Vec3) => boolean) => thighCut(near);
  const legPrims = (near: boolean, ease = 0): Primitive[] => {
    const hp = hipJoint(near);
    const kn = kneeJoint(near);
    const an = ankleJoint(near);
    const calfA = lerpJ(kn, an, 0.12);
    const calfB = lerpJ(kn, an, 0.55);
    return [
      ...chain(W(hp), W(kn), radii(P.thighRadii, ease)),
      ...chain(W(kn), W(an), radii(P.shinRadii, ease)),
      ...chain(W([calfA[0] - 0.012, calfA[1], calfA[2]]), W([calfB[0] - 0.006, calfB[1], calfB[2]]), radii([P.calf, P.calf * 0.95, P.calf * 0.55], ease)),
    ];
  };

  /**
   * A foot is a flattened chain from heel to toe, about 0.15 of stature long — 26 cm on a
   * 1.75 m adult — measured from the back of the heel to the tip of the toe, radii included.
   * A shoe is the same chain grown by a few millimetres, not a second, larger foot.
   */
  const footPrims = (near: boolean, grow = 0, toeReach = 0.108): Primitive[] => {
    const an = ankleJoint(near);
    const out: Primitive[] = [sphere(W(an), R(P.shinRadii[3] as number + grow))];
    const heel: Joint = [an[0] - 0.006, 0.02, an[2]];
    const toe: Joint = [an[0] + toeReach, 0.012, an[2]];
    const n = 16;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      const flat = lerpJ(heel, toe, t);
      const j: Joint = [flat[0], flat[1] + footRaise(near, t), flat[2]];
      const r = R(radiusAlong([0.019, 0.021, 0.018, 0.011], t) + grow);
      out.push(ellipsoid(W([j[0], j[1] + (1 - t) * 0.006, j[2]]), axes, [r, r * 0.66, r * 0.86]));
    }
    return out;
  };

  add({ layer: 'body', material: skin, primitives: armPrims(false), stepOffset: -1 });
  add({ layer: 'body', material: skin, primitives: [...legPrims(false), ...footPrims(false)], clip: legClip(false), stepOffset: -1 });
  add({
    layer: 'body',
    material: skin,
    primitives: [
      torsoLoft(torsoTop, torsoBottom, (b) => ({ front: front(b) + breath(b), back: back(b), half: halfWidth(b) })),
      ...(P.bust === null
        ? []
        : [-1, 1].map((k) =>
            ellipsoid(W([P.bust!.a - 0.004, P.bust!.b + lift, k * P.bust!.c]), axes, [R(P.bust!.radius), R(P.bust!.radius * 0.95), R(P.bust!.radius)]),
          )),
    ],
  });
  add({
    layer: 'body',
    material: skin,
    primitives: chain(B(-0.006, 0.815 + lift), B(0.006, 0.88 + lift), radii([P.neckRadius, P.neckRadius * 0.92])),
  });
  add({ layer: 'body', material: skin, primitives: [...legPrims(true), ...footPrims(true)], clip: legClip(true) });
  add({ layer: 'body', material: skin, primitives: armPrims(true) });

  // Head: one loft from chin to crown, with the ears on it (see head.ts).
  const headShape = headProfile(look.gender, look.face.shape);
  const headPrims: Primitive[] = [headLoft(headShape, headRoot, hf, hs, H, lift), ...earPrims(headShape, Bh, headAxes, H, lift)];
  add({ layer: 'body', material: skin, primitives: headPrims });

  // --- garments -------------------------------------------------------------------
  const drapeShape = (ease: number, drape: boolean) => (b: number) => {
    let fr = envelopeFront(b);
    if (drape) {
      // Cloth bridges a hollow rather than clinging to it: below the fullest point of the
      // chest it falls nearly straight.
      const peak = 0.735;
      if (b < peak) fr = Math.max(fr, envelopeFront(peak) - (peak - b) * 0.08);
    }
    let bk = back(b);
    if (drape && b > 0.52 && b < 0.72) bk = Math.min(bk, P === MALE ? -0.058 : -0.052);
    return { front: fr + ease, back: bk - ease, half: halfWidth(b) + ease };
  };

  /** Everything on one side of the plane through a limb point, perpendicular to the limb. */
  const beforeAlong = (from: Joint, to: Joint, t: number) => {
    const A = W(from);
    const Bw = W(to);
    const axis = sub3(Bw, A);
    const cut = add3(A, scale3(axis, t));
    return (p: Vec3): boolean => dot3(sub3(p, cut), axis) <= 0;
  };

  const sleeve = (layer: string, material: Material, near: boolean, length: number, ease: number, bias: number, detail?: PartSpec['detail']): void => {
    const sh = shoulderJoint(near);
    const el = elbowJoint(near);
    const wr = wristJoint(near);
    const prims: Primitive[] = [sphere(W([sh[0], sh[1] - 0.004, sh[2]]), R(P.deltoid + ease)), ...chain(W(sh), W(el), radii(P.upperArmRadii, ease))];
    let clip: (p: Vec3) => boolean;
    if (length <= 0.5) {
      clip = beforeAlong(sh, el, length / 0.5);
    } else {
      prims.push(...chain(W(el), W(wr), radii(P.forearmRadii, ease * 0.8)));
      const elbowCut = beforeAlong(sh, el, 1);
      const cuffCut = beforeAlong(el, wr, (length - 0.5) / 0.5);
      clip = (p) => elbowCut(p) || cuffCut(p);
    }
    add({
      layer,
      material,
      primitives: prims,
      clip,
      hollow: true,
      bias,
      ...(near ? {} : { stepOffset: -1 }),
      ...(detail === undefined ? {} : { detail }),
    });
  };

  const rowsAbove = (b: number, rows: number) => (point: SurfacePoint): boolean => point.p[1] <= H * (b + lift) + rows;

  // Top: whatever the catalogue entry says it is.
  const top = look.top;
  const topDef = getTopStyle(top.style);
  const topMat = clothMaterial(top.colour);
  const topHem = topDef.hem;
  const topEase = look.gender === 'male' ? topDef.ease.male : topDef.ease.female;
  add({
    layer: 'top',
    material: topMat,
    primitives: [torsoLoft(topDef.neckline === 'strap' ? 0.814 : 0.842, topHem, drapeShape(topEase, topDef.drape))],
    bias: 0.6,
    detail: (pt, step) => {
      let st = rowsAbove(topHem, 1)(pt) ? step - 1 : step;
      if (topDef.collar) {
        const [a, , c] = toBody(pt.p);
        // Placket down the centre front, buttons every few rows.
        if (a > 0.03 && Math.abs(c) < 1 / H && Math.round(pt.p[1]) % 5 === 0) st += 1;
        else if (a > 0.03 && Math.abs(c) < 0.6 / H) st -= 1;
      }
      return st;
    },
  });
  if (topDef.sleeve > 0) {
    sleeve('top', topMat, true, topDef.sleeve, 0.008, 0.6);
    sleeve('top', topMat, false, topDef.sleeve, 0.008, 0.6);
  }
  if (topDef.collar) {
    add({
      layer: 'top',
      material: topMat,
      primitives: chain(B(-0.012, 0.824 + lift), B(0.0, 0.848 + lift), radii([P.neckRadius + 0.007, P.neckRadius + 0.005])),
      clip: (p) => {
        const [a, b] = toBody(p);
        return !(a > 0.012 && b > 0.832 + lift);
      },
      hollow: true,
      bias: 0.8,
    });
  }

  // Outer layer.
  if (look.outer !== null) {
    const outer = look.outer;
    const def = getOuterStyle(outer.style);
    const mat = clothMaterial(outer.colour);
    const { hem, ease } = def;
    add({
      layer: 'outer',
      material: mat,
      primitives: [torsoLoft(0.846, hem, drapeShape(ease, true))],
      bias: 1,
      detail: (pt, step) => {
        let st = rowsAbove(hem, def.hemBand)(pt) ? step - 1 : step;
        const [a, b, c] = toBody(pt.p);
        if (def.zip && a > 0 && Math.abs(c) < 0.8 / H) st -= 1;
        if (def.grain && hash3(pt.p[0], pt.p[1], pt.p[2], 7) > 0.93) st += 1;
        if (def.pocket) {
          // Kangaroo pocket: a seam across the belly and down its sides.
          const pocketTop = 0.585 + lift;
          if (a > 0.02 && Math.abs(b - pocketTop) < 0.6 / H && Math.abs(c) < 0.05) st -= 1;
          if (a > 0.02 && b < pocketTop && b > hem + lift + 0.02 && Math.abs(Math.abs(c) - 0.05) < 0.6 / H) st -= 1;
        }
        return st;
      },
    });
    const cuffDetail = (near: boolean): PartSpec['detail'] => {
      const cuffStart = W(lerpJ(elbowJoint(near), wristJoint(near), 0.84))[1];
      return (pt, step) => (pt.p[1] <= cuffStart ? step - 1 : step);
    };
    sleeve('outer', mat, true, 1, ease * 0.8, 1, cuffDetail(true));
    sleeve('outer', mat, false, 1, ease * 0.7, 1, cuffDetail(false));
    if (def.hood) {
      add({
        layer: 'outer',
        material: mat,
        primitives: [ellipsoid(B(-0.04, 0.84 + lift), axes, [R(0.036), R(0.03), R(0.06)])],
        bias: 1.2,
      });
    }
    if (def.collar) {
      add({
        layer: 'outer',
        material: mat,
        primitives: chain(B(-0.01, 0.826 + lift), B(0.0, 0.842 + lift), radii([P.neckRadius + 0.012])),
        clip: (p) => {
          const [a, b] = toBody(p);
          return !(a > 0.016 && b > 0.83 + lift);
        },
        hollow: true,
        bias: 1.2,
        stepOffset: -1,
      });
    }
  }

  // Bottom.
  const bottom = look.bottom;
  const bottomDef = getBottomStyle(bottom.style);
  const bottomMat = clothMaterial(bottom.colour);
  if (bottomDef.kind === 'skirt') {
    const hemB = bottomDef.hem;
    const { flare: flareRate, ease } = bottomDef;
    add({
      layer: 'bottom',
      material: bottomMat,
      primitives: [
        torsoLoft(0.63, hemB, (b) => {
          const flare = Math.max(0, 0.5 - b) * flareRate;
          const low = b < 0.49;
          return {
            front: (low ? Math.max(front(b), 0.05) + ease : front(b) + 0.002) + flare,
            back: (low ? Math.min(back(b), -0.07) - ease : back(b) - 0.002) - flare,
            half: (low ? Math.max(halfWidth(b), 0.1) + ease : halfWidth(b) + 0.002) + flare * 0.9,
          };
        }),
      ],
      bias: 0.4,
      detail: (pt, step) => {
        let st = rowsAbove(hemB, 1)(pt) ? step - 1 : step;
        if (bottomDef.pleats && pt.p[1] < H * 0.5 && hash3(Math.round(pt.px / 3), 0, 0, 9) > 0.5 && pt.px % 3 === 0) st -= 1;
        return st;
      },
    });
  } else {
    const hemB = bottomDef.hem;
    const ease = bottomDef.ease;
    add({
      layer: 'bottom',
      material: bottomMat,
      primitives: [
        torsoLoft(0.605, torsoBottom, (b) => ({ front: front(b) + ease, back: back(b) - ease, half: halfWidth(b) + ease })),
      ],
      bias: 0.3,
      detail: (pt, step) => {
        let st = pt.p[1] >= H * (0.605 + lift) - 2 ? step - 1 : step; // waistband
        const [a, b, c] = toBody(pt.p);
        if (bottomDef.denim && a < -0.03 && b < 0.56 + lift && b > 0.495 + lift && Math.abs(Math.abs(c) - 0.035) < 0.6 / H) st -= 1;
        if (a > 0.03 && Math.abs(c) < 0.6 / H && b > 0.5 + lift) st -= 1; // fly
        return st;
      },
    });
    const straight = bottomDef.straight;
    const legGarment = (near: boolean): void => {
      const hp = hipJoint(near);
      const kn = kneeJoint(near);
      const an = ankleJoint(near);
      const shinR = straight ? P.shinRadii.map((v, i) => Math.max(v, 0.027 - i * 0.001)) : P.shinRadii;
      const calfA = lerpJ(kn, an, 0.12);
      const calfB = lerpJ(kn, an, 0.55);
      add({
        layer: 'bottom',
        material: bottomMat,
        primitives: [
          ...chain(W(hp), W(kn), radii(P.thighRadii, ease)),
          ...chain(W(kn), W(an), radii(shinR, ease)),
          ...chain(W([calfA[0] - 0.012, calfA[1], calfA[2]]), W([calfB[0] - 0.006, calfB[1], calfB[2]]), radii([P.calf, P.calf * 0.95, P.calf * 0.55], ease)),
        ],
        clip: (p) => p[1] >= H * hemB && legClip(near)(p),
        hollow: true,
        bias: 0.3,
        ...(near ? {} : { stepOffset: -1 }),
        detail: (pt, step) => {
          let st = pt.p[1] <= H * hemB + 1.5 ? step - 1 : step;
          if (bottomDef.denim) {
            // Outseam: the line down the leg's outer side.
            const [, , c] = toBody(pt.p);
            const outer = hp[2] + side(near) * 0.03;
            if (Math.abs(c - outer) < 0.5 / H) st += 1;
          }
          return st;
        },
      });
    };
    legGarment(false);
    legGarment(true);
  }

  // Shoes.
  //
  // Each style is its own last — the form a shoe is built on — not the foot with its edges
  // trimmed at different heights. What tells a sneaker from a loafer at a glance is the
  // silhouette: a sneaker's round, high toe box on a thick flat midsole; a boot's tall
  // shaft, blunt toe and heel block; a loafer's low, narrow vamp on a thin sole with the
  // instep showing. The details come second and only confirm what the shape already says.
  const shoes = look.shoes;
  const shoeMat = clothMaterial(shoes.colour);
  const soleMat = clothMaterial(shoes.sole);
  const shoeDef = getShoeStyle(shoes.style);
  const profile = shoeDef.last;
  const hasDetail = (detail: (typeof shoeDef.details)[number]): boolean => shoeDef.details.includes(detail);
  const shoe = (near: boolean): void => {
    const an = ankleJoint(near);
    const sideSign = side(near);
    const along = (a: number): number => (a - (an[0] - profile.heelBack)) / (profile.toeReach + profile.heelBack);
    const soleAt = (a: number): number => piecewise(profile.sole, along(a));
    const collarAt = (a: number): number => piecewise(profile.collar, along(a));
    /** Height above the sole's own ground: the shoe is drawn flat and raised with the foot. */
    const local = (a: number, b: number): number => b - footRaise(near, Math.max(0, Math.min(1, along(a))));
    const last = (grow: number): Primitive[] => {
      const out: Primitive[] = [];
      const n = 18;
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const r = radiusAlong(profile.radii, t) + grow;
        const a = an[0] - profile.heelBack + t * (profile.toeReach + profile.heelBack);
        const b = r * profile.squash + profile.toeSpring * t * t * t + footRaise(near, t);
        out.push(ellipsoid(W([a, b, an[2]]), axes, [R(r), R(r * profile.squash), R(r * profile.width)]));
      }
      if (profile.shaft > 0) {
        const rise = footRaise(near, 0.3);
        const top = [an[0], profile.shaft + rise, an[2]] as const;
        // Slimmer than a trouser leg's hem, so trousers fall over the shaft rather than the
        // shaft showing through them.
        out.push(...chain(W([an[0], 0.03 + rise, an[2]]), W(top), radii([(P.shinRadii[3] as number) + 0.009, (P.shinRadii[3] as number) + 0.01])));
      }
      return out;
    };
    add({
      layer: 'shoes',
      material: shoeMat,
      primitives: last(0),
      clip: (p) => {
        const [a, b] = toBody(p);
        const h = local(a, b);
        return h > soleAt(a) && h <= collarAt(a);
      },
      hollow: true,
      bias: 0.2,
      ...(near ? {} : { stepOffset: -1 }),
      detail: (pt, step) => {
        const [a, bw, c] = toBody(pt.p);
        const b = local(a, bw);
        const t = along(a);
        const px1 = 0.6 / H;
        const outside = (c - an[2]) * sideSign;
        const top = collarAt(a);
        if (hasDetail('collar_band') && b > top - 1.5 / H) return step - 1;
        if (hasDetail('laces') && t > 0.42 && t < 0.72 && Math.abs(c - an[2]) < 0.012 && b > 0.034) return pt.px % 2 === 0 ? step + 1 : step - 1;
        if (hasDetail('lace_hooks') && t > 0.36 && t < 0.6 && Math.abs(c - an[2]) < 0.014 && Math.round(pt.p[1]) % 3 === 0) return step + 1;
        if (hasDetail('penny_strap') && t > 0.52 && t < 0.6 && Math.abs(c - an[2]) < 0.016) return step - 1;
        if (hasDetail('toe_cap') && Math.abs(t - 0.84) < 0.02) return step - 1;
        if (hasDetail('toe_seam') && Math.abs(t - 0.82) < 0.02) return step - 1;
        if (hasDetail('apron_seam') && Math.abs(t - 0.74) < 0.02 && b > 0.018) return step - 1;
        if (hasDetail('side_stripe') && outside > 0.012 && t > 0.3 && t < 0.72 && Math.abs(b - (0.03 + (t - 0.3) * 0.03)) < px1) return step - 1;
        if (hasDetail('padded_collar') && b > top - 1.5 / H) return step + 1;
        if (hasDetail('binding') && b > top - 1 / H) return step - 1;
        return step;
      },
    });
    add({
      layer: 'shoes',
      material: soleMat,
      primitives: last(profile.soleGrow),
      clip: (p) => {
        const [a, b] = toBody(p);
        return local(a, b) <= soleAt(a) + profile.soleGrow;
      },
      bias: 0.6,
      ...(near ? {} : { stepOffset: -1 }),
      detail: (pt, step) => {
        const [a, bw] = toBody(pt.p);
        const b = local(a, bw);
        if (b * H < 1.2) return hasDetail('lug_tread') && pt.px % 2 === 0 ? step - 2 : step - 1; // tread
        if (hasDetail('welt') && b > soleAt(a) + profile.soleGrow - 1 / H) return step - 1;
        return step;
      },
    });
  };
  shoe(false);
  shoe(true);

  if (look.watch) {
    const wr = wristJoint(true);
    const el = elbowJoint(true);
    add({
      layer: 'accessory',
      material: { ramp: 'chrome', thresholds: [0.3, 0.8] },
      primitives: chain(W(lerpJ(el, wr, 0.9)), W(lerpJ(el, wr, 0.97)), radii([0.019])),
      bias: 0.4,
    });
  }

  // --- hair and headwear ------------------------------------------------------------
  drawHair(raster, look, P, {
    B: Bh,
    R,
    toBody: toHead,
    axes: headAxes,
    lift,
    H,
    head: headShape,
    grownHead: (grow) => headLoft(headShape, headRoot, hf, hs, H, lift, grow),
  });

  if (look.headwear !== null) {
    const hw = look.headwear;
    const def = getHeadwearStyle(hw.style);
    const mat = clothMaterial(hw.colour);
    const { inflate, brim } = def;
    const prims: Primitive[] = [
      ellipsoid(Bh(P.skull.a, P.skull.b + lift + 0.002), headAxes, [R(P.skull.depth + inflate), R(P.skull.height + inflate), R(P.skull.width + inflate)]),
    ];
    add({
      layer: 'headwear',
      material: mat,
      primitives: prims,
      clip: (p) => toHead(p)[1] >= brim + lift,
      hollow: true,
      bias: 2,
      detail: (pt, step) => (def.rib && toHead(pt.p)[1] < brim + lift + 0.018 ? (pt.px % 2 === 0 ? step - 1 : step) : step),
    });
    if (def.bill) {
      add({
        layer: 'headwear',
        material: mat,
        primitives: [ellipsoid(Bh(0.07, brim + lift + 0.002), headAxes, [R(0.05), R(0.005), R(0.05)])],
        clip: (p) => toHead(p)[0] > 0.03,
        bias: 2,
      });
    }
  }

  const image = raster.resolve();
  paintFace(
    image,
    raster,
    {
      skin: look.skin,
      hairColour: look.hair.colour,
      iris: look.iris,
      lips: look.lips,
      gender: look.gender,
      eyes: look.face.eyes,
      brows: look.face.brows,
      mouth: look.face.mouth,
      details: look.face.details,
      stubble: look.facialHair === 'stubble',
      eyewear: look.eyewear,
    },
    headShape,
    Bh,
    H,
    lift,
  );
  return image;
}

// ---------------------------------------------------------------------------
// Hair
// ---------------------------------------------------------------------------

interface Frame {
  B: (a: number, b: number, c?: number) => Vec3;
  R: (f: number) => number;
  toBody: (p: Vec3) => Vec3;
  axes: readonly [Vec3, Vec3, Vec3];
  lift: number;
  H: number;
  head: HeadProfile;
  /** The head surface grown outward by `grow` (fractions of stature): a beard's volume. */
  grownHead: (grow: number) => Primitive;
}

/** Hairline, `[a, height]`: forehead, over the ear, sideburn, round to the nape. */
const HAIRLINE = spline([
  [-0.09, 0.868],
  [-0.045, 0.882],
  [-0.022, 0.905],
  [-0.016, 0.93],
  [-0.004, 0.935],
  [0.004, 0.917],
  [0.012, 0.917],
  [0.02, 0.955],
  [0.032, 0.972],
  [0.09, 0.976],
]);

function drawHair(raster: RigRaster, look: AvatarLook, P: Proportions, fr: Frame): void {
  const { B, R, toBody, axes, lift, H } = fr;
  const mat = hairMaterial(look.hair.colour);
  // The catalogue names a recipe and tunes it; the recipes are below.
  const hairDef = getHairStyle(look.hair.style);
  const style = hairDef.recipe;
  const sk = P.skull;
  const thickness = hairDef.thickness;
  const cap = ellipsoid(B(sk.a - 0.003, sk.b + lift + 0.004), axes, [R(sk.depth + thickness), R(sk.height + thickness), R(sk.width + thickness)]);
  const onScalp = (p: Vec3): boolean => {
    const [a, b] = toBody(p);
    return b - lift >= HAIRLINE(a);
  };

  const prims: Primitive[] = [cap];
  if (style === 'long') {
    const n = 14;
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      prims.push(ellipsoid(B(-0.058 - t * 0.03, 0.92 - t * 0.2 + lift), axes, [R(0.022 - t * 0.006), R(0.03), R(0.066 - t * 0.014)]));
    }
    // Locks over the front of the shoulders: in three-quarter view most of long hair is
    // seen here, not down the back.
    for (const k of [1, -1]) {
      prims.push(...chain(B(-0.012, 0.93 + lift, k * 0.05), B(0.004, 0.84 + lift, k * 0.062), [R(0.02), R(0.017)]));
      prims.push(...chain(B(0.004, 0.84 + lift, k * 0.062), B(0.03, 0.75 + lift, k * 0.06), [R(0.017), R(0.012), R(0.006)]));
    }
  }
  if (style === 'bob') {
    for (let i = 0; i <= 6; i++) {
      const t = i / 6;
      prims.push(ellipsoid(B(-0.03 + t * 0.012, 0.915 - t * 0.04 + lift), axes, [R(0.05), R(0.02), R(0.056 - t * 0.004)]));
    }
  }
  if (style === 'ponytail') prims.push(...chain(B(-0.056, 0.965 + lift), B(-0.09, 0.855 + lift), [R(0.018), R(0.016), R(0.008)]));
  if (style === 'bun') prims.push(sphere(B(-0.05, 0.99 + lift), R(0.027)));
  if (style === 'curls') {
    // Curls are curls: small spheres over the scalp on a Fibonacci lattice, each shaded on
    // its own, instead of one smooth shell with noise painted on it.
    const count = 90;
    const golden = Math.PI * (3 - Math.sqrt(5));
    for (let i = 0; i < count; i++) {
      const y = 1 - (i / (count - 1)) * 1.4;
      const radius = Math.sqrt(Math.max(0, 1 - y * y));
      const theta = golden * i;
      const a = Math.cos(theta) * radius;
      const c = Math.sin(theta) * radius;
      const centre = B(sk.a - 0.004 + a * (sk.depth + 0.012), sk.b + 0.006 + y * (sk.height + 0.012) + lift, c * (sk.width + 0.012));
      prims.push(sphere(centre, R(0.017 + hash3(i, 0, 0, 3) * 0.008)));
    }
  }

  const clip = (p: Vec3): boolean => {
    const [a, b] = toBody(p);
    if (style === 'long' || style === 'bob' || style === 'ponytail' || style === 'bun') {
      // Hanging hair is allowed below the hairline behind the ear; never over the face.
      if (a < -0.02) return true;
    }
    if (style === 'curls') return b - lift >= HAIRLINE(a) - 0.012 && !(a > 0.035 && b - lift < 0.97);
    return onScalp(p);
  };

  raster.add({
    layer: 'hair',
    material: mat,
    primitives: prims,
    clip,
    bias: 1.5,
    detail: (pt, step) => {
      const [a, b] = toBody(pt.p);
      if (style === 'fade' && b - lift < 0.958 && a < 0.03) return step - 1;
      if (style === 'buzz') return hash3(pt.px, pt.py, 0, 5) > 0.5 ? step - 1 : step;
      if (style === 'curls') return step;
      const long = style === 'long' || style === 'bob' || style === 'ponytail';
      const h = hash3(pt.px, long ? Math.floor(pt.py / 3) : pt.py, 0, 11);
      if (h < (long ? 0.2 : 0.1)) return step - 1;
      if (h > (long ? 0.9 : 0.95)) return step + 1;
      return step;
    },
  });

  if (look.facialHair === 'beard' || look.facialHair === 'moustache') {
    const prims2: Primitive[] =
      look.facialHair === 'beard'
        ? [fr.grownHead(0.007)]
        : chain(B(fr.head.surfaceA(0.901, -0.014), 0.901 + lift, -0.014), B(fr.head.surfaceA(0.901, 0.014), 0.901 + lift, 0.014), [R(0.005)]);
    raster.add({
      layer: 'facial_hair',
      material: mat,
      primitives: prims2,
      clip: (p) => {
        const [a, b] = toBody(p);
        if (look.facialHair === 'moustache') return true;
        const cheekLine = 0.912 - Math.max(0, a - 0.02) * 0.2;
        const mouth = a > 0.045 && Math.abs(b - lift - 0.893) < 0.004;
        return b - lift < cheekLine && a > -0.022 && !mouth;
      },
      bias: 1,
      detail: (pt, step) => (hash3(pt.px, pt.py, 0, 13) < 0.3 ? step - 1 : step),
    });
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function lerpJ(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}
const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dot3 = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
void normalise;
