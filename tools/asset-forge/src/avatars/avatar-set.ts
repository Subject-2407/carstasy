/**
 * The modular avatar set (P2-T11, SRS §22).
 *
 * Five slots — base body, hair, top, bottom, shoes — across eleven poses in four
 * animations. Every slot draws every pose, which is the contract that makes the set
 * modular: any hair composes with any pose, so a new style later is content rather than
 * an engine change.
 *
 * What makes that affordable is that **no slot knows where anything is**. A pose
 * produces a `Skeleton` — where the head sits, how far the torso leans, where each
 * knee, hand and foot has got to — and every slot draws itself from that. The skeleton
 * *is* the alignment contract, so a trouser leg cannot drift from the leg inside it
 * however either is redrawn, and a hand-authored replacement only has to match the same
 * joints.
 *
 * Limbs are drawn as **thick lines between joints**, never as pixels plotted along an
 * interpolated path. The first version did the latter and every diagonal limb came out
 * as a dotted line that detached from its shoulder — at two pixels wide a gap is the
 * whole limb. Drawing hip to knee to foot as segments also means a crouch bends the
 * knee forward instead of sinking the figure into the ground.
 *
 * Outlines are the base body's job alone. Outlining each slot separately puts a black
 * ring around the shirt and another around the trousers, which on a 28 px figure is
 * most of the figure. Garments draw inside the body's silhouette and mark their own
 * hems, cuffs and collars with a deliberate dark row.
 *
 * Clothing is drawn in the neutral `fabric` ramp and tinted at runtime per slot,
 * because the slots are separate sprites — one drawing serves every colour of shirt
 * (SRS §43.1).
 */

import { AVATAR_HEIGHT_PX, AVATAR_SPRITE_CONTRACT } from '@carstasy/game-data';
import { PixelCanvas } from '../canvas.js';

const { canvasWidth: CANVAS_W, canvasHeight: CANVAS_H, originX: ORIGIN_X, originY: ORIGIN_Y } =
  AVATAR_SPRITE_CONTRACT;

/** Top row of the figure on the shared canvas. */
const TOP_Y = ORIGIN_Y - AVATAR_HEIGHT_PX + 1;

/*
 * Proportions in rows, from the top of the figure. Head-heavy on purpose: strict
 * anatomical proportion at 28 px loses the head, and a face is the first thing an eye
 * looks for.
 */
const HAIR_H = 2;
const FACE_H = 5;
const NECK_H = 1;
const TORSO_H = 9;
const SHOE_H = 3;

const HEAD_W = 6;
const SHOULDER_W = 10;
const HIP_W = 8;
const LIMB_W = 2;
const SHOE_W = 4;

/** The eleven poses the set covers. */
export const AVATAR_POSES = Object.freeze([
  'idle_01',
  'walk_01',
  'walk_02',
  'walk_03',
  'walk_04',
  'enter_01',
  'enter_02',
  'enter_03',
  'exit_01',
  'exit_02',
  'exit_03',
] as const);

export type AvatarPose = (typeof AVATAR_POSES)[number];

/** One limb's joints, as offsets from its neutral hanging position. */
export interface LimbPose {
  /** Sideways offset of the middle joint — knee or elbow. */
  jointX: number;
  /** Sideways offset of the end — foot or hand. */
  endX: number;
  /** How far the end is raised off its resting row. */
  endLift: number;
}

const STRAIGHT: LimbPose = { jointX: 0, endX: 0, endLift: 0 };

/** Where every joint of the figure is, for one pose. */
export interface Skeleton {
  /** Whole-figure vertical offset, px. Positive sinks. */
  bob: number;
  /** Horizontal lean of the torso and head, px. Positive leans right. */
  lean: number;
  /** How far the pelvis drops, px. The knees take it, not the ground. */
  crouch: number;
  nearLeg: LimbPose;
  farLeg: LimbPose;
  nearArm: LimbPose;
  farArm: LimbPose;
}

const STANDING: Skeleton = {
  bob: 0,
  lean: 0,
  crouch: 0,
  nearLeg: STRAIGHT,
  farLeg: STRAIGHT,
  nearArm: STRAIGHT,
  farArm: STRAIGHT,
};

/**
 * The skeleton for a pose.
 *
 * The walk is the classic four-frame cycle — contact, passing, contact, passing — with
 * the figure a pixel lower on the contacts. Arms swing opposite their legs, which is
 * the detail that separates walking from shuffling; without it a figure reads as being
 * dragged along.
 */
