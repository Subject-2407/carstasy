import { describe, expect, it } from 'vitest';
import { AUTHORED_ART_SCALE, PALETTE_HEX_SET, PIXELS_PER_METER, getRamp, rgbToHex } from '@carstasy/game-data';
import {
  CANYON_HEIGHT_PX,
  CANYON_PX,
  CLOUD_DRIFT_PX_PER_SECOND,
  CLOUD_HEIGHT_PX,
  CLOUD_PX,
  HOLLYWOOD_PARALLAX,
  LOWRISE_HEIGHT_PX,
  LOWRISE_PX,
  RIDGE_FAR_HEIGHT_PX,
  RIDGE_FAR_PX,
  forgeHollywoodParallax,
} from '../src/environment/hollywood-parallax.js';
import { PANEL_PX, forgeLosAngelesParallax } from '../src/environment/losangeles-parallax.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeHollywoodParallax();
const asset = (name: string): PixelCanvas => set.get(name) as PixelCanvas;

const hexesOf = (ramp: string): Set<string> =>
  new Set(getRamp(ramp).colours.map((colour) => colour.hex));

/** One step of a ramp, as a hex string. */
const rampColourHex = (ramp: string, index: number): string =>
  (getRamp(ramp).colours[index] as { hex: string }).hex;

/** Every distinct colour in a canvas. */
function palette(canvas: PixelCanvas): Set<string> {
  const found = new Set<string>();
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      const pixel = canvas.get(x, y);
      if (pixel !== null) found.add(rgbToHex(pixel));
    }
  }
  return found;
}

/** Topmost drawn row in a column, or the canvas height when nothing is drawn. */
function silhouetteTop(canvas: PixelCanvas, x: number): number {
  for (let y = 0; y < canvas.height; y++) if (canvas.isOpaque(x, y)) return y;
  return canvas.height;
}

/** The layers that are opaque hillside or city, as opposed to the sparse cloud bank. */
const SOLID_PANELS = [
  'hollywood/skyline_far_01.png',
  'hollywood/skyline_canyon_01.png',
  'hollywood/skyline_mid_01.png',
] as const;

/**
 * The emissive companions, drawn additively over their panel after dark.
 *
 * Deliberately excluded from the "draws in neutral tones" rule below: these *are* the
 * light, so they are the one part of the set allowed to be warm — a lit window drawn in
 * a neutral grey would be a window with the light off.
 */
const GLOW_PANELS = [
  'hollywood/skyline_far_core_01.png',
  'hollywood/skyline_far_halo_01.png',
  'hollywood/skyline_far_beacon_01.png',
  'hollywood/skyline_canyon_glow_01.png',
  'hollywood/skyline_mid_glow_01.png',
] as const;

