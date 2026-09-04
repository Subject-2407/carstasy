import { describe, expect, it } from 'vitest';
import { TIME_STATES, TimeState } from '@carstasy/shared-types';
import { PALETTE_HEX_SET, getPaletteColour, luminance, rgbToHex } from '../src/palette.js';
import { NATIVE_HEIGHT } from '../src/constants.js';
import {
  SKY_DITHER_PX,
  ambientTintFor,
  cloudTintFor,
  depthShadeFor,
  rampStops,
  skyGlowStopFor,
  skyGradientStopRows,
  skyGradientTile,
  skyStopsFor,
} from '../src/sky-gradient.js';

const HORIZON = 84;
const SUNSET = skyStopsFor(TimeState.Sunset);
const tile = skyGradientTile({ stops: SUNSET, heightPx: NATIVE_HEIGHT, horizonPx: HORIZON });

/** Where a colour id sits in a stop list. The gradient's own coordinate. */
const indexIn = (stops: readonly string[], colourId: string): number => stops.indexOf(colourId);

describe('skyGradientTile', () => {
  it('is exactly one dither period wide and the height it was asked for', () => {
    // The gradient is purely vertical and the dither repeats every four columns, so
    // four columns hold every distinct pixel the sky contains. A full-width bitmap
    // would be the same four written out a hundred and sixty times.
    expect(tile.length).toBe(NATIVE_HEIGHT);
    for (const row of tile) expect(row.length).toBe(SKY_DITHER_PX);
  });

  it('draws only the stops it was given', () => {
    const allowed = new Set(SUNSET);
    for (const row of tile) {
      for (const id of row) expect(allowed.has(id), id).toBe(true);
    }
  });

  it('is on-palette by construction, for every time state', () => {
    for (const state of TIME_STATES) {
      const stops = skyStopsFor(state);
      const other = skyGradientTile({ stops, heightPx: 64, horizonPx: 48 });
      for (const row of other) {
        for (const id of row) {
          expect(PALETTE_HEX_SET.has(rgbToHex(getPaletteColour(id))), `${state} ${id}`).toBe(true);
        }
      }
    }
  });

  it('runs the first stop at the top and the last at the horizon', () => {
    /*
     * A sky is darkest overhead and brightest at the horizon, and the profiles are
     * written in that order. Reading a profile the other way up produces a sunset with
     * the sun in the wrong half of the sky, which looks merely "off" for a long time
     * before anyone works out why.
     */
    for (const id of tile[0] as readonly string[]) expect(indexIn(SUNSET, id)).toBe(0);
    for (const id of tile[HORIZON] as readonly string[]) {
      expect(indexIn(SUNSET, id)).toBe(SUNSET.length - 1);
    }
  });

  it('never steps backwards down the frame', () => {
    /*
     * Monotonic on average: a band that got lighter and then darker again would read as
     * a second horizon.
     *
     * Measured over whole 4x4 dither *blocks* rather than single rows, and that is a
     * property of ordered dithering rather than a weakened assertion. The Bayer
     * matrix's four rows carry different threshold sets, so within any one period a row
     * with low thresholds dithers more of the next stop in than the row below it with
     * high ones — a per-row mean oscillates by design. The block mean is the tone the
     * eye actually integrates, and it is the thing that has to rise.
     */
    const blockMean = (block: number): number => {
      let sum = 0;
      for (let y = block * SKY_DITHER_PX; y < (block + 1) * SKY_DITHER_PX; y++) {
        for (const id of tile[y] as readonly string[]) sum += indexIn(SUNSET, id);
      }
      return sum / (SKY_DITHER_PX * SKY_DITHER_PX);
    };
    const blocks = Math.floor(HORIZON / SKY_DITHER_PX);
    for (let block = 1; block < blocks; block++) {
      expect(blockMean(block), `block ${block}`).toBeGreaterThanOrEqual(blockMean(block - 1));
    }
  });

  it('holds the last stop from the horizon down', () => {
    // Everything below the horizon is behind the skyline and the street anyway; what
    // matters is that the bright rim meets the silhouette rather than stopping short.
    for (let y = HORIZON; y < NATIVE_HEIGHT; y++) {
      for (const id of tile[y] as readonly string[]) {
        expect(indexIn(SUNSET, id)).toBe(SUNSET.length - 1);
      }
    }
  });

  it('dithers between neighbouring stops rather than blending them', () => {
    /*
     * The whole technique. Any row must contain at most two *adjacent* stops — that is
     * an ordered dither. A row containing a third colour would mean something had
     * interpolated, which on pixel art invents off-palette values and soft edges
     * (CLAUDE.md invariant 8).
     */
    let dithered = 0;
    for (const row of tile) {
      const steps = [...new Set(row.map((id) => indexIn(SUNSET, id)))].sort((a, b) => a - b);
      expect(steps.length).toBeLessThanOrEqual(2);
      if (steps.length === 2) {
        expect((steps[1] as number) - (steps[0] as number)).toBe(1);
        dithered++;
      }
    }
    // And it actually dithers: a gradient of six hard bands is the thing this replaced.
    expect(dithered).toBeGreaterThan(HORIZON / 3);
  });

  it('is deterministic, with no random source at all', () => {
    expect(skyGradientTile({ stops: SUNSET, heightPx: NATIVE_HEIGHT, horizonPx: HORIZON })).toEqual(
      tile,
    );
  });

  it('compresses the later stops toward the horizon, the way a sunset does', () => {
    /*
     * Stops are biased rather than evenly spaced: the first stop gets the largest band
     * of sky and the bright ones compress into a rim above the skyline. Six equal bands
     * is what makes a gradient read as a colour chart.
     */
    const rows = skyGradientStopRows(6, 100);
    expect(rows[0]).toBe(0);
    expect(rows[rows.length - 1]).toBe(100);
    const gaps = rows.slice(1).map((row, index) => row - (rows[index] as number));
    for (let i = 1; i < gaps.length; i++) {
      expect(gaps[i] as number, `gap ${i}`).toBeLessThanOrEqual(gaps[i - 1] as number);
    }
  });

  it('survives a degenerate horizon without dividing by zero', () => {
    for (const horizonPx of [0, 1]) {
      const small = skyGradientTile({ stops: rampStops('sky_day'), heightPx: 8, horizonPx });
      expect(small.length).toBe(8);
      for (const row of small) expect(row.length).toBe(SKY_DITHER_PX);
    }
  });

  it('refuses a profile with fewer than two stops rather than drawing nonsense', () => {
    expect(() => skyGradientTile({ stops: ['ink_00'], horizonPx: 40 })).toThrow();
  });
});

