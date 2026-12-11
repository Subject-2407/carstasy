/**
 * The building asset-id contract.
 *
 * A building is *composed* rather than drawn: every style in the kit ships the same
 * five pieces, and a building of any size is assembled from them
 * (`tools/asset-forge/src/buildings/building-kit.ts`). Three parties independently need
 * to know that — the forge that writes the pieces, the client that composes them, and
 * the region bake that lists them in an area's manifest — and each had grown its own
 * copy of the piece list and of the "recover the style from an asset id" rule.
 *
 * That is one concept with three representations, which the architecture contract exists to prevent,
 * and the copies had already drifted once: the client's and the loader's style parsers
 * disagreed about multi-word styles, and `building_capitol_records_ground_01` resolved
 * to `capitol/records_ground_01.png` on one path and correctly on the other. So it lives
 * here, in the package both `apps/*` and `packages/*` already depend on.
 */

import { PIXELS_PER_METER } from './constants.js';

/**
 * The five pieces every building style ships: a ground floor, a ground floor with the
 * way in, two upper-storey variants, and a roof cap.
 *
 * Order is not significant; the list is.
 */
export const BUILDING_PIECES = ['ground_01', 'door_01', 'floor_01', 'floor_02', 'roof_01'] as const;

/**
 * How large a building piece is, in metres and in native pixels.
 *
 * Canonical for exactly the reason the rest of this file is: the forge draws the pieces
 * at this size, the client composes a frontage out of bands at this size, and the forge's
 * own preview frame lays out a third copy. All three had it written down separately, as
 * `32`, `48` and `16` — the pixel sizes of a 32 px/m world — and when the scale doubled
 * only the forge's moved, because only the forge's were derived from `PIXELS_PER_METER`.
 *
 * The result was not a rounding error, it was a broken frontage. The forge was drawing a
 * 128 x 192 storey and the client was drawing it into a 48 px band, and a `TileSprite`
 * asked for a band shorter than its texture does not scale the texture — it *crops* it.
 * So every storey on every building in the game was the top quarter of a storey, repeated
 * four times up the wall: a strip of brick and the top sliver of a window, over and over,
 * which is exactly what the frontages looked like and why they read as wallpaper.
 *
 * A module is 2 m so a facade lines up with the road tile beside it; a storey is 3 m,
 * which is an ordinary commercial floor-to-floor; and the cap is a metre, enough for a
 * cornice or a parapet to be a piece of architecture rather than a line.
 */
export const BUILDING_MODULE_M = 2;
export const BUILDING_FLOOR_M = 3;
export const BUILDING_ROOF_M = 1;

/** The same three, in native pixels: 128, 192 and 64. */
export const BUILDING_MODULE_PX = BUILDING_MODULE_M * PIXELS_PER_METER;
export const BUILDING_FLOOR_PX = BUILDING_FLOOR_M * PIXELS_PER_METER;
export const BUILDING_ROOF_PX = BUILDING_ROOF_M * PIXELS_PER_METER;

export type BuildingPiece = (typeof BUILDING_PIECES)[number];

/**
 * The words a piece name starts with. What separates a style from a piece.
 *
 * No building style contains any of them, which is what makes the split below
 * unambiguous however many segments either half runs to.
 */
export const BUILDING_PIECE_WORDS = ['ground', 'door', 'floor', 'roof'] as const;

/** The pieces that have windows, and so can have their lights on. */
export const BUILDING_LIGHTABLE_PIECES = ['ground_01', 'door_01', 'floor_01', 'floor_02'] as const;

/**
 * How many different lit patterns each lightable piece ships.
 *
 * Picked per building, per storey and per span of a storey, so two frontages side by
 * side light different windows. This is variation *between* runs of window; the
 * variation *within* one is `BUILDING_GLOW_MODULES`.
 */
export const BUILDING_GLOW_ROLLS = 3;

