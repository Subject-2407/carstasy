/**
 * The light between two keyframes.
 *
 * `sky-gradient.ts` answers what the world looks like *at* a time state; this answers
 * what it looks like between two of them, which is where the world actually spends
 * almost all of its time. The split is the same one as everywhere else in this package:
 * a region authors eight keyframes because eight is what a person can tune, and nothing
 * downstream should have to know that the number is eight.
 *
 * ## Why this is not in the scene
 *
 * Because the next region needs it too, and because there is exactly one description of
 * the world's light (invariant 6). A scene that lerped its own ambient would be a second
 * place the hour is decided, and the sky and the streetlights disagreeing about the hour
 * is the specific failure that invariant exists to prevent. The scene asks for a
 * `LightingSample` and applies it; it never interpolates anything itself.
 *
 * ## What can be blended, and what cannot
 *
 * Colours and intensities blend numerically — they are numbers and the answer is a
 * number. Two things are not:
 *
 * - **The sky** is a list of palette ids, and a blend of two palette ids is not a
 *   palette id. So the sample carries the *phase* and the sky dithers between the two
 *   profiles itself (`skyGradientTile`'s `blendStops`).
 * - **`artificialLightsOn` is a boolean**, and lerping it across a whole keyframe
 *   interval is wrong rather than merely crude: afternoon runs to sunset over five
 *   hours, so a straight lerp has the streetlights at half strength in broad daylight at
 *   half past three. See `LIGHT_SWITCH_WINDOW`.
 */

import type { LightingProfileEntry, TimeState } from '@carstasy/shared-types';
import { clamp01, lerp } from '@carstasy/utilities';
import type { Rgb } from './palette.js';
import { getPaletteColour, hexToRgb, rgbToHex } from './palette.js';
import { ambientTintFor, cloudTintFor } from './sky-gradient.js';
import type { TimePhase } from './time-state.js';

/** A region's eight keyframes. Structurally a `Region['lightingProfile']`. */
export type LightingProfile = Readonly<Record<TimeState, LightingProfileEntry>>;

/**
 * How much of a keyframe interval the lamps take to come on, at the end of it.
 *
 * The profile's `artificialLightsOn` is authored intent — Los Angeles says its lamps are
 * lit at sunset and dark in the afternoon, and both of those must stay true — so the
 * fade is confined to a window against the boundary rather than spread across the
 * interval. Lights coming *on* ramp over the last part of the interval before the state
 * that has them on; lights going *off* ramp over the first part after it. Dusk, in other
 * words, and dawn, rather than a dimmer turned through the whole afternoon.
 */
const LIGHT_SWITCH_WINDOW = 0.3;

/** Everything time-dependent, resolved to numbers a renderer can apply directly. */
export interface LightingSample {
  /** Where on the day ring this is. The sky needs both ends, not a blend. */
  phase: TimePhase;
  /**
   * The two keyframes' entries blended.
   *
   * Carried as an entry rather than as loose numbers so anything that already takes one
   * — `depthShadeFor`, and whatever P4-T4 replaces it with — works on a blended light
   * without being taught about phases.
   */
  entry: LightingProfileEntry;
  /** The multiply tint standing in for ambient light. */
  ambient: Rgb;
  /** What the cloud bank is tinted, blended between the two keyframes' own tints. */
  cloudTint: Rgb;
  /** `0..1`. How far the artificial lights have come up. */
  artificialLight: number;
}

/** Blend two colours written as hex, and give the answer back as hex. */
function lerpHex(from: string, to: string, t: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  return rgbToHex({
    r: Math.round(lerp(a.r, b.r, t)),
    g: Math.round(lerp(a.g, b.g, t)),
    b: Math.round(lerp(a.b, b.b, t)),
  });
}

function lerpRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return {
    r: Math.round(lerp(a.r, b.r, t)),
    g: Math.round(lerp(a.g, b.g, t)),
    b: Math.round(lerp(a.b, b.b, t)),
  };
}

/**
 * How far up the artificial lights are, across a boundary they switch at.
 *
 * Constant when both ends agree, which is most of the day. Where they disagree it is a
 * ramp inside `LIGHT_SWITCH_WINDOW` of the boundary — pinned to the end that has them
 * on, so the state the author marked lit is fully lit for the whole of its own segment.
 */
export function artificialLightLevel(
  from: LightingProfileEntry,
  to: LightingProfileEntry,
  blend: number,
): number {
  const t = clamp01(blend);
  if (from.artificialLightsOn === to.artificialLightsOn) return from.artificialLightsOn ? 1 : 0;
  return to.artificialLightsOn
    ? clamp01((t - (1 - LIGHT_SWITCH_WINDOW)) / LIGHT_SWITCH_WINDOW)
    : 1 - clamp01(t / LIGHT_SWITCH_WINDOW);
}

/** Blend two keyframe entries. `artificialLightsOn` reports whether *any* light is up. */
export function lerpLightingEntry(
  from: LightingProfileEntry,
  to: LightingProfileEntry,
  blend: number,
): LightingProfileEntry {
  const t = clamp01(blend);
  return {
    ambientColour: lerpHex(from.ambientColour, to.ambientColour, t),
    ambientIntensity: lerp(from.ambientIntensity, to.ambientIntensity, t),
    worldLightColour: lerpHex(from.worldLightColour, to.worldLightColour, t),
    worldLightIntensity: lerp(from.worldLightIntensity, to.worldLightIntensity, t),
    artificialLightsOn: artificialLightLevel(from, to, t) > 0,
  };
}

/**
 * The world's light at a point on the day ring, from a region's own eight keyframes.
 *
 * The one function the renderer calls. Everything it returns is either a number or a
 * phase; nothing in it knows what a Phaser tint is, which is what lets the same call
 * light an offline preview render and, later, a server-side check.
 */
export function sampleLighting(profile: LightingProfile, phase: TimePhase): LightingSample {
  const from = profile[phase.from];
  const to = profile[phase.to];
  const blend = clamp01(phase.blend);
  const entry = lerpLightingEntry(from, to, blend);

  return {
    phase,
    entry,
    ambient: ambientTintFor(entry),
    cloudTint: lerpRgb(
      getPaletteColour(cloudTintFor(phase.from)),
      getPaletteColour(cloudTintFor(phase.to)),
      blend,
    ),
    artificialLight: artificialLightLevel(from, to, blend),
  };
}

/**
 * How coarsely a blended light is rounded before anything is repainted with it.
 *
 * A continuous ambient means a continuously *changing* ambient, and the two consumers
 * that cost real time — re-tinting every object in every resident chunk, and rebuilding
 * the sky — would otherwise run on every frame of every transition. Quantising the
 * colour is a better gate than quantising the clock: two keyframes that happen to share
 * an ambient cost nothing to cross, and a fast transition through several keyframes
 * still only repaints when the light has actually moved.
 *
 * Four is below the threshold where a step is visible as a step on a 24-bit display, and
 * takes a full dusk from a few hundred repaints to a few dozen.
 */
export const AMBIENT_QUANTUM = 4;

/** Round a light to `AMBIENT_QUANTUM`, so "has the light changed" is a cheap question. */
export function quantiseRgb(colour: Rgb): Rgb {
  const snap = (value: number): number =>
    Math.min(255, Math.round(value / AMBIENT_QUANTUM) * AMBIENT_QUANTUM);
  return { r: snap(colour.r), g: snap(colour.g), b: snap(colour.b) };
}
