import { describe, expect, it } from 'vitest';
import {
  computeHeadlightLensGlow,
  computeHeadlightRoadPool,
  extractHeadlightAperture,
  extractLampEmitterOffset,
} from '../src/world/headlight-aperture.js';
import {
  createHeadlightControl,
  deriveHeadlightTints,
  resolveHeadlightMode,
  toggleHeadlights,
  toggleHighBeam,
} from '../src/world/headlight-state.js';
import {
  rasterizeSoftHeadlightBeam,
  rasterizeSoftLampCone,
  softConeTransverseWeight,
} from '../src/world/soft-light-raster.js';

function makeBuffer(width: number, height: number): Uint8ClampedArray {
  return new Uint8ClampedArray(width * height * 4);
}

function setPixel(
  buf: Uint8ClampedArray,
  width: number,
  x: number,
  y: number,
  r: number,
  g: number,
  b: number,
  a = 255,
): void {
  const idx = (y * width + x) * 4;
  buf[idx] = r;
  buf[idx + 1] = g;
  buf[idx + 2] = b;
  buf[idx + 3] = a;
}

describe('extractHeadlightAperture', () => {
  it('returns null for an empty transparent canvas', () => {
    expect(extractHeadlightAperture(makeBuffer(32, 32), 32, 32)).toBeNull();
  });

  it('tracks a swept, slim sedan headlight contour and ignores dark ink borders', () => {
    const w = 64;
    const h = 32;
    const buf = makeBuffer(w, h);

    // Dark housing outline surrounding the lens (should be excluded by luminance threshold).
    for (let x = 40; x <= 55; x++) {
      setPixel(buf, w, x, 11, 20, 20, 25);
      setPixel(buf, w, x, 17, 20, 20, 25);
    }
    // Swept bright lens: upper rows recede left, bottom tip reaches x = 54.
    for (let dy = 0; dy < 5; dy++) {
      const y = 12 + dy;
      const frontX = 50 + dy;
      for (let x = 42; x <= frontX; x++) {
        setPixel(buf, w, x, y, 235, 240, 250);
      }
    }

    const aperture = extractHeadlightAperture(buf, w, h);
    expect(aperture).not.toBeNull();
    expect(aperture!.topY).toBe(12);
    expect(aperture!.bottomY).toBe(16);
    expect(aperture!.heightPx).toBe(5);
    expect(aperture!.frontX).toBe(54);
    expect(aperture!.minFrontX).toBe(50);
    expect(aperture!.contour).toHaveLength(5);
    expect(aperture!.contour[0]!.frontX).toBe(50);
    expect(aperture!.contour[4]!.frontX).toBe(54);
  });

  it('captures a tall vertical truck/SUV lens height accurately', () => {
    const w = 64;
    const h = 48;
    const buf = makeBuffer(w, h);

    for (let y = 10; y <= 29; y++) {
      for (let x = 52; x <= 58; x++) {
        setPixel(buf, w, x, y, 250, 245, 220);
      }
    }

    const aperture = extractHeadlightAperture(buf, w, h);
    expect(aperture).not.toBeNull();
    expect(aperture!.heightPx).toBe(20);
    expect(aperture!.frontX).toBe(58);
    expect(aperture!.minFrontX).toBe(58);
    expect(aperture!.centerY).toBeCloseTo(19.5, 5);
  });

  it('falls back to opaque pixels for heavily smoked/dark headlights', () => {
    const w = 32;
    const h = 32;
    const buf = makeBuffer(w, h);
    setPixel(buf, w, 20, 14, 30, 30, 35, 255);
    setPixel(buf, w, 21, 15, 30, 30, 35, 255);

    const aperture = extractHeadlightAperture(buf, w, h);
    expect(aperture).not.toBeNull();
    expect(aperture!.frontX).toBe(21);
    expect(aperture!.heightPx).toBe(2);
  });
});

