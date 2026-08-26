import { describe, expect, it } from 'vitest';
import { createFixedStep } from '../src/fixed-step.js';

const HZ = 60;
const STEP = 1 / HZ;

describe('createFixedStep', () => {
  it('emits exactly one step per tick duration', () => {
    const clock = createFixedStep(HZ);
    expect(clock.advance(STEP)).toBe(1);
    expect(clock.advance(STEP)).toBe(1);
    expect(clock.tick).toBe(2);
  });

  it('accumulates sub-step deltas rather than dropping them', () => {
    const clock = createFixedStep(HZ);
    // Three frames at 180 Hz must add up to exactly one 60 Hz tick.
    expect(clock.advance(STEP / 3)).toBe(0);
    expect(clock.advance(STEP / 3)).toBe(0);
    expect(clock.advance(STEP / 3)).toBe(1);
  });

  it('emits multiple steps for a long frame', () => {
    const clock = createFixedStep(HZ);
    expect(clock.advance(STEP * 3)).toBe(3);
  });

  it('clamps a stall instead of producing a catch-up burst', () => {
    const clock = createFixedStep(HZ, { maxStepsPerAdvance: 5 });
    // A ten-second background-tab stall would otherwise ask for 600 ticks.
    expect(clock.advance(10)).toBe(5);
    expect(clock.didClamp).toBe(true);
    // The backlog is discarded, so the next frame is normal again.
    expect(clock.advance(STEP)).toBe(1);
    expect(clock.didClamp).toBe(false);
  });

  it('reports alpha as the leftover fraction of a tick', () => {
    const clock = createFixedStep(HZ);
    clock.advance(STEP * 1.5);
    expect(clock.alpha).toBeCloseTo(0.5, 6);
  });

  it('ignores non-positive and non-finite deltas', () => {
    const clock = createFixedStep(HZ);
    expect(clock.advance(0)).toBe(0);
    expect(clock.advance(-1)).toBe(0);
    expect(clock.advance(Number.NaN)).toBe(0);
    expect(clock.advance(Number.POSITIVE_INFINITY)).toBe(0);
    expect(clock.tick).toBe(0);
  });

  it('runs the same total ticks for jittery and steady frame times', () => {
    const steady = createFixedStep(HZ);
    for (let i = 0; i < 600; i++) steady.advance(STEP);

    const jittery = createFixedStep(HZ);
    // Alternating 30 Hz / 120 Hz frames covering the same ten seconds.
    for (let i = 0; i < 600; i++) jittery.advance(i % 2 === 0 ? STEP * 1.5 : STEP * 0.5);

    expect(jittery.tick).toBe(steady.tick);
  });

  it('rejects a non-positive rate', () => {
    expect(() => createFixedStep(0)).toThrow(/positive/);
  });
});
