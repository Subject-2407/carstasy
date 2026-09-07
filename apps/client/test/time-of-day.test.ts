import { describe, expect, it } from 'vitest';
import { TIME_STATES, TimeState } from '@carstasy/shared-types';
import { dayCycleDelta, timeStateIndex, wrapDayCycle } from '@carstasy/game-data';
import type { TimePhase } from '@carstasy/game-data';
import {
  FORCED_TRANSITION_SECONDS,
  REAL_TIME_KEY_DIGIT,
  TIME_STATE_KEYS,
  TimeOfDay,
  isRealTimeDigit,
  timeStateForDigit,
} from '../src/game/time-of-day.js';

/** Los Angeles, which is the region every one of these states belongs to. */
const LA = { timezone: 'America/Los_Angeles', latitude: 34.05, longitude: -118.24 };

/** 2026-09-04, 03:00 UTC — 20:00 the previous evening in Los Angeles. */
const EVENING_UTC = Date.UTC(2026, 8, 4, 3, 0, 0);
/** 2026-09-04, 19:00 UTC — noon in Los Angeles. */
const MIDDAY_UTC = Date.UTC(2026, 8, 4, 19, 0, 0);

describe('the digit key mapping', () => {
  it('maps 1-8 onto the eight time states, in the order the day happens', () => {
    // Digits because they are already in order and need no legend beyond "1 is dawn".
    expect(TIME_STATE_KEYS).toEqual([
      TimeState.Dawn,
      TimeState.Morning,
      TimeState.Noon,
      TimeState.Afternoon,
      TimeState.Sunset,
      TimeState.Evening,
      TimeState.Night,
      TimeState.Midnight,
    ]);
    for (const [index, state] of TIME_STATE_KEYS.entries()) {
      expect(timeStateForDigit(index + 1)).toBe(state);
    }
  });

  it('covers every state the region can be in, with none left unreachable', () => {
    expect([...TIME_STATE_KEYS].sort()).toEqual([...TIME_STATES].sort());
  });

  it('reserves 9 for handing the clock back to the region', () => {
    expect(REAL_TIME_KEY_DIGIT).toBe(9);
    expect(isRealTimeDigit(9)).toBe(true);
    expect(timeStateForDigit(9)).toBeNull();
  });

  it('ignores digits that are neither a state nor the real-time key', () => {
    for (const digit of [0, 10, -1, 1.5, Number.NaN]) {
      expect(timeStateForDigit(digit), String(digit)).toBeNull();
      expect(isRealTimeDigit(digit), String(digit)).toBe(false);
    }
  });
});

describe('TimeOfDay', () => {
  it('reports the region’s own local time when nothing is forced', () => {
    /*
     * The region's clock, never the host's. This is the invariant the whole class exists
     * to protect: a player in Jakarta driving Hollywood at 8 pm Los Angeles time gets a
     * Los Angeles evening (CLAUDE.md invariant 3, SRS §63.1-2).
     */
    const clock = new TimeOfDay(LA);
    expect(clock.forced).toBeNull();
    expect(clock.resolve(EVENING_UTC)).toBe(TimeState.Evening);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Noon);
  });

  it('returns the forced state regardless of the hour, once one is set', () => {
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Midnight);
    expect(clock.forced).toBe(TimeState.Midnight);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Midnight);
    expect(clock.resolve(EVENING_UTC)).toBe(TimeState.Midnight);
  });

  it('hands the clock back to the region when the override is cleared', () => {
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Dawn);
    clock.set(null);
    expect(clock.forced).toBeNull();
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Noon);
  });

  it('keeps a forced state across an area crossing', () => {
    /*
     * `setRegion` is called from the scene's `init`, which re-runs on every crossing.
     * Losing the override there would drop you back to real time halfway through tuning
     * a night scene because you drove into Sunset Strip.
     */
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Night);
    clock.setRegion(LA);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Night);
  });

  it('falls back to an afternoon with no region loaded, rather than throwing', () => {
    // An area is fully playable without its region; a missing clock should cost the sky
    // its accuracy and nothing else.
    const clock = new TimeOfDay(null);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Afternoon);
  });

  it('still honours an override with no region loaded', () => {
    const clock = new TimeOfDay(null);
    clock.set(TimeState.Sunset);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Sunset);
  });

  it('reads the clock from its argument, never from the wall', () => {
    // The one wall-clock read in the chain belongs to the caller, which is what lets a
    // test sweep a whole day and what keeps this class pure.
    const clock = new TimeOfDay(LA);
    const sweep = new Set<TimeState>();
    for (let hour = 0; hour < 24; hour++) {
      sweep.add(clock.resolve(Date.UTC(2026, 8, 4, hour, 0, 0)));
    }
    expect(sweep.size).toBeGreaterThan(4);
  });

  it('labels the state and says whether it is live or forced', () => {
    const clock = new TimeOfDay(LA);
    expect(clock.label(MIDDAY_UTC)).toBe('noon (live)');
    clock.set(TimeState.Night);
    expect(clock.label(MIDDAY_UTC)).toBe('night (forced)');
  });
});

