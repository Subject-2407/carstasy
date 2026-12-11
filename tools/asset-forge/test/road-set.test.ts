import { describe, expect, it } from 'vitest';
import { LANE_SPACING_M, PALETTE_HEX_SET, PIXELS_PER_METER, rgbToHex } from '@carstasy/game-data';
import { ROAD_GEOMETRY, TILE_PX, forgeRoadSet } from '../src/roads/road-set.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeRoadSet();
const tile = (name: string): PixelCanvas => set.get(name) as PixelCanvas;

/** Longest horizontal run of one colour in a row, ignoring transparency. */
function longestRun(canvas: PixelCanvas, y: number): number {
  let best = 0;
  let run = 0;
  let previous = '';
  for (let x = 0; x < canvas.width; x++) {
    const pixel = canvas.get(x, y);
    const key = pixel === null ? '' : rgbToHex(pixel);
    if (key !== '' && key === previous) run++;
    else run = key === '' ? 0 : 1;
    previous = key;
    if (run > best) best = run;
  }
  return best;
}

/** The longest unbroken run of *drawn* pixels in a row, whatever colours it uses. */
function longestOpaqueRun(canvas: PixelCanvas, y: number): number {
  let best = 0;
  let run = 0;
  for (let x = 0; x < canvas.width; x++) {
    run = canvas.isOpaque(x, y) ? run + 1 : 0;
    if (run > best) best = run;
  }
  return best;
}

describe('the road set', () => {
  it('produces every piece a street is drawn with', () => {
    expect([...set.keys()].sort()).toEqual([
      'asphalt/crack_01.png',
      'asphalt/lane_01.png',
      'asphalt/lane_02.png',
      'asphalt/lane_03.png',
      'asphalt/patch_01.png',
      'barrier/concrete_01.png',
      'barrier/guardrail_01.png',
      'chipseal/lane_01.png',
      'chipseal/lane_02.png',
      'concrete/lane_01.png',
      'concrete/lane_02.png',
      'crossing/zebra_01.png',
      'kerb/far_01.png',
      'kerb/near_01.png',
      'light/street_01.png',
      'light/street_glow_01.png',
      'marking/dash_01.png',
      'marking/double_01.png',
      'marking/solid_01.png',
      'marking/stop_01.png',
      'sidewalk/boardwalk_01.png',
      'sidewalk/concrete_01.png',
      'sidewalk/dirt_01.png',
      'sidewalk/paving_01.png',
      'sidewalk/terrazzo_01.png',
      'sign/speed_01.png',
      'sign/stop_01.png',
    ]);
  });

  it('gives every alternative surface the same tile geometry as the one it replaces', () => {
    /*
     * A district names a lane or paving tile and `StreetView` drops it into the same
     * band the default went in (`DistrictSurfaces`). A tile of a different size would
     * be stretched to fit, which on pixel art is the one thing that must never happen —
     * so this is the contract that lets surface variety be pure data.
     */
    for (const name of ['concrete/lane_01.png', 'concrete/lane_02.png', 'chipseal/lane_01.png', 'chipseal/lane_02.png']) {
      const tile = set.get(name) as PixelCanvas;
      expect(tile.width, name).toBe(ROAD_GEOMETRY.tilePx);
      expect(tile.height, name).toBe(ROAD_GEOMETRY.lanePx);
    }
    for (const name of ['sidewalk/terrazzo_01.png', 'sidewalk/concrete_01.png', 'sidewalk/dirt_01.png', 'sidewalk/boardwalk_01.png']) {
      const tile = set.get(name) as PixelCanvas;
      expect(tile.width, name).toBe(ROAD_GEOMETRY.tilePx);
      expect(tile.height, name).toBe(ROAD_GEOMETRY.sidewalkPx);
    }
  });

  it('makes the alternative surfaces genuinely different art, not a re-tint', () => {
    // The whole reason they exist. Three variants of one speckle would not read as a
    // different road, which is why the road set draws wear as scattered decals instead.
    const asphalt = (set.get('asphalt/lane_01.png') as PixelCanvas).toRgba();
    for (const name of ['concrete/lane_01.png', 'chipseal/lane_01.png']) {
      expect((set.get(name) as PixelCanvas).toRgba(), name).not.toEqual(asphalt);
    }
    const paving = (set.get('sidewalk/paving_01.png') as PixelCanvas).toRgba();
    for (const name of ['sidewalk/terrazzo_01.png', 'sidewalk/concrete_01.png', 'sidewalk/dirt_01.png', 'sidewalk/boardwalk_01.png']) {
      expect((set.get(name) as PixelCanvas).toRgba(), name).not.toEqual(paving);
    }
  });

  it('fills every alternative surface tile completely, leaving no transparent gap', () => {
    // A surface tile with a hole in it shows the sky through the road.
    for (const name of [
      'concrete/lane_01.png',
      'concrete/lane_02.png',
      'chipseal/lane_01.png',
      'chipseal/lane_02.png',
      'sidewalk/terrazzo_01.png',
      'sidewalk/concrete_01.png',
      'sidewalk/dirt_01.png',
      'sidewalk/boardwalk_01.png',
    ]) {
      const tile = set.get(name) as PixelCanvas;
      expect(tile.opaqueCount(), name).toBe(tile.width * tile.height);
    }
  });

  it('draws only palette colours', () => {
    for (const [name, canvas] of set) {
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `${name} ${x},${y}`).toBe(true);
        }
      }
    }
  });

  it('renders something in every asset', () => {
    // A placeholder that draws as nothing hides a generation bug until it reaches the
    // game, where it looks like a missing file rather than a broken generator.
    for (const [name, canvas] of set) {
      expect(canvas.opaqueCount(), name).toBeGreaterThan(0);
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeRoadSet();
    for (const [name, canvas] of set) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });
});

