import { describe, expect, it } from 'vitest';
import { PALETTE_HEX_SET, getRamp, rgbToHex } from '@carstasy/game-data';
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

describe('the Hollywood parallax set', () => {
  it('ships a cloud bank, three distance layers and the terrazzo decal', () => {
    expect([...set.keys()].sort()).toEqual([
      'hollywood/cloud_01.png',
      'hollywood/skyline_canyon_01.png',
      'hollywood/skyline_far_01.png',
      'hollywood/skyline_mid_01.png',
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
    });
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
   * How far the camera travels before a layer repeats, in metres.
   *
   * The complaint that drove this pass was that the background looked "very near" when
   * it looped — which is what a short repeat period reads as, whatever the artwork is
   * doing. At 16 px/m a panel `W` px wide on a layer of factor `f` comes round every
   * `W / (16 f)` metres.
   */
  const periodM = (panelPx: number, factor: number): number => panelPx / (16 * factor);

  it('gives every layer at least a quarter of a kilometre before it comes round', () => {
    // The old shared 512 px panel at factor 0.3 repeated every 107 m — about seven
    // seconds at boulevard speed, and the reason it was noticeable.
    expect(periodM(PANEL_PX, 0.3)).toBeLessThan(120);

    expect(periodM(CLOUD_PX, 0.04)).toBeGreaterThan(1500);
    expect(periodM(RIDGE_FAR_PX, 0.1)).toBeGreaterThan(900);
    expect(periodM(CANYON_PX, 0.18)).toBeGreaterThan(400);
    expect(periodM(LOWRISE_PX, 0.3)).toBeGreaterThan(400);
  });

  it('gives no two layers periods that are multiples of one another', () => {
    /*
     * The part that matters more than any single period. Layers whose repeats are close
     * but unequal only realign after their least common multiple, so the *composite*
     * background effectively never repeats even though every layer in it does. Two
     * layers on the same period would visibly lock together and undo that.
     */
    const periods = [
      periodM(CLOUD_PX, 0.04),
      periodM(RIDGE_FAR_PX, 0.1),
      periodM(CANYON_PX, 0.18),
      periodM(LOWRISE_PX, 0.3),
    ];
    for (let i = 0; i < periods.length; i++) {
      for (let j = i + 1; j < periods.length; j++) {
        const ratio = (periods[i] as number) / (periods[j] as number);
        const nearest = Math.round(ratio);
        expect(
          nearest >= 1 && Math.abs(ratio - nearest) < 0.02,
          `layers ${i} and ${j} repeat on periods ${ratio.toFixed(3)}x apart`,
        ).toBe(false);
      }
    }
  });

  it('keeps every panel within the texture width WebGL guarantees', () => {
    for (const width of [CLOUD_PX, RIDGE_FAR_PX, CANYON_PX, LOWRISE_PX]) {
      expect(width).toBeLessThanOrEqual(2048);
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
    // The upper band is the far range; the lower is the sign's ridge in front of it.
    expect(meanRow(2, 24)).toBeGreaterThan(meanRow(60, canvas.height - 12));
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
    expect(decal.width).toBeLessThanOrEqual(16);
    expect(decal.height).toBeLessThanOrEqual(16);
    expect(decal.opaqueCount()).toBeGreaterThan(0);
  });
});
