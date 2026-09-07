import { describe, expect, it } from 'vitest';
import { TIME_STATES, TimeState } from '@carstasy/shared-types';
import type { LightingProfileEntry } from '@carstasy/shared-types';
import {
  AMBIENT_QUANTUM,
  artificialLightLevel,
  lerpLightingEntry,
  quantiseRgb,
  sampleLighting,
} from '../src/lighting.js';
import type { LightingProfile } from '../src/lighting.js';
import { timePhaseAt, timeStateIndex } from '../src/time-state.js';
import { getPaletteColour, hexToRgb } from '../src/palette.js';
import { ambientTintFor, cloudTintFor } from '../src/sky-gradient.js';

/**
 * A profile shaped like a real region's: bright in the middle of the day, dark at the
 * ends, lamps on for the four dark states. The numbers are Los Angeles', because the
 * awkward case this file exists to pin down — a five-hour afternoon running into a lit
 * sunset — is a property of where the keyframes fall and not of the colours.
 */
const entry = (
  ambientColour: string,
  ambientIntensity: number,
  artificialLightsOn: boolean,
): LightingProfileEntry => ({
  ambientColour,
  ambientIntensity,
  worldLightColour: ambientColour,
  worldLightIntensity: ambientIntensity,
  artificialLightsOn,
});

const PROFILE: LightingProfile = {
  dawn: entry('#7a6a8a', 0.45, true),
  morning: entry('#b8c4d6', 0.8, false),
  noon: entry('#d6e2f0', 1, false),
  afternoon: entry('#ddd6c8', 0.92, false),
  sunset: entry('#c4906a', 0.7, true),
  evening: entry('#7a3a55', 0.4, true),
  night: entry('#2c3a52', 0.22, true),
  midnight: entry('#1e2838', 0.16, true),
};

const at = (position: number) => sampleLighting(PROFILE, timePhaseAt(position));

describe('sampleLighting', () => {
  it('is the keyframe itself when it sits on one', () => {
    for (const state of TIME_STATES) {
      const sample = at(timeStateIndex(state));
      expect(sample.entry, state).toEqual({ ...PROFILE[state], artificialLightsOn: sample.entry.artificialLightsOn });
      expect(sample.ambient, state).toEqual(ambientTintFor(PROFILE[state]));
      const cloud = getPaletteColour(cloudTintFor(state));
      // Channels only: a sample carries an `Rgb`, not the palette entry it came from.
      expect(sample.cloudTint, state).toEqual({ r: cloud.r, g: cloud.g, b: cloud.b });
    }
  });

  it('never jumps, at any point in the day including the wrap', () => {
    /*
     * The whole point of the file. Sampled every hundredth of a keyframe across a full
     * ring, no channel of the ambient may move more than a couple of steps between one
     * sample and the next — a bigger jump than that is a visible edge on screen, which
     * is what a step function of eight states was.
     */
    let previous = at(0).ambient;
    for (let position = 0.01; position <= 8; position += 0.01) {
      const ambient = at(position).ambient;
      for (const channel of ['r', 'g', 'b'] as const) {
        const step = Math.abs(ambient[channel] - previous[channel]);
        expect(step, `${channel} at ${position.toFixed(2)}`).toBeLessThan(4);
      }
      previous = ambient;
    }
  });

  it('closes the ring, so midnight runs into dawn as smoothly as anywhere else', () => {
    const before = at(7.99).ambient;
    const after = at(0.01).ambient;
    for (const channel of ['r', 'g', 'b'] as const) {
      expect(Math.abs(after[channel] - before[channel])).toBeLessThan(8);
    }
  });

  it('moves the cloud bank with the sky rather than independently', () => {
    // Two halves of the same light: the failure this guards is a midnight that had amber
    // clouds under a violet sky.
    const half = at(timeStateIndex(TimeState.Night) + 0.5).cloudTint;
    const night = getPaletteColour(cloudTintFor(TimeState.Night));
    const midnight = getPaletteColour(cloudTintFor(TimeState.Midnight));
    for (const channel of ['r', 'g', 'b'] as const) {
      const low = Math.min(night[channel], midnight[channel]);
      const high = Math.max(night[channel], midnight[channel]);
      expect(half[channel]).toBeGreaterThanOrEqual(low);
      expect(half[channel]).toBeLessThanOrEqual(high);
    }
  });
});

