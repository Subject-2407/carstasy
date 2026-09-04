import { describe, expect, it } from 'vitest';
import { TIME_STATES, TimeState } from '@carstasy/shared-types';
import {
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