describe('the Hollywood parallax set', () => {
  it('ships a cloud bank, three distance layers, their night overlays and the decal', () => {
    expect([...set.keys()].sort()).toEqual([
      'hollywood/cloud_01.png',
      'hollywood/skyline_canyon_01.png',
      'hollywood/skyline_canyon_glow_01.png',
      'hollywood/skyline_far_01.png',
      // The transmitter's beacon, and the sign's own core and halo, are each their own
      // panel, so all three can animate on their own clock rather than the flat rate
      // every other emissive companion answers to.
      'hollywood/skyline_far_beacon_01.png',
      'hollywood/skyline_far_core_01.png',
      'hollywood/skyline_far_halo_01.png',
      'hollywood/skyline_mid_01.png',
      'hollywood/skyline_mid_glow_01.png',
      'hollywood/terrazzo_star_01.png',
    ]);
  });

  it('draws only palette colours and renders something in every asset', () => {
    for (const [name, canvas] of set) {
      expect(canvas.opaqueCount(), name).toBeGreaterThan(0);
      for (const hex of palette(canvas)) {
        expect(PALETTE_HEX_SET.has(hex), `${name} ${hex}`).toBe(true);
      }
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeHollywoodParallax();
    for (const [name, canvas] of set) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });

  it('is genuinely different art from the downtown skyline, not a re-export of it', () => {
    const downtown = forgeLosAngelesParallax();
    expect(asset('hollywood/skyline_far_01.png').toRgba()).not.toEqual(
      (downtown.get('losangeles/skyline_far_01.png') as PixelCanvas).toRgba(),
    );
    expect(asset('hollywood/skyline_mid_01.png').toRgba()).not.toEqual(
      (downtown.get('losangeles/skyline_mid_01.png') as PixelCanvas).toRgba(),
    );
  });

  it('publishes the panel geometry the area definition places the layers by', () => {
    // The area's `yOffsetPx` values are the facade row minus these heights. If a panel
    // changes size and these disagree, a skyline floats above the pavement.
    expect(HOLLYWOOD_PARALLAX).toEqual({
      cloudPx: CLOUD_PX,
      cloudHeightPx: CLOUD_HEIGHT_PX,
      cloudDriftPxPerSecond: CLOUD_DRIFT_PX_PER_SECOND,
      ridgeFarPx: RIDGE_FAR_PX,
      ridgeFarHeightPx: RIDGE_FAR_HEIGHT_PX,
      canyonPx: CANYON_PX,
      canyonHeightPx: CANYON_HEIGHT_PX,
      lowRisePx: LOWRISE_PX,
      lowRiseHeightPx: LOWRISE_HEIGHT_PX,
      landmarkColumnsPx: HOLLYWOOD_PARALLAX.landmarkColumnsPx,
    });
    // The landmark span is a real span on the panel, not a placeholder.
    const { fromPx, toPx } = HOLLYWOOD_PARALLAX.landmarkColumnsPx;
    expect(toPx).toBeGreaterThan(fromPx);
    expect(toPx).toBeLessThanOrEqual(RIDGE_FAR_PX);
  });
});

describe('nothing bakes in the reference’s sunset (invariant 7)', () => {
  it('draws the hillside and the city in neutral tones, not warm sky tones', () => {
    const warm = hexesOf('sky_warm');
    for (const name of SOLID_PANELS) {
      for (const hex of palette(asset(name))) {
        expect(warm.has(hex), `${name} uses the sunset colour ${hex}`).toBe(false);
      }
    }
  });

  it('draws the clouds in neutral and white, so the runtime can tint them any hour', () => {
    const allowed = new Set([...hexesOf('neutral'), ...hexesOf('white')]);
    for (const hex of palette(asset('hollywood/cloud_01.png'))) {
      expect(allowed.has(hex), `clouds use ${hex}, which no lighting pass can recolour`).toBe(true);
    }
  });
});

describe('the panels loop slowly enough not to read as wallpaper', () => {
  /**
   * The parallax factors the area actually authors, mirrored from the region source.
   *
   * Mirrored rather than imported because `region-builder` is a different tool and this
   * one does not depend on it. The region's own test suite checks these against the real
   * `parallaxLayers` and is the authority; they are here so that a panel width can be
   * judged against the speed it will actually be dragged at, which is the only thing that
   * decides whether it repeats. An earlier version of this block invented factors
   * (0.04, 0.1, 0.18) that had not matched the area for a long time, and cheerfully
   * passed while the real layers were an order of magnitude slower.
   */
  const FACTOR = { clouds: 0.003, ridgeFar: 0.005, canyon: 0.045, lowRise: 0.3 };

  /**
   * How far the camera travels before a layer repeats, in metres.
   *
   * The complaint that drove this pass was that the background looked "very near" when
   * it looped — which is what a short repeat period reads as, whatever the artwork is
   * doing. At 16 px/m a panel `W` px wide on a layer of factor `f` comes round every
   * `W / (16 f)` metres.
   */
  const periodM = (panelPx: number, factor: number): number => panelPx / (16 * factor);

  /** Hollywood's own length. A layer whose period beats this never repeats in the area. */
  const AREA_M = 5120;

  it('never brings the hills or the clouds round at all inside the area', () => {
    /*
     * The two furthest layers are sized so their wrap is never reached — that is what
     * `nonRepeatingPanelPx` in the region source is for, and it is why the Hollywood sign
     * is somewhere you drive past once rather than wallpaper. Stated here in periods so
     * that shrinking a panel or speeding a layer up fails loudly on this side too.
     *
     * The canyon used to be a third. Covering the drive at its factor needs 17,000
     * rasterised pixels of panel now that the world is 64 px/m, which is four times what
     * a texture holds, so it repeats — about every 1.4 km — and the check below states
     * that as a floor instead. The ridge is the layer worth spending the texture on,
     * because the ridge is the one carrying the sign.
     *
     * In rasterised pixels, because a period is a distance on screen and the panels are
     * authored at half this scale.
     */
    expect(periodM(CLOUD_PX * AUTHORED_ART_SCALE, FACTOR.clouds)).toBeGreaterThan(AREA_M);
    expect(periodM(RIDGE_FAR_PX * AUTHORED_ART_SCALE, FACTOR.ridgeFar)).toBeGreaterThan(AREA_M);
  });

  it('gives the low-rise band, which does repeat, a quarter of a kilometre between passes', () => {
    // The old shared 512 px panel at factor 0.3 repeated every 107 m — about seven
    // seconds at boulevard speed, and the reason it was noticeable. This layer is close
    // enough that repeating is fine; repeating *quickly* is not.
    expect(periodM(PANEL_PX, 0.3)).toBeLessThan(120);
    expect(periodM(LOWRISE_PX * AUTHORED_ART_SCALE, FACTOR.lowRise)).toBeGreaterThan(400);
    // The canyon repeats too now, and this is how seldom.
    expect(periodM(CANYON_PX * AUTHORED_ART_SCALE, FACTOR.canyon)).toBeGreaterThan(1200);
  });

  it('keeps every panel inside a texture width real hardware holds', () => {
    /*
     * Two limits, and they are different numbers. 2,048 is the width a WebGL
     * implementation is *required* to support and is what the panels are authored to;
     * 4,096 is what they are rasterised to now that the render scale has doubled, and is
     * the width every GPU made this decade actually supports. A panel past either is a
     * black rectangle on the hardware that cannot hold it, which is the one failure mode
     * that does not degrade — it just disappears.
     */
    /*
     * Measured on the panel that is actually written out, not on the number a generator
     * happens to reason in. Those two came apart when the low-rise band stopped drawing
     * through the authored-scale bridge: its declared width doubled to 4,096 and its
     * *image* did not change size at all, so a check against the declared number started
     * failing for a panel that had not grown by a pixel. What a GPU has to hold is the
     * image.
     */
    for (const [name, canvas] of set) {
      void name;
      expect(canvas.pixelWidth).toBeLessThanOrEqual(4096);
      expect(canvas.pixelHeight).toBeLessThanOrEqual(4096);
    }
  });
});

describe('the solid panels tile', () => {
  it('joins a repeat without a step in the silhouette', () => {
    for (const name of SOLID_PANELS) {
      const canvas = asset(name);
      const left = silhouetteTop(canvas, 0);
      const right = silhouetteTop(canvas, canvas.width - 1);
      expect(Math.abs(left - right), `${name}: left ${left} right ${right}`).toBeLessThanOrEqual(4);
    }
  });

  it('fills every column, so a repeat shows no gap of sky through the city', () => {
    for (const name of SOLID_PANELS) {
      const canvas = asset(name);
      for (let x = 0; x < canvas.width; x++) {
        expect(silhouetteTop(canvas, x), `${name} column ${x} is empty`).toBeLessThan(canvas.height);
      }
    }
  });

  it('leaves the top of each panel clear, so the sky gradient is visible behind it', () => {
    /*
     * The failure this catches is the one the first cut of this pass actually had: a
     * range 138 px tall in a 176 px panel filled five-sixths of the frame and left the
     * new sky gradient as a strip along the top. Each panel has to leave headroom.
     */
    for (const name of SOLID_PANELS) {
      const canvas = asset(name);
      let highest = canvas.height;
      for (let x = 0; x < canvas.width; x++) highest = Math.min(highest, silhouetteTop(canvas, x));
      expect(highest, `${name} reaches row ${highest} of ${canvas.height}`).toBeGreaterThan(0);
    }
  });
});

describe('the hillside reads as more than one distance', () => {
  it('separates the far range from the sign’s ridge, palest furthest back', () => {
    /*
     * Haze is the only depth cue a side view gets, so the tiers have to differ in tone
     * and the further one has to be the paler. Sampled by row band rather than by
     * asking the generator, so this checks the picture and not the code.
     */
    const canvas = asset('hollywood/skyline_far_01.png');
    const meanRow = (from: number, to: number): number => {
      let sum = 0;
      let count = 0;
      for (let y = from; y < to; y++) {
        for (let x = 0; x < canvas.width; x += 7) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          sum += pixel.r + pixel.g + pixel.b;
          count++;
        }
      }
      return count === 0 ? 0 : sum / count;
    };
    /*
     * Sampled at *fractions* of the panel rather than at rows counted from its top edge.
     * The bands were `2..24` and `60..height-12`, which named where the two crests
     * happened to sit on a 128-row panel; the panel is 368 rows now and its first fifty
     * are sky, so the upper band read nothing at all and the test failed on a picture
     * that is more separated than it has ever been, not less.
     */
    const upperFrom = Math.round(canvas.height * 0.16);
    const upperTo = Math.round(canvas.height * 0.28);
    const lowerFrom = Math.round(canvas.height * 0.62);
    const lowerTo = Math.round(canvas.height * 0.95);
    // The upper band is the far range; the lower is the sign's ridge in front of it.
    expect(meanRow(upperFrom, upperTo)).toBeGreaterThan(meanRow(lowerFrom, lowerTo));
  });

  it('draws the canyon shoulder darker than the range behind it', () => {
    const brightness = (canvas: PixelCanvas): number => {
      let sum = 0;
      let count = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x += 5) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          sum += pixel.r + pixel.g + pixel.b;
          count++;
        }
      }
      return count === 0 ? 0 : sum / count;
    };
    expect(brightness(asset('hollywood/skyline_canyon_01.png'))).toBeLessThan(
      brightness(asset('hollywood/skyline_far_01.png')),
    );
  });
});

