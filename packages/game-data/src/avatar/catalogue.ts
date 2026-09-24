/**
 * The avatar catalogue: every garment, hairstyle and appearance choice, as data.
 *
 * The same idea as the vehicle part catalogue. A garment is an entry here — its slot, the
 * bodies it is cut for, and the handful of numbers and flags that describe its shape — and
 * `packages/avatar-rig` draws whatever the entry says on the next frame it renders. Adding
 * a jacket is an entry in `OUTER_STYLES`, not a new branch in the rig.
 *
 * Shapes are stated the rig's way: **heights as fractions of stature** from the ground, and
 * ease (how far cloth stands off the body) as fractions of stature too — so an entry fits a
 * 1.60 m woman and a 1.90 m man without either being special-cased. The flags name details
 * the rig knows how to draw (a zip, a hood, a kangaroo pocket, laces); a garment combines
 * them, which is how a bomber and a leather jacket differ without either being code.
 *
 * Everything here is unlocked for now. Ownership and prices are server-side, and arrive
 * with persistence (ROADMAP P8); the catalogue only says what exists.
 */

import type { AvatarGender } from '@carstasy/shared-types';

/** A choice that is only offered to some bodies. Omitted means everyone. */
interface Offered {
  id: string;
  name: string;
  genders?: readonly AvatarGender[];
}

// ---------------------------------------------------------------------------
// Garments
// ---------------------------------------------------------------------------

export interface TopDefinition extends Offered {
  /** Hem height. */
  hem: number;
  /** Sleeve length: 0 none, 0.5 to the elbow, 1 to the wrist. */
  sleeve: number;
  /** How far the cloth stands off the body, for each body. */
  ease: { male: number; female: number };
  /** Whether it falls straight from the chest (a tee) or follows the waist (a fitted blouse). */
  drape: boolean;
  /** Where it starts: at the neck, or below the collarbone on straps. */
  neckline: 'crew' | 'strap';
  /** A standing collar and a button placket down the front. */
  collar: boolean;
}

export const TOP_STYLES: readonly TopDefinition[] = Object.freeze([
  { id: 'tee', name: 'T-shirt', hem: 0.49, sleeve: 0.4, ease: { male: 0.008, female: 0.005 }, drape: true, neckline: 'crew', collar: false },
  { id: 'shirt', name: 'Button-up shirt', hem: 0.48, sleeve: 1, ease: { male: 0.008, female: 0.005 }, drape: true, neckline: 'crew', collar: true },
  { id: 'tank', name: 'Tank top', hem: 0.5, sleeve: 0, ease: { male: 0.008, female: 0.005 }, drape: true, neckline: 'strap', collar: false },
  { id: 'blouse', name: 'Fitted blouse', genders: ['female'], hem: 0.505, sleeve: 0.3, ease: { male: 0.005, female: 0.005 }, drape: false, neckline: 'crew', collar: false },
  { id: 'longsleeve', name: 'Long-sleeve tee', hem: 0.49, sleeve: 1, ease: { male: 0.008, female: 0.005 }, drape: true, neckline: 'crew', collar: false },
] satisfies TopDefinition[]);

export interface OuterDefinition extends Offered {
  hem: number;
  ease: number;
  /** Rows of ribbing at the hem, 1 for a plain hem. */
  hemBand: number;
  hood: boolean;
  /** A collar standing up the neck. */
  collar: boolean;
  /** A zip down the centre front. */
  zip: boolean;
  /** A kangaroo pocket across the belly. */
  pocket: boolean;
  /** Scattered highlights, as leather catches the light. */
  grain: boolean;
}

export const OUTER_STYLES: readonly OuterDefinition[] = Object.freeze([
  { id: 'hoodie', name: 'Hoodie', hem: 0.47, ease: 0.02, hemBand: 2, hood: true, collar: true, zip: false, pocket: true, grain: false },
  { id: 'leather', name: 'Leather jacket', hem: 0.53, ease: 0.013, hemBand: 1, hood: false, collar: true, zip: true, pocket: false, grain: true },
  { id: 'bomber', name: 'Bomber jacket', hem: 0.535, ease: 0.018, hemBand: 2, hood: false, collar: true, zip: true, pocket: false, grain: false },
  { id: 'zip_hoodie', name: 'Zip hoodie', hem: 0.47, ease: 0.019, hemBand: 2, hood: true, collar: true, zip: true, pocket: false, grain: false },
] satisfies OuterDefinition[]);