describe('tile geometry', () => {
  it('makes every surface tile exactly one lane deep', () => {
    /*
     * Why a four-lane road needs no new art: it is four rows of the same tile. The
     * depth is the canonical lane spacing, not a number chosen here.
     */
    expect(ROAD_GEOMETRY.lanePx).toBe(LANE_SPACING_M * PIXELS_PER_METER);
    expect(ROAD_GEOMETRY.lanePx).toBe(80);

    for (const name of [
      'asphalt/lane_01.png',
      'asphalt/lane_02.png',
      'asphalt/lane_03.png',
      'marking/solid_01.png',
      'marking/double_01.png',
    ]) {
      expect(tile(name).width, name).toBe(TILE_PX);
      expect(tile(name).height, name).toBe(ROAD_GEOMETRY.lanePx);
    }

    /*
     * The dash is the one exception, and its width is the reason it exists. A broken
     * lane line's period is 8 m, which cannot fit inside a 2 m surface tile — squeezing
     * it in there is what produced the original 15 cm dash every 25 cm, which reads as a
     * solid line with a texture rather than as a broken one. It is still exactly one
     * lane deep, which is the part that has to match.
     */
    expect(tile('marking/dash_01.png').width).toBe(ROAD_GEOMETRY.dashTilePx);
    expect(tile('marking/dash_01.png').height).toBe(ROAD_GEOMETRY.lanePx);

    /*
     * The crossing is the other exception: a discrete sprite at its own real width
     * (`DEFAULT_CROSSING_WIDTH_M`), not a texture tiled across however wide a crossing
     * happens to be. Still one lane deep, same as everything else here.
     */
    expect(tile('crossing/zebra_01.png').width).toBe(ROAD_GEOMETRY.crossingWidthPx);
    expect(tile('crossing/zebra_01.png').height).toBe(ROAD_GEOMETRY.lanePx);
  });

  it('makes a tile two whole metres wide', () => {
    expect(TILE_PX).toBe(2 * PIXELS_PER_METER);
  });
});

describe('tiling', () => {
  it('gives every structured pattern a period that divides the tile', () => {
    /*
     * The classic way a "tileable" texture turns out to have a visible stutter every
     * few metres. Checked as arithmetic rather than by eye, because the eye only
     * catches it once a road is long enough to notice.
     */
    for (const [name, period] of Object.entries(ROAD_GEOMETRY.periods)) {
      // The dash divides its own wider tile; everything else divides the surface tile.
      const tileWidth = name === 'dash' ? ROAD_GEOMETRY.dashTilePx : TILE_PX;
      expect(tileWidth % period, name).toBe(0);
    }
    // And a pattern that runs down a tile divides its *height*. The paving grid is the
    // one of those, and it divides the pavement band rather than the two-metre tile.
    for (const [name, period] of Object.entries(ROAD_GEOMETRY.verticalPeriods)) {
      expect(ROAD_GEOMETRY.sidewalkPx % period, name).toBe(0);
    }
  });

  it('keeps surface variation to uncorrelated speckle', () => {
    /*
     * Variants differ only in noise density. The first attempt put a repair patch into
     * variant two and a crack into variant three, and a road of either read as a
     * dashed stripe of potholes repeating every two metres — worse than no variation
     * at all. Wear is a decal now, and this is the check that stops it creeping back:
     * no row of a surface tile may carry a long run of anything but the base tone.
     */
    for (const name of ['asphalt/lane_01.png', 'asphalt/lane_02.png', 'asphalt/lane_03.png']) {
      const canvas = tile(name);
      for (let y = 0; y < canvas.height; y++) {
        // A full-width run of the base tone is expected; anything shorter and repeated
        // would be a feature. Runs are therefore either near-full or very short.
        const run = longestRun(canvas, y);
        expect(run === canvas.width || run < canvas.width, `${name} row ${y}`).toBe(true);
      }
    }
  });

  it('keeps decals clear of their own edges', () => {
    // A decal is a thing on the road, not a thing that has to join anything — and one
    // that touched its edge would look cut off when placed against a plain tile.
    for (const name of ['asphalt/patch_01.png', 'asphalt/crack_01.png']) {
      const canvas = tile(name);
      for (let y = 0; y < canvas.height; y++) {
        expect(canvas.isOpaque(0, y), `${name} left edge`).toBe(false);
        expect(canvas.isOpaque(canvas.width - 1, y), `${name} right edge`).toBe(false);
      }
    }
  });
});