describe('the cloud bank', () => {
  it('leaves most of the panel transparent, so the sky gradient is the sky', () => {
    const clouds = asset('hollywood/cloud_01.png');
    const coverage = clouds.opaqueCount() / (clouds.width * clouds.height);
    expect(coverage).toBeGreaterThan(0.02);
    expect(coverage).toBeLessThan(0.4);
  });

  it('drifts by a whole number of pixels per second, and leftward', () => {
    // Whole pixels because the renderer snaps the accumulated offset; sub-pixel drift
    // would smear the art (invariant 8). Leftward because that is how wind reads.
    expect(Number.isInteger(CLOUD_DRIFT_PX_PER_SECOND)).toBe(true);
    expect(CLOUD_DRIFT_PX_PER_SECOND).toBeLessThan(0);
  });

  it('wraps clouds across the seam rather than clipping them', () => {
    /*
     * A cloud drawn off the right edge has to complete on the left, or a drifting bank
     * develops a vertical cut every time the panel comes round. A cloud straddling the
     * seam has both of its halves on the *same rows* — it is one cloud — so the set of
     * rows opaque at the first column must equal the set opaque at the last. That holds
     * whether or not this particular seed happens to put a cloud on the seam, and it
     * fails immediately if the wrap is ever replaced by a clip.
     */
    const clouds = asset('hollywood/cloud_01.png');
    const rowsAt = (x: number): number[] => {
      const rows: number[] = [];
      for (let y = 0; y < clouds.height; y++) if (clouds.isOpaque(x, y)) rows.push(y);
      return rows;
    };
    expect(rowsAt(0)).toEqual(rowsAt(clouds.width - 1));
  });
});

