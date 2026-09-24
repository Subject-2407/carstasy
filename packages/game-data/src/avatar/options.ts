/**
 * The appearance choices a player can make, and what a valid appearance is.
 *
 * Every option names a palette ramp or a catalogue entry, so this is also the list the
 * server will check a client's appearance against (SRS §46): an appearance is intent, and
 * one naming a ramp that does not exist, or a skirt on a body it is not cut for, is
 * refused by `appearanceProblems` rather than drawn.
 */

import type {
  AvatarAppearance,
  AvatarGender,
  BrowStyle,
  EyeShape,
  FaceShape,
  MouthStyle,
  SkinDetail,
} from '@carstasy/shared-types';
import { AVATAR_HEIGHT_PRESETS_M } from '../constants.js';
import { RAMP_NAMES, getRamp } from '../palette.js';
import {
  BOTTOM_STYLES,
  HAIR_STYLES,
  HEADWEAR_STYLES,
  OUTER_STYLES,
  SHOE_STYLES,
  TOP_STYLES,
  isOfferedTo,
} from './catalogue.js';

export interface NamedOption<T> {
  id: T;
  name: string;
}

const named = <T extends string>(entries: readonly (readonly [T, string])[]): readonly NamedOption<T>[] =>
  Object.freeze(entries.map(([id, name]) => ({ id, name })));

/** The suffix of every ramp with a prefix, e.g. every `cloth_<colour>`. */
const suffixes = (prefix: string): readonly string[] =>
  Object.freeze(RAMP_NAMES.filter((name) => name.startsWith(prefix)).map((name) => name.slice(prefix.length)));

const title = (id: string): string => id.charAt(0).toUpperCase() + id.slice(1).replace(/_/g, ' ');

export const AVATAR_OPTIONS = Object.freeze({
  genders: named<AvatarGender>([
    ['male', 'Male'],
    ['female', 'Female'],
  ]),
  heightsM: AVATAR_HEIGHT_PRESETS_M,
  /** Skin ramps, light to deep. */
  skins: Object.freeze(suffixes('skin_').map((id) => ({ id: `skin_${id}`, name: title(id) }))),
  faceShapes: named<FaceShape>([
    ['oval', 'Oval'],
    ['round', 'Round'],
    ['square', 'Square'],
    ['heart', 'Heart'],
    ['long', 'Long'],
    ['diamond', 'Diamond'],
  ]),
  eyes: named<EyeShape>([
    ['almond', 'Almond'],
    ['round', 'Round'],
    ['hooded', 'Hooded'],
    ['narrow', 'Narrow'],
    ['upturned', 'Upturned'],
  ]),
  brows: named<BrowStyle>([
    ['straight', 'Straight'],
    ['arched', 'Arched'],
    ['thick', 'Thick'],
    ['thin', 'Thin'],
  ]),
  mouths: named<MouthStyle>([
    ['thin', 'Thin'],
    ['medium', 'Medium'],
    ['full', 'Full'],
    ['wide', 'Wide'],
  ]),
  skinDetails: named<SkinDetail>([
    ['freckles', 'Freckles'],
    ['mole', 'Beauty mark'],
    ['age_lines', 'Age lines'],
    ['blush', 'Blush'],
  ]),
  /** Iris colours, by index into the `iris` ramp. */
  irises: Object.freeze(['Brown', 'Hazel', 'Green', 'Blue', 'Grey'].map((name, id) => ({ id, name }))),
  /** Lip colour: `null` is the skin's own tone; the rest index the `lip` ramp. */
  lips: Object.freeze([
    { id: null, name: 'Natural' },
    ...['Berry', 'Rose', 'Red', 'Coral'].map((name, id) => ({ id, name })),
  ]) as readonly NamedOption<number | null>[],
  hairColours: Object.freeze(suffixes('hair_').map((id) => ({ id, name: title(id) }))),
  clothColours: Object.freeze(suffixes('cloth_').map((id) => ({ id, name: title(id) }))),
  facialHair: named([
    ['none', 'None'],
    ['stubble', 'Stubble'],
    ['beard', 'Beard'],
    ['moustache', 'Moustache'],
  ] as const),
  eyewear: named([
    ['sunglasses', 'Sunglasses'],
    ['glasses', 'Glasses'],
  ] as const),
});

// ---------------------------------------------------------------------------
// Defaults
// ---------------------------------------------------------------------------

/** What a new player looks like before they have chosen anything. */
export const DEFAULT_APPEARANCES: Readonly<Record<AvatarGender, AvatarAppearance>> = Object.freeze({
  male: {
    gender: 'male',
    heightM: 1.75,
    skin: 'skin_medium',
    face: { shape: 'oval', eyes: 'almond', brows: 'straight', mouth: 'medium', details: [] },
    hair: { style: 'crop', colour: 'espresso' },
    facialHair: 'none',
    iris: 0,
    lips: null,
    top: { style: 'tee', colour: 'white' },
    outer: null,
    bottom: { style: 'jeans', colour: 'denim' },
    shoes: { style: 'sneaker', colour: 'white', sole: 'white' },
    headwear: null,
    eyewear: null,
    watch: false,
  },
  female: {
    gender: 'female',
    heightM: 1.65,
    skin: 'skin_light',
    face: { shape: 'oval', eyes: 'almond', brows: 'arched', mouth: 'medium', details: [] },
    hair: { style: 'long', colour: 'brown' },
    facialHair: 'none',
    iris: 1,
    lips: null,
    top: { style: 'blouse', colour: 'cream' },
    outer: null,
    bottom: { style: 'jeans', colour: 'denim' },
    shoes: { style: 'sneaker', colour: 'white', sole: 'white' },
    headwear: null,
    eyewear: null,
    watch: false,
  },
});

