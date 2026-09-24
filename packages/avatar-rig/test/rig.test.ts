import { describe, expect, it } from 'vitest';
import {
  AVATAR_HEIGHT_PRESETS_M,
  AVATAR_SPRITE_CONTRACT,
  BOTTOM_STYLES,
  DEFAULT_APPEARANCES,
  HAIR_STYLES,
  HEADWEAR_STYLES,
  OUTER_STYLES,
  PIXELS_PER_METER,
  SHOE_STYLES,
  TOP_STYLES,
  appearanceProblems,
  getPaletteColour,
  isOfferedTo,
} from '@carstasy/game-data';
import {
  IDLE_POSE,
  SEATED_FRAMES,
  STANDING_FRAMES,
  WALK_FRAMES,
  cycleFrame,
  drawFigure,
  poseForFrame,
} from '../src/index.js';
import type { AvatarLook, RigImage } from '../src/index.js';

const CONTRACT = {
  canvasWidth: AVATAR_SPRITE_CONTRACT.canvasWidth,
  canvasHeight: AVATAR_SPRITE_CONTRACT.canvasHeight,
  originX: AVATAR_SPRITE_CONTRACT.originX,
  originY: AVATAR_SPRITE_CONTRACT.originY,
};
const MALE = DEFAULT_APPEARANCES.male;
const FEMALE = DEFAULT_APPEARANCES.female;

function bounds(image: RigImage): { top: number; bottom: number; left: number; right: number } {
  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  image.pixels.forEach((id, i) => {
    if (id === null) return;
    const x = i % image.width;
    const y = Math.floor(i / image.width);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
    left = Math.min(left, x);
    right = Math.max(right, x);
  });
  return { top, bottom, left, right };
}

const count = (image: RigImage, id: string): number => image.pixels.filter((p) => p === id).length;

describe('determinism', () => {
  it('draws the same look in the same pose to the same pixels, every time', () => {
    const a = drawFigure(MALE, IDLE_POSE, CONTRACT);
    const b = drawFigure(MALE, IDLE_POSE, CONTRACT);
    expect(a.pixels).toEqual(b.pixels);
    expect(a.layers).toEqual(b.layers);
  });
});

describe('the palette', () => {
  it('only ever paints palette colours', () => {
    const look: AvatarLook = {
      ...FEMALE,
      face: { ...FEMALE.face, details: ['freckles', 'mole', 'age_lines', 'blush'] },
      lips: 2,
      outer: { style: 'leather', colour: 'black' },
      headwear: { style: 'beanie', colour: 'red' },
      eyewear: 'sunglasses',
      watch: true,
    };
    for (const id of drawFigure(look, IDLE_POSE, CONTRACT).pixels) {
      if (id !== null) expect(() => getPaletteColour(id), id).not.toThrow();
    }
  });
});

describe('scale', () => {
  it.each(AVATAR_HEIGHT_PRESETS_M)('stands %s m tall on the contact line, true to 64 px/m', (heightM) => {
    const look: AvatarLook = { ...MALE, heightM, hair: { style: 'buzz', colour: 'black' } };
    const box = bounds(drawFigure(look, IDLE_POSE, CONTRACT));
    // The soles sit on the row above the origin: the contact line.
    expect(box.bottom).toBe(CONTRACT.originY - 1);
    // Crown to sole within a couple of pixels of stature: a buzz cut adds almost nothing.
    const drawn = box.bottom - box.top + 1;
    expect(Math.abs(drawn - heightM * PIXELS_PER_METER)).toBeLessThanOrEqual(3);
  });

  it('keeps the tallest person in a hat, in every standing frame, inside the canvas', () => {
    const look: AvatarLook = {
      ...MALE,
      heightM: Math.max(...AVATAR_HEIGHT_PRESETS_M),
      headwear: { style: 'beanie', colour: 'navy' },
      outer: { style: 'hoodie', colour: 'grey' },
    };
    for (const frame of STANDING_FRAMES) {
      const box = bounds(drawFigure(look, poseForFrame(frame), CONTRACT));
      expect(box.top, frame).toBeGreaterThan(0);
      expect(box.left, frame).toBeGreaterThan(0);
      expect(box.right, frame).toBeLessThan(CONTRACT.canvasWidth - 1);
      expect(box.bottom, frame).toBeLessThan(CONTRACT.canvasHeight);
    }
  });
});

