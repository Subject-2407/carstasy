/**
 * The sky, the clouds and the ambient light, as a function of the region's local time.
 *
 * The sky used to be one flat swatch — `getPaletteColour('sky_day_02')` painted across
 * the whole camera background — while `palette.json` had two full six-stop sky ramps
 * sitting unused, one of them (`sky_warm`) taken straight off the Los Angeles skyline
 * reference. A flat sky is the single largest area of the screen and it was carrying no
 * information at all; this is what turns those ramps into the thing they were authored
 * for.
 *
 * ## Stops, not a ramp
 *
 * A sky profile is an explicit list of palette colour ids rather than the name of one
 * ramp, and that is not incidental. The first version took a ramp name, which was fine
 * for daylight and wrong for every dark hour: night in Los Angeles is not a ramp. It is
 * near-black overhead, purple through the middle, and a dirty sodium orange along the
 * horizon where the city throws its light back down at the cloud base. That is three
 * ramps in one gradient, and no single ramp in the palette contains it — so the profile
 * names the stops and mixes them.
 *
 * Which is also why the night sky is *not* a new palette entry: light pollution is a
 * runtime composition of colours that already exist, not a new colour (invariant 7).
 *
 * ## Pure palette arithmetic, no renderer
 *
 * Everything here returns palette colour *ids* or plain numbers, and something else
 * turns them into textures and tints: the client builds a Phaser canvas texture from
 * `skyGradientTile`, and the same call produces the sky in an offline preview render.
 * Keeping it here, beside the palette, is what lets P4's lighting take it over later
 * without moving anything.
 *
 * ## The gradient is ordered-dithered, not interpolated
 *
 * Six stops across ~200 rows would otherwise be six visible bands, and blending between
 * them would invent off-palette colours and soft edges — exactly what invariant 8
 * forbids. A 4x4 Bayer threshold instead mixes the two neighbouring stops pixel by
 * pixel, so every pixel is still one palette colour, every edge is still hard, and the
 * eye reads a smooth ramp. That is how pixel artists have drawn skies since the
 * technique was a hardware limitation rather than a choice.
 *
 * Because the dither pattern repeats every `SKY_DITHER_PX` columns and the gradient is
 * purely vertical, the whole sky is a tile that narrow. A renderer repeats it across
 * the viewport rather than holding a full-width bitmap.
 */

import { TimeState } from '@carstasy/shared-types';
import type { LightingProfileEntry } from '@carstasy/shared-types';
import { getPaletteColour, getRamp, hexToRgb, rampStepId } from './palette.js';
import type { Rgb } from './palette.js';
import { NATIVE_HEIGHT } from './constants.js';

/**
 * Width of the repeating dither tile, native pixels.
 *
 * The Bayer matrix's own period. A tile any narrower loses dither steps and bands
 * again; any wider is the same four columns written out twice.
 */
export const SKY_DITHER_PX = 4;

/**
 * Ordered-dither thresholds, 4x4 Bayer, in `0..15`.
 *
 * The classic recursive matrix. What matters about it is that the sixteen values are a
 * permutation of `0..15` arranged so that any threshold level scatters its pixels as
 * evenly as possible — which is why it reads as a tone rather than as a pattern.
 */
const BAYER_4X4: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([0, 8, 2, 10]),
  Object.freeze([12, 4, 14, 6]),
  Object.freeze([3, 11, 1, 9]),
  Object.freeze([15, 7, 13, 5]),
]);

/**
 * How the stops are distributed from the top of the frame down to the horizon.
 *
 * Below 1 pushes them toward the horizon, so the darkest stop gets the largest band of
 * sky and the bright ones compress into a rim just above the skyline. That is what a
 * sunset actually looks like, and a linear distribution — six equal bands — is the
 * thing that makes a gradient read as a colour chart instead.
 */
const STOP_BIAS = 0.62;

/** Every step of a ramp as a stop list, darkest first. The daylight profiles' shape. */
export function rampStops(ramp: string): readonly string[] {
  return getRamp(ramp).colours.map((_, index) => rampStepId(ramp, index));
}

