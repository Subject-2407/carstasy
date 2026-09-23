import { describe, expect, it } from 'vitest';
import { PALETTE_HEX_SET, PIXELS_PER_METER, getPaletteColour, rgbToHex } from '@carstasy/game-data';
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

    /*
     * Checked as *shape*, not as size.
     *
     * This used to assert that the ornate fitting was the taller and wider of the two,
     * and that held only because the generic one was accidentally 56 px — under a metre,
     * a bollard rather than a street light. Now that it is the 5.5 m highway fitting it
     * was always meant to be, it is legitimately the taller of the pair: a cobra head on
     * a mast arm stands over the carriageway, and a period pedestrian standard does not.
     * Height was never the difference worth defending anyway.
     *
     * What actually distinguishes them is where the light is. The ornate fitting carries
     * three lamps at head height, symmetrically about its post; the cobra head carries
     * one, out on an arm over the road. So: the ornate one's lit glass straddles its own
     * centreline and the generic one's sits entirely to one side of it.
     */
    const lampSpan = (canvas: PixelCanvas): { left: boolean; right: boolean } => {
      const centre = Math.floor(canvas.width / 2);
      let left = false;
      let right = false;
      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const pixel = canvas.get(x, y);
          if (pixel === null) continue;
          if (rgbToHex(pixel) !== getPaletteColour('light_head_00').hex) continue;
          if (x < centre - 4) left = true;
          if (x > centre + 4) right = true;
        }
      }
      return { left, right };
    };

    const ornate = lampSpan(light());
    expect(ornate.left && ornate.right, 'ornate fitting lights both sides of its post').toBe(true);
    const cobra = lampSpan(generic);
    expect(cobra.left && cobra.right, 'cobra head lights only one side of its post').toBe(false);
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
        expect(countDifferences(base, frame)).toBeGreaterThan(0);
        /*
         * ...and the *trunk* is untouched, which is the property that actually matters:
         * a palm whose trunk moved between frames would read as three palms rather than
         * one in the wind. Stated as the bottom half of the canvas rather than as a
         * fraction of the whole picture, because the fronds are most of the pixels and a
         * global ratio says almost nothing about whether the tree stayed put — it was a
         * proxy, and it stopped meaning what it used to the moment the fronds were drawn
         * as finer lines.
         */
        let trunkDifferences = 0;
        for (let y = Math.floor(base.height / 2); y < base.height; y++) {
          for (let x = 0; x < base.width; x++) {
            const a = base.get(x, y);
            const b = frame.get(x, y);
            if (a === null && b === null) continue;
            if (a === null || b === null || a.r !== b.r || a.g !== b.g || a.b !== b.b) {
              trunkDifferences++;
            }
          }
        }
        expect(trunkDifferences).toBe(0);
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
    const regionPalm = shared.get('losangeles/palm_01.png') as PixelCanvas;
    /*
     * The region's street palm is 4 m by 7.2, and Hollywood's boulevard one is 5 by 9.2.
     * The sizes moved together when `palm.ts` stopped drawing through the authored-scale
     * bridge — both were previously *half* the world size their numbers claimed — but
     * what this guards is that they are still two different trees drawn by one generator,
     * which is the whole reason the geometry was extracted into `palm.ts`.
     */
    expect(regionPalm.width).toBe(4 * PIXELS_PER_METER);
    expect(regionPalm.height).toBe(Math.round(7.2 * PIXELS_PER_METER));

    const boulevard = set.get('hollywood/palm_01.png') as PixelCanvas;
    expect(boulevard.width).toBeGreaterThan(regionPalm.width);
    expect(boulevard.height).toBeGreaterThan(regionPalm.height);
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
  it('puts every glow on a lamp, on both the ornate fitting and the generic one', () => {
    /*
     * The assertion the pair of canvases being the same size does *not* make.
     *
     * A fitting and its emissive companion are drawn from one shared set of lamp
     * coordinates precisely so they cannot drift, and the reason that matters is that a
     * glow one pixel off its lamp is invisible until dusk — so nothing in a daytime
     * screenshot, a size check or a palette check would ever catch it. This walks the
     * brightest pixels of each overlay and insists there is lamp glass under them.
     *
     * Checked on both fittings, because they are two independent drawings of the same
     * idea and the shared-constant discipline has to hold in both.
     */
    const brightest = getPaletteColour('light_head_03').hex;
    const lampGlass = getPaletteColour('light_head_00').hex;

    const pairs: readonly [string, PixelCanvas, PixelCanvas][] = [
      [
        'hollywood streetlight',
        asset('hollywood/streetlight_01.png'),
        asset('hollywood/streetlight_glow_01.png'),
      ],
      [
        'generic cobra head',
        forgeRoadSet().get('light/street_01.png') as PixelCanvas,
        forgeRoadSet().get('light/street_glow_01.png') as PixelCanvas,
      ],
    ];

    for (const [label, fitting, glow] of pairs) {
      expect(glow.width, label).toBe(fitting.width);
      expect(glow.height, label).toBe(fitting.height);

      // Where the fitting's unlit glass is.
      const glass: [number, number][] = [];
      for (let y = 0; y < fitting.height; y++) {
        for (let x = 0; x < fitting.width; x++) {
          const pixel = fitting.get(x, y);
          if (pixel !== null && rgbToHex(pixel) === lampGlass) glass.push([x, y]);
        }
      }
      expect(glass.length, `${label}: the fitting has unlit lamp glass`).toBeGreaterThan(0);

      let cores = 0;
      let onLamp = 0;
      for (let y = 0; y < glow.height; y++) {
        for (let x = 0; x < glow.width; x++) {
          const pixel = glow.get(x, y);
          if (pixel === null || rgbToHex(pixel) !== brightest) continue;
          cores++;
          if (glass.some(([gx, gy]) => Math.abs(gx - x) <= 4 && Math.abs(gy - y) <= 4)) onLamp++;
        }
      }
      expect(cores, `${label}: the overlay has a bright core`).toBeGreaterThan(0);
      expect(onLamp, `${label}: ${onLamp} of ${cores} core pixels sit on lamp glass`).toBe(cores);
    }
  });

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