describe('the face', () => {
  it.each([
    ['male', MALE],
    ['female', FEMALE],
  ] as const)('shows both eyes at three-quarters (%s)', (_name, look) => {
    const image = drawFigure(look, IDLE_POSE, CONTRACT);
    expect(count(image, `iris_${String(look.iris).padStart(2, '0')}`)).toBe(2);
  });

  it('shows one eye in profile, seated', () => {
    const image = drawFigure(MALE, poseForFrame('seat_driver'), CONTRACT);
    expect(count(image, `iris_${String(MALE.iris).padStart(2, '0')}`)).toBe(1);
  });
});

describe('the catalogue', () => {
  /*
   * Adding a garment is a data edit, and this is the check that it stays one: every entry
   * in every table draws on every body it is offered for, with nothing but the catalogue
   * telling the rig what it is.
   */
  const bodies = [MALE, FEMALE];
  const worn: [string, AvatarLook][] = [];
  for (const body of bodies) {
    for (const top of TOP_STYLES) if (isOfferedTo(top, body.gender)) worn.push([`${body.gender} ${top.id}`, { ...body, top: { style: top.id, colour: 'red' } }]);
    for (const outer of OUTER_STYLES) if (isOfferedTo(outer, body.gender)) worn.push([`${body.gender} ${outer.id}`, { ...body, outer: { style: outer.id, colour: 'navy' } }]);
    for (const bottom of BOTTOM_STYLES) if (isOfferedTo(bottom, body.gender)) worn.push([`${body.gender} ${bottom.id}`, { ...body, bottom: { style: bottom.id, colour: 'khaki' } }]);
    for (const shoe of SHOE_STYLES) if (isOfferedTo(shoe, body.gender)) worn.push([`${body.gender} ${shoe.id}`, { ...body, shoes: { style: shoe.id, colour: 'black', sole: 'white' } }]);
    for (const hat of HEADWEAR_STYLES) if (isOfferedTo(hat, body.gender)) worn.push([`${body.gender} ${hat.id}`, { ...body, headwear: { style: hat.id, colour: 'olive' } }]);
    for (const hair of HAIR_STYLES) if (isOfferedTo(hair, body.gender)) worn.push([`${body.gender} ${hair.id}`, { ...body, hair: { style: hair.id, colour: 'auburn' } }]);
  }

  it.each(worn)('draws %s as a valid appearance', (_name, look) => {
    expect(appearanceProblems(look)).toEqual([]);
    const image = drawFigure(look, IDLE_POSE, CONTRACT);
    expect(image.pixels.some((id) => id !== null)).toBe(true);
  });

  it('puts each garment on its own layer, and a jacket over the top it covers', () => {
    const plain = new Set(drawFigure(MALE, IDLE_POSE, CONTRACT).layers.filter((layer) => layer !== null));
    for (const layer of ['body', 'hair', 'top', 'bottom', 'shoes']) expect(plain.has(layer), layer).toBe(true);
    // A hoodie hides the tee under it entirely: the layers are resolved, not stacked.
    const hooded = new Set(drawFigure({ ...MALE, outer: { style: 'hoodie', colour: 'olive' } }, IDLE_POSE, CONTRACT).layers);
    expect(hooded.has('outer')).toBe(true);
    expect(hooded.has('top')).toBe(false);
  });
});

describe('animation', () => {
  it('has a pose for every frame', () => {
    for (const frame of [...STANDING_FRAMES, ...SEATED_FRAMES]) expect(() => poseForFrame(frame)).not.toThrow();
  });

  it('keeps a planted foot on the ground through the walk', () => {
    for (const frame of WALK_FRAMES) {
      const box = bounds(drawFigure(MALE, poseForFrame(frame), CONTRACT));
      expect(box.bottom, frame).toBe(CONTRACT.originY - 1);
    }
  });

  it('picks walk frames by phase, wrapping', () => {
    expect(cycleFrame(WALK_FRAMES, 0)).toBe('walk_0');
    expect(cycleFrame(WALK_FRAMES, 0.99)).toBe('walk_7');
    expect(cycleFrame(WALK_FRAMES, 1.01)).toBe('walk_0');
    expect(cycleFrame(WALK_FRAMES, -0.01)).toBe('walk_7');
  });
});
