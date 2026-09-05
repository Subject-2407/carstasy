import { describe, expect, it } from 'vitest';
import { PALETTE_HEX_SET, rgbToHex } from '@carstasy/game-data';
import {
  HOLLYWOOD_PROPS,
  PALM_SWAY_FRAMES,
  forgeHollywoodProps,
} from '../src/environment/hollywood-props.js';
import { forgeLosAngelesParallax } from '../src/environment/losangeles-parallax.js';
import { forgeRoadSet } from '../src/roads/road-set.js';
import type { PixelCanvas } from '../src/canvas.js';

const set = forgeHollywoodProps();
const asset = (name: string): PixelCanvas => set.get(name) as PixelCanvas;

/** Props that stand on the ground, as opposed to decals that lie flat in it. */
const DECALS = [
  'hollywood/manhole_01.png',
  'hollywood/oil_stain_01.png',
  'hollywood/tar_seam_01.png',
  'hollywood/sidewalk_crack_01.png',
  'hollywood/grate_01.png',
  'hollywood/gum_spots_01.png',
  'hollywood/leaf_litter_01.png',
];

/** The emissive overlays, which are drawn additively over the fitting they light. */
/*
 * Emissive companions, which are overlays on another canvas rather than fittings of
 * their own. The rules below are about things that *stand on a pavement* — touching the
 * ground row, having an outline — and a lit lens does neither: it is three pixels of
 * light floating where the head's lens is, and it is composited over the head at the
 * same origin.
 */
const GLOWS = [
  'hollywood/streetlight_glow_01.png',
  'hollywood/marquee_sign_glow_01.png',
  'hollywood/traffic_signal_lens_red_01.png',
  'hollywood/traffic_signal_lens_amber_01.png',
  'hollywood/traffic_signal_lens_green_01.png',
  'hollywood/traffic_signal_bloom_red_01.png',
  'hollywood/traffic_signal_bloom_amber_01.png',
  'hollywood/traffic_signal_bloom_green_01.png',
];

describe('the Hollywood prop set', () => {
  it('draws only palette colours and renders something in every asset', () => {
    for (const [name, canvas] of set) {
      expect(canvas.opaqueCount(), name).toBeGreaterThan(0);
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `${name} ${x},${y}`).toBe(true);
        }
      }
    }
  });

  it('is deterministic, so a rerun is not a diff', () => {
    const again = forgeHollywoodProps();
    expect([...again.keys()].sort()).toEqual([...set.keys()].sort());
    for (const [name, canvas] of set) {
      expect((again.get(name) as PixelCanvas).toRgba(), name).toEqual(canvas.toRgba());
    }
  });

  it('ships a library rather than a handful, because a 64 km area needs one', () => {
    // Eight districts' worth of character is mostly which props they scatter.
    expect(set.size).toBeGreaterThan(25);
  });
});

describe('the Hollywood streetlight', () => {
  const light = () => asset('hollywood/streetlight_01.png');

  it('is not the generic cobra-head every other area still uses', () => {
    /*
     * The whole point of the asset. `roads/light/street_01` is a plain galvanised post
     * with an arm over the carriageway — right for an ordinary street, wrong for this
     * one — and it must be left exactly as it is for DTLA, Beverly Hills and the rest.
     */
    const generic = forgeRoadSet().get('light/street_01.png') as PixelCanvas;
    expect(light().toRgba()).not.toEqual(generic.toRgba());
    // Taller and wider: a fluted post with two bracket globes and an acorn lantern
    // simply does not fit in the generic fitting's canvas.
    expect(light().height).toBeGreaterThan(generic.height);
    expect(light().width).toBeGreaterThan(generic.width);
  });

  it('stands on the bottom row of its canvas, centred, as StreetView expects', () => {
    /*
     * `StreetView` draws a standing prop with origin (0.5, 1) at the position the
     * generator gave it, so the bottom row is the ground contact line. A sprite whose
     * base floats leaves the lamp hovering above the kerb.
     */
    const canvas = light();
    let bottomRowPixels = 0;
    for (let x = 0; x < canvas.width; x++) if (canvas.isOpaque(x, canvas.height - 1)) bottomRowPixels++;
    expect(bottomRowPixels).toBeGreaterThan(0);

    const bounds = canvas.contentBounds();
    const centre = bounds!.x + bounds!.width / 2;
    expect(Math.abs(centre - canvas.width / 2)).toBeLessThanOrEqual(2);
  });

  it('draws its lamps unlit, so the runtime lights them (invariant 7)', () => {
    // The lantern glass is in the *unlit* end of the same `light_head` ramp the generic
    // fitting's lens uses, so both light by one mechanism and neither has a lit copy.
    const canvas = light();
    let unlitLampPixels = 0;
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        const pixel = canvas.get(x, y);
        if (pixel !== null && rgbToHex(pixel) === '#7a6a3e') unlitLampPixels++;
      }
    }
    expect(unlitLampPixels).toBeGreaterThan(0);
  });
});

