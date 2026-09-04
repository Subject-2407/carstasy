import { describe, expect, it } from 'vitest';
import {
  BUILDING_GLOW_PIECES,
  BUILDING_PIECES,
  buildingPieceFromAssetId,
  buildingPieceIds,
  buildingStyleFromAssetId,
  splitBuildingAssetId,
} from '../src/buildings.js';

describe('splitBuildingAssetId', () => {
  it('splits an ordinary piece into its style and its piece', () => {
    expect(splitBuildingAssetId('building_stucco_ground_01')).toEqual({
      style: 'stucco',
      piece: 'ground_01',
    });
  });

  it('keeps a multi-word style whole', () => {
    /*
     * The bug this parser exists to prevent, and one that has already happened once:
     * two copies of the rule disagreed, and `building_capitol_records_ground_01`
     * resolved to `capitol/records_ground_01.png` on one path and correctly on the
     * other. Parsing from the right is what makes the style's length irrelevant.
     */
    expect(splitBuildingAssetId('building_capitol_records_ground_01')).toEqual({
      style: 'capitol_records',
      piece: 'ground_01',
    });
    expect(splitBuildingAssetId('building_chinese_theatre_door_01')).toEqual({
      style: 'chinese_theatre',
      piece: 'door_01',
    });
  });

  it('recognises an emissive companion’s three-segment piece', () => {
    /*
     * The rule the lit-window work broke: "the piece is always exactly the last two
     * segments" cannot express `floor_glow_01` at all, and would have read this style
     * as `stucco_floor`.
     */
    expect(splitBuildingAssetId('building_stucco_floor_glow_01')).toEqual({
      style: 'stucco',
      piece: 'floor_glow_01',
    });
    expect(splitBuildingAssetId('building_capitol_records_floor_glow_02')).toEqual({
      style: 'capitol_records',
      piece: 'floor_glow_02',
    });
  });

  it('returns null for anything that is not a building piece', () => {
    for (const id of [
      'env_hollywood_palm_01',
      'road_asphalt_lane_01',
      'building',
      'building_stucco',
      // No variant digits to pop.
      'building_stucco_ground',
      // A style with nothing left after the piece word.
      'building_ground_01',
    ]) {
      expect(splitBuildingAssetId(id), id).toBeNull();
    }
  });

  it('exposes the two halves separately for callers that want one', () => {
    expect(buildingStyleFromAssetId('building_moderne_floor_glow_01')).toBe('moderne');
    expect(buildingPieceFromAssetId('building_moderne_floor_glow_01')).toBe('floor_glow_01');
    expect(buildingStyleFromAssetId('env_hollywood_palm_01')).toBeNull();
    expect(buildingPieceFromAssetId('env_hollywood_palm_01')).toBeNull();
  });

  it('round-trips every piece id it can generate', () => {
    // The parser and the generator are two halves of one convention; this is the only
    // assertion that holds them together.
    for (const style of ['stucco', 'capitol_records', 'chinese_theatre']) {
      for (const id of buildingPieceIds(style)) {
        const split = splitBuildingAssetId(id);
        expect(split, id).not.toBeNull();
        expect(split?.style, id).toBe(style);
        expect(`building_${split?.style ?? ''}_${split?.piece ?? ''}`).toBe(id);
      }
    }
  });
});

describe('buildingPieceIds', () => {
  it('lists the five base pieces and their four companions', () => {
    const ids = buildingPieceIds('brick');
    expect(ids.length).toBe(BUILDING_PIECES.length + BUILDING_GLOW_PIECES.length);
    for (const piece of BUILDING_PIECES) expect(ids).toContain(`building_brick_${piece}`);
    for (const piece of BUILDING_GLOW_PIECES) expect(ids).toContain(`building_brick_${piece}`);
  });

  it('gives the roof cap no companion, because a parapet has no windows', () => {
    expect(BUILDING_GLOW_PIECES.some((piece) => piece.startsWith('roof'))).toBe(false);
  });

  it('names every companion so the shared glow-key rule finds it', () => {
    /*
     * `glowAssetId` rewrites a trailing `_<digits>` into `_glow_<digits>`, and the
     * renderer derives a piece's companion that way at draw time. If these names ever
     * stop matching that rule the lights simply do not come on, silently.
     */
    for (const piece of BUILDING_PIECES) {
      if (piece.startsWith('roof')) continue;
      const expected = piece.replace(/_(\d+)$/, '_glow_$1');
      expect(BUILDING_GLOW_PIECES, piece).toContain(expected);
    }
  });
});