/**
 * The sky for each region time state (SRS §18.2), top of frame to horizon.
 *
 * Eight profiles rather than three ramps. The daylight states are their ramp verbatim;
 * the interesting ones are the four dark states, which mix ramps to get something a
 * single ramp cannot say:
 *
 * - **dawn** climbs out of `ink` into the warm ramp, cold above and pink below.
 * - **evening** is the reverse, the warm ramp draining downward into `ink`.
 * - **night** and **midnight** are Los Angeles' own light pollution: `ink` overhead
 *   fading into `light_amber` — the sodium-vapour ramp the streetlights themselves are
 *   drawn in — glowing along the horizon. The city lights its own sky, and using the
 *   streetlights' own ramp to do it is the point rather than a coincidence.
 *
 * `afternoon` swaps the day ramp's top stop for pale warm `sand`, which is the hazy
 * bleached look a Los Angeles afternoon actually has.
 */
const SKY_PROFILES: Readonly<Record<TimeState, readonly string[]>> = {
  dawn: ['ink_02', 'sky_warm_00', 'sky_warm_01', 'sky_warm_02', 'sky_warm_03', 'sky_warm_04'],
  morning: rampStops('sky_day'),
  noon: rampStops('sky_day'),
  afternoon: ['sky_day_00', 'sky_day_01', 'sky_day_02', 'sky_day_03', 'sky_day_04', 'sand_04'],
  sunset: rampStops('sky_warm'),
  evening: ['ink_01', 'ink_02', 'sky_warm_00', 'sky_warm_01', 'sky_warm_02', 'sky_warm_03'],
  /*
   * Eight stops rather than six, three of them the same black, and that is the whole
   * difference between a night sky and a rainbow.
   *
   * The daylight profiles get away with six because neighbouring `sky_day` steps are a
   * few percent apart in hue — dither two of them together across ten rows and the eye
   * reads a smooth ramp. Night mixes three ramps, so neighbouring stops can be a long
   * way apart (near-black to purple to sodium orange), and six stops spread over the
   * sixty rows above the ridgeline gave each transition ten rows to cross a hue gap
   * that wide. The result was banding: a magenta stripe and a hard orange stripe.
   *
   * Repeating `ink_00` at the top holds the upper quarter of the sky flat black — which
   * is what it is — and pushes the whole mixed section into the rows nearest the
   * horizon, where the light pollution actually is. The glow ends up a rim above the
   * hills rather than a band across the sky.
   *
   * Each dark profile mixes `ink` with **exactly one** other family, and only in its
   * last stops. Adding a purple stop between the blue-black `ink` and the warm
   * `light_amber` gave three hues in twenty rows and read as a rainbow; the purple
   * appears anyway where `ink_03` (#212936, blue-grey) dithers against `light_amber_00`
   * (#4a2a06, dark brown), which is both cheaper and closer to what a light-polluted
   * sky looks like than naming the colour. Midnight gets its violet by making
   * `sky_warm_00` the *only* non-ink family it uses, not by adding it to the amber.
   *
   * Both are also a stop darker than they were: night stops at `light_amber_00` rather
   * than `_01`, and each carries an extra `ink` stop, which pushes the glow further
   * down and leaves less of it.
   */
  /*
   * Night's glow is **blue**, not sodium orange.
   *
   * The real thing is orange, and drawing it that way was wrong anyway: the rest of a
   * night sky here is `ink`, which is a cold blue-black, so an amber rim under it read
   * as two lights in one sky rather than as one sky. The eye takes the large field as
   * the truth and the small rim as the error. A deep blue rim reads as what it is —
   * a dark sky lifted a little by the city under it — and keeps the whole frame one
   * temperature.
   *
   * Midnight then goes violet below, which is the same argument continued: the sky
   * keeps one hue at a time and changes it slowly across the night.
   */
  night: ['ink_00', 'ink_00', 'ink_01', 'ink_01', 'ink_02', 'ink_03', 'accent_blue_00'],
  /*
   * Midnight's pollution is **purple, not orange**, and that is the one place the two
   * dark states genuinely differ rather than differing by brightness alone. The sodium
   * glow off the streets is strongest while the city is still awake; by midnight what
   * is left is the high haze, which reads violet. It also fixes a mismatch: the clouds
   * were tinted `sky_warm_00` at midnight while the sky behind them glowed amber, so
   * the two halves of the same light disagreed.
   */
  midnight: ['ink_00', 'ink_00', 'ink_00', 'ink_01', 'ink_01', 'ink_02', 'sky_warm_00'],
};

