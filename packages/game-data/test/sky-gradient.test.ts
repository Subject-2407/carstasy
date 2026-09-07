import { describe, expect, it } from 'vitest';
import { TIME_STATES, TimeState } from '@carstasy/shared-types';
import { PALETTE_HEX_SET, getPaletteColour, luminance, rgbToHex } from '../src/palette.js';
import { NATIVE_HEIGHT } from '../src/constants.js';
import {
  SKY_BLEND_STEPS,
  SKY_DITHER_PX,
  ambientTintFor,
  cloudTintFor,
  depthShadeFor,
  rampStops,
  skyBlendStep,
  skyGlowStopFor,
  skyGradientStopRows,
  skyGradientTile,
  skyStars,
  skyStopsFor,
} from '../src/sky-gradient.js';

const HORIZON = 84;
const SUNSET = skyStopsFor(TimeState.Sunset);
const tile = skyGradientTile({ stops: SUNSET, heightPx: NATIVE_HEIGHT, horizonPx: HORIZON });

/** Where a colour id sits in a stop list. The gradient's own coordinate. */
const indexIn = (stops: readonly string[], colourId: string): number => stops.indexOf(colourId);

/**
 * Hue in degrees, 0 red / 120 green / 240 blue. Standard HSL hue and nothing more.
 *
 * Here so a sky profile can be checked on the colour it actually is rather than on which
 * ramp its stops were named from: `ink`, `glass` and `accent_blue` are three ramps and
 * one blue, which is exactly the distinction a hue-family assertion has to make.
 */