/**
 * How many modules wide a lit companion is, where the piece it lights is one.
 *
 * The fix for the graph-paper look, and it took two goes to find the right lever. A
 * storey is drawn as a *tile sprite* repeating one 32 px module across the whole
 * frontage: if the companion is one module too, the same two or three panes glow every
 * two metres for the length of the block, and no number of *rolls* helps, because a
 * roll is chosen per span — it changes which pattern repeats, never that one repeats.
 *
 * So a companion is a strip of eight module copies, each rolled separately. The repeat
 * period becomes sixteen metres instead of two: most of a frontage is covered before the
 * pattern comes round again, and what does repeat is a whole run of eight varied bays
 * rather than a single bay.
 *
 * Eight and not more because the strip is one texture either way and the cost is its
 * width — at sixteen metres a repeat already outruns the forty metres of street on
 * screen often enough that the eye stops finding the period.
 */
export const BUILDING_GLOW_MODULES = 8;

/**
 * The emissive companion of a piece: `<piece>_glow_<roll>`.
 *
 * A plain suffix, unlike the props' rule (`env_..._streetlight_01` becomes
 * `env_..._streetlight_glow_01`, infixed before the variant). Two rules is one more
 * than ideal, and this is the honest reason: a piece already carries a variant index of
 * its own, and a companion needs a second one for which lit pattern it is. Infixing
 * would have to interleave the two indices into one number and the mapping stops being
 * readable.
 */
export function buildingGlowAssetId(baseAssetId: string, roll: number): string {
  return `${baseAssetId}_glow_${String(roll).padStart(2, '0')}`;
}

/** Every glow piece name for the kit, e.g. `floor_01_glow_02`. */
export function buildingGlowPieces(): readonly string[] {
  const pieces: string[] = [];
  for (const piece of BUILDING_LIGHTABLE_PIECES) {
    for (let roll = 1; roll <= BUILDING_GLOW_ROLLS; roll++) {
      pieces.push(buildingGlowAssetId(piece, roll));
    }
  }
  return pieces;
}

/**
 * Split a building asset id into its style and its piece.
 *
 * `building_<style>_<piece>`, where the style may contain underscores of its own
 * (`capitol_records`, `chinese_theatre`) and the piece may be anything from two
 * segments (`ground_01`) to four (`floor_01_glow_02`). The split is the *first segment
 * that is a piece word*: everything before it is the style, everything from it on is
 * the piece.
 *
 * This is the third version of this rule and the first one that does not need changing
 * every time a piece gains a suffix. "The piece is the last two segments" broke on the
 * first companion; counting from the right and special-casing `glow` broke on the
 * second lit roll. Naming the boundary directly is what stops the pattern repeating.
 *
 * Returns `null` for an id that is not a building piece, so a caller can tell "not a
 * building" from "a building I could not parse".
 */
export function splitBuildingAssetId(assetId: string): { style: string; piece: string } | null {
  const parts = assetId.split('_');
  if (parts[0] !== 'building') return null;

  const rest = parts.slice(1);
  const boundary = rest.findIndex((part) => (BUILDING_PIECE_WORDS as readonly string[]).includes(part));
  // A style before the piece, and a piece with at least a variant index after its word.
  if (boundary < 1 || boundary > rest.length - 2) return null;

  return { style: rest.slice(0, boundary).join('_'), piece: rest.slice(boundary).join('_') };
}

/**
 * Whether a building is drawn as one whole sprite rather than composed from the kit.
 *
 * Any building whose asset id is not a kit piece: a skatepark, an outdoor gym or a sign
 * strung across a street has no storeys to stack, so it is drawn once, at the size the
 * artwork is. Its footprint (`widthM`) should match the sprite's width, because that is
 * the span the renderer and the generator treat as taken.
 */
export function isSpriteBuildingAsset(assetId: string): boolean {
  return splitBuildingAssetId(assetId) === null;
}

/** A building's style token, or `null` when the id is not a building piece. */
export function buildingStyleFromAssetId(assetId: string): string | null {
  return splitBuildingAssetId(assetId)?.style ?? null;
}

/** A building's piece token, or `null` when the id is not a building piece. */
export function buildingPieceFromAssetId(assetId: string): string | null {
  return splitBuildingAssetId(assetId)?.piece ?? null;
}

/** Every piece id for a style, base pieces first and then their emissive companions. */
export function buildingPieceIds(style: string): readonly string[] {
  return [...BUILDING_PIECES, ...buildingGlowPieces()].map((piece) => `building_${style}_${piece}`);
}
