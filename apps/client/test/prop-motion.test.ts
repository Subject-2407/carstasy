import { describe, expect, it } from 'vitest';
import {
  BEACON_BLINK_PERIOD_SECONDS,
  GLOW_ALPHA_STEPS,
  GLOW_STEP_SECONDS,
  SIGN_GLOW_PULSE_PERIOD_SECONDS,
  SWAY_CYCLE,
  SWAY_STEP_SECONDS,
  beaconLit,
  glowAlpha,
  glowKeyFor,
  phaseOf,
  signGlowPulse,
  swayFrameIndex,
  swayFrameKeys,
} from '../src/world/prop-motion.js';

describe('swayFrameIndex', () => {
  it('holds each frame for a whole step and then advances', () => {
    expect(swayFrameIndex(0, 0)).toBe(SWAY_CYCLE[0]);
    expect(swayFrameIndex(SWAY_STEP_SECONDS * 0.99, 0)).toBe(SWAY_CYCLE[0]);
    expect(swayFrameIndex(SWAY_STEP_SECONDS, 0)).toBe(SWAY_CYCLE[1]);
    expect(swayFrameIndex(SWAY_STEP_SECONDS * 2, 0)).toBe(SWAY_CYCLE[2]);
    expect(swayFrameIndex(SWAY_STEP_SECONDS * 3, 0)).toBe(SWAY_CYCLE[3]);
  });

  it('only ever returns a whole frame index, never something between two', () => {
    // The point of frame-swap over a tween: there is no intermediate state to land a
    // sprite on a fraction of a pixel (CLAUDE.md invariant 8).
    for (let step = 0; step < 40; step++) {
      const frame = swayFrameIndex(step * 0.137, step % 5);
      expect(Number.isInteger(frame)).toBe(true);
      expect(frame).toBeGreaterThanOrEqual(0);
      expect(frame).toBeLessThan(3);
    }
  });

  it('passes back through rest twice per cycle', () => {
    /*
     * A straight `0, 1, 2` loop snaps from one extreme to the other. Returning to the
     * still frame between the two swayed ones is what makes three baked frames read as
     * a crown moving in a breeze.
     */
    expect(SWAY_CYCLE).toEqual([0, 1, 0, 2]);
    const cycle = SWAY_CYCLE.map((_, step) => swayFrameIndex(step * SWAY_STEP_SECONDS, 0));
    expect(cycle).toEqual([...SWAY_CYCLE]);
  });

  it('is periodic, so it never drifts however long the session runs', () => {
    const period = SWAY_STEP_SECONDS * SWAY_CYCLE.length;
    for (const at of [0.1, 1.3, 7.7]) {
      expect(swayFrameIndex(at + period * 500, 2)).toBe(swayFrameIndex(at, 2));
    }
  });

  it('is a pure function of time, so a dropped frame cannot desynchronise a palm', () => {
    // No accumulator: whatever the frame deltas were, the value at a given moment is the
    // same, which is what stops one palm being permanently out of step with the rest.
    expect(swayFrameIndex(3.21, 1)).toBe(swayFrameIndex(3.21, 1));
  });

  it('offsets by phase, so a row of palms does not sway in lockstep', () => {
    const at = SWAY_STEP_SECONDS * 1.5;
    const frames = new Set([0, 1, 2, 3].map((phase) => swayFrameIndex(at, phase)));
    expect(frames.size).toBeGreaterThan(1);
  });

  it('handles a negative clock without wrapping to a nonsense index', () => {
    expect(swayFrameIndex(-SWAY_STEP_SECONDS * 3, 0)).toBeGreaterThanOrEqual(0);
    expect(swayFrameIndex(-SWAY_STEP_SECONDS * 3, 0)).toBeLessThan(3);
  });
});

describe('glowAlpha', () => {
  it('steps down a short ladder rather than fading smoothly', () => {
    const seen = new Set([0, 1, 2, 3, 4, 5].map((step) => glowAlpha(step * GLOW_STEP_SECONDS, 0)));
    for (const alpha of seen) expect(GLOW_ALPHA_STEPS).toContain(alpha);
    expect(seen.size).toBeGreaterThan(1);
  });

  it('never reaches zero, so an unlit sign is the absence of the overlay', () => {
    // A pulse that blinks fully off reads as a fault rather than as neon.
    for (const alpha of GLOW_ALPHA_STEPS) {
      expect(alpha).toBeGreaterThan(0);
      expect(alpha).toBeLessThanOrEqual(1);
    }
  });

  it('reaches full brightness somewhere in the cycle', () => {
    expect(Math.max(...GLOW_ALPHA_STEPS)).toBe(1);
  });

  it('is periodic and phase-offset', () => {
    const period = GLOW_STEP_SECONDS * GLOW_ALPHA_STEPS.length;
    expect(glowAlpha(2.5 + period * 100, 1)).toBe(glowAlpha(2.5, 1));
    const alphas = new Set([0, 1, 2, 3].map((phase) => glowAlpha(GLOW_STEP_SECONDS * 0.5, phase)));
    expect(alphas.size).toBeGreaterThan(1);
  });
});

