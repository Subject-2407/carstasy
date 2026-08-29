import { describe, expect, it } from 'vitest';
import {
  AVATAR_HEIGHT_PX,
  AVATAR_SPRITE_CONTRACT,
  PALETTE_HEX_SET,
  getRamp,
  rgbToHex,
} from '@carstasy/game-data';
import {
  AVATAR_GEOMETRY,
  AVATAR_POSES,
  AVATAR_SLOT_ORDER,
  forgeAvatarSet,
  skeletonFor,
} from '../src/avatars/avatar-set.js';
import type { AvatarPose } from '../src/avatars/avatar-set.js';
import { PixelCanvas } from '../src/canvas.js';

const set = forgeAvatarSet();
const contract = AVATAR_SPRITE_CONTRACT;

const fileFor = (slot: string, pose: AvatarPose): string =>
  `${slot}/${slot === 'body' ? 'base' : 'default'}_${pose}.png`;

const sprite = (slot: string, pose: AvatarPose): PixelCanvas =>
  set.get(fileFor(slot, pose)) as PixelCanvas;

/** Flatten every slot for a pose onto one canvas, in composition order. */
function compose(pose: AvatarPose): PixelCanvas {
  const composed = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);
  for (const slot of AVATAR_SLOT_ORDER) {
    const layer = sprite(slot, pose);
    for (let y = 0; y < layer.height; y++) {
      for (let x = 0; x < layer.width; x++) {
        const pixel = layer.get(x, y);
        if (pixel === null) continue;
        composed.set(x, y, { ...pixel, hex: rgbToHex(pixel), id: '' } as never);
      }
    }
  }
  return composed;
}

/** Number of separate blobs of opaque pixels, four-connected. */
function componentCount(canvas: PixelCanvas): number {
  const seen = new Set<number>();
  let components = 0;
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const key = y * canvas.width + x;
      if (seen.has(key) || !canvas.isOpaque(x, y)) continue;
      components++;
      const stack = [key];
      seen.add(key);
      while (stack.length > 0) {
        const at = stack.pop() as number;
        const ax = at % canvas.width;
        const ay = Math.floor(at / canvas.width);
        for (const [dx, dy] of [
          [1, 0],
          [-1, 0],
          [0, 1],
          [0, -1],
        ] as const) {
          const nx = ax + dx;
          const ny = ay + dy;
          if (nx < 0 || ny < 0 || nx >= canvas.width || ny >= canvas.height) continue;
          const nk = ny * canvas.width + nx;
          if (seen.has(nk) || !canvas.isOpaque(nx, ny)) continue;
          seen.add(nk);
          stack.push(nk);
        }
      }
    }
  }
  return components;
}

describe('the avatar set', () => {
  it('draws every slot for every pose', () => {
    /*
     * Fifty-five files, and the completeness is the point. Skipping the poses where a
     * slot "does not move" is exactly how a modular set ends up with a shirt that stays
     * put while the shoulders under it rise.
     */
    expect(set.size).toBe(AVATAR_SLOT_ORDER.length * AVATAR_POSES.length);
    for (const slot of AVATAR_SLOT_ORDER) {
      for (const pose of AVATAR_POSES) {
        expect(set.has(fileFor(slot, pose)), fileFor(slot, pose)).toBe(true);
      }
    }
  });

  it('covers idle, walk, enter and exit', () => {
    const animations = new Set(AVATAR_POSES.map((pose) => pose.split('_')[0]));
    expect([...animations].sort()).toEqual(['enter', 'exit', 'idle', 'walk']);
    expect(AVATAR_POSES.filter((pose) => pose.startsWith('walk')).length).toBe(4);
  });

  it('puts every sprite on the shared canvas at the shared origin', () => {
    // The same contract idea the vehicle uses: composition needs no offsets, so a
    // replacement part cannot land half a pixel out.
    for (const [name, canvas] of set) {
      expect(canvas.width, name).toBe(contract.canvasWidth);
      expect(canvas.height, name).toBe(contract.canvasHeight);
    }
    expect(AVATAR_GEOMETRY.originX).toBe(contract.originX);
    expect(AVATAR_GEOMETRY.originY).toBe(contract.originY);
  });

  it('draws only palette colours and renders something in every sprite', () => {
    for (const [name, canvas] of set) {
      expect(canvas.opaqueCount(), name).toBeGreaterThan(0);
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `${name} ${x},${y}`).toBe(true);
        }
      }
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeAvatarSet();
    for (const [name, canvas] of set) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });
});