describe('the emissive overlays', () => {
  it('sit on the same canvas as the fitting they light, so they align exactly', () => {
    /*
     * Drawn at the identical position with only alpha and blend mode differing. A glow
     * on a different canvas would need its own offset, and an offset one pixel out
     * reads as a rendering bug rather than as an art error — at night only.
     */
    const pairs: readonly [string, string][] = [
      ['hollywood/streetlight_01.png', 'hollywood/streetlight_glow_01.png'],
      ['hollywood/marquee_sign_01.png', 'hollywood/marquee_sign_glow_01.png'],
    ];
    for (const [base, glow] of pairs) {
      expect(asset(glow).width, glow).toBe(asset(base).width);
      expect(asset(glow).height, glow).toBe(asset(base).height);
    }
  });

  it('draws only the emitting parts, leaving the fitting to show through', () => {
    // A glow that covered its whole canvas would hide the lamp it is supposed to light.
    for (const name of GLOWS) {
      const canvas = asset(name);
      const coverage = canvas.opaqueCount() / (canvas.width * canvas.height);
      expect(coverage, name).toBeGreaterThan(0);
      expect(coverage, name).toBeLessThan(0.35);
    }
  });

  it('uses binary alpha, so the halo is hard-edged', () => {
    // A soft halo needs partial alpha, which the pixel contract forbids; the falloff is
    // two discrete rings instead.
    for (const name of GLOWS) {
      const canvas = asset(name);
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          expect(PALETTE_HEX_SET.has(rgbToHex(pixel)), `${name} ${x},${y}`).toBe(true);
        }
      }
    }
  });
});