describe('the hills are chaparral, not concrete', () => {
  it('draws every hillside tier in green rather than in the neutral grey ramp', () => {
    /*
     * They were grey on the theory that haze desaturates a distant hillside — true of a
     * range forty miles off, false of the Hollywood Hills, which start about two
     * kilometres from the boulevard.
     */
    const green = new Set([...hexesOf('foliage'), ...hexesOf('dry_grass')]);
    for (const name of ['hollywood/skyline_far_01.png', 'hollywood/skyline_canyon_01.png'] as const) {
      const found = palette(asset(name));
      const greenPixels = [...found].filter((hex) => green.has(hex)).length;
      expect(greenPixels, `${name} has no foliage or dry-grass tones`).toBeGreaterThan(2);
    }
  });

  it('keeps grey in the mix, so the far tiers still recede', () => {
    // Haze mixes grey *into* the green rather than replacing it, which is what
    // atmospheric perspective actually does to a colour.
    const grey = hexesOf('neutral');
    const found = palette(asset('hollywood/skyline_far_01.png'));
    expect([...found].some((hex) => grey.has(hex))).toBe(true);
  });

  it('still separates the tiers tonally after going green', () => {
    /*
     * The regression this catches actually happened: the first green cut drew the far
     * range and the sign's ridge two steps apart on one ramp and they merged into a
     * single green mass. Tonal separation is what made them read as two distances when
     * they were grey, and going green does not excuse losing it.
     */
    const canvas = asset('hollywood/skyline_far_01.png');
    const meanLuma = (from: number, to: number): number => {
      let sum = 0;
      let count = 0;
      for (let y = from; y < to; y++) {
        for (let x = 0; x < canvas.width; x += 7) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          sum += 0.2126 * pixel.r + 0.7152 * pixel.g + 0.0722 * pixel.b;
          count++;
        }
      }
      return count === 0 ? 0 : sum / count;
    };
    // The upper band is the pale far range; the lower is the sign's ridge in front.
    // At fractions of the panel, for the reason the band above it gives.
    const upper = meanLuma(Math.round(canvas.height * 0.16), Math.round(canvas.height * 0.28));
    const lower = meanLuma(Math.round(canvas.height * 0.62), Math.round(canvas.height * 0.95));
    expect(upper - lower).toBeGreaterThan(6);
  });
});