describe('computeHeadlightLensGlow', () => {
  it('derives a compact, shape-proportional halo for slim vs tall lenses', () => {
    const origin = { x: 256, y: 224 };
    const fallback = { x: 140, y: -44 };

    // Slim sedan lens (13px wide x 5px tall)
    const slimBuf = makeBuffer(64, 32);
    for (let y = 12; y <= 16; y++) {
      for (let x = 42; x <= 54; x++) {
        setPixel(slimBuf, 64, x, y, 240, 245, 255);
      }
    }
    const slimAperture = extractHeadlightAperture(slimBuf, 64, 32)!;
    const slimGlow = computeHeadlightLensGlow(slimAperture, origin, fallback);

    // Tall SUV/truck lens (7px wide x 20px tall)
    const tallBuf = makeBuffer(64, 48);
    for (let y = 10; y <= 29; y++) {
      for (let x = 52; x <= 58; x++) {
        setPixel(tallBuf, 64, x, y, 245, 240, 225);
      }
    }
    const tallAperture = extractHeadlightAperture(tallBuf, 64, 48)!;
    const tallGlow = computeHeadlightLensGlow(tallAperture, origin, fallback);

    // Both glows stay compact (never huge) and modestly intense.
    expect(slimGlow.scaleX * 256).toBeGreaterThanOrEqual(32);
    expect(slimGlow.scaleX * 256).toBeLessThanOrEqual(68);
    expect(slimGlow.scaleY * 64).toBeGreaterThanOrEqual(20);
    expect(slimGlow.scaleY * 64).toBeLessThanOrEqual(42);
    expect(slimGlow.alpha).toBeGreaterThanOrEqual(0.24);
    expect(slimGlow.alpha).toBeLessThanOrEqual(0.44);

    // Tall lens produces a taller halo than the slim lens.
    expect(tallGlow.scaleY).toBeGreaterThan(slimGlow.scaleY);
  });

  it('produces a subtler glow for tiny smoked/dim lenses', () => {
    const origin = { x: 256, y: 224 };
    const fallback = { x: 140, y: -44 };

    const dimBuf = makeBuffer(32, 32);
    setPixel(dimBuf, 32, 20, 14, 35, 35, 40, 255);
    setPixel(dimBuf, 32, 21, 15, 35, 35, 40, 255);
    const dimGlow = computeHeadlightLensGlow(
      extractHeadlightAperture(dimBuf, 32, 32),
      origin,
      fallback,
    );

    const brightBuf = makeBuffer(32, 32);
    for (let y = 11; y <= 18; y++) {
      for (let x = 14; x <= 26; x++) {
        setPixel(brightBuf, 32, x, y, 255, 255, 250, 255);
      }
    }
    const brightGlow = computeHeadlightLensGlow(
      extractHeadlightAperture(brightBuf, 32, 32),
      origin,
      fallback,
    );

    expect(dimGlow.alpha).toBeLessThan(brightGlow.alpha);
    expect(dimGlow.scaleX).toBeLessThan(brightGlow.scaleX);
  });
});