export interface BottomDefinition extends Offered {
  kind: 'trousers' | 'skirt';
  /** Hem height: the ankle for full-length trousers, above the knee for shorts. */
  hem: number;
  ease: number;
  /** A straight leg that does not follow the calf in to the ankle. */
  straight: boolean;
  /** Jeans details: the outseam and a back pocket. */
  denim: boolean;
  /** How far a skirt flares out below the hip, per unit of height below it. */
  flare: number;
  pleats: boolean;
}

export const BOTTOM_STYLES: readonly BottomDefinition[] = Object.freeze([
  { id: 'jeans', name: 'Jeans', kind: 'trousers', hem: 0.064, ease: 0.007, straight: true, denim: true, flare: 0, pleats: false },
  { id: 'chinos', name: 'Chinos', kind: 'trousers', hem: 0.072, ease: 0.008, straight: true, denim: false, flare: 0, pleats: false },
  { id: 'shorts', name: 'Shorts', kind: 'trousers', hem: 0.36, ease: 0.012, straight: false, denim: false, flare: 0, pleats: false },
  { id: 'skirt', name: 'Pleated skirt', genders: ['female'], kind: 'skirt', hem: 0.39, ease: 0.006, straight: false, denim: false, flare: 0.25, pleats: true },
  { id: 'pencil_skirt', name: 'Pencil skirt', genders: ['female'], kind: 'skirt', hem: 0.33, ease: 0.004, straight: false, denim: false, flare: 0.04, pleats: false },
] satisfies BottomDefinition[]);

/**
 * The last a shoe is built on. `t` runs from the back of the heel (0) to the tip of the
 * toe (1); heights are fractions of stature from the ground.
 *
 * Heights are drawn a little past life, as pixel art does: at 64 px/m a real shoe is four
 * or five pixels tall, which is not enough rows for three silhouettes to differ in.
 */
export interface ShoeLast {
  /**
   * Last radius along the foot, heel to toe. The toe keeps most of its radius to the end:
   * a chain that tapers to a point there draws a winkle-picker, not a shoe.
   */
  radii: readonly number[];
  /** Height and width of the last against its length. */
  squash: number;
  width: number;
  heelBack: number;
  toeReach: number;
  /** Zero for every style: even a slight lift reads as a shoe tipping backwards. */
  toeSpring: number;
  /** Top edge of the upper along the foot, `[t, height]`. Above it the shoe is open. */
  collar: readonly (readonly [number, number])[];
  /** Sole thickness along the foot, `[t, height]` — thick under the heel for a heel block. */
  sole: readonly (readonly [number, number])[];
  /** How far the sole stands out past the upper. */
  soleGrow: number;
  /** Height of a boot's shaft, or 0. */
  shaft: number;
}

/** The details a shoe can carry. Each is drawn by the rig; a shoe picks the ones it has. */
export type ShoeDetail =
  | 'laces'
  | 'toe_cap'
  | 'side_stripe'
  | 'padded_collar'
  | 'collar_band'
  | 'lace_hooks'
  | 'toe_seam'
  | 'penny_strap'
  | 'apron_seam'
  | 'binding'
  | 'welt'
  | 'lug_tread';

export interface ShoeDefinition extends Offered {
  last: ShoeLast;
  details: readonly ShoeDetail[];
}

export const SHOE_STYLES: readonly ShoeDefinition[] = Object.freeze([
  {
    id: 'sneaker',
    name: 'Sneakers',
    last: {
      radii: [0.024, 0.026, 0.026, 0.025, 0.024],
      squash: 0.86,
      width: 0.8,
      heelBack: 0.01,
      toeReach: 0.1,
      toeSpring: 0,
      collar: [[0, 0.07], [0.2, 0.065], [0.32, 0.073], [0.45, 0.06], [0.62, 1]],
      sole: [[0, 0.026], [0.55, 0.021], [0.85, 0.016], [1, 0.011]],
      soleGrow: 0.0015,
      shaft: 0,
    },
    details: ['laces', 'toe_cap', 'side_stripe', 'padded_collar'],
  },
  {
    id: 'boot',
    name: 'Work boots',
    last: {
      radii: [0.027, 0.029, 0.028, 0.028, 0.026],
      squash: 0.88,
      width: 0.88,
      heelBack: 0.011,
      toeReach: 0.101,
      toeSpring: 0,
      collar: [[0, 0.155], [0.3, 0.155], [0.42, 0.075], [0.55, 1]],
      sole: [[0, 0.032], [0.27, 0.03], [0.31, 0.016], [0.85, 0.015], [1, 0.01]],
      soleGrow: 0.003,
      shaft: 0.15,
    },
    details: ['collar_band', 'lace_hooks', 'toe_seam', 'welt', 'lug_tread'],
  },
  {
    id: 'loafer',
    name: 'Loafers',
    last: {
      radii: [0.02, 0.021, 0.021, 0.02, 0.018],
      squash: 0.66,
      width: 0.7,
      heelBack: 0.008,
      toeReach: 0.107,
      toeSpring: 0,
      collar: [[0, 0.046], [0.25, 0.038], [0.42, 0.03], [0.52, 0.04], [0.6, 1]],
      sole: [[0, 0.018], [0.24, 0.018], [0.29, 0.006], [1, 0.005]],
      soleGrow: 0.001,
      shaft: 0,
    },
    details: ['penny_strap', 'apron_seam', 'binding', 'welt'],
  },
  {
    id: 'high_top',
    name: 'High-top sneakers',
    last: {
      radii: [0.025, 0.027, 0.026, 0.025, 0.024],
      squash: 0.86,
      width: 0.82,
      heelBack: 0.01,
      toeReach: 0.1,
      toeSpring: 0,
      collar: [[0, 0.1], [0.3, 0.1], [0.42, 0.07], [0.6, 1]],
      sole: [[0, 0.026], [0.55, 0.021], [0.85, 0.016], [1, 0.011]],
      soleGrow: 0.0015,
      shaft: 0.1,
    },
    details: ['laces', 'toe_cap', 'padded_collar'],
  },
] satisfies ShoeDefinition[]);