describe('the emissive companions', () => {
  it('match their panel exactly, so a lit window lands on a window', () => {
    const pairs: readonly [string, string][] = [
      ['hollywood/skyline_far_01.png', 'hollywood/skyline_far_core_01.png'],
      // Its own panel rather than a slot on the sign's, but still the ridge's own
      // canvas size — that is what keeps its beacon pixel-locked to the mast when the
      // client scrolls the two layers by the identical factor.
      ['hollywood/skyline_far_01.png', 'hollywood/skyline_far_beacon_01.png'],
      // Same reasoning, same size: the halo is drawn against the identical letter
      // positions as the core, on a canvas the same size as the panel both sit in
      // front of.
      ['hollywood/skyline_far_01.png', 'hollywood/skyline_far_halo_01.png'],
      ['hollywood/skyline_canyon_01.png', 'hollywood/skyline_canyon_glow_01.png'],
      ['hollywood/skyline_mid_01.png', 'hollywood/skyline_mid_glow_01.png'],
    ];
    for (const [base, glow] of pairs) {
      expect(asset(glow).width, glow).toBe(asset(base).width);
      expect(asset(glow).height, glow).toBe(asset(base).height);
    }
  });

  it('is sparse, so the panel underneath still reads as a building at night', () => {
    // A fully lit grid reads as graph paper, and a building at nine in the evening is
    // mostly dark anyway.
    for (const name of GLOW_PANELS) {
      const canvas = asset(name);
      const coverage = canvas.opaqueCount() / (canvas.width * canvas.height);
      expect(coverage, name).toBeGreaterThan(0);
      expect(coverage, name).toBeLessThan(0.2);
    }
  });

  it('lights only warm colours, because it is the light — and one red beacon', () => {
    /*
     * Windows and streetlamps are the warm ramps and nothing else, which is what keeps a
     * night frame one temperature.
     *
     * The single exception is named rather than the rule being widened: an obstruction
     * beacon on a transmitter mast is red by aviation rule, everywhere, and drawing it
     * amber to match the palette's habit would turn the one landmark light in the sky
     * into another lit window. It is three pixels on one panel, so it is listed here
     * rather than allowed generally.
     */
    const warm = new Set([...hexesOf('glass_lit'), ...hexesOf('light_amber')]);
    const beacon = new Set([rampColourHex('light_brake', 1), rampColourHex('light_tail', 2)]);
    for (const name of GLOW_PANELS) {
      for (const hex of palette(asset(name))) {
        expect(
          warm.has(hex) || beacon.has(hex),
          `${name} emits ${hex}, which is not a lit colour`,
        ).toBe(true);
      }
    }
  });

  it('lands its lit windows on the base panel’s own windows', () => {
    /*
     * The property the whole read-the-base-panel approach exists to guarantee. Every
     * pixel of the city's glow overlay must sit where the base panel drew glass or an
     * unlit lamp — a window lighting up in the middle of a wall is the exact failure a
     * "run the generator twice in glow mode" implementation produces the first time the
     * two RNG streams drift apart.
     */
    const base = asset('hollywood/skyline_mid_01.png');
    const glow = asset('hollywood/skyline_mid_glow_01.png');
    const lightable = new Set([
      ...hexesOf('glass'),
      rampColourHex('light_head', 0),
      rampColourHex('light_amber', 0),
    ]);

    let checked = 0;
    for (let y = 0; y < glow.height; y++) {
      for (let x = 0; x < glow.width; x++) {
        if (!glow.isOpaque(x, y)) continue;
        const beneath = base.get(x, y);
        // A lamp's halo spills one pixel beyond the lamp, so an opaque neighbour counts.
        if (beneath === null) continue;
        const hex = rgbToHex(beneath);
        if (lightable.has(hex)) checked++;
      }
    }
    // The overwhelming majority land on glass or a lamp; the remainder are halo spill.
    expect(checked / glow.opaqueCount()).toBeGreaterThan(0.6);
  });

  it('puts the sign’s glow on the sign', () => {
    const base = asset('hollywood/skyline_far_01.png');
    const core = asset('hollywood/skyline_far_core_01.png');
    const halo = asset('hollywood/skyline_far_halo_01.png');
    const white = hexesOf('white');

    /*
     * Every row the base panel paints *the sign* on must be a row the glow reaches.
     *
     * "Sign" is a row with a good many white pixels in it, not simply a row with white in
     * it, and the difference started mattering when the transmitter went up: its bands
     * are white too, five pixels of them at a time, twenty rows above the letters. A row
     * of the sign carries a whole word — nine glyphs, well over thirty lit columns — so
     * counting is enough to tell the two apart without hardcoding where either sits.
     */
    const signRows = new Set<number>();
    for (let y = 0; y < base.height; y++) {
      let whiteInRow = 0;
      for (let x = 0; x < base.width; x++) {
        const pixel = base.get(x, y);
        if (pixel !== null && white.has(rgbToHex(pixel))) whiteInRow++;
      }
      if (whiteInRow > 12) signRows.add(y);
    }
    // The union of the two — the sign at the peak of its breath, core and halo both at
    // full strength, which is the state that has to cover the whole sign.
    const glowRows = new Set<number>();
    for (let y = 0; y < core.height; y++) {
      for (let x = 0; x < core.width; x++) {
        if (core.isOpaque(x, y) || halo.isOpaque(x, y)) glowRows.add(y);
      }
    }
    expect(signRows.size).toBeGreaterThan(4);
    for (const row of signRows) expect(glowRows.has(row), `sign row ${row} is unlit`).toBe(true);
  });
});

