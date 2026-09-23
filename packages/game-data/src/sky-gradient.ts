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
import type { TimePhase } from './time-state.js';
import { createRng } from '@carstasy/utilities';
import { getPaletteColour, getRamp, hexToRgb, rampStepId } from './palette.js';
import type { Rgb } from './palette.js';
import { NATIVE_HEIGHT } from './constants.js';

/**
 * Width of the repeating dither tile, native pixels.
 *
 * The Bayer matrix's own period. A tile any narrower loses dither steps and bands
 * again; any wider is the same four columns written out twice.
 */
export const SKY_DITHER_PX = 8;

/**
 * Ordered-dither thresholds, 8x8 Bayer, in `0..63`.
 *
 * The classic recursive matrix. What matters about it is that the values are a
 * permutation of `0..n-1` arranged so that any threshold level scatters its pixels as
 * evenly as possible — which is why it reads as a tone rather than as a pattern.
 *
 * **It was 4x4, and that is what banded the sky.** Sixteen threshold levels can express
 * sixteen mixes of two neighbouring stops, so a transition spread over a tall frame moves
 * to the next mix only every `rows / 16` rows — which at 1080 rows and six stops is a new
 * step about every eleven rows, and eleven-row steps across the largest area of the
 * screen are stripes. Nobody noticed at 720 rows because the steps were seven rows and
 * the sky was two thirds the height; doubling the frame doubled the width of every band
 * in it.
 *
 * Sixty-four levels put a step about every three rows, which is under what the eye
 * resolves as a boundary at this scale. The cost is that the repeating tile is eight
 * columns rather than four, which nothing cares about: the renderer paints one period per
 * row and doubles it out across the frame with `copyWithin` either way.
 */
const BAYER_8X8: readonly (readonly number[])[] = Object.freeze([
  Object.freeze([0, 32, 8, 40, 2, 34, 10, 42]),
  Object.freeze([48, 16, 56, 24, 50, 18, 58, 26]),
  Object.freeze([12, 44, 4, 36, 14, 46, 6, 38]),
  Object.freeze([60, 28, 52, 20, 62, 30, 54, 22]),
  Object.freeze([3, 35, 11, 43, 1, 33, 9, 41]),
  Object.freeze([51, 19, 59, 27, 49, 17, 57, 25]),
  Object.freeze([15, 47, 7, 39, 13, 45, 5, 37]),
  Object.freeze([63, 31, 55, 23, 61, 29, 53, 21]),
]);

