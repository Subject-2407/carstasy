/**
 * What a person looks like (SRS §22.1).
 *
 * The canonical avatar appearance. Every field is a choice from a finite vocabulary — a
 * style, a palette ramp name, an index — so an appearance is small, serialisable and safe
 * to put on the wire, and `packages/avatar-rig` is the only thing that knows how any of it
 * is drawn. Colours are **palette ramp names** rather than colours (`skin_tan`,
 * `hair_auburn`, a garment's `cloth_<colour>` suffix), which keeps every pixel the rig
 * produces on the palette by construction and lets the server check a choice against a
 * list instead of against a colour space.
 *
 * There are deliberately no continuous controls. Faces in particular are presets: every
 * option is designed and checked at the size it is drawn, so no combination can come out
 * looking wrong — which a set of sliders could not promise.
 *
 * Which choices exist, what they are called and which body each is cut for lives in
 * `packages/game-data` (`AVATAR_OPTIONS`); this file is only the shape.
 */

export type AvatarGender = 'male' | 'female';
/*
 * Garment and hairstyle ids are strings, not unions: they are entries in the avatar
 * catalogue (`packages/game-data/src/avatar/catalogue.ts`), and adding a jacket is a data
 * edit there. `appearanceProblems` checks that an id is real.
 */
/** An id from `HAIR_STYLES`. */
export type HairStyle = string;
export type FacialHair = 'none' | 'stubble' | 'beard' | 'moustache';
/** An id from `TOP_STYLES`. */
export type TopStyle = string;
/** An id from `OUTER_STYLES`. */
export type OuterStyle = string;
/** An id from `BOTTOM_STYLES`. */
export type BottomStyle = string;
/** An id from `SHOE_STYLES`. */
export type ShoeStyle = string;
/** An id from `HEADWEAR_STYLES`. */
export type HeadwearStyle = string;
export type EyewearStyle = 'sunglasses' | 'glasses';
export type FaceShape = 'oval' | 'round' | 'square' | 'heart' | 'long' | 'diamond';
export type EyeShape = 'almond' | 'round' | 'hooded' | 'narrow' | 'upturned';
export type BrowStyle = 'straight' | 'arched' | 'thick' | 'thin';
export type MouthStyle = 'thin' | 'medium' | 'full' | 'wide';
export type SkinDetail = 'freckles' | 'mole' | 'age_lines' | 'blush';

export interface FaceLook {
  shape: FaceShape;
  eyes: EyeShape;
  brows: BrowStyle;
  mouth: MouthStyle;
  details: readonly SkinDetail[];
}

/** A garment is a style and the cloth it is cut from: the suffix of a `cloth_<colour>` ramp. */
export interface Garment<Style extends string> {
  style: Style;
  colour: string;
}

export interface AvatarAppearance {
  gender: AvatarGender;
  /** Stature, metres. One of `AVATAR_HEIGHT_PRESETS_M`. */
  heightM: number;
  /** Skin ramp, e.g. `skin_medium`. */
  skin: string;
  face: FaceLook;
  /** Hair style, and the suffix of its `hair_<colour>` ramp. Brows and facial hair share it. */
  hair: Garment<HairStyle>;
  facialHair: FacialHair;
  /** Index into the `iris` ramp. */
  iris: number;
  /** Index into the `lip` ramp, or `null` for the skin's own tone. */
  lips: number | null;
  top: Garment<TopStyle>;
  outer: Garment<OuterStyle> | null;
  bottom: Garment<BottomStyle>;
  /** A shoe carries a second cloth for its sole. */
  shoes: Garment<ShoeStyle> & { sole: string };
  headwear: Garment<HeadwearStyle> | null;
  eyewear: EyewearStyle | null;
  watch: boolean;
}