export interface HeadwearDefinition extends Offered {
  /** How far it stands off the skull. */
  inflate: number;
  /** Where its lower edge sits on the head. */
  brim: number;
  /** A peak out over the face. */
  bill: boolean;
  /** Knit ribbing near the lower edge. */
  rib: boolean;
}

export const HEADWEAR_STYLES: readonly HeadwearDefinition[] = Object.freeze([
  { id: 'cap', name: 'Baseball cap', inflate: 0.013, brim: 0.958, bill: true, rib: false },
  { id: 'beanie', name: 'Beanie', inflate: 0.019, brim: 0.948, bill: false, rib: true },
] satisfies HeadwearDefinition[]);

/**
 * How a hairstyle is built. Hair is structurally different from cloth — a lattice of curls
 * is not a hem at another height — so a style names one of the rig's recipes and tunes it.
 */
export type HairRecipe = 'cap' | 'fade' | 'buzz' | 'long' | 'bob' | 'ponytail' | 'bun' | 'curls';

export interface HairDefinition extends Offered {
  recipe: HairRecipe;
  /** How far the hair stands off the scalp. */
  thickness: number;
}

export const HAIR_STYLES: readonly HairDefinition[] = Object.freeze([
  { id: 'buzz', name: 'Buzz cut', recipe: 'buzz', thickness: 0.004 },
  { id: 'crop', name: 'Short crop', recipe: 'cap', thickness: 0.013 },
  { id: 'fade', name: 'Fade', recipe: 'fade', thickness: 0.017 },
  { id: 'long', name: 'Long', recipe: 'long', thickness: 0.012 },
  { id: 'bob', name: 'Bob', recipe: 'bob', thickness: 0.017 },
  { id: 'ponytail', name: 'Ponytail', recipe: 'ponytail', thickness: 0.01 },
  { id: 'bun', name: 'Bun', recipe: 'bun', thickness: 0.01 },
  { id: 'curls', name: 'Curls', recipe: 'curls', thickness: 0.022 },
] satisfies HairDefinition[]);

// ---------------------------------------------------------------------------
// Lookups
// ---------------------------------------------------------------------------

function lookup<T extends Offered>(table: readonly T[], kind: string): (id: string) => T {
  const byId = new Map(table.map((entry) => [entry.id, entry]));
  return (id) => {
    const entry = byId.get(id);
    if (entry === undefined) throw new Error(`Unknown ${kind} "${id}". Known: ${[...byId.keys()].join(', ')}`);
    return entry;
  };
}

export const getTopStyle = lookup(TOP_STYLES, 'top style');
export const getOuterStyle = lookup(OUTER_STYLES, 'outer style');
export const getBottomStyle = lookup(BOTTOM_STYLES, 'bottom style');
export const getShoeStyle = lookup(SHOE_STYLES, 'shoe style');
export const getHeadwearStyle = lookup(HEADWEAR_STYLES, 'headwear style');
export const getHairStyle = lookup(HAIR_STYLES, 'hair style');

/** Whether a catalogue entry is offered to a body. */
export function isOfferedTo(entry: { genders?: readonly AvatarGender[] | undefined }, gender: AvatarGender): boolean {
  return entry.genders === undefined || entry.genders.includes(gender);
}