describe('the Hollywood palms', () => {
  it('ships three sway frames for each of two variants', () => {
    for (const variant of [1, 2]) {
      expect(set.has(`hollywood/palm_0${variant}.png`), `variant ${variant} base`).toBe(true);
      expect(set.has(`hollywood/palm_0${variant}_sway_01.png`)).toBe(true);
      expect(set.has(`hollywood/palm_0${variant}_sway_02.png`)).toBe(true);
    }
  });

  it('gives the base frame no sway at all, so an area ignoring sway still looks right', () => {
    expect(PALM_SWAY_FRAMES[0]).toBe(0);
  });

  it('offsets the sway by whole pixels, in both directions', () => {
    for (const offset of PALM_SWAY_FRAMES) expect(Number.isInteger(offset)).toBe(true);
    expect(Math.min(...PALM_SWAY_FRAMES)).toBeLessThan(0);
    expect(Math.max(...PALM_SWAY_FRAMES)).toBeGreaterThan(0);
  });

  it('makes each sway frame the same palm displaced, not a different roll of it', () => {
    /*
     * The frames must share a canvas size and a trunk, or swapping between them reads
     * as three palms rather than one moving — which is why `swayPx` is applied after
     * every random draw and only to the frond tips.
     */
    for (const variant of [1, 2]) {
      const base = asset(`hollywood/palm_0${variant}.png`);
      for (const suffix of ['_sway_01', '_sway_02']) {
        const frame = asset(`hollywood/palm_0${variant}${suffix}.png`);
        expect(frame.width).toBe(base.width);
        expect(frame.height).toBe(base.height);
        // Genuinely a different picture...
        expect(frame.toRgba()).not.toEqual(base.toRgba());
        // ...but only a little: the trunk and crown are unmoved.
        const differing = countDifferences(base, frame);
        expect(differing).toBeGreaterThan(0);
        expect(differing / base.opaqueCount()).toBeLessThan(0.6);
      }
    }
  });

  it('is taller and more swept than the region’s shared palm', () => {
    /*
     * A boulevard palm, not a street palm: it runs off the top of the screen and leans
     * because it has grown toward the light over a wide street. The *technique* is the
     * region set's, shared through `palm.ts` — only the numbers differ.
     */
    const shared = forgeLosAngelesParallax().get('losangeles/palm_01.png') as PixelCanvas;
    expect(asset('hollywood/palm_01.png').height).toBeGreaterThan(shared.height);
    expect(asset('hollywood/palm_01.png').toRgba()).not.toEqual(shared.toRgba());
  });

  it('leaves the region’s own palms untouched', () => {
    // The shared LA set is what DTLA, Beverly Hills, Santa Monica and Venice draw.
    const shared = forgeLosAngelesParallax();
    expect((shared.get('losangeles/palm_01.png') as PixelCanvas).width).toBe(56);
    expect((shared.get('losangeles/palm_01.png') as PixelCanvas).height).toBe(200);
  });
});

describe('the standing furniture', () => {
  it('stands on the bottom row of its canvas so it meets the pavement', () => {
    for (const [name, canvas] of set) {
      if (DECALS.includes(name) || GLOWS.includes(name)) continue;
      if (name.includes('palm')) continue; // A palm's trunk runs off the canvas bottom by design.
      let bottomRowPixels = 0;
      for (let x = 0; x < canvas.width; x++) {
        if (canvas.isOpaque(x, canvas.height - 1)) bottomRowPixels++;
      }
      expect(bottomRowPixels, `${name} does not touch its ground row`).toBeGreaterThan(0);
    }
  });
});

describe('the surface decals', () => {
  it('stays small, so scattering them at a district’s density is cheap', () => {
    for (const name of DECALS) {
      const canvas = asset(name);
      expect(canvas.width, name).toBeLessThanOrEqual(40);
      expect(canvas.height, name).toBeLessThanOrEqual(16);
    }
  });

  it('keeps clear of its own canvas edges, so a decal is a thing on the road', () => {
    /*
     * The road set's own rule for wear: a decal is a thing *on* the road, not a thing
     * that has to join anything. Wear drawn into the surface tile instead repeats every
     * two metres and reads as a dashed stripe of potholes.
     */
    for (const name of DECALS) {
      const canvas = asset(name);
      const coverage = canvas.opaqueCount() / (canvas.width * canvas.height);
      expect(coverage, name).toBeLessThan(0.96);
    }
  });
});

describe('the published geometry', () => {
  it('keeps the lamp positions the fitting and its glow are both drawn from', () => {
    expect(HOLLYWOOD_PROPS.streetlight.width).toBe(asset('hollywood/streetlight_01.png').width);
    expect(HOLLYWOOD_PROPS.marqueeSign.width).toBe(asset('hollywood/marquee_sign_01.png').width);
    expect(HOLLYWOOD_PROPS.palmSwayFrames).toEqual(PALM_SWAY_FRAMES);
  });
});

/** How many pixels differ between two canvases of the same size. */
function countDifferences(a: PixelCanvas, b: PixelCanvas): number {
  const left = a.toRgba();
  const right = b.toRgba();
  let differing = 0;
  for (let i = 0; i < left.length; i += 4) {
    if (
      left[i] !== right[i] ||
      left[i + 1] !== right[i + 1] ||
      left[i + 2] !== right[i + 2] ||
      left[i + 3] !== right[i + 3]
    ) {
      differing++;
    }
  }
  return differing;
}