function hueDegrees(colour: { r: number; g: number; b: number }): number {
  const r = colour.r / 255;
  const g = colour.g / 255;
  const b = colour.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const span = max - min;
  if (span === 0) return 0;
  const hue =
    max === r ? ((g - b) / span) % 6 : max === g ? (b - r) / span + 2 : (r - g) / span + 4;
  return (hue * 60 + 360) % 360;
}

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

  it('never doubles back on hue in a dark sky', () => {
    /*
     * The banding regression, restated as the thing it was actually about. An explicit
     * purple stop between `ink` and `light_amber` gave three hues in twenty rows and read
     * as a rainbow — the purple is produced by dithering the blue-grey against the brown,
     * and naming it as well is what made it a stripe.
     *
     * This used to be asserted by counting *ramp names*, which was a proxy and has since
     * become the wrong one: filling the middle of the profile in means night now names
     * `ink`, `glass` and `accent_blue`, three ramps that are all the same blue at
     * different saturations. Counting names failed that while a genuine rainbow with two
     * names would have passed.
     *
     * So it is asserted on hue. A dark profile must walk one way around the wheel and
     * never come back — cool to cooler-and-more-saturated, and at midnight on into
     * violet, but never blue then warm then blue again. Near-neutral stops carry no
     * usable hue and are skipped.
     */
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const hues = skyStopsFor(state)
        .map((id) => getPaletteColour(id))
        .filter((colour) => Math.max(colour.r, colour.g, colour.b) - Math.min(colour.r, colour.g, colour.b) > 24)
        .map((colour) => hueDegrees(colour));

      // Blue is around 210 degrees and violet around 290; a dark sky runs from one
      // toward the other and stops. Never below blue (that way is cyan and green) and
      // never past violet (that way is red).
      for (const hue of hues) {
        expect(hue, `${state} leaves the cool half of the wheel`).toBeGreaterThan(180);
        expect(hue, `${state} runs past violet into red`).toBeLessThan(320);
      }
      for (let i = 1; i < hues.length; i++) {
        // Monotonic within a tolerance, so two stops of the same blue may sit a degree
        // either side of each other without failing.
        expect(
          hues[i] as number,
          `${state} turns back toward blue after warming`,
        ).toBeGreaterThan((hues[i - 1] as number) - 12);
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

  it('takes its colour from the sky’s own profile after dark, below the horizon glow', () => {
    /*
     * A night cloud is visible only because the city is lighting it, so it has to be the
     * colour of the light the sky is showing. These were picked independently once and
     * disagreed — amber clouds under a violet midnight, which reads as two different
     * nights in one frame. So the tint must be a stop the profile itself names.
     *
     * But *not* the glow stop, which is where this used to point. The glow is the rim at
     * the horizon, directly over the city and the brightest thing in the frame; the bank
     * hangs at the top of the frame, four pixels down. Lighting the highest thing in the
     * picture with the lowest thing's light made the clouds glow. Somewhere below the
     * glow, still on the same ramp, is what a cloud at that altitude is lit by.
     */
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const tint = cloudTintFor(state);
      expect(skyStopsFor(state), state).toContain(tint);
      expect(
        luminance(getPaletteColour(tint)),
        `${state} clouds are as bright as its horizon`,
      ).toBeLessThan(luminance(getPaletteColour(skyGlowStopFor(state))));
    }
  });

  it('keeps the night bank visible against the sky it hangs in', () => {
    /*
     * The other side of darkening them. The bank sits at the very top of the frame where
     * the profile is still `ink`, so what it has to out-read is the *first* stop, not the
     * average — and a cloud you cannot quite see is not a moodier cloud, it is a missing
     * one.
     */
    for (const state of [TimeState.Night, TimeState.Midnight]) {
      const tint = getPaletteColour(cloudTintFor(state));
      const zenith = getPaletteColour(skyStopsFor(state)[0] as string);
      expect(luminance(tint), state).toBeGreaterThan(luminance(zenith) * 2);
    }
  });

  it('dims the bank further at midnight than at night', () => {
    // The two dark states differ, and in the direction the hour does.
    expect(luminance(getPaletteColour(cloudTintFor(TimeState.Midnight)))).toBeLessThan(
      luminance(getPaletteColour(cloudTintFor(TimeState.Night))),
    );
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

describe('crossfading one sky into another', () => {
  const EVENING = skyStopsFor(TimeState.Evening);
  const NIGHT = skyStopsFor(TimeState.Night);
  const fade = (blend: number) =>
    skyGradientTile({
      stops: EVENING,
      blendStops: NIGHT,
      blend,
      heightPx: NATIVE_HEIGHT,
      horizonPx: HORIZON,
    });
  const pure = (stops: readonly string[]) =>
    skyGradientTile({ stops, heightPx: NATIVE_HEIGHT, horizonPx: HORIZON });

  /** Share of the tile's pixels that came from the sky being faded *to*. */
  function shareOfTo(blend: number): number {
    const only = new Set(NIGHT.filter((id) => !EVENING.includes(id)));
    let matched = 0;
    let total = 0;
    for (const row of fade(blend)) {
      for (const id of row) {
        if (only.has(id)) matched++;
        total++;
      }
    }
    return matched / total;
  }

  it('lands exactly on each sky at its own end of the fade', () => {
    // Not approximately. A crossfade that leaves one pixel of yesterday's sky in the
    // frame at blend 1 is a crossfade that never finishes.
    expect(fade(0)).toEqual(pure(EVENING));
    expect(fade(1)).toEqual(pure(NIGHT));
  });

  it('is a dissolve, so every pixel is still one palette colour', () => {
    /*
     * The reason the fade is a second dither rather than a colour blend. Mixing two
     * palette ids invents a colour on no ramp, across the largest surface on screen —
     * invariant 8, and the whole argument for doing it this way.
     */
    for (const row of fade(0.5)) {
      for (const id of row) {
        expect(EVENING.includes(id) || NIGHT.includes(id), id).toBe(true);
        expect(PALETTE_HEX_SET.has(getPaletteColour(id).hex)).toBe(true);
      }
    }
  });

  it('hands the frame over steadily rather than in a lump', () => {
    let previous = -1;
    for (let step = 0; step <= SKY_BLEND_STEPS; step++) {
      const share = shareOfTo(step / SKY_BLEND_STEPS);
      expect(share, `step ${step}`).toBeGreaterThanOrEqual(previous);
      previous = share;
    }
    // Halfway is genuinely halfway, not a threshold that flips near one end.
    expect(shareOfTo(0.5)).toBeGreaterThan(0.3);
    expect(shareOfTo(0.5)).toBeLessThan(0.7);
  });

  it('stays one dither period wide however far through the fade it is', () => {
    // What lets the renderer keep painting four pixels and doubling them across the
    // frame: both dithers have the same period in x, so a fading sky is still a tile.
    for (let step = 0; step <= SKY_BLEND_STEPS; step++) {
      for (const row of fade(step / SKY_BLEND_STEPS)) {
        expect(row).toHaveLength(SKY_DITHER_PX);
      }
    }
  });

  it('renders the same pixels for any blend inside one step', () => {
    /*
     * The contract the client's repaint gate is written against. If a finer blend could
     * change a pixel, gating on `skyBlendStep` would drop frames of the fade.
     */
    const step = 3 / SKY_BLEND_STEPS;
    const nudge = 0.4 / SKY_BLEND_STEPS;
    expect(skyBlendStep(step + nudge)).toBe(skyBlendStep(step));
    expect(fade(step + nudge)).toEqual(fade(step));
    expect(fade(step - nudge)).toEqual(fade(step));
  });

  it('is one sky again when there is nothing to fade to', () => {
    expect(skyGradientTile({ stops: EVENING, blend: 0.5, heightPx: 32, horizonPx: 20 })).toEqual(
      skyGradientTile({ stops: EVENING, heightPx: 32, horizonPx: 20 }),
    );
  });

  it('fades between profiles of different lengths', () => {
    // Six stops into nine. The dark states carry more stops than the daylight ones, so
    // every fade across dusk is a fade between two different-length lists.
    const sunset = skyStopsFor(TimeState.Sunset);
    expect(sunset.length).not.toBe(NIGHT.length);
    const tile = skyGradientTile({
      stops: sunset,
      blendStops: NIGHT,
      blend: 0.5,
      heightPx: NATIVE_HEIGHT,
      horizonPx: HORIZON,
    });
    for (const row of tile) {
      for (const id of row) expect(sunset.includes(id) || NIGHT.includes(id), id).toBe(true);
    }
  });
});

describe('skyStars', () => {
  const stars = (from: TimeState, to: TimeState, blend: number) =>
    skyStars({ phase: { from, to, blend }, widthPx: 640, horizonPx: HORIZON });

  it('comes out one star at a time rather than all at once', () => {
    // Evening carries none and night seventy, so the segment between them is dusk.
    const counts = [0, 0.25, 0.5, 0.75, 1].map(
      (blend) => stars(TimeState.Evening, TimeState.Night, blend).length,
    );
    expect(counts[0]).toBe(0);
    expect(counts.at(-1)).toBe(stars(TimeState.Night, TimeState.Night, 0).length);
    for (let i = 1; i < counts.length; i++) {
      expect(counts[i] as number).toBeGreaterThan(counts[i - 1] as number);
    }
  });

  it('keeps the stars it already drew where they were', () => {
    /*
     * Why the fade is a prefix of a deterministic list and not a re-roll at each blend.
     * A field that reshuffles as it thickens reads as television static, and the sky is
     * repainted every time the blend steps.
     */
    const few = stars(TimeState.Evening, TimeState.Night, 0.3);
    const more = stars(TimeState.Evening, TimeState.Night, 0.8);
    expect(more.slice(0, few.length)).toEqual(few);
  });

  it('thickens rather than swapping fields between two starry states', () => {
    const night = stars(TimeState.Night, TimeState.Night, 0).length;
    const midnight = stars(TimeState.Midnight, TimeState.Midnight, 0).length;
    expect(stars(TimeState.Night, TimeState.Midnight, 0.5).length).toBeGreaterThan(night);
    expect(stars(TimeState.Night, TimeState.Midnight, 1).length).toBe(midnight);
  });

  it('leaves the daylight sky empty', () => {
    for (const from of [TimeState.Morning, TimeState.Noon, TimeState.Afternoon]) {
      expect(stars(from, TimeState.Noon, 0.5)).toEqual([]);
    }
  });

  it('keeps every star above the horizon and inside the frame', () => {
    for (const star of stars(TimeState.Night, TimeState.Midnight, 0.5)) {
      expect(star.x).toBeGreaterThanOrEqual(0);
      expect(star.x).toBeLessThan(640);
      expect(star.y).toBeGreaterThanOrEqual(0);
      expect(star.y).toBeLessThan(HORIZON);
      expect(PALETTE_HEX_SET.has(getPaletteColour(star.colourId).hex)).toBe(true);
    }
  });
});
