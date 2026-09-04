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

/**
 * The five pieces every building style ships: a ground floor, a ground floor with the
 * way in, two upper-storey variants, and a roof cap.
 *
 * Order is not significant; the list is.
 */
export const BUILDING_PIECES = ['ground_01', 'door_01', 'floor_01', 'floor_02', 'roof_01'] as const;

export type BuildingPiece = (typeof BUILDING_PIECES)[number];

/**
 * Recover a building's style token from one of its own asset ids
 * (`building_<style>_<piece>`, e.g. `building_capitol_records_ground_01`).
 *
 * The piece suffix is always exactly two underscore-joined segments, so slicing those
 * off the *end* — rather than reading a fixed second segment — is what lets a style
 * contain underscores of its own without being cut short at the first one. Returns
 * `null` for an id that is not a building piece at all, so a caller can tell "not a
 * building" from "a building whose style I could not read".
 */
export function buildingStyleFromAssetId(assetId: string): string | null {
  const parts = assetId.split('_');
  if (parts.length < 4 || parts[0] !== 'building') return null;
  const style = parts.slice(1, -2).join('_');
  return style.length === 0 ? null : style;
}

/** Every piece id for a style, in `BUILDING_PIECES` order. */
export function buildingPieceIds(style: string): readonly string[] {
  return BUILDING_PIECES.map((piece) => `building_${style}_${piece}`);
}