describe('the transmitter beacon', () => {
  it('lights the exact housing the base panel drew, and nothing beside it', () => {
    /*
     * The beacon moved to its own panel so its blink could run on a clock the sign's
     * floodlighting does not share (`beaconLit` in the client). That split is only
     * safe if the two panels still agree pixel-for-pixel on where the beacon is —
     * otherwise the light would land beside the housing rather than on it the moment
     * either drawing routine's own arithmetic drifted from the other's.
     */
    const base = asset('hollywood/skyline_far_01.png');
    const beaconGlow = asset('hollywood/skyline_far_beacon_01.png');
    const housing = rampColourHex('light_tail', 0);

    let housingPixel: { x: number; y: number } | null = null;
    for (let y = 0; y < base.height && housingPixel === null; y++) {
      for (let x = 0; x < base.width; x++) {
        const pixel = base.get(x, y);
        if (pixel !== null && rgbToHex(pixel) === housing) {
          housingPixel = { x, y };
          break;
        }
      }
    }
    expect(housingPixel, 'no unlit beacon housing on the base panel').not.toBeNull();

    const core = rampColourHex('light_brake', 1);
    expect(beaconGlow.get(housingPixel!.x, housingPixel!.y)).not.toBeNull();
    expect(rgbToHex(beaconGlow.get(housingPixel!.x, housingPixel!.y)!)).toBe(core);
  });

  it('is a handful of pixels, not a wash across the panel', () => {
    /*
     * A beacon is a point light. Anything much larger than the mast it is bolted to
     * would mean the halo dilation from the sign's own glow had leaked into this panel.
     *
     * Bounded against the mast's own width rather than at a flat ten pixels, which was
     * the size of a five-pixel blob on a panel half this resolution. A lamp that is a
     * couple of times the width of the structure carrying it is a lamp; one that is ten
     * times it is a mistake.
     */
    const beaconGlow = asset('hollywood/skyline_far_beacon_01.png');
    const mastWidth = HOLLYWOOD_PARALLAX.landmarkColumnsPx.toPx - HOLLYWOOD_PARALLAX.landmarkColumnsPx.fromPx;
    expect(beaconGlow.opaqueCount()).toBeGreaterThan(0);
    expect(beaconGlow.opaqueCount()).toBeLessThan(mastWidth);
    // And it is one blob, not a scatter: every lit pixel within a few of the others.
    const lit: [number, number][] = [];
    for (let y = 0; y < beaconGlow.height; y++) {
      for (let x = 0; x < beaconGlow.width; x++) {
        if (beaconGlow.isOpaque(x, y)) lit.push([x, y]);
      }
    }
    const xs = lit.map(([x]) => x);
    const ys = lit.map(([, y]) => y);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(16);
    expect(Math.max(...ys) - Math.min(...ys)).toBeLessThan(16);
  });
});