/** A frame at sixty hertz, which is what the scene actually calls `advance` with. */
const FRAME = 1 / 60;

/** Where a phase sits on the ring, as the single number the renderer is driven by. */
const positionOf = (phase: TimePhase): number => timeStateIndex(phase.from) + phase.blend;

/** Run the clock forward and collect the position at every frame. */
function drive(clock: TimeOfDay, seconds: number, epochMs: number): number[] {
  const positions: number[] = [];
  for (let elapsed = 0; elapsed < seconds; elapsed += FRAME) {
    positions.push(positionOf(clock.advance(epochMs, FRAME)));
  }
  return positions;
}

describe('the day cursor', () => {
  it('opens at the hour rather than sweeping into it', () => {
    /*
     * The first frame of a night session has to *be* night. Easing from the ring's zero
     * would open every area on a dawn that then raced to wherever the clock actually is.
     */
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Midnight, MIDDAY_UTC);
    const phase = clock.advance(MIDDAY_UTC, 0);
    expect(phase.from).toBe(TimeState.Midnight);
    expect(phase.blend).toBe(0);
    expect(clock.transitioning).toBe(false);
  });

  it('eases into a forced state instead of cutting to it', () => {
    const clock = new TimeOfDay(LA);
    clock.advance(MIDDAY_UTC, 0);
    const opening = positionOf(clock.phase(MIDDAY_UTC));

    clock.set(TimeState.Sunset, MIDDAY_UTC);
    expect(clock.transitioning).toBe(true);

    // A frame in, the light has moved but has not arrived.
    const first = positionOf(clock.advance(MIDDAY_UTC, FRAME));
    expect(first).not.toBe(opening);
    expect(first).not.toBe(timeStateIndex(TimeState.Sunset));
  });

  it('arrives exactly, and stops', () => {
    const clock = new TimeOfDay(LA);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Night, MIDDAY_UTC);
    // Generously longer than the transition, since a frame is clamped on the way in.
    drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC);

    expect(clock.transitioning).toBe(false);
    const phase = clock.phase(MIDDAY_UTC);
    expect(phase.from).toBe(TimeState.Night);
    expect(phase.blend).toBe(0);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Night);
  });

  it('never jumps on any frame of a transition', () => {
    /*
     * The property the whole feature is. Forcing midnight from midday is the longest
     * move the ring allows, and no single frame of it may step further than a small
     * fraction of a keyframe — a bigger step is a pop, which is the thing being fixed.
     */
    const clock = new TimeOfDay(LA);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Midnight, MIDDAY_UTC);
    const positions = drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC);

    for (let i = 1; i < positions.length; i++) {
      const step = Math.abs(dayCycleDelta(positions[i - 1] as number, positions[i] as number));
      expect(step, `frame ${i}`).toBeLessThan(0.2);
    }
  });

  it('takes the shorter way round the ring', () => {
    // Midnight is one step back from dawn, not seven forward. Fixed duration means a
    // long move is a fast one, so the only thing distance decides is which way it goes.
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Dawn, MIDDAY_UTC);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Midnight, MIDDAY_UTC);

    const positions = drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC);
    // It went backwards through the wrap, so it never touched the middle of the day.
    for (const position of positions) {
      expect(position < 1 || position > 6.5, String(position)).toBe(true);
    }
  });

  it('retargets from where the light is, not from where the last move started', () => {
    /*
     * Pressing a second digit halfway through a transition. Restarting from the previous
     * origin would snap the light backwards for one frame before setting off again.
     */
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Noon, MIDDAY_UTC);
    clock.advance(MIDDAY_UTC, 0);

    clock.set(TimeState.Midnight, MIDDAY_UTC);
    drive(clock, FORCED_TRANSITION_SECONDS / 2, MIDDAY_UTC);
    const interrupted = positionOf(clock.phase(MIDDAY_UTC));

    clock.set(TimeState.Sunset, MIDDAY_UTC);
    const resumed = positionOf(clock.advance(MIDDAY_UTC, FRAME));
    expect(Math.abs(dayCycleDelta(interrupted, resumed))).toBeLessThan(0.2);

    drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC);
    expect(clock.phase(MIDDAY_UTC).from).toBe(TimeState.Sunset);
  });

  it('does not move at all when the state it is given is the one it is on', () => {
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Night, MIDDAY_UTC);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Night, MIDDAY_UTC);
    expect(clock.transitioning).toBe(false);
  });

  it('follows live time with no transition at all', () => {
    // Live already moves continuously; animating toward it would be a second, slower
    // clock chasing the first.
    const clock = new TimeOfDay(LA);
    clock.advance(MIDDAY_UTC, 0);
    clock.advance(MIDDAY_UTC + 1000, FRAME);
    expect(clock.transitioning).toBe(false);
    expect(clock.phase(MIDDAY_UTC).from).toBe(TimeState.Noon);
  });

  it('eases back when the clock is handed to the region', () => {
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Midnight, MIDDAY_UTC);
    clock.advance(MIDDAY_UTC, 0);

    clock.set(null, MIDDAY_UTC);
    expect(clock.forced).toBeNull();
    expect(clock.transitioning).toBe(true);

    drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC);
    expect(clock.transitioning).toBe(false);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Noon);
  });

  it('turns a long frame into a slow one rather than a discontinuous one', () => {
    /*
     * An alt-tab hands back a delta of seconds. Integrating it whole would teleport the
     * cursor to somewhere it never animated through, which is the pop this exists to
     * avoid — arriving early is fine, skipping the middle is not.
     */
    const clock = new TimeOfDay(LA);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Midnight, MIDDAY_UTC);
    const after = positionOf(clock.advance(MIDDAY_UTC, 30));
    expect(clock.transitioning).toBe(true);
    expect(Math.abs(dayCycleDelta(timeStateIndex(TimeState.Noon), after))).toBeLessThan(0.5);
  });

  it('keeps the cursor on the ring the whole way round', () => {
    const clock = new TimeOfDay(LA);
    clock.set(TimeState.Dawn, MIDDAY_UTC);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Midnight, MIDDAY_UTC);
    for (const position of drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC)) {
      expect(position).toBeGreaterThanOrEqual(0);
      expect(position).toBeLessThan(8);
      expect(position).toBe(wrapDayCycle(position));
    }
  });

  it('says so in the readout while the light is still moving', () => {
    const clock = new TimeOfDay(LA);
    clock.advance(MIDDAY_UTC, 0);
    clock.set(TimeState.Night, MIDDAY_UTC);
    clock.advance(MIDDAY_UTC, FRAME);
    expect(clock.label(MIDDAY_UTC)).toContain('easing');

    drive(clock, FORCED_TRANSITION_SECONDS * 3, MIDDAY_UTC);
    expect(clock.label(MIDDAY_UTC)).toBe('night (forced)');
  });

  it('reports the segment it is in, not the nearer keyframe', () => {
    /*
     * Noon's segment runs eleven to one, so midday sits exactly halfway to afternoon.
     * "Nearest" calls that afternoon, and a readout saying afternoon at midday is wrong
     * however defensible the arithmetic.
     */
    const clock = new TimeOfDay(LA);
    expect(clock.phase(MIDDAY_UTC).blend).toBeCloseTo(0.5, 1);
    expect(clock.resolve(MIDDAY_UTC)).toBe(TimeState.Noon);
  });
});