export function skeletonFor(pose: AvatarPose): Skeleton {
  switch (pose) {
    case 'idle_01':
      return { ...STANDING };

    case 'walk_01':
      return {
        ...STANDING,
        bob: 1,
        nearLeg: { jointX: 1, endX: 3, endLift: 0 },
        farLeg: { jointX: -1, endX: -3, endLift: 0 },
        nearArm: { jointX: -1, endX: -2, endLift: 0 },
        farArm: { jointX: 1, endX: 2, endLift: 0 },
      };
    case 'walk_02':
      return {
        ...STANDING,
        nearLeg: { jointX: 1, endX: 1, endLift: 2 },
        farLeg: STRAIGHT,
        nearArm: STRAIGHT,
        farArm: STRAIGHT,
      };
    case 'walk_03':
      return {
        ...STANDING,
        bob: 1,
        nearLeg: { jointX: -1, endX: -3, endLift: 0 },
        farLeg: { jointX: 1, endX: 3, endLift: 0 },
        nearArm: { jointX: 1, endX: 2, endLift: 0 },
        farArm: { jointX: -1, endX: -2, endLift: 0 },
      };
    case 'walk_04':
      return {
        ...STANDING,
        nearLeg: STRAIGHT,
        farLeg: { jointX: -1, endX: -1, endLift: 2 },
        nearArm: STRAIGHT,
        farArm: STRAIGHT,
      };

    /*
     * Getting in is reach, crouch, fold — in that order. Three frames is few and it is
     * enough: the animation lasts 0.6 s and the eye is on the car, so a longer sequence
     * here is work nobody sees.
     */
    case 'enter_01':
      return { ...STANDING, lean: 1, nearArm: { jointX: 2, endX: 4, endLift: 3 } };
    case 'enter_02':
      return {
        ...STANDING,
        crouch: 3,
        lean: 2,
        nearLeg: { jointX: 3, endX: 2, endLift: 0 },
        farLeg: { jointX: 2, endX: 0, endLift: 0 },
        nearArm: { jointX: 3, endX: 5, endLift: 2 },
        farArm: { jointX: 1, endX: 1, endLift: 0 },
      };
    case 'enter_03':
      return {
        ...STANDING,
        crouch: 5,
        lean: 3,
        nearLeg: { jointX: 4, endX: 5, endLift: 3 },
        farLeg: { jointX: 3, endX: 1, endLift: 0 },
        nearArm: { jointX: 4, endX: 5, endLift: 0 },
        farArm: { jointX: 2, endX: 2, endLift: 0 },
      };

    // Coming out runs the same shapes the other way, but stands up sooner: a player
    // has control again the moment they are on their feet.
    case 'exit_01':
      return {
        ...STANDING,
        crouch: 5,
        lean: 3,
        nearLeg: { jointX: 4, endX: 5, endLift: 3 },
        farLeg: { jointX: 3, endX: 1, endLift: 0 },
        nearArm: { jointX: 4, endX: 5, endLift: 0 },
        farArm: { jointX: 2, endX: 2, endLift: 0 },
      };
    case 'exit_02':
      return {
        ...STANDING,
        crouch: 2,
        lean: 1,
        nearLeg: { jointX: 2, endX: 2, endLift: 0 },
        nearArm: { jointX: 2, endX: 3, endLift: 1 },
      };
    case 'exit_03':
      return { ...STANDING, nearArm: { jointX: 1, endX: 1, endLift: 0 } };

    default:
      return { ...STANDING };
  }
}

// ---------------------------------------------------------------------------
// Landmarks
// ---------------------------------------------------------------------------

interface Landmarks {
  hairTop: number;
  faceTop: number;
  headBottom: number;
  neckRow: number;
  torsoTop: number;
  torsoBottom: number;
  hipRow: number;
  soleRow: number;
  centreX: number;
  headX: number;
  /** Shoulder row the arms hang from. */
  shoulderRow: number;
}

/**
 * Resolve a skeleton into rows and columns.
 *
 * One place, so no slot needs to know that a crouch shortens the legs rather than
 * sinking the feet — getting that backwards is what makes a crouching figure look like
 * it is standing in a hole.
 */