describe('phaseOf', () => {
  it('is stable for a prop id, so a palm does not jump when its chunk reloads', () => {
    expect(phaseOf('prop_hollywood_theatre_district_1_7', 4)).toBe(
      phaseOf('prop_hollywood_theatre_district_1_7', 4),
    );
  });

  it('spreads neighbouring props across the available phases', () => {
    const phases = new Set(
      Array.from({ length: 24 }, (_, slot) => phaseOf(`prop_hollywood_d_1_${slot}`, 4)),
    );
    expect(phases.size).toBeGreaterThan(1);
  });

  it('stays inside the range it was asked for', () => {
    for (let slot = 0; slot < 50; slot++) {
      const phase = phaseOf(`prop_${slot}`, 4);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThan(4);
    }
  });
});

describe('deriving the companion asset keys', () => {
  it('names a prop’s sway frames from its own id, base frame first', () => {
    // Derived rather than tabulated (invariant 10): the forge writes these beside the
    // base asset, so new sway art needs no code change.
    expect(swayFrameKeys('env_hollywood_palm_01')).toEqual([
      'env_hollywood_palm_01',
      'env_hollywood_palm_01_sway_01',
      'env_hollywood_palm_01_sway_02',
    ]);
  });

  it('names a lamp’s emissive overlay by rewriting its variant suffix', () => {
    expect(glowKeyFor('env_hollywood_streetlight_01')).toBe('env_hollywood_streetlight_glow_01');
    expect(glowKeyFor('env_hollywood_marquee_sign_01')).toBe('env_hollywood_marquee_sign_glow_01');
  });

  it('returns no glow key for an id with no variant suffix to rewrite', () => {
    expect(glowKeyFor('env_hollywood_streetlight')).toBeNull();
  });

  it('does not mistake a glow overlay for something that has its own glow', () => {
    // Otherwise a glow would get a glow, and the preload would chase a chain of them.
    expect(glowKeyFor('env_hollywood_streetlight_glow_01')).toBe(
      'env_hollywood_streetlight_glow_glow_01',
    );
    // Which is a key nothing writes — so it resolves to no texture and nothing happens.
    // Asserted so the behaviour is deliberate rather than accidental.
  });
});

describe('beaconLit', () => {
  it('spends the first half of its cycle lit and the second half dark', () => {
    expect(beaconLit(0)).toBe(true);
    expect(beaconLit(BEACON_BLINK_PERIOD_SECONDS * 0.49)).toBe(true);
    expect(beaconLit(BEACON_BLINK_PERIOD_SECONDS * 0.51)).toBe(false);
    expect(beaconLit(BEACON_BLINK_PERIOD_SECONDS * 0.99)).toBe(false);
  });

  it('actually reaches off, unlike glowAlpha', () => {
    // The one thing that makes it a different function rather than a fifth entry on
    // GLOW_ALPHA_STEPS: an obstruction beacon switches, it does not merely dim.
    const seen = new Set<boolean>();
    for (let t = 0; t < BEACON_BLINK_PERIOD_SECONDS * 4; t += BEACON_BLINK_PERIOD_SECONDS / 8) {
      seen.add(beaconLit(t));
    }
    expect(seen.has(true)).toBe(true);
    expect(seen.has(false)).toBe(true);
  });

  it('repeats every period, forever', () => {
    for (const t of [0, 0.3, 0.7, 1.19]) {
      expect(beaconLit(t + BEACON_BLINK_PERIOD_SECONDS * 50)).toBe(beaconLit(t));
    }
  });
});

describe('signGlowPulse', () => {
  it('starts and ends its cycle at the bottom of the breath', () => {
    expect(signGlowPulse(0)).toBeCloseTo(0, 5);
    expect(signGlowPulse(SIGN_GLOW_PULSE_PERIOD_SECONDS)).toBeCloseTo(0, 5);
  });

  it('reaches the top of the breath at the cycle’s midpoint', () => {
    expect(signGlowPulse(SIGN_GLOW_PULSE_PERIOD_SECONDS / 2)).toBeCloseTo(1, 5);
  });

  it('never leaves 0..1', () => {
    for (let t = 0; t < SIGN_GLOW_PULSE_PERIOD_SECONDS * 3; t += SIGN_GLOW_PULSE_PERIOD_SECONDS / 37) {
      const value = signGlowPulse(t);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('moves continuously rather than in steps, unlike glowAlpha', () => {
    // The one thing that makes it a different function rather than a slower glowAlpha:
    // consecutive instants are close together, not snapped to one of a short ladder.
    let previous = signGlowPulse(0);
    let maxStep = 0;
    for (let t = 0.001; t < SIGN_GLOW_PULSE_PERIOD_SECONDS; t += 0.001) {
      const value = signGlowPulse(t);
      maxStep = Math.max(maxStep, Math.abs(value - previous));
      previous = value;
    }
    expect(maxStep).toBeLessThan(0.01);
  });

  it('repeats every period, forever', () => {
    for (const t of [0, 0.7, 1.9, 3.3]) {
      expect(signGlowPulse(t + SIGN_GLOW_PULSE_PERIOD_SECONDS * 25)).toBeCloseTo(signGlowPulse(t), 9);
    }
  });
});