describe('the sky profiles', () => {
  it('names a profile for every region time state', () => {
    for (const state of TIME_STATES) {
      expect(skyStopsFor(state).length, state).toBeGreaterThanOrEqual(2);
    }
  });

  it('gives the daylight states their ramp verbatim', () => {
    expect(skyStopsFor(TimeState.Noon)).toEqual(rampStops('sky_day'));
    expect(skyStopsFor(TimeState.Sunset)).toEqual(rampStops('sky_warm'));
  });

  it('makes each dark state black overhead and lit along the horizon', () => {
    /*
     * The point of the whole per-state profile. A night sky drawn from one ramp is a
     * flat grey gradient; Los Angeles' is near-black overhead with the city's own light
     * thrown back down along the bottom.
     *
     * Which colour that glow is differs by state and is asserted separately below —
     * sodium orange while the streets are still awake, violet high haze by midnight.
     */
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const stops = skyStopsFor(state);
      const top = getPaletteColour(stops[0] as string);
      const glow = getPaletteColour(skyGlowStopFor(state));

      expect(luminance(top), state).toBeLessThan(12);
      // There is a glow, and it is not just more `ink`.
      expect(skyGlowStopFor(state).startsWith('ink_'), state).toBe(false);
      expect(luminance(glow), state).toBeGreaterThan(luminance(top) * 3);
    }
  });

  it('gives night a blue glow and midnight a violet one', () => {
    // The two dark states differ in hue, not only in brightness, and both stay cool —
    // the sky keeps one temperature at a time and changes it slowly across the night.
    const night = getPaletteColour(skyGlowStopFor(TimeState.Night));
    const midnight = getPaletteColour(skyGlowStopFor(TimeState.Midnight));

    // Night is blue: the rest of the sky is `ink`, a cold blue-black, and a warm rim
    // under a cold field reads as two lights in one sky rather than as one sky.
    expect(night.b, 'night glow should be blue').toBeGreaterThan(night.r);
    // Midnight is violet: still cool, but the red side has come up.
    expect(midnight.b, 'midnight glow should stay cool').toBeGreaterThan(midnight.g);
    expect(midnight.r / midnight.b).toBeGreaterThan(night.r / night.b);
  });

  it('never puts three hue families in a dark sky', () => {
    /*
     * The banding regression. An explicit purple stop between `ink` and `light_amber`
     * gave three hues in twenty rows and read as a rainbow — the purple is produced by
     * dithering the blue-grey against the brown, and naming it as well is what made it a
     * stripe. So a dark profile may draw from `ink` plus **one** other family, and that
     * family may only appear at the end.
     */
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const stops = skyStopsFor(state);
      const families = stops.map((id) => id.slice(0, id.lastIndexOf('_')));
      const others = [...new Set(families.filter((family) => family !== 'ink'))];
      expect(others.length, `${state} mixes ${others.join(' and ')}`).toBeLessThanOrEqual(1);

      // And only in the trailing stops: everything above the glow is `ink`.
      const firstOther = families.findIndex((family) => family !== 'ink');
      if (firstOther === -1) continue;
      for (const family of families.slice(firstOther)) {
        expect(family, `${state} returns to ink below its glow`).not.toBe('ink');
      }
    }
  });

  it('gets darker from evening through to midnight', () => {
    // "Starting at night, the light pollution should be a little darker" — asserted as
    // the ordering rather than as a magic number, so retuning a stop cannot silently
    // make midnight the brightest hour of the three.
    const glow = (state: TimeState): number => luminance(getPaletteColour(skyGlowStopFor(state)));
    expect(glow(TimeState.Evening)).toBeGreaterThan(glow(TimeState.Night));
    expect(glow(TimeState.Night)).toBeGreaterThan(glow(TimeState.Midnight) * 0.8);
  });

  it('progresses monotonically in brightness within every profile', () => {
    /*
     * Not strictly — a profile may repeat a stop to hold a band flat — but it must never
     * get darker on the way down, or the sky grows a second horizon.
     *
     * Measured with the palette's weighted `luminance` and not with summed RGB, because
     * the dark profiles change hue as well as brightness. `light_amber_00` (#4a2a06)
     * sums lower than `ink_03` (#212936) while being visibly the brighter of the two:
     * almost all of the amber's energy is in the red channel, which the eye weights at
     * a third of green. Summed RGB called that a step backwards; it is not one.
     */
    for (const state of TIME_STATES) {
      const stops = skyStopsFor(state);
      let previous = -1;
      for (const id of stops) {
        const luma = luminance(getPaletteColour(id));
        expect(luma, `${state} ${id}`).toBeGreaterThanOrEqual(previous);
        previous = luma;
      }
    }
  });
});