function landmarks(skeleton: Skeleton): Landmarks {
  const drop = skeleton.bob + skeleton.crouch;
  const hairTop = TOP_Y + drop;
  const faceTop = hairTop + HAIR_H;
  const headBottom = faceTop + FACE_H - 1;
  const neckRow = headBottom + NECK_H;
  const torsoTop = neckRow + 1;
  const torsoBottom = torsoTop + TORSO_H - 1;
  return {
    hairTop,
    faceTop,
    headBottom,
    neckRow,
    torsoTop,
    torsoBottom,
    hipRow: torsoBottom + 1,
    /*
     * The feet stay on the ground whatever the pelvis does, and "the ground" is the
     * origin row — the shared contract says the origin is the contact line, so a
     * figure whose lowest pixel sits above it hovers by exactly that much.
     */
    soleRow: ORIGIN_Y - 1,
    centreX: ORIGIN_X,
    headX: ORIGIN_X + skeleton.lean,
    shoulderRow: torsoTop + 1,
  };
}

/** Torso width at a row, tapering from shoulder to hip. */
function torsoWidthAt(row: number, marks: Landmarks): number {
  const through = (row - marks.torsoTop) / Math.max(1, marks.torsoBottom - marks.torsoTop);
  return Math.round(SHOULDER_W - (SHOULDER_W - HIP_W) * through);
}

/** Torso lean at a row: full at the shoulders, none at the hips. */
function torsoLeanAt(row: number, marks: Landmarks, lean: number): number {
  const through = (row - marks.torsoTop) / Math.max(1, marks.torsoBottom - marks.torsoTop);
  return Math.round(lean * (1 - through));
}

/**
 * Draw a limb as two thick segments through its middle joint.
 *
 * Thick, and as segments, because the alternative was plotting single pixels along an
 * interpolated path — which leaves a dotted line with a gap at the shoulder the moment
 * the limb is anything but vertical.
 */
interface Joint {
  x: number;
  y: number;
}

interface LimbPath {
  from: Joint;
  joint: Joint;
  to: Joint;
}

function limb(canvas: PixelCanvas, path: LimbPath, colourId: string): void {
  for (let offset = 0; offset < LIMB_W; offset++) {
    canvas.line(path.from.x + offset, path.from.y, path.joint.x + offset, path.joint.y, colourId);
    canvas.line(path.joint.x + offset, path.joint.y, path.to.x + offset, path.to.y, colourId);
  }
}

/** Where a leg runs, from hip through knee to sole. */
function legPath(marks: Landmarks, pose: LimbPose, hipOffset: number): LimbPath {
  const hipX = marks.centreX + hipOffset;
  const sole = marks.soleRow - pose.endLift;
  const kneeY = Math.round((marks.hipRow + sole) / 2);
  return {
    from: { x: hipX, y: marks.hipRow },
    joint: { x: hipX + pose.jointX, y: kneeY },
    to: { x: hipX + pose.endX, y: sole },
  };
}

/** Where an arm runs, from shoulder through elbow to hand. */
function armPath(marks: Landmarks, pose: LimbPose, shoulderOffset: number, lean: number): LimbPath {
  const shoulderX = marks.centreX + shoulderOffset + torsoLeanAt(marks.shoulderRow, marks, lean);
  const handY = marks.torsoBottom - pose.endLift;
  const elbowY = Math.round((marks.shoulderRow + handY) / 2);
  return {
    from: { x: shoulderX, y: marks.shoulderRow },
    joint: { x: shoulderX + pose.jointX, y: elbowY },
    to: { x: shoulderX + pose.endX, y: handY },
  };
}

function blank(): PixelCanvas {
  return new PixelCanvas(CANVAS_W, CANVAS_H);
}