describe('soft cone rasterizers', () => {
  it('feathers transverse edges smoothly to zero without hard cliffs', () => {
    expect(softConeTransverseWeight(0, 0, 100, 0.3, 0.3)).toBe(0);
    expect(softConeTransverseWeight(100, 0, 100, 0.3, 0.3)).toBe(0);
    const edgeNear = softConeTransverseWeight(3, 0, 100, 0.3, 0.3);
    const mid = softConeTransverseWeight(50, 0, 100, 0.3, 0.3);
    expect(edgeNear).toBeGreaterThan(0);
    expect(edgeNear).toBeLessThan(0.08);
    expect(mid).toBeCloseTo(1, 3);
  });

  it('rasterizes headlight beams with soft edges and zero alpha on outer canvas borders', () => {
    const w = 160;
    const h = 64;
    const rgba = rasterizeSoftHeadlightBeam({
      width: w,
      height: h,
      contourPadPx: 12,
      beamReachPx: w - 12,
      lensCenterY: 24,
      lensHalfHeightPx: 4,
      farTopY: 4,
      farBottomY: h - 4,
      mountHeightPx: 30,
    });

    const alphaAt = (x: number, y: number): number => rgba[(y * w + x) * 4 + 3]!;

    // Outer top, bottom, and far-right borders stay completely clear.
    for (let x = 0; x < w; x++) {
      expect(alphaAt(x, 0)).toBe(0);
      expect(alphaAt(x, h - 1)).toBe(0);
    }
    for (let y = 0; y < h; y++) {
      expect(alphaAt(w - 1, y)).toBe(0);
    }

    // Brightest near lens, dimmer mid-beam, and no sharp 1-pixel vertical cliff in mid-beam.
    const nearPeak = alphaAt(18, 24);
    const midPeak = alphaAt(80, 30);
    expect(nearPeak).toBeGreaterThan(midPeak);
    expect(midPeak).toBeGreaterThan(10);

    let maxVerticalStep = 0;
    for (let y = 1; y < h; y++) {
      maxVerticalStep = Math.max(maxVerticalStep, Math.abs(alphaAt(80, y) - alphaAt(80, y - 1)));
    }
    expect(maxVerticalStep).toBeLessThan(12);
  });

  it('rasterizes symmetric streetlamp cones with soft penumbra sides', () => {
    const w = 120;
    const h = 112;
    const rgba = rasterizeSoftLampCone({ width: w, height: h });
    const alphaAt = (x: number, y: number): number => rgba[(y * w + x) * 4 + 3]!;

    // Left/right borders and bottom row fade completely to zero.
    for (let y = 0; y < h; y++) {
      expect(alphaAt(0, y)).toBe(0);
      expect(alphaAt(w - 1, y)).toBe(0);
    }
    for (let x = 0; x < w; x++) {
      expect(alphaAt(x, h - 1)).toBe(0);
    }

    // Symmetric left-to-right at mid-height and no harsh horizontal jump.
    const midY = 56;
    expect(alphaAt(w / 2 - 1, midY)).toBeGreaterThan(10);
    expect(alphaAt(30, midY)).toBe(alphaAt(w - 1 - 30, midY));

    let maxHorizStep = 0;
    for (let x = 1; x < w; x++) {
      maxHorizStep = Math.max(maxHorizStep, Math.abs(alphaAt(x, midY) - alphaAt(x - 1, midY)));
    }
    expect(maxHorizStep).toBeLessThan(8);
  });
});

describe('extractLampEmitterOffset', () => {
  it('returns null for an empty transparent glow sheet', () => {
    expect(extractLampEmitterOffset(makeBuffer(64, 128), 64, 128)).toBeNull();
  });

  it('tracks a cantilevered overhanging luminaire to the left of the pole', () => {
    const w = 96;
    const h = 224;
    const buf = makeBuffer(w, h);
    // Bulb sits near the top-left (x: 4..20, y: 20..32) like `road_light_street_glow_01`.
    for (let y = 20; y <= 32; y++) {
      for (let x = 4; x <= 20; x++) {
        setPixel(buf, w, x, y, 255, 225, 160, 255);
      }
    }
    const emitter = extractLampEmitterOffset(buf, w, h);
    expect(emitter).not.toBeNull();
    // Centroid x ≈ 12.5, sprite centre = 48 -> offsetX ≈ -36.
    expect(emitter!.offsetX).toBeLessThan(-30);
    expect(emitter!.offsetY).toBeLessThan(-180);
    expect(emitter!.dropHeightPx).toBeGreaterThan(180);
  });

  it('centres on a symmetric lamppost globe', () => {
    const w = 64;
    const h = 200;
    const buf = makeBuffer(w, h);
    for (let y = 16; y <= 34; y++) {
      for (let x = 24; x <= 39; x++) {
        setPixel(buf, w, x, y, 255, 230, 170, 255);
      }
    }
    const emitter = extractLampEmitterOffset(buf, w, h);
    expect(emitter).not.toBeNull();
    expect(Math.abs(emitter!.offsetX)).toBeLessThanOrEqual(1);
    expect(emitter!.dropHeightPx).toBeGreaterThan(165);
  });
});