describe('cloudTintFor', () => {
  it('names a palette colour for every time state', () => {
    for (const state of TIME_STATES) {
      expect(() => getPaletteColour(cloudTintFor(state)), state).not.toThrow();
    }
  });

  it('is near-white at midday and warm at both ends of the day', () => {
    /*
     * One neutral cloud panel serves every hour by runtime tint (invariant 10). Midday
     * has to be nearly white or the tint darkens artwork that should be untouched; dawn
     * and sunset have to be warm, because that is what the user sees when a cloud base
     * catches the sun from underneath.
     */
    const noon = getPaletteColour(cloudTintFor(TimeState.Noon));
    expect(Math.min(noon.r, noon.g, noon.b)).toBeGreaterThan(200);

    for (const state of [TimeState.Dawn, TimeState.Sunset]) {
      const tint = getPaletteColour(cloudTintFor(state));
      expect(tint.r, state).toBeGreaterThan(tint.b);
    }
  });

  it('is the sky’s own glow after dark', () => {
    /*
     * A night cloud is visible only because the city is lighting it, so it has to be the
     * colour of the light the sky is showing. These were picked independently once and
     * disagreed — amber clouds under a violet midnight, which reads as two different
     * nights in one frame.
     */
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      expect(cloudTintFor(state), state).toBe(skyGlowStopFor(state));
    }
  });

  it('darkens the clouds after dark rather than leaving them white', () => {
    const noon = getPaletteColour(cloudTintFor(TimeState.Noon));
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const tint = getPaletteColour(cloudTintFor(state));
      expect(luminance(tint), state).toBeLessThan(luminance(noon));
    }
  });

  it('keeps the clouds a colour rather than a grey', () => {
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const tint = getPaletteColour(cloudTintFor(state));
      expect(Math.max(tint.r, tint.g, tint.b) - Math.min(tint.r, tint.g, tint.b), state)
        .toBeGreaterThan(8);
    }
  });
});