/**
 * The stop a state's glow comes from: the last one, at the horizon.
 *
 * Exposed because the cloud tint has to agree with it — see `CLOUD_TINTS`.
 */
export function skyGlowStopFor(state: TimeState): string {
  const stops = skyStopsFor(state);
  return stops[stops.length - 1] as string;
}

/** The sky stops for a time state, top of frame to horizon. */
export function skyStopsFor(state: TimeState): readonly string[] {
  return SKY_PROFILES[state];
}

/**
 * What colour the clouds are tinted at each time state.
 *
 * The cloud panel is drawn in neutral and white so that one asset serves every hour —
 * a runtime tint over neutral base art, which is the mechanism invariant 10 asks for
 * and the same one that repaints a car. Tinting multiplies, so white artwork takes the
 * tint exactly and the mid-grey shading in the cloud comes out proportionally darker.
 *
 * The choices are what a cloud base actually does: white at midday, lit from beneath and
 * gone orange at either end of the day, dusky pink in the evening, and after dark lit
 * only by the city underneath — which is why the dark states take **the sky's own glow
 * stop**. That last part is a rule and not a coincidence: the clouds and the sky are two
 * halves of the same light, and picking them independently is how midnight once ended up
 * with amber clouds under a violet sky.
 *
 * There was briefly a per-state brightness scale here as well, to dim the night bank
 * further. It went too far — a cloud you cannot quite see is not a moodier cloud, it is
 * a missing one — and it is gone rather than set to 1, because a knob every state leaves
 * alone is just something else to read.
 */
const CLOUD_TINTS: Readonly<Record<TimeState, string>> = {
  dawn: 'sky_warm_03',
  morning: 'white_01',
  noon: 'white_02',
  afternoon: 'sand_04',
  sunset: 'sky_warm_04',
  evening: 'sky_warm_02',
  night: skyGlowStopFor(TimeState.Night),
  midnight: skyGlowStopFor(TimeState.Midnight),
};

/** The palette colour id a cloud layer is tinted with, for a time state. */
export function cloudTintFor(state: TimeState): string {
  return CLOUD_TINTS[state];
}

/**
 * The floor under the ambient scale.
 *
 * The region's own `ambientIntensity` runs down to 0.16 at midnight, and multiplying the
 * world by that is very nearly black — correct as physics and unplayable as a game. The
 * floor keeps midnight dark and readable. It belongs here rather than in the region data
 * because the data is describing the light and this is describing the compromise.
 */
const AMBIENT_FLOOR = 0.3;

/**
 * A multiply tint standing in for ambient light, from the region's own lighting profile.
 *
 * **A placeholder for P4-T4**, and deliberately a crude one: real runtime lighting is
 * ambient plus a world light plus local sources with masks, and this is one `setTint`
 * over the artwork. It exists because the sky and the streetlights now change with the
 * hour, and a night sky over a noon-bright street reads as a bug rather than as an
 * unfinished feature.
 *
 * The colour is normalised to its own brightest channel before being scaled, so the
 * profile's *hue* survives and its brightness comes entirely from `ambientIntensity`.
 * Using the colour unnormalised would darken noon as well, because no ambient colour in
 * the profile is pure white.
 */
/**
 * How much of the ambient a layer at a given parallax factor receives.
 *
 * A stand-in for something P4-T4 will model properly, and a cheap one, but it is
 * standing in for something real: the street has lamps on it and the hills two
 * kilometres behind it have nothing at all. Lighting everything by one ambient makes a
 * hillside at midnight exactly as bright as the pavement under a streetlight, which is
 * why the hills stayed legibly green long after they should have gone to silhouette.
 *
 * Distance is taken from the layer's own parallax factor, which already encodes it — no
 * new field, and it applies to any area's layer set without being told which layers are
 * hills. It does nothing in daylight: the falloff is scaled by how dark the ambient
 * already is, so noon is untouched and only the dark states separate out.
 */