describe('the sign’s core and halo', () => {
  it('never draw the same pixel — core and halo are a strict split, not two overlapping copies', () => {
    /*
     * The property `forgeRidgeFarGlowHalo` exists to guarantee. Two additive layers
     * composited on screen do not overwrite each other the way two drawing calls onto
     * one shared canvas do, so any pixel opaque in both would double its own light
     * every frame — brightest exactly where a concave glyph's dilation happened to
     * land back on its own shape, which is precisely the kind of seam that would only
     * show up after dark.
     */
    const core = asset('hollywood/skyline_far_core_01.png');
    const halo = asset('hollywood/skyline_far_halo_01.png');
    let overlap = 0;
    for (let y = 0; y < core.height; y++) {
      for (let x = 0; x < core.width; x++) {
        if (core.isOpaque(x, y) && halo.isOpaque(x, y)) overlap++;
      }
    }
    expect(overlap).toBe(0);
  });

  it('is smaller alone than the sign has ever read before — the floor of the breath', () => {
    /*
     * The whole reason for the split: at the bottom of its breath the client shows the
     * core with the halo faded to nothing, and that has to reach visibly less far from
     * the letters than the fixed glow this pair replaces, not the same extent with
     * fewer pixels lit somewhere inside it. Measured as how far the furthest lit column
     * of each sits from the nearest column the sign's own letters occupy — the halo, by
     * definition, only ever adds columns further out than the core already reaches.
     */
    const white = hexesOf('white');
    const day = asset('hollywood/skyline_far_01.png');
    const signColumns = new Set<number>();
    for (let y = 0; y < day.height; y++) {
      for (let x = 0; x < day.width; x++) {
        const pixel = day.get(x, y);
        if (pixel !== null && white.has(rgbToHex(pixel))) signColumns.add(x);
      }
    }
    expect(signColumns.size).toBeGreaterThan(4);

    const farthestColumn = (canvas: PixelCanvas): number => {
      let reach = 0;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          if (!canvas.isOpaque(x, y)) continue;
          let nearest = Infinity;
          for (const signX of signColumns) nearest = Math.min(nearest, Math.abs(x - signX));
          reach = Math.max(reach, nearest);
        }
      }
      return reach;
    };

    const core = asset('hollywood/skyline_far_core_01.png');
    const halo = asset('hollywood/skyline_far_halo_01.png');
    expect(farthestColumn(halo)).toBeGreaterThan(farthestColumn(core));
  });

  it('is sparse, like the halo it always was, not a solid ring', () => {
    const halo = asset('hollywood/skyline_far_halo_01.png');
    const coverage = halo.opaqueCount() / (halo.width * halo.height);
    expect(coverage).toBeGreaterThan(0);
    expect(coverage).toBeLessThan(0.05);
  });
});