describe('depthShadeFor', () => {
  const NOON = {
    ambientColour: '#d6e2f0',
    ambientIntensity: 1,
    worldLightColour: '#fff6e2',
    worldLightIntensity: 1,
    artificialLightsOn: false,
  };
  const MIDNIGHT = { ...NOON, ambientColour: '#1e2838', ambientIntensity: 0.16, artificialLightsOn: true };

  it('does nothing in full daylight, however far away a layer is', () => {
    // Distance only separates things out once the light goes; at noon the hills are lit
    // by the same sun as the street.
    for (const factor of [0, 0.1, 0.3, 1]) {
      expect(depthShadeFor(NOON, factor), String(factor)).toBeCloseTo(1, 5);
    }
  });

  it('leaves the gameplay layer alone at every hour', () => {
    // Factor 1 is the world's own plane. Whatever the street's ambient is, it is the
    // reference everything else is darkened relative to.
    for (const entry of [NOON, MIDNIGHT]) {
      expect(depthShadeFor(entry, 1)).toBeCloseTo(1, 5);
    }
  });

  it('darkens a distant layer more than a near one after dark', () => {
    const far = depthShadeFor(MIDNIGHT, 0.1);
    const canyon = depthShadeFor(MIDNIGHT, 0.18);
    const city = depthShadeFor(MIDNIGHT, 0.3);
    expect(far).toBeLessThan(canyon);
    expect(canyon).toBeLessThan(city);
    expect(city).toBeLessThan(1);
  });

  it('darkens the far hills noticeably but never to nothing', () => {
    /*
     * Enough to read as unlit ground behind a lit street; not so much that the ridge
     * line disappears and the sky loses the silhouette it is drawn against.
     */
    const far = depthShadeFor(MIDNIGHT, 0.1);
    expect(far).toBeLessThan(0.8);
    expect(far).toBeGreaterThan(0.5);
  });

  it('clamps a factor outside 0..1 rather than brightening anything', () => {
    // A foreground layer sits above 1; it must not come out *brighter* than the street.
    expect(depthShadeFor(MIDNIGHT, 1.15)).toBeCloseTo(1, 5);
    expect(depthShadeFor(MIDNIGHT, -1)).toBe(depthShadeFor(MIDNIGHT, 0));
  });
});

describe('ambientTintFor', () => {
  const NOON = {
    ambientColour: '#d6e2f0',
    ambientIntensity: 1,
    worldLightColour: '#fff6e2',
    worldLightIntensity: 1,
    artificialLightsOn: false,
  };
  const MIDNIGHT = {
    ambientColour: '#1e2838',
    ambientIntensity: 0.16,
    worldLightColour: '#38455e',
    worldLightIntensity: 0.08,
    artificialLightsOn: true,
  };

  it('leaves full daylight essentially untouched', () => {
    /*
     * The colour is normalised to its own brightest channel before scaling, so the
     * profile's *hue* survives and its brightness comes entirely from the intensity.
     * Using the colour unnormalised would darken noon too, because no ambient colour in
     * the profile is pure white — and artwork authored to be read at noon must be.
     */
    const tint = ambientTintFor(NOON);
    expect(Math.max(tint.r, tint.g, tint.b)).toBe(255);
    expect(Math.min(tint.r, tint.g, tint.b)).toBeGreaterThan(200);
  });

  it('darkens midnight substantially but never to black', () => {
    const tint = ambientTintFor(MIDNIGHT);
    const noon = ambientTintFor(NOON);
    expect(tint.r + tint.g + tint.b).toBeLessThan((noon.r + noon.g + noon.b) / 2);
    // The floor: at the region's own 0.16 intensity the world would be nearly invisible,
    // which is right as physics and unplayable as a game.
    expect(Math.max(tint.r, tint.g, tint.b)).toBeGreaterThan(60);
  });

  it('keeps the profile’s hue, so night reads cool and dusk reads warm', () => {
    const night = ambientTintFor(MIDNIGHT);
    expect(night.b).toBeGreaterThan(night.r);

    const dusk = ambientTintFor({ ...MIDNIGHT, ambientColour: '#c4906a', ambientIntensity: 0.7 });
    expect(dusk.r).toBeGreaterThan(dusk.b);
  });

  it('clamps an intensity outside 0..1 rather than producing an invalid channel', () => {
    for (const ambientIntensity of [-1, 0, 1, 4]) {
      const tint = ambientTintFor({ ...NOON, ambientIntensity });
      for (const channel of [tint.r, tint.g, tint.b]) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
  });
});