/** Near-side and far-side offsets for the two of each limb. */
const NEAR_HIP = 1;
const FAR_HIP = -1 - LIMB_W;
const NEAR_SHOULDER = Math.floor(SHOULDER_W / 2) - LIMB_W;
const FAR_SHOULDER = -Math.floor(SHOULDER_W / 2);

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/** The bare body: head, face, neck, torso, arms and legs — and the outline for the lot. */
function forgeBody(skeleton: Skeleton): PixelCanvas {
  const canvas = blank();
  const marks = landmarks(skeleton);
  const headLeft = marks.headX - Math.floor(HEAD_W / 2);

  // Far limbs first, so the near ones overlap them.
  limb(canvas, legPath(marks, skeleton.farLeg, FAR_HIP), 'skin_02');
  limb(canvas, armPath(marks, skeleton.farArm, FAR_SHOULDER, skeleton.lean), 'skin_02');

  // Torso.
  for (let row = marks.torsoTop; row <= marks.torsoBottom; row++) {
    const width = torsoWidthAt(row, marks);
    const left = marks.centreX + torsoLeanAt(row, marks, skeleton.lean) - Math.floor(width / 2);
    canvas.fillRect(left, row, width, 1, 'skin_03');
    canvas.plot(left, row, 'skin_02');
  }

  // Neck.
  canvas.fillRect(marks.headX - 1, marks.neckRow, 2, 1, 'skin_02');

  // Head. The face is the top of the figure and the first thing the eye finds.
  canvas.fillRect(headLeft, marks.faceTop, HEAD_W, FACE_H, 'skin_03');
  canvas.fillRect(headLeft, marks.hairTop, HEAD_W, HAIR_H, 'skin_04');
  canvas.vLine(headLeft, marks.faceTop, FACE_H, 'skin_02');
  canvas.hLine(headLeft, marks.headBottom, HEAD_W, 'skin_02');
  /*
   * One dark pixel for an eye, on the near side of the face, and a single lighter one
   * at the brow. Two pixels, and they are the difference between a person and a peg.
   */
  canvas.plot(headLeft + HEAD_W - 2, marks.faceTop + 2, 'ink_02');
  canvas.plot(headLeft + HEAD_W - 1, marks.faceTop + 1, 'skin_04');

  // Near limbs.
  limb(canvas, legPath(marks, skeleton.nearLeg, NEAR_HIP), 'skin_03');
  limb(canvas, armPath(marks, skeleton.nearArm, NEAR_SHOULDER, skeleton.lean), 'skin_04');

  canvas.outline('ink');
  return canvas;
}

/** Hair: over the skull, framing the face and falling behind the neck. */
function forgeHair(skeleton: Skeleton): PixelCanvas {
  const canvas = blank();
  const marks = landmarks(skeleton);
  const headLeft = marks.headX - Math.floor(HEAD_W / 2);

  // A cap a pixel proud of the skull, so it reads as hair rather than as a painted top.
  canvas.fillRect(headLeft - 1, marks.hairTop - 1, HEAD_W + 2, HAIR_H + 1, 'hair_01');
  canvas.hLine(headLeft - 1, marks.hairTop - 1, HEAD_W + 2, 'hair_03');
  canvas.hLine(headLeft, marks.hairTop, HEAD_W, 'hair_02');
  // Down the far side of the head and onto the neck; the near side stays a fringe.
  canvas.vLine(headLeft - 1, marks.hairTop, FACE_H, 'hair_00');
  canvas.plot(headLeft, marks.faceTop, 'hair_01');
  canvas.plot(headLeft + HEAD_W, marks.faceTop, 'hair_01');
  return canvas;
}

/** The top: torso, shoulders and the upper third of each arm. */
function forgeTop(skeleton: Skeleton): PixelCanvas {
  const canvas = blank();
  const marks = landmarks(skeleton);

  // Sleeves first, so the body of the shirt sits over their shoulders.
  for (const [pose, shoulder, shade] of [
    [skeleton.farArm, FAR_SHOULDER, 'fabric_02'],
    [skeleton.nearArm, NEAR_SHOULDER, 'fabric_04'],
  ] as const) {
    const path = armPath(marks, pose, shoulder, skeleton.lean);
    const elbow = {
      x: Math.round((path.from.x + path.joint.x) / 2),
      y: Math.round((path.from.y + path.joint.y) / 2),
    };
    limb(canvas, { from: path.from, joint: elbow, to: elbow }, shade);
  }

  const hem = marks.torsoBottom;
  for (let row = marks.torsoTop; row <= hem; row++) {
    const width = torsoWidthAt(row, marks);
    const left = marks.centreX + torsoLeanAt(row, marks, skeleton.lean) - Math.floor(width / 2);
    const shade = row === marks.torsoTop ? 'fabric_04' : row >= hem - 1 ? 'fabric_02' : 'fabric_03';
    canvas.fillRect(left, row, width, 1, shade);
    // The far edge one step down keeps the figure round.
    canvas.plot(left, row, 'fabric_02');
  }

  // Collar and hem: deliberate dark rows rather than an outline pass.
  canvas.fillRect(marks.headX - 2, marks.torsoTop, 4, 1, 'fabric_01');
  canvas.fillRect(
    marks.centreX - Math.floor(HIP_W / 2),
    hem,
    torsoWidthAt(hem, marks),
    1,
    'fabric_01',
  );
  return canvas;
}

