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
 * The emissive companions: the same pieces with their windows lit.
 *
 * Drawn additively over their piece after dark, so a street frontage has lit windows
 * the way the distance layers behind it do. There is no `roof_glow_01`, because a
 * parapet has no windows — a piece only gets a companion if it has something to light.
 */
export const BUILDING_GLOW_PIECES = [
  'ground_glow_01',
  'door_glow_01',
  'floor_glow_01',
  'floor_glow_02',
] as const;

/**
 * Split a building asset id into its style and its piece.
 *
 * `building_<style>_<piece>`, where the style may contain underscores of its own
 * (`capitol_records`, `chinese_theatre`) and the piece is either two segments
 * (`ground_01`) or three when it is an emissive companion (`floor_glow_01`). Parsed
 * from the right, which is the only end where the shape is known: pop the variant
 * digits, pop `glow` if it is there, pop the piece word, and whatever is left is the
 * style.
 *
 * The earlier rule — "the piece is always exactly the last two segments" — could not
 * express a companion at all, and was the thing that had to give when the street's own
 * buildings gained one. Returns `null` for an id that is not a building piece, so a
 * caller can tell "not a building" from "a building I could not parse".
 */
export function splitBuildingAssetId(assetId: string): { style: string; piece: string } | null {
  const parts = assetId.split('_');
  if (parts[0] !== 'building') return null;

  const tail: string[] = [];
  const rest = parts.slice(1);
  const variant = rest.pop();
  if (variant === undefined || !/^\d+$/.test(variant)) return null;
  tail.unshift(variant);

  if (rest[rest.length - 1] === 'glow') tail.unshift(rest.pop() as string);

  const word = rest.pop();
  if (word === undefined) return null;
  tail.unshift(word);

  const style = rest.join('_');
  return style.length === 0 ? null : { style, piece: tail.join('_') };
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
  return [...BUILDING_PIECES, ...BUILDING_GLOW_PIECES].map((piece) => `building_${style}_${piece}`);
}