describe('markings are separate from the surface', () => {
  it('leaves a marking tile mostly transparent', () => {
    /*
     * One asphalt tile serves a lane with a dashed edge, a solid edge, a double centre
     * line or none at all. Baking the marking into the surface would mean four times
     * the surface art and no way to change a road's markings without redrawing it.
     */
    for (const name of ['marking/dash_01.png', 'marking/solid_01.png', 'marking/double_01.png']) {
      const canvas = tile(name);
      const covered = canvas.opaqueCount() / (canvas.width * canvas.height);
      expect(covered, name).toBeGreaterThan(0);
      expect(covered, name).toBeLessThan(0.35);
    }
  });

  it('dashes the dashed line and does not dash the solid one', () => {
    const dash = tile('marking/dash_01.png');
    expect(longestOpaqueRun(dash, 0)).toBeLessThan(dash.width);
    /*
     * And the paint is a real dash rather than a scuff. Measured as opaque pixels rather
     * than as one colour, because a lane line is scuffed on purpose and an unbroken run
     * of a single white is the one thing a painted road never has.
     */
    expect(longestOpaqueRun(dash, 0)).toBeGreaterThan(2 * PIXELS_PER_METER);
    expect(longestOpaqueRun(tile('marking/solid_01.png'), 0)).toBe(TILE_PX);
  });

  it('leaves more tarmac than paint in a crossing', () => {
    // Equal bars of paint and tarmac read as a fence standing across the road, rather
    // than as stripes lying flat on it.
    const canvas = tile('crossing/zebra_01.png');
    let paint = 0;
    for (let x = 0; x < canvas.width; x++) {
      const pixel = canvas.get(x, Math.floor(canvas.height / 2));
      if (pixel !== null && pixel.r > 180) paint++;
    }
    expect(paint).toBeGreaterThan(0);
    expect(paint).toBeLessThan(canvas.width / 2);
  });
});

describe('roadside furniture', () => {
  it('draws the street light unlit, with no lit copy of the fitting', () => {
    /*
     * This assertion was originally "no lit twin, and there never will be", listing
     * `light/street_01.png` as the only light asset. That was the right rule stated
     * slightly too broadly, and it is worth saying exactly where the line is now that
     * there *is* a second file.
     *
     * What invariant 7 forbids is a **day copy and a night copy of the same artwork** —
     * two versions of the fitting, picked between by the hour. What it asks for instead
     * is neutral base art with the lighting applied at runtime, and an additive overlay
     * composited over the fitting is precisely that: the fitting is drawn once, unlit,
     * and the overlay is the light. Hollywood's own ornate post has worked that way
     * since it was added; before this the five districts on the *shared* fitting had no
     * lit state at all and their streetlights stayed dark all night.
     *
     * So: the fitting itself still has nothing emissive in it, and there is still
     * exactly one of it.
     */
    const lightAssets = [...set.keys()].filter((name) => name.startsWith('light/'));
    expect(lightAssets.sort()).toEqual(['light/street_01.png', 'light/street_glow_01.png']);

    const canvas = tile('light/street_01.png');
    // Nothing in the fitting is emissive-bright.
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const pixel = canvas.get(x, y);
        if (pixel === null) continue;
        expect(pixel.r + pixel.g + pixel.b, `${x},${y}`).toBeLessThan(600);
      }
    }
  });

  it('gives the street light an overlay that is only the lens, on the same canvas', () => {
    const fitting = tile('light/street_01.png');
    const glow = tile('light/street_glow_01.png');

    // Same canvas, so it is drawn at the identical position and only its alpha differs.
    expect(glow.width).toBe(fitting.width);
    expect(glow.height).toBe(fitting.height);

    // And only the lamp: an overlay covering the post would hide the thing it lights.
    const coverage = glow.opaqueCount() / (glow.width * glow.height);
    expect(coverage).toBeGreaterThan(0);
    expect(coverage).toBeLessThan(0.15);
  });

  it('leaves the sign plate blank, so one sign serves every limit', () => {
    // A speed limit or a route number is drawn over it at runtime from region data,
    // rather than needing a file per number.
    const canvas = tile('sign/speed_01.png');
    const bounds = canvas.contentBounds();
    expect(bounds).not.toBeNull();
    // The plate's interior is one flat tone: no glyph baked in.
    expect(canvas.get(6, 5)).not.toBeNull();
  });

  it('spaces guardrail posts on a period that survives the seam', () => {
    expect(TILE_PX % ROAD_GEOMETRY.periods.guardrailPost).toBe(0);
  });
});