export function depthShadeFor(entry: LightingProfileEntry, factor: number): number {
  const darkness = 1 - Math.min(1, Math.max(0, entry.ambientIntensity));
  const distance = 1 - Math.min(1, Math.max(0, factor));
  return 1 - darkness * distance * DEPTH_FALLOFF;
}

/**
 * How hard distance darkens things once the light goes.
 *
 * At midnight this takes the far hillside to about two thirds of the street's ambient —
 * enough to read as unlit ground behind a lit street, not so much that the ridge line
 * disappears and the sky loses its silhouette.
 */
const DEPTH_FALLOFF = 0.45;

export function ambientTintFor(entry: LightingProfileEntry): Rgb {
  const colour = hexToRgb(entry.ambientColour);
  const peak = Math.max(colour.r, colour.g, colour.b, 1);
  const scale = AMBIENT_FLOOR + (1 - AMBIENT_FLOOR) * Math.min(1, Math.max(0, entry.ambientIntensity));
  return {
    r: Math.round((colour.r / peak) * 255 * scale),
    g: Math.round((colour.g / peak) * 255 * scale),
    b: Math.round((colour.b / peak) * 255 * scale),
  };
}

export interface SkyGradientOptions {
  /** Palette colour ids, top of frame first. Two or more. */
  stops: readonly string[];
  /** Total tile height, native pixels. Defaults to the full viewport. */
  heightPx?: number;
  /**
   * Row the last stop lands on — the horizon.
   *
   * This is the area's *visual* horizon, and it is emphatically not its ground row: the
   * sky ends where the most distant silhouette begins. Everything below it holds the
   * last stop, because it is behind the skyline and the street anyway; what matters is
   * that the brightest sky meets the top of the silhouette exactly rather than a few
   * rows above or below it.
   */
  horizonPx: number;
}

/** Where each stop sits, top to bottom, in rows. */
export function skyGradientStopRows(stopCount: number, horizonPx: number): readonly number[] {
  if (stopCount < 2) return [0];
  const rows: number[] = [];
  for (let stop = 0; stop < stopCount; stop++) {
    const through = stop / (stopCount - 1);
    rows.push(Math.round(horizonPx * Math.pow(through, STOP_BIAS)));
  }
  return rows;
}

/**
 * The sky as palette colour ids, `[y][x]`, `SKY_DITHER_PX` columns wide.
 *
 * Deterministic and free of any random source: the dither is positional, so the same
 * options produce the same tile byte for byte, on the client and in a bake alike.
 */
export function skyGradientTile(options: SkyGradientOptions): readonly (readonly string[])[] {
  const { stops, horizonPx } = options;
  if (stops.length < 2) throw new Error('skyGradientTile: a sky needs at least two stops');
  const heightPx = options.heightPx ?? NATIVE_HEIGHT;
  const stopRows = skyGradientStopRows(stops.length, Math.max(1, horizonPx));

  const rows: string[][] = [];
  for (let y = 0; y < heightPx; y++) {
    const row: string[] = [];
    // Which pair of stops this row falls between.
    let upper = 0;
    while (upper < stops.length - 2 && y >= (stopRows[upper + 1] as number)) upper++;
    const fromRow = stopRows[upper] as number;
    const toRow = stopRows[upper + 1] as number;
    const span = Math.max(1, toRow - fromRow);
    const through = Math.min(1, Math.max(0, (y - fromRow) / span));

    for (let x = 0; x < SKY_DITHER_PX; x++) {
      // `+ 0.5` centres the threshold in its own step, so `through = 0` is purely the
      // upper stop and `through = 1` purely the lower one, with no stray pixel of the
      // wrong colour at either end of a band.
      const threshold =
        (((BAYER_4X4[y % SKY_DITHER_PX] as readonly number[])[x % SKY_DITHER_PX] as number) + 0.5) / 16;
      const index = y >= horizonPx ? stops.length - 1 : through > threshold ? upper + 1 : upper;
      row.push(stops[Math.min(stops.length - 1, index)] as string);
    }
    rows.push(row);
  }
  return rows;
}
