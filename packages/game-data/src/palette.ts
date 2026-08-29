/**
 * Palette loader and typed accessors.
 *
 * All pixel art draws from `palette.json`. Off-palette colours fail asset validation
 * (CLAUDE.md §5) — that is what keeps procedurally generated, hand-drawn and
 * AI-generated art looking like one game. Lighting and weather variation is a
 * runtime operation, never a new palette entry.
 */

import paletteData from './palette.json';

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface PaletteColour extends Rgb {
  /** `<ramp>_<index>`, e.g. `asphalt_02`. */
  id: string;
  /** Lowercase `#rrggbb`. */
  hex: string;
  ramp: string;
  /** Position in the ramp, `0` darkest. */
  index: number;
}

/**
 * A ramp is either a **shade** ramp, ordered dark to light so generators can shade by
 * stepping the index, or a **semantic** ramp whose entries are distinct meanings
 * (danger, caution, success) with no ordering between them. Only shade ramps may be
 * stepped for highlights and shadows.
 */
export type RampKind = 'shade' | 'semantic';

export interface PaletteRamp {
  name: string;
  kind: RampKind;
  description: string;
  colours: readonly PaletteColour[];
}

// ---------------------------------------------------------------------------
// Colour conversion
// ---------------------------------------------------------------------------

const HEX_PATTERN = /^#[0-9a-f]{6}$/;