// ---------------------------------------------------------------------------
// Validation
// ---------------------------------------------------------------------------

const hasRamp = (name: string): boolean => RAMP_NAMES.includes(name);

/**
 * Everything wrong with an appearance, as readable problems. Empty means valid.
 *
 * Checks every choice against the catalogue and the palette, and every garment against
 * the body it is on. It is the one definition of "a valid appearance", shared by the
 * client (which refuses to load a corrupt saved look) and, later, the server.
 */
export function appearanceProblems(look: AvatarAppearance): string[] {
  const problems: string[] = [];
  const has = <T>(list: readonly NamedOption<T>[], id: T): boolean => list.some((option) => option.id === id);
  const offered = (table: readonly { id: string; genders?: readonly AvatarGender[] }[], id: string, what: string): void => {
    const entry = table.find((candidate) => candidate.id === id);
    if (entry === undefined) problems.push(`unknown ${what} "${id}"`);
    else if (!isOfferedTo(entry, look.gender)) problems.push(`${what} "${id}" is not offered for ${look.gender}`);
  };
  const cloth = (colour: string, what: string): void => {
    if (!hasRamp(`cloth_${colour}`)) problems.push(`${what} colour "${colour}" is not a cloth ramp`);
  };

  if (!has(AVATAR_OPTIONS.genders, look.gender)) problems.push(`unknown gender "${look.gender}"`);
  if (!AVATAR_HEIGHT_PRESETS_M.includes(look.heightM)) problems.push(`height ${look.heightM} m is not a preset`);
  if (!look.skin.startsWith('skin_') || !hasRamp(look.skin)) problems.push(`skin "${look.skin}" is not a skin ramp`);

  if (!has(AVATAR_OPTIONS.faceShapes, look.face.shape)) problems.push(`unknown face shape "${look.face.shape}"`);
  if (!has(AVATAR_OPTIONS.eyes, look.face.eyes)) problems.push(`unknown eye shape "${look.face.eyes}"`);
  if (!has(AVATAR_OPTIONS.brows, look.face.brows)) problems.push(`unknown brows "${look.face.brows}"`);
  if (!has(AVATAR_OPTIONS.mouths, look.face.mouth)) problems.push(`unknown mouth "${look.face.mouth}"`);
  for (const detail of look.face.details) {
    if (!has(AVATAR_OPTIONS.skinDetails, detail)) problems.push(`unknown skin detail "${detail}"`);
  }

  offered(HAIR_STYLES, look.hair.style, 'hair style');
  if (!hasRamp(`hair_${look.hair.colour}`)) problems.push(`hair colour "${look.hair.colour}" is not a hair ramp`);
  if (!has(AVATAR_OPTIONS.facialHair, look.facialHair)) problems.push(`unknown facial hair "${look.facialHair}"`);
  if (look.gender === 'female' && look.facialHair !== 'none') problems.push('facial hair is offered for male only');
  if (!Number.isInteger(look.iris) || look.iris < 0 || look.iris >= getRamp('iris').colours.length) problems.push(`iris ${look.iris} is out of range`);
  if (look.lips !== null && (!Number.isInteger(look.lips) || look.lips < 0 || look.lips >= getRamp('lip').colours.length)) {
    problems.push(`lips ${look.lips} is out of range`);
  }

  offered(TOP_STYLES, look.top.style, 'top');
  cloth(look.top.colour, 'top');
  if (look.outer !== null) {
    offered(OUTER_STYLES, look.outer.style, 'outer layer');
    cloth(look.outer.colour, 'outer layer');
  }
  offered(BOTTOM_STYLES, look.bottom.style, 'bottom');
  cloth(look.bottom.colour, 'bottom');
  offered(SHOE_STYLES, look.shoes.style, 'shoes');
  cloth(look.shoes.colour, 'shoes');
  cloth(look.shoes.sole, 'sole');
  if (look.headwear !== null) {
    offered(HEADWEAR_STYLES, look.headwear.style, 'headwear');
    cloth(look.headwear.colour, 'headwear');
  }
  if (look.eyewear !== null && !has(AVATAR_OPTIONS.eyewear, look.eyewear)) problems.push(`unknown eyewear "${look.eyewear}"`);
  return problems;
}

/**
 * Carry an appearance across a change of body.
 *
 * Switching gender keeps everything that still fits and swaps anything that does not —
 * a skirt for jeans, a beard for none — for the new body's default, so the switch never
 * produces an appearance `appearanceProblems` would refuse.
 */
export function withGender(look: AvatarAppearance, gender: AvatarGender): AvatarAppearance {
  const fallback = DEFAULT_APPEARANCES[gender];
  const keep = <T extends { style: string }>(garment: T, table: readonly { id: string; genders?: readonly AvatarGender[] }[], alt: T): T => {
    const entry = table.find((candidate) => candidate.id === garment.style);
    return entry !== undefined && isOfferedTo(entry, gender) ? garment : alt;
  };
  return {
    ...look,
    gender,
    heightM: AVATAR_HEIGHT_PRESETS_M.includes(look.heightM) ? look.heightM : fallback.heightM,
    facialHair: gender === 'female' ? 'none' : look.facialHair,
    top: keep(look.top, TOP_STYLES, fallback.top),
    bottom: keep(look.bottom, BOTTOM_STYLES, fallback.bottom),
    hair: keep(look.hair, HAIR_STYLES, fallback.hair),
    outer: look.outer === null ? null : keep(look.outer, OUTER_STYLES, look.outer),
  };
}
