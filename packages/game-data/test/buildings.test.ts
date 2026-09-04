import { describe, expect, it } from 'vitest';
import {
  BUILDING_GLOW_ROLLS,
  BUILDING_LIGHTABLE_PIECES,
  BUILDING_PIECES,
  buildingGlowAssetId,
  buildingGlowPieces,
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

  it('recognises an emissive companion, however many segments its piece runs to', () => {
    /*
     * Two earlier versions of this rule died here. "The piece is the last two segments"
     * could not express a companion at all; counting from the right and special-casing
     * `glow` could not express a *second lit roll* of one. Splitting at the first piece
     * word handles both without knowing what a companion is.
     */
    expect(splitBuildingAssetId('building_stucco_floor_01_glow_01')).toEqual({
      style: 'stucco',
      piece: 'floor_01_glow_01',
    });
    expect(splitBuildingAssetId('building_capitol_records_floor_02_glow_03')).toEqual({
      style: 'capitol_records',
      piece: 'floor_02_glow_03',
    });
  });

  it('returns null for anything that is not a building piece', () => {
    for (const id of [
      'env_hollywood_palm_01',
      'road_asphalt_lane_01',
      'building',
      'building_stucco',
      // A piece word with no variant index after it.
      'building_stucco_ground',
      // A style with nothing left before the piece word.
      'building_ground_01',
    ]) {
      expect(splitBuildingAssetId(id), id).toBeNull();
    }
  });

  it('exposes the two halves separately for callers that want one', () => {
    expect(buildingStyleFromAssetId('building_moderne_floor_01_glow_02')).toBe('moderne');
    expect(buildingPieceFromAssetId('building_moderne_floor_01_glow_02')).toBe('floor_01_glow_02');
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
  it('lists the five base pieces and every lit roll of the lightable ones', () => {
    const ids = buildingPieceIds('brick');
    expect(ids.length).toBe(
      BUILDING_PIECES.length + BUILDING_LIGHTABLE_PIECES.length * BUILDING_GLOW_ROLLS,
    );
    for (const piece of BUILDING_PIECES) expect(ids).toContain(`building_brick_${piece}`);
    for (const piece of buildingGlowPieces()) expect(ids).toContain(`building_brick_${piece}`);
  });

  it('gives the roof cap no companion, because a parapet has no windows', () => {
    expect(BUILDING_LIGHTABLE_PIECES.some((piece) => piece.startsWith('roof'))).toBe(false);
    expect(buildingGlowPieces().some((piece) => piece.startsWith('roof'))).toBe(false);
  });

  it('ships more than one lit pattern per piece, because a storey is tiled', () => {
    /*
     * One companion per piece lights the identical windows in every module of every
     * storey of every building, because the storey is a tile sprite repeating one
     * module. The rolls are what break that grid up, so "more than one" is the property
     * that matters rather than the exact count.
     */
    expect(BUILDING_GLOW_ROLLS).toBeGreaterThan(1);
    for (const piece of BUILDING_LIGHTABLE_PIECES) {
      const rolls = buildingGlowPieces().filter((glow) => glow.startsWith(`${piece}_glow_`));
      expect(rolls.length, piece).toBe(BUILDING_GLOW_ROLLS);
    }
  });

  it('names every roll the way the renderer composes it', () => {
    // The renderer builds the key with `buildingGlowAssetId` at draw time. If these
    // drift apart the lights simply never come on, silently.
    for (const piece of BUILDING_LIGHTABLE_PIECES) {
      for (let roll = 1; roll <= BUILDING_GLOW_ROLLS; roll++) {
        expect(buildingGlowPieces()).toContain(buildingGlowAssetId(piece, roll));
      }
    }
  });
});