/** How many distinct mixes the matrix can express. */
const BAYER_LEVELS = SKY_DITHER_PX * SKY_DITHER_PX;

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
   * Nine stops for the dark states rather than six, and the count is the whole
   * difference between a night sky and a set of stripes.
   *
   * The daylight profiles get away with six because neighbouring `sky_day` steps are a
   * few percent apart in hue — dither two of them together across ten rows and the eye
   * reads a smooth ramp. The dark states have further to travel: from a near-black
   * zenith down to a lit horizon is a long way in both value *and* saturation, and six
   * stops spread over the sixty rows above the ridgeline gave each transition ten rows
   * to cross it. What that produced was the thing this is the second attempt at fixing —
   * a flat black upper sky meeting a single saturated band at the bottom, with almost
   * nothing in between.
   *
   * So the middle of the ramp is filled in rather than the ends being moved. `ink` holds
   * the top, then `glass` — which is a dark slate blue, borrowed for its colour the same
   * way the old amber glow borrowed the streetlamps' own ramp — carries the sky through
   * the middle, and only the last stops reach the saturated end. The result climbs in
   * both brightness and saturation the whole way down instead of jumping once.
   *
   * The rule the earlier version got right and this keeps: **one hue family at a time**.
   * Night runs ink to slate to blue, which is one hue gaining saturation; midnight runs
   * ink to slate and then turns violet only in its last stops. Three hues in twenty rows
   * is what read as a rainbow the first time, and adding stops is not a licence to add
   * colours — the extra purples and indigos here are all *dithered* out of neighbouring
   * stops rather than named.
   *
   * Night is the brighter of the two and midnight the quieter, which is why night ends
   * on `accent_blue_01` and midnight two steps darker on `sky_warm_00`: the sodium glow
   * off the streets is strongest while the city is still awake, and by midnight what is
   * left is high haze, which reads violet and dim.
   */
  night: [
    'ink_00',
    'ink_00',
    'ink_01',
    'ink_02',
    'glass_00',
    'glass_01',
    'accent_blue_00',
    'accent_blue_00',
    'accent_blue_01',
  ],
  /*
   * Midnight's pollution is **purple, not orange**, and that is the one place the two
   * dark states genuinely differ rather than differing by brightness alone. The sodium
   * glow off the streets is strongest while the city is still awake; by midnight what
   * is left is the high haze, which reads violet. It also fixes a mismatch: the clouds
   * were tinted `sky_warm_00` at midnight while the sky behind them glowed amber, so
   * the two halves of the same light disagreed.
   */
  midnight: [
    'ink_00',
    'ink_00',
    'ink_00',
    'ink_01',
    'ink_02',
    'glass_00',
    'glass_01',
    'sky_warm_00',
    'sky_warm_00',
  ],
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
 * only by the city underneath. The dark states take their colour from **the sky's own
 * profile**, which is a rule and not a coincidence: the clouds and the sky are two halves
 * of the same light, and picking them independently is how midnight once ended up with
 * amber clouds under a violet sky.
 *
 * Which stop of it, though, is the part that was wrong. They took the *glow* stop — the
 * last one, at the horizon, the rim directly above the city and the brightest thing in a
 * night frame. The cloud bank does not hang at the horizon; it sits at the top of the
 * frame (`yOffsetPx: 4`), where the sky is nearly black. Painting it the horizon's colour
 * lit the highest, most distant thing in the picture with the light belonging to the
 * lowest, nearest part of it, and the bank came out glowing.
 *
 * So each dark state takes the stop from **its own ramp at roughly cloud height** —
 * `glass_01` at night, a step darker at midnight — which is the same rule applied at the
 * right altitude, and reads as what it is: a dark bank with the city's colour in it,
 * against a black sky it is still clearly visible against.
 *
 * There was briefly a per-state brightness scale here as well. It went too far — a cloud
 * you cannot quite see is not a moodier cloud, it is a missing one — and picking the
 * right stop instead is the same idea at a size the palette itself bounds.
 */