/** Parse `#rrggbb`. Throws on anything else — silent coercion hides asset bugs. */
export function hexToRgb(hex: string): Rgb {
  const normalized = hex.toLowerCase();
  if (!HEX_PATTERN.test(normalized)) {
    throw new Error(`Invalid hex colour "${hex}": expected #rrggbb`);
  }
  const value = Number.parseInt(normalized.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

/** Format as lowercase `#rrggbb`. Channels are clamped and rounded. */
export function rgbToHex(rgb: Rgb): string {
  const channel = (value: number): string => {
    const clamped = value < 0 ? 0 : value > 255 ? 255 : Math.round(value);
    return clamped.toString(16).padStart(2, '0');
  };
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

interface RawRamp {
  kind: RampKind;
  description: string;
  colours: string[];
}

const rawRamps = paletteData.ramps as unknown as Record<string, RawRamp>;

const rampsByName = new Map<string, PaletteRamp>();
const coloursById = new Map<string, PaletteColour>();
const coloursByHex = new Map<string, PaletteColour>();

for (const [rampName, raw] of Object.entries(rawRamps)) {
  const colours: PaletteColour[] = raw.colours.map((hex, index) => {
    const normalized = hex.toLowerCase();
    const colour: PaletteColour = {
      id: `${rampName}_${String(index).padStart(2, '0')}`,
      hex: normalized,
      ramp: rampName,
      index,
      ...hexToRgb(normalized),
    };
    return colour;
  });

  const ramp: PaletteRamp = Object.freeze({
    name: rampName,
    kind: raw.kind,
    description: raw.description,
    colours: Object.freeze(colours),
  });
  rampsByName.set(rampName, ramp);

  for (const colour of colours) {
    Object.freeze(colour);
    coloursById.set(colour.id, colour);
    // A hex may legitimately appear in more than one ramp; first wins for lookup.
    if (!coloursByHex.has(colour.hex)) coloursByHex.set(colour.hex, colour);
  }
}

export const PALETTE_NAME: string = paletteData.name;
export const PALETTE_VERSION: number = paletteData.version;

/** Every ramp name, in declaration order. */
export const RAMP_NAMES: readonly string[] = Object.freeze([...rampsByName.keys()]);

/** Ramps that are ordered dark to light and may be stepped for shading. */
export const SHADE_RAMP_NAMES: readonly string[] = Object.freeze(
  [...rampsByName.values()].filter((ramp) => ramp.kind === 'shade').map((ramp) => ramp.name),
);

/** Every colour, flattened. */
export const PALETTE_COLOURS: readonly PaletteColour[] = Object.freeze([...coloursById.values()]);

/** Every palette hex, for fast membership tests during validation. */
export const PALETTE_HEX_SET: ReadonlySet<string> = Object.freeze(new Set(coloursByHex.keys())) as ReadonlySet<string>;

// ---------------------------------------------------------------------------
// Accessors
// ---------------------------------------------------------------------------

/** Look up a ramp by name. Throws if it does not exist. */
export function getRamp(name: string): PaletteRamp {
  const ramp = rampsByName.get(name);
  if (ramp === undefined) {
    throw new Error(`Unknown palette ramp "${name}". Available: ${RAMP_NAMES.join(', ')}`);
  }
  return ramp;
}

/**
 * Look up one step of a ramp.
 *
 * The index is clamped rather than wrapped: shading code routinely asks for
 * `index + 1` at the top of a ramp, and holding the lightest step is the correct
 * answer, whereas wrapping to the darkest would silently corrupt the art.
 */
export function rampColour(name: string, index: number): PaletteColour {
  const { colours } = getRamp(name);
  const clamped = index < 0 ? 0 : index >= colours.length ? colours.length - 1 : index;
  return colours[clamped] as PaletteColour;
}

/**
 * The colour *id* for a ramp step, clamped to the ramp's length.
 *
 * Generators draw across ramps of different lengths — `stucco` has five steps and
 * `concrete` six — so a hardcoded `"stucco_05"` is a crash waiting for whichever style
 * gets used first. Asking for a step by number and letting it clamp turns that into a
 * slightly darker pixel instead.
 */
export function rampStepId(name: string, index: number): string {
  const { colours } = getRamp(name);
  const clamped = index < 0 ? 0 : index >= colours.length ? colours.length - 1 : index;
  return `${name}_${String(clamped).padStart(2, '0')}`;
}

/**
 * The colour id a fraction of the way along a ramp, `0` darkest to `1` lightest.
 *
 * How a generator says "the light one" without knowing how many steps the ramp has,
 * which is the only way one drawing routine can serve stucco, brick and concrete
 * alike.
 */
export function rampToneId(name: string, tone: number): string {
  const { colours } = getRamp(name);
  const clamped = tone < 0 ? 0 : tone > 1 ? 1 : tone;
  return rampStepId(name, Math.round(clamped * (colours.length - 1)));
}

/** Look up a colour by `<ramp>_<index>` id. Throws if it does not exist. */
export function getPaletteColour(id: string): PaletteColour {
  const colour = coloursById.get(id);
  if (colour === undefined) throw new Error(`Unknown palette colour id "${id}"`);
  return colour;
}

/** Look up by hex, or `undefined` when the colour is not on the palette. */
export function findPaletteColourByHex(hex: string): PaletteColour | undefined {
  return coloursByHex.get(hex.toLowerCase());
}

/** Whether a hex string is on the palette. */
export function isPaletteHex(hex: string): boolean {
  return coloursByHex.has(hex.toLowerCase());
}

/** Whether an RGB triple is on the palette. */
export function isPaletteRgb(rgb: Rgb): boolean {
  return isPaletteHex(rgbToHex(rgb));
}

/**
 * Closest palette colour by squared distance in a luma-weighted RGB space.
 *
 * Used by the validator to say "you used #3f4754, did you mean asphalt_03?" and by
 * asset importers to quantize incoming art onto the palette. Weights approximate
 * human luminance sensitivity so the suggestion matches perceived brightness rather
 * than raw channel distance.
 */
export function nearestPaletteColour(rgb: Rgb): PaletteColour {
  let best = PALETTE_COLOURS[0] as PaletteColour;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const colour of PALETTE_COLOURS) {
    const dr = colour.r - rgb.r;
    const dg = colour.g - rgb.g;
    const db = colour.b - rgb.b;
    const distance = 2 * dr * dr + 4 * dg * dg + 3 * db * db;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = colour;
    }
  }
  return best;
}

/** Perceived luminance, `0..255`. Used to order ramps and pick contrasting UI text. */
export function luminance(rgb: Rgb): number {
  return 0.2126 * rgb.r + 0.7152 * rgb.g + 0.0722 * rgb.b;
}

/**
 * Step `steps` lighter (or darker, when negative) within a shade ramp.
 *
 * Rejects semantic ramps: stepping from "danger" toward "caution" is meaningless and
 * would produce art whose colours drift by accident.
 */
export function shadeStep(colour: PaletteColour, steps: number): PaletteColour {
  const ramp = getRamp(colour.ramp);
  if (ramp.kind !== 'shade') {
    throw new Error(
      `Cannot shade-step "${colour.id}": ramp "${ramp.name}" is semantic, not a shade ramp`,
    );
  }
  return rampColour(ramp.name, colour.index + steps);
}