describe('computeHeadlightRoadPool', () => {
  it('places high-beam reflections further down the road than dipped low beams', () => {
    const low = computeHeadlightRoadPool(44, 320, 'low');
    const high = computeHeadlightRoadPool(44, 500, 'high');
    expect(high.aheadPx).toBeGreaterThan(low.aheadPx + 60);
    expect(low.scaleX).toBeLessThanOrEqual(1.4);
    expect(high.scaleX).toBeGreaterThan(low.scaleX);
  });

  it('projects higher-mounted headlights further ahead along the ray', () => {
    const sedan = computeHeadlightRoadPool(38, 310, 'low');
    const truck = computeHeadlightRoadPool(72, 360, 'low');
    expect(truck.aheadPx).toBeGreaterThan(sedan.aheadPx);
  });
});

describe('vehicle headlight state controls (V / B)', () => {
  it('follows ambient night lighting automatically until toggled', () => {
    const auto = createHeadlightControl();
    expect(resolveHeadlightMode(auto, true, false)).toBe('off');
    expect(resolveHeadlightMode(auto, true, true)).toBe('low');
    expect(resolveHeadlightMode(auto, false, true)).toBe('off');
  });

  it('toggles lights off and on (low beam) with V, including turning off high beam', () => {
    let ctrl = createHeadlightControl();
    // Daylight: V turns lights on in low beam
    ctrl = toggleHeadlights(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, false)).toBe('low');
    // V again turns lights off
    ctrl = toggleHeadlights(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, true)).toBe('off');
    // High beam -> V turns lights completely off
    ctrl = toggleHighBeam(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, false)).toBe('high');
    ctrl = toggleHeadlights(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, false)).toBe('off');
  });

  it('turns lights on directly in high beam when B is pressed while off, then toggles high/low', () => {
    let ctrl = createHeadlightControl();
    // Currently off in daylight -> B turns directly to high beam
    ctrl = toggleHighBeam(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, false)).toBe('high');
    // B again drops to low beam
    ctrl = toggleHighBeam(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, false)).toBe('low');
    // B again returns to high beam
    ctrl = toggleHighBeam(ctrl, true, false);
    expect(resolveHeadlightMode(ctrl, true, false)).toBe('high');
  });

  it('keeps headlight ray and road reflection in the same colour family for any mod tint', () => {
    const led = deriveHeadlightTints(0xfff9d6);
    expect(led.beamTint).toBe(0xfff9d6);
    expect(led.glowTint).toBe(0xfff9d6);
    // Pool stays closely matched in hue (within ~6% per channel, not a separate yellow ramp).
    const rDiff = Math.abs(((led.beamTint >> 16) & 0xff) - ((led.poolTint >> 16) & 0xff));
    const gDiff = Math.abs(((led.beamTint >> 8) & 0xff) - ((led.poolTint >> 8) & 0xff));
    const bDiff = Math.abs((led.beamTint & 0xff) - (led.poolTint & 0xff));
    expect(rDiff).toBeLessThanOrEqual(20);
    expect(gDiff).toBeLessThanOrEqual(20);
    expect(bDiff).toBeLessThanOrEqual(20);

    // Custom yellow JDM or xenon blue propagates across beam, glow, and pool together.
    const yellow = deriveHeadlightTints(0xffab2e);
    expect(yellow.beamTint).toBe(0xffab2e);
    expect((yellow.poolTint >> 16) & 0xff).toBeGreaterThan((yellow.poolTint & 0xff) * 4);
  });
});