describe('artificialLightLevel', () => {
  it('leaves the lamps alone where both keyframes agree', () => {
    for (const blend of [0, 0.25, 0.5, 0.75, 1]) {
      expect(artificialLightLevel(PROFILE.night, PROFILE.midnight, blend)).toBe(1);
      expect(artificialLightLevel(PROFILE.morning, PROFILE.noon, blend)).toBe(0);
    }
  });

  it('does not light the street in the middle of the afternoon', () => {
    /*
     * The reason the switch is a window against the boundary and not a lerp across the
     * interval. Afternoon runs to sunset over five hours; a straight lerp has every
     * streetlight in the district at half strength in broad daylight at half past three.
     */
    for (const blend of [0, 0.25, 0.5]) {
      expect(artificialLightLevel(PROFILE.afternoon, PROFILE.sunset, blend)).toBe(0);
    }
    expect(artificialLightLevel(PROFILE.afternoon, PROFILE.sunset, 1)).toBe(1);
  });

  it('has the lamps fully up by the time the lit state begins', () => {
    // Authored intent stays true: the region says its lamps are on at sunset, so sunset
    // is fully lit for the whole of its own segment.
    expect(artificialLightLevel(PROFILE.afternoon, PROFILE.sunset, 1)).toBe(1);
    expect(artificialLightLevel(PROFILE.sunset, PROFILE.evening, 0)).toBe(1);
  });

  it('lets them down over the start of the interval they go out in', () => {
    expect(artificialLightLevel(PROFILE.dawn, PROFILE.morning, 0)).toBe(1);
    expect(artificialLightLevel(PROFILE.dawn, PROFILE.morning, 0.5)).toBe(0);
    expect(artificialLightLevel(PROFILE.dawn, PROFILE.morning, 1)).toBe(0);
  });

  it('only ever moves one way across a boundary', () => {
    let previous = 0;
    for (let blend = 0; blend <= 1; blend += 0.02) {
      const level = artificialLightLevel(PROFILE.afternoon, PROFILE.sunset, blend);
      expect(level).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(level).toBeGreaterThanOrEqual(0);
      expect(level).toBeLessThanOrEqual(1);
      previous = level;
    }
  });
});

describe('lerpLightingEntry', () => {
  it('gives back each end exactly, so a keyframe is never approximated', () => {
    expect(lerpLightingEntry(PROFILE.noon, PROFILE.sunset, 0)).toEqual({
      ...PROFILE.noon,
      artificialLightsOn: false,
    });
    expect(lerpLightingEntry(PROFILE.noon, PROFILE.sunset, 1)).toEqual({
      ...PROFILE.sunset,
      artificialLightsOn: true,
    });
  });

  it('keeps every colour a real hex the rest of the engine can parse', () => {
    for (let blend = 0; blend <= 1; blend += 0.1) {
      const blended = lerpLightingEntry(PROFILE.sunset, PROFILE.evening, blend);
      expect(blended.ambientColour).toMatch(/^#[0-9a-f]{6}$/);
      const rgb = hexToRgb(blended.ambientColour);
      for (const channel of ['r', 'g', 'b'] as const) {
        expect(Number.isInteger(rgb[channel])).toBe(true);
      }
    }
  });
});

describe('quantiseRgb', () => {
  it('never moves a channel further than the step it rounds to', () => {
    expect(AMBIENT_QUANTUM).toBeGreaterThan(1);
    for (let value = 0; value <= 255; value++) {
      const snapped = quantiseRgb({ r: value, g: value, b: value }).r;
      expect(Math.abs(snapped - value), String(value)).toBeLessThanOrEqual(AMBIENT_QUANTUM);
      expect(snapped).toBeGreaterThanOrEqual(0);
      expect(snapped).toBeLessThanOrEqual(255);
    }
  });

  it('is idempotent, which is what makes it usable as a gate', () => {
    // The gate compares this frame's quantised light against the last one it drew. If
    // quantising twice could move, a settled light would re-tint the district forever.
    for (let value = 0; value <= 255; value++) {
      const once = quantiseRgb({ r: value, g: value, b: value });
      expect(quantiseRgb(once), String(value)).toEqual(once);
    }
  });

  it('leaves full daylight full', () => {
    /*
     * 255 rounds *up* to 256, which as a packed tint wraps a channel to black — so it is
     * clamped rather than snapped, and that clamp is the one place the output is not a
     * multiple of the step. Worth the exception: noon is white, and a noon that came out
     * at 252 would be a world permanently one step under its own daylight.
     */
    expect(quantiseRgb({ r: 255, g: 255, b: 255 })).toEqual({ r: 255, g: 255, b: 255 });
  });

  it('takes a full dusk from hundreds of repaints to dozens', () => {
    /*
     * The claim the gate rests on, measured rather than asserted: how many distinct
     * quantised ambients a sunset-to-night sweep actually passes through. Each one is a
     * walk over every object in every resident chunk, so the number matters.
     */
    const seen = new Set<string>();
    for (let position = timeStateIndex(TimeState.Sunset); position <= timeStateIndex(TimeState.Night); position += 0.001) {
      const { r, g, b } = quantiseRgb(at(position).ambient);
      seen.add(`${r},${g},${b}`);
    }
    expect(seen.size).toBeLessThan(80);
    // And not so few that the sweep is visibly stepped.
    expect(seen.size).toBeGreaterThan(15);
  });
});
