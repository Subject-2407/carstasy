import { describe, expect, it } from 'vitest';
import {
  PALETTE_COLOURS,
  PALETTE_HEX_SET,
  RAMP_NAMES,
  SHADE_RAMP_NAMES,
  findPaletteColourByHex,
  getPaletteColour,
  getRamp,
  hexToRgb,
  isPaletteHex,
  isPaletteRgb,
  luminance,
  nearestPaletteColour,
  rampColour,
  rgbToHex,
  shadeStep,
} from '../src/palette.js';

describe('palette integrity', () => {
  it('loads every ramp with at least three steps', () => {
    expect(RAMP_NAMES.length).toBeGreaterThan(20);
    for (const name of RAMP_NAMES) {
      expect(getRamp(name).colours.length, `ramp ${name}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('gives every colour a unique id', () => {
    const ids = PALETTE_COLOURS.map((colour) => colour.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('stores every colour as lowercase #rrggbb', () => {
    for (const colour of PALETTE_COLOURS) {
      expect(colour.hex, colour.id).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it('keeps each shade ramp ordered dark to light', () => {
    // Generators rely on this: "one step lighter" must mean a higher index.
    // Semantic ramps (danger/caution/success) carry meaning, not brightness order.
    for (const name of SHADE_RAMP_NAMES) {
      const { colours } = getRamp(name);
      for (let i = 1; i < colours.length; i++) {
        const previous = colours[i - 1]!;
        const current = colours[i]!;
        expect(luminance(current), `${name}: ${previous.id} -> ${current.id}`).toBeGreaterThan(
          luminance(previous),
        );
      }
    }
  });

  it('classifies every ramp as shade or semantic', () => {
    for (const name of RAMP_NAMES) {
      expect(['shade', 'semantic'], name).toContain(getRamp(name).kind);
    }
    /*
     * Shade ramps still dominate, because art is drawn by *stepping* a ramp and a ramp
     * nothing can step is the exception.
     *
     * The bar used to be "at most four semantic ramps", which was true of a palette that
     * was entirely colours things are drawn in. The paint families broke it, and they
     * broke it correctly: four related colours a player picks exactly *one* of are not
     * four steps of one colour, nothing ever shades with them, and the highlight on a
     * painted panel comes from the neutral `bodybase` ramp underneath. A proportion is
     * the honest form of the rule — it still fails the day somebody starts declaring
     * drawable ramps semantic to dodge the ordering test above.
     */
    expect(SHADE_RAMP_NAMES.length).toBeGreaterThan(RAMP_NAMES.length * 0.7);
  });

  it('exposes a hex set matching the flattened colours', () => {
    for (const colour of PALETTE_COLOURS) {
      expect(PALETTE_HEX_SET.has(colour.hex)).toBe(true);
    }
  });

  it('freezes colours so a consumer cannot mutate the shared palette', () => {
    const colour = PALETTE_COLOURS[0]!;
    expect(Object.isFrozen(colour)).toBe(true);
  });
});

describe('colour conversion', () => {
  it('round-trips hex and rgb', () => {
    expect(hexToRgb('#4f5866')).toEqual({ r: 0x4f, g: 0x58, b: 0x66 });
    expect(rgbToHex({ r: 0x4f, g: 0x58, b: 0x66 })).toBe('#4f5866');
  });

  it('accepts uppercase hex', () => {
    expect(hexToRgb('#4F5866')).toEqual(hexToRgb('#4f5866'));
  });

  it('rejects malformed hex rather than coercing it', () => {
    expect(() => hexToRgb('4f5866')).toThrow(/expected #rrggbb/);
    expect(() => hexToRgb('#fff')).toThrow(/expected #rrggbb/);
    expect(() => hexToRgb('#gggggg')).toThrow(/expected #rrggbb/);
  });

  it('clamps out-of-range channels when formatting', () => {
    expect(rgbToHex({ r: -20, g: 300, b: 127.6 })).toBe('#00ff80');
  });
});

describe('accessors', () => {
  it('looks colours up by id', () => {
    const colour = getPaletteColour('asphalt_00');
    expect(colour.ramp).toBe('asphalt');
    expect(colour.index).toBe(0);
  });

  it('throws with a useful message on an unknown id or ramp', () => {
    expect(() => getPaletteColour('nope_00')).toThrow(/Unknown palette colour id/);
    expect(() => getRamp('nope')).toThrow(/Unknown palette ramp/);
  });

  it('clamps ramp indices instead of wrapping', () => {
    const ramp = getRamp('asphalt');
    const last = ramp.colours[ramp.colours.length - 1]!;
    // Shading code routinely asks for index + 1 at the top of a ramp; wrapping to
    // the darkest step there would silently corrupt the art.
    expect(rampColour('asphalt', 99)).toBe(last);
    expect(rampColour('asphalt', -5)).toBe(ramp.colours[0]!);
  });

  it('answers membership questions', () => {
    const known = PALETTE_COLOURS[10]!;
    expect(isPaletteHex(known.hex)).toBe(true);
    expect(isPaletteHex(known.hex.toUpperCase())).toBe(true);
    expect(isPaletteRgb({ r: known.r, g: known.g, b: known.b })).toBe(true);
    expect(isPaletteHex('#123457')).toBe(false);
    expect(findPaletteColourByHex('#123457')).toBeUndefined();
  });
});

describe('nearestPaletteColour', () => {
  it('returns a colour exactly when it is already on the palette', () => {
    const target = getPaletteColour('stucco_02');
    expect(nearestPaletteColour({ r: target.r, g: target.g, b: target.b })).toBe(target);
  });

  it('snaps a near-miss to its neighbour, which is what makes the validator useful', () => {
    const target = getPaletteColour('asphalt_03');
    const nudged = { r: target.r + 2, g: target.g - 1, b: target.b + 1 };
    expect(nearestPaletteColour(nudged)).toBe(target);
  });

  it('always returns something, even for extremes', () => {
    expect(nearestPaletteColour({ r: 0, g: 0, b: 0 })).toBeDefined();
    expect(nearestPaletteColour({ r: 255, g: 255, b: 255 })).toBeDefined();
  });
});

describe('shadeStep', () => {
  it('steps lighter and darker within a shade ramp', () => {
    const base = getPaletteColour('asphalt_02');
    expect(shadeStep(base, 1).id).toBe('asphalt_03');
    expect(shadeStep(base, -2).id).toBe('asphalt_00');
  });

  it('clamps at the ends of the ramp', () => {
    expect(shadeStep(getPaletteColour('asphalt_00'), -3).id).toBe('asphalt_00');
    expect(shadeStep(getPaletteColour('asphalt_05'), 9).id).toBe('asphalt_05');
  });

  it('refuses to step a semantic ramp', () => {
    // Stepping from danger toward caution is meaningless and would let art drift.
    expect(() => shadeStep(getPaletteColour('alert_00'), 1)).toThrow(/semantic/);
  });
});