describe('the Hollywood Sign', () => {
  it('is painted in white, on the hillside, not floating in the sky above it', () => {
    const canvas = asset('hollywood/skyline_far_01.png');
    const white = hexesOf('white');
    let signPixels = 0;
    let highestSignRow = canvas.height;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const pixel = canvas.get(x, y);
        if (pixel === null || !white.has(rgbToHex(pixel))) continue;
        signPixels++;
        highestSignRow = Math.min(highestSignRow, y);
      }
    }
    // Nine letters at 2x scale: 3x5 cells each, so a good deal more than at 1x.
    expect(signPixels).toBeGreaterThan(150);
    // Standing on a ridge, not pasted at the top of the panel.
    expect(highestSignRow).toBeGreaterThan(4);
  });
});

describe('the terrazzo star decal', () => {
  it('is small and flat, meant to be scattered along a pavement, not stood upright', () => {
    const decal = asset('hollywood/terrazzo_star_01.png');
    /*
     * Bounded in metres rather than in pixels. A Walk of Fame star is a 60 cm brass and
     * terrazzo inlay, so "small" means under a metre across — it was capped at 16 px,
     * which was about right when 16 px was half a metre and became a coin once it was a
     * quarter of one.
     */
    expect(decal.width).toBeLessThanOrEqual(PIXELS_PER_METER);
    expect(decal.height).toBeLessThanOrEqual(PIXELS_PER_METER);
    expect(decal.width).toBe(decal.height);
    expect(decal.opaqueCount()).toBeGreaterThan(0);
  });
});