/** The bottom: waistband and both legs, stopping at the ankle. */
function forgeBottom(skeleton: Skeleton): PixelCanvas {
  const canvas = blank();
  const marks = landmarks(skeleton);

  for (const [pose, hip, shade] of [
    [skeleton.farLeg, FAR_HIP, 'fabric_02'],
    [skeleton.nearLeg, NEAR_HIP, 'fabric_04'],
  ] as const) {
    const path = legPath(marks, pose, hip);
    /*
     * Stop two rows above the sole, which is where the shoe starts. Running the
     * trouser all the way down leaves nothing for the shoe to be, and stopping higher
     * leaves a band of bare ankle that reads as a mistake.
     */
    const ankle = {
      x: Math.round(path.joint.x + (path.to.x - path.joint.x) * 0.75),
      y: path.to.y - 2,
    };
    limb(canvas, { from: path.from, joint: path.joint, to: ankle }, shade);
    canvas.fillRect(ankle.x, ankle.y, LIMB_W, 1, 'fabric_01');
  }

  canvas.fillRect(marks.centreX - Math.floor(HIP_W / 2), marks.hipRow - 1, HIP_W, 2, 'fabric_03');
  canvas.hLine(marks.centreX - Math.floor(HIP_W / 2), marks.hipRow - 1, HIP_W, 'fabric_01');
  return canvas;
}

/** Shoes: the sole and the last rows of each leg. */
function forgeShoes(skeleton: Skeleton): PixelCanvas {
  const canvas = blank();
  const marks = landmarks(skeleton);

  for (const [pose, hip, shade] of [
    [skeleton.farLeg, FAR_HIP, 'fabric_01'],
    [skeleton.nearLeg, NEAR_HIP, 'fabric_03'],
  ] as const) {
    const path = legPath(marks, pose, hip);
    // The toe points the way the foot is travelling, which is what sells a stride.
    const toeX = pose.endX >= 0 ? path.to.x : path.to.x - (SHOE_W - LIMB_W);
    canvas.fillRect(path.to.x, path.to.y - 1, LIMB_W, 1, shade);
    canvas.fillRect(toeX, path.to.y, SHOE_W, 1, shade);
    canvas.fillRect(toeX, path.to.y + 1, SHOE_W, 1, 'fabric_00');
  }
  return canvas;
}

// ---------------------------------------------------------------------------

const SLOTS: Readonly<Record<string, (skeleton: Skeleton) => PixelCanvas>> = {
  body: forgeBody,
  hair: forgeHair,
  top: forgeTop,
  bottom: forgeBottom,
  shoes: forgeShoes,
};

/** The order the slots compose in, back to front. */
export const AVATAR_SLOT_ORDER: readonly string[] = Object.freeze([
  'body',
  'bottom',
  'top',
  'shoes',
  'hair',
]);

/**
 * Everything this generator produces, keyed by path under `assets/avatars/`.
 *
 * Every slot draws every pose. Fifty-five files sounds like a lot until you notice
 * that skipping the ones where a slot "does not move" is exactly how a modular set
 * ends up with a shirt that stays put while the shoulders under it rise.
 */
export function forgeAvatarSet(): Map<string, PixelCanvas> {
  const sprites = new Map<string, PixelCanvas>();
  for (const pose of AVATAR_POSES) {
    const skeleton = skeletonFor(pose);
    for (const [slot, draw] of Object.entries(SLOTS)) {
      sprites.set(`${slot}/${slot === 'body' ? 'base' : 'default'}_${pose}.png`, draw(skeleton));
    }
  }
  return sprites;
}

/** Geometry the set is built on, exported so tests and the renderer agree. */
export const AVATAR_GEOMETRY = Object.freeze({
  canvasWidth: CANVAS_W,
  canvasHeight: CANVAS_H,
  originX: ORIGIN_X,
  originY: ORIGIN_Y,
  topY: TOP_Y,
  heightPx: AVATAR_HEIGHT_PX,
  headHeight: HAIR_H + FACE_H,
  torsoHeight: TORSO_H,
  /** Standing leg length, hip to sole. Derived, so it cannot disagree with the draw. */
  legHeight: landmarks(STANDING).soleRow - landmarks(STANDING).hipRow,
  shoeHeight: SHOE_H,
  poses: AVATAR_POSES,
  slots: AVATAR_SLOT_ORDER,
});