const CLOUD_TINTS: Readonly<Record<TimeState, string>> = {
  dawn: 'sky_warm_03',
  morning: 'white_01',
  noon: 'white_02',
  afternoon: 'sand_04',
  sunset: 'sky_warm_04',
  evening: 'sky_warm_02',
  night: 'glass_01',
  midnight: 'glass_00',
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

/**
 * How many steps the crossfade between two skies is quantised to.
 *
 * The temporal dither has sixteen thresholds, so a blend finer than a sixteenth changes
 * no pixel at all — and eight is the point where the *renderer* stops repainting a
 * texture nobody can see the difference in. It is exported because the client gates its
 * repaint on exactly this step: rebuilding the sky is the one expensive thing a
 * transition does, and this is the number that decides how often.
 */
export const SKY_BLEND_STEPS = 8;

/** Snap a crossfade to the step the tile actually renders at. */
export function skyBlendStep(blend: number): number {
  return Math.round(Math.min(1, Math.max(0, blend)) * SKY_BLEND_STEPS);
}

export interface SkyGradientOptions {
  /** Palette colour ids, top of frame first. Two or more. */
  stops: readonly string[];
  /**
   * The sky being crossfaded *toward*, and how far along, `0..1`.
   *
   * Omit both for a sky sitting exactly on one time state.
   *
   * **The crossfade is a second ordered dither, not a colour blend**, and that is the
   * only way it could work here. Mixing `ink_00` a third of the way toward `sky_day_02`
   * invents a colour that is on no ramp in the palette, and doing it across the largest
   * surface on screen would put a few hundred off-palette colours in a frame that is
   * otherwise strictly on it (invariant 8). So the two skies are computed independently
   * — each still resolving to one palette id per pixel — and a threshold decides which
   * of the two that pixel takes. Every pixel stays a palette colour, every edge stays
   * hard, and the eye reads a dissolve for the same reason it reads the vertical dither
   * as a ramp.
   *
   * It uses the same Bayer matrix rotated by two cells. Rotating matters: sampled at the
   * same cell as the vertical dither, the two decisions correlate, and the pixels that
   * switch sky are exactly the pixels already at a band edge — which reads as the bands
   * crawling rather than as a dissolve.
   */
  blendStops?: readonly string[];
  blend?: number;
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

  const blend = skyBlendStep(options.blend ?? 0) / SKY_BLEND_STEPS;
  // A crossfade with nothing to fade to, or one that has not started, is one sky.
  const toStops = blend > 0 && options.blendStops !== undefined ? options.blendStops : null;
  if (toStops !== null && toStops.length < 2) {
    throw new Error('skyGradientTile: a sky needs at least two stops');
  }

  const plan = skyGradientPlan(stops, horizonPx);
  const toPlan = toStops === null ? null : skyGradientPlan(toStops, horizonPx);

  const rows: string[][] = [];
  for (let y = 0; y < heightPx; y++) {
    const row: string[] = [];
    const bayer = BAYER_8X8[y % SKY_DITHER_PX] as readonly number[];
    for (let x = 0; x < SKY_DITHER_PX; x++) {
      // `+ 0.5` centres the threshold in its own step, so `through = 0` is purely the
      // upper stop and `through = 1` purely the lower one, with no stray pixel of the
      // wrong colour at either end of a band.
      const threshold = ((bayer[x] as number) + 0.5) / BAYER_LEVELS;
      if (toPlan !== null) {
        /*
         * The crossfade threshold, from the same matrix four cells along in both axes.
         * Both dithers keep a period of `SKY_DITHER_PX` in x, which is what lets the
         * whole sky stay one narrow tile no matter what it is fading between.
         */
        const across =
          (((BAYER_8X8[(y + 4) % SKY_DITHER_PX] as readonly number[])[
            (x + 4) % SKY_DITHER_PX
          ] as number) +
            0.5) /
          BAYER_LEVELS;
        if (blend > across) {
          row.push(skyPixel(toPlan, y, horizonPx, threshold));
          continue;
        }
      }
      row.push(skyPixel(plan, y, horizonPx, threshold));
    }
    rows.push(row);
  }
  return rows;
}

/** One sky's stops with the rows they land on — everything a pixel lookup needs. */
interface SkyPlan {
  stops: readonly string[];
  stopRows: readonly number[];
}

function skyGradientPlan(stops: readonly string[], horizonPx: number): SkyPlan {
  return { stops, stopRows: skyGradientStopRows(stops.length, Math.max(1, horizonPx)) };
}

/** The palette id one sky puts at a row, given the vertical dither's threshold. */
function skyPixel(plan: SkyPlan, y: number, horizonPx: number, threshold: number): string {
  const { stops, stopRows } = plan;
  // Which pair of stops this row falls between.
  let upper = 0;
  while (upper < stops.length - 2 && y >= (stopRows[upper + 1] as number)) upper++;
  const fromRow = stopRows[upper] as number;
  const toRow = stopRows[upper + 1] as number;
  const span = Math.max(1, toRow - fromRow);
  const through = Math.min(1, Math.max(0, (y - fromRow) / span));
  const index = y >= horizonPx ? stops.length - 1 : through > threshold ? upper + 1 : upper;
  return stops[Math.min(stops.length - 1, index)] as string;
}

// ---------------------------------------------------------------------------
// Stars
// ---------------------------------------------------------------------------

/**
 * How many stars a state's sky carries, and how bright the brightest of them get.
 *
 * Only the two genuinely dark states. Los Angeles is not a dark-sky site — from a lit
 * boulevard you get the brighter constellations and nothing else, which is what the low
 * counts are — and dawn, sunset and evening all still have enough light in the sky that
 * a star drawn in them reads as a stuck pixel rather than as a star.
 */
const STAR_COUNTS: Partial<Readonly<Record<TimeState, number>>> = {
  night: 70,
  midnight: 110,
};

/** A star: where it goes and which palette colour it is drawn in. */
export interface SkyStar {
  x: number;
  y: number;
  colourId: string;
}

export interface SkyStarOptions {
  /** Where the light is on the day ring; both ends contribute their own stars. */
  phase: TimePhase;
  /** Width to scatter across — the sky texture's own width, not the dither period. */
  widthPx: number;
  /** Row the sky's glow reaches; nothing is scattered below it. */
  horizonPx: number;
}

/**
 * The stars for a state, as positions and palette ids.
 *
 * Pure and seeded from the state's own name, so the same sky comes back every time it is
 * repainted — a star field that reshuffles whenever the hour ticks over reads as static
 * on a television, and repainting happens on every time-state change.
 *
 * Two things stop this looking like scattered noise:
 *
 * - **Nothing near the horizon.** A star's chance of being drawn falls off toward the
 *   glow, because that is where a real one is washed out, and because the hills are
 *   there anyway. The scatter is over the rows above `horizonPx` only, biased upward.
 * - **A brightness mix, weighted dim.** Mostly `neutral`, a few `white`. A uniform field
 *   of identical bright dots is the thing that reads as noise; the eye finds
 *   constellations in a field with a range in it.
 *
 * Returned as data rather than drawn here for the same reason the gradient is: this
 * package holds the palette arithmetic and something else owns the texture.
 */
export function skyStars(options: SkyStarOptions): readonly SkyStar[] {
  const { from, to, blend } = options.phase;
  /*
   * **Stars come out one at a time, and that is the whole of the crossfade.**
   *
   * The field for a state is a deterministic list, so taking a prefix of it is a smaller
   * field of the same stars in the same places — never a reshuffle. Evening carries none
   * and night carries seventy, so an evening deepening into night walks that prefix from
   * zero to seventy over the segment, which is exactly what dusk does. Fading the whole
   * field's *alpha* instead would need a second texture and would put grey pixels in a
   * sky that has none; dropping stars needs neither.
   *
   * Both ends contribute, so night into midnight thickens rather than swapping fields.
   */
  const stars = [
    ...starsFor(from, options).slice(0, starCount(from, 1 - blend)),
    ...starsFor(to, options).slice(0, starCount(to, blend)),
  ];
  return stars;
}

/** How many of a state's stars are drawn at a given share of it. */
function starCount(state: TimeState, share: number): number {
  return Math.round((STAR_COUNTS[state] ?? 0) * Math.min(1, Math.max(0, share)));
}

function starsFor(state: TimeState, options: SkyStarOptions): readonly SkyStar[] {
  const count = STAR_COUNTS[state] ?? 0;
  if (count === 0) return [];

  const rng = createRng(`carstasy.sky.stars.${state}`);
  const ceiling = Math.max(1, Math.round(options.horizonPx));
  const stars: SkyStar[] = [];

  for (let index = 0; index < count; index++) {
    const x = rng.int(0, Math.max(0, options.widthPx - 1));
    /*
     * Squaring the roll pushes the scatter toward the top of the sky. A flat scatter put
     * as many stars in the ten rows above the ridgeline as in the forty above that,
     * where the glow is brightest and a real sky has none.
     */
    const through = rng.nextFloat() ** 2;
    const y = Math.round(through * (ceiling - 2));
    // Dim by default; the bright ones are what give the field its depth, and there are
    // few of them for the same reason.
    const roll = rng.nextFloat();
    const colourId = roll > 0.92 ? 'white_01' : roll > 0.72 ? 'white_00' : 'neutral_03';
    stars.push({ x, y, colourId });
  }

  return stars;
}
