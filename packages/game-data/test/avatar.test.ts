import { describe, expect, it } from 'vitest';
import type { AvatarAppearance } from '@carstasy/shared-types';
import {
  AVATAR_HEIGHT_PRESETS_M,
  AVATAR_OPTIONS,
  BOTTOM_STYLES,
  DEFAULT_APPEARANCES,
  HAIR_STYLES,
  HEADWEAR_STYLES,
  OUTER_STYLES,
  SHOE_STYLES,
  TOP_STYLES,
  appearanceProblems,
  getRamp,
  getTopStyle,
  withGender,
} from '../src/index.js';

describe('the avatar catalogue', () => {
  const tables = { TOP_STYLES, OUTER_STYLES, BOTTOM_STYLES, SHOE_STYLES, HEADWEAR_STYLES, HAIR_STYLES };

  it.each(Object.entries(tables))('gives every entry in %s a unique id and a name', (_name, table) => {
    const ids = table.map((entry) => entry.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const entry of table) expect(entry.name.length, entry.id).toBeGreaterThan(0);
  });

  it('refuses an id that is not in the catalogue, by name', () => {
    expect(() => getTopStyle('toga')).toThrow(/toga/);
  });

  it('keeps every hem, sleeve and ease in a plausible range', () => {
    for (const top of TOP_STYLES) {
      expect(top.hem, top.id).toBeGreaterThan(0.44);
      expect(top.hem, top.id).toBeLessThan(0.62);
      expect(top.sleeve, top.id).toBeGreaterThanOrEqual(0);
      expect(top.sleeve, top.id).toBeLessThanOrEqual(1);
    }
    for (const bottom of BOTTOM_STYLES) {
      expect(bottom.hem, bottom.id).toBeGreaterThan(0.04);
      expect(bottom.hem, bottom.id).toBeLessThan(0.45);
    }
    for (const shoe of SHOE_STYLES) {
      // A shoe's last must round its toe rather than taper to a point.
      const radii = shoe.last.radii;
      expect(radii[radii.length - 1]! / Math.max(...radii), shoe.id).toBeGreaterThan(0.8);
    }
  });
});

describe('appearance options', () => {
  it('offers every skin, hair and cloth ramp in the palette, and only real ramps', () => {
    expect(AVATAR_OPTIONS.skins.length).toBe(8);
    for (const skin of AVATAR_OPTIONS.skins) expect(() => getRamp(skin.id)).not.toThrow();
    for (const hair of AVATAR_OPTIONS.hairColours) expect(() => getRamp(`hair_${hair.id}`)).not.toThrow();
    for (const cloth of AVATAR_OPTIONS.clothColours) expect(() => getRamp(`cloth_${cloth.id}`)).not.toThrow();
  });

  it('offers the height presets and nothing else', () => {
    expect(AVATAR_OPTIONS.heightsM).toEqual(AVATAR_HEIGHT_PRESETS_M);
  });
});

describe('appearanceProblems', () => {
  it.each(['male', 'female'] as const)('accepts the default %s appearance', (gender) => {
    expect(appearanceProblems(DEFAULT_APPEARANCES[gender])).toEqual([]);
  });

  it('refuses ramps that do not exist, heights that are not presets and garments for the wrong body', () => {
    const look: AvatarAppearance = {
      ...DEFAULT_APPEARANCES.male,
      heightM: 2.4,
      skin: 'skin_chartreuse',
      bottom: { style: 'skirt', colour: 'teal' },
      top: { style: 'tee', colour: 'plaid' },
      iris: 99,
    };
    const problems = appearanceProblems(look).join('\n');
    expect(problems).toMatch(/height 2.4/);
    expect(problems).toMatch(/skin_chartreuse/);
    expect(problems).toMatch(/skirt.*not offered for male/);
    expect(problems).toMatch(/plaid/);
    expect(problems).toMatch(/iris 99/);
  });

  it('refuses facial hair on a female body', () => {
    expect(appearanceProblems({ ...DEFAULT_APPEARANCES.female, facialHair: 'beard' }).join()).toMatch(/facial hair/);
  });
});

describe('withGender', () => {
  it('keeps what fits and swaps what does not, so the result is always valid', () => {
    const woman: AvatarAppearance = {
      ...DEFAULT_APPEARANCES.female,
      bottom: { style: 'skirt', colour: 'teal' },
      top: { style: 'blouse', colour: 'cream' },
      hair: { style: 'bun', colour: 'blonde' },
    };
    const man = withGender(woman, 'male');
    expect(appearanceProblems(man)).toEqual([]);
    expect(man.hair).toEqual(woman.hair);
    expect(man.bottom.style).not.toBe('skirt');

    const back = withGender({ ...man, facialHair: 'beard' }, 'female');
    expect(appearanceProblems(back)).toEqual([]);
    expect(back.facialHair).toBe('none');
  });
});