describe('the figure stands on the ground', () => {
  it('reaches the origin row in every pose, and no further', () => {
    /*
     * The origin *is* the contact line. A figure whose lowest pixel sits above it
     * hovers by exactly that much, and one that goes below it sinks — and neither is
     * visible until an avatar is standing next to a car whose contract is right.
     */
    for (const pose of AVATAR_POSES) {
      const bounds = compose(pose).contentBounds();
      expect(bounds, pose).not.toBeNull();
      const { y, height } = bounds as { y: number; height: number };
      expect(y + height - 1, pose).toBe(contract.originY);
    }
  });

  it('is the declared 28 pixels tall when standing, plus its outline', () => {
    /*
     * Stated as two facts rather than one, because the silhouette is 29 rows and the
     * figure is 28: the outline pass adds a row above the head. Asserting the drawn
     * height alone would encode the outline into the avatar's scale, and the next
     * person to change the outline would "fix" the height to match.
     */
    const body = sprite('body', 'idle_01');
    const bounds = body.contentBounds() as { y: number; height: number };
    expect(bounds.height).toBe(AVATAR_HEIGHT_PX + 1);

    const inkHexes = new Set(getRamp('ink').colours.map((colour) => colour.hex));
    let figureTop = -1;
    for (let y = 0; y < body.height && figureTop < 0; y++) {
      for (let x = 0; x < body.width; x++) {
        const pixel = body.get(x, y);
        if (pixel === null || inkHexes.has(rgbToHex(pixel))) continue;
        figureTop = y;
        break;
      }
    }
    expect(contract.originY - figureTop + 1).toBe(AVATAR_HEIGHT_PX);
  });

  it('keeps the head inside the canvas with room for a hat', () => {
    for (const pose of AVATAR_POSES) {
      const bounds = compose(pose).contentBounds();
      expect((bounds as { y: number }).y, pose).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('limbs stay attached', () => {
  it('draws the body as one connected shape in every pose', () => {
    /*
     * The test that would have caught the first version. Limbs were plotted as single
     * pixels along an interpolated path, and every diagonal one came out as a dotted
     * line detached from its shoulder — at two pixels wide, a gap is the whole limb.
     * They are thick segments between joints now, and this is what keeps them so.
     */
    for (const pose of AVATAR_POSES) {
      expect(componentCount(sprite('body', pose)), pose).toBe(1);
    }
  });

  it('leaves no hole inside the composed figure', () => {
    // A gap between the shirt and the trousers shows the checkerboard through the
    // middle of a person, and it is the other thing separate slots get wrong.
    for (const pose of AVATAR_POSES) {
      expect(componentCount(compose(pose)), pose).toBe(1);
    }
  });
});

describe('the skeleton is the alignment contract', () => {
  it('swings the arms opposite the legs through the walk', () => {
    // The detail that separates walking from shuffling; without it a figure reads as
    // being dragged along.
    for (const pose of ['walk_01', 'walk_03'] as const) {
      const skeleton = skeletonFor(pose);
      expect(Math.sign(skeleton.nearArm.endX), pose).toBe(-Math.sign(skeleton.nearLeg.endX));
      expect(Math.sign(skeleton.farArm.endX), pose).toBe(-Math.sign(skeleton.farLeg.endX));
    }
  });

  it('drops the figure a pixel on the contact frames only', () => {
    expect(skeletonFor('walk_01').bob).toBe(1);
    expect(skeletonFor('walk_03').bob).toBe(1);
    expect(skeletonFor('walk_02').bob).toBe(0);
    expect(skeletonFor('walk_04').bob).toBe(0);
    expect(skeletonFor('idle_01').bob).toBe(0);
  });

  it('takes a crouch in the knees rather than in the ground', () => {
    /*
     * Getting this backwards makes a crouching figure look like it is standing in a
     * hole. The pelvis drops and the feet stay where they are, so the knee has to bend
     * — which the skeleton says by moving the joint forward.
     */
    const crouched = skeletonFor('enter_03');
    expect(crouched.crouch).toBeGreaterThan(0);
    expect(crouched.nearLeg.jointX).toBeGreaterThan(0);
  });

  it('runs the exit through the same shapes as the entry', () => {
    // Same poses, opposite order, so one animation is the other played backwards and
    // the two cannot look like different people getting in and out.
    expect(skeletonFor('exit_01')).toEqual(skeletonFor('enter_03'));
  });

  it('leans every pose that reaches into a car', () => {
    for (const pose of ['enter_01', 'enter_02', 'enter_03', 'exit_01', 'exit_02'] as const) {
      expect(skeletonFor(pose).lean, pose).toBeGreaterThan(0);
    }
  });
});
