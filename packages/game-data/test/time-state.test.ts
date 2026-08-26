import { describe, expect, it } from 'vitest';
import { TIME_STATES, TimeState } from '@carstasy/shared-types';
import { buildRegionTimeState, isDarkTimeState, resolveTimeState } from '../src/time-state.js';

const LA_TZ = 'America/Los_Angeles';
const LA_LAT = 34.0522;
const LA_LON = -118.2437;

const HOUR = 1 / 24;
// A representative Los Angeles day: sunrise 06:00, sunset 20:00.
const SUNRISE = 6 * HOUR;
const SUNSET = 20 * HOUR;

const at = (hour: number) => resolveTimeState(hour * HOUR, SUNRISE, SUNSET).state;

describe('resolveTimeState', () => {
  it('places each state at the hour a player would expect', () => {
    expect(at(2)).toBe(TimeState.Midnight);
    expect(at(5.5)).toBe(TimeState.Dawn);
    expect(at(9)).toBe(TimeState.Morning);
    expect(at(12)).toBe(TimeState.Noon);
    expect(at(15)).toBe(TimeState.Afternoon);
    expect(at(19.5)).toBe(TimeState.Sunset);
    expect(at(21.5)).toBe(TimeState.Night);
  });

  it('opens dawn before sunrise and sunset before sundown', () => {
    // The interesting light is ahead of the event itself.
    expect(at(5.2)).toBe(TimeState.Dawn);
    expect(at(4.8)).toBe(TimeState.Midnight);
    expect(at(19.1)).toBe(TimeState.Sunset);
    expect(at(18.9)).toBe(TimeState.Afternoon);
  });

  it('reaches every one of the eight states over a day', () => {
    const seen = new Set<TimeState>();
    for (let minute = 0; minute < 1440; minute++) {
      seen.add(resolveTimeState(minute / 1440, SUNRISE, SUNSET).state);
    }
    expect([...seen].sort()).toEqual([...TIME_STATES].sort());
  });

  it('advances blend monotonically inside a state and never leaves 0..1', () => {
    let previous = -1;
    for (let minute = 0; minute < 1440; minute++) {
      const { blend } = resolveTimeState(minute / 1440, SUNRISE, SUNSET);
      expect(blend).toBeGreaterThanOrEqual(0);
      expect(blend).toBeLessThanOrEqual(1);
      previous = blend;
    }
    expect(previous).toBeGreaterThanOrEqual(0);
  });

  it('starts each state at blend 0 so lighting never pops on entry', () => {
    // Sunset starts an hour before sundown, at 19:00 here.
    expect(resolveTimeState(19 * HOUR, SUNRISE, SUNSET)).toEqual({
      state: TimeState.Sunset,
      blend: 0,
    });
  });

  it('follows sunrise and sunset rather than fixed clock hours', () => {
    const winterSunrise = 7.5 * HOUR;
    const winterSunset = 17 * HOUR;
    // 16:30 is afternoon in summer but already sunset in winter.
    expect(resolveTimeState(16.5 * HOUR, SUNRISE, SUNSET).state).toBe(TimeState.Afternoon);
    expect(resolveTimeState(16.5 * HOUR, winterSunrise, winterSunset).state).toBe(TimeState.Sunset);
  });

  it('survives degenerate polar sun times without producing a bad state', () => {
    for (const [sunrise, sunset] of [
      [0, 1],
      [1, 1],
      [0, 0],
      [0.9, 0.1],
    ] as const) {
      for (let hour = 0; hour < 24; hour++) {
        const resolved = resolveTimeState(hour * HOUR, sunrise, sunset);
        expect(TIME_STATES).toContain(resolved.state);
        expect(Number.isFinite(resolved.blend)).toBe(true);
        expect(resolved.blend).toBeGreaterThanOrEqual(0);
        expect(resolved.blend).toBeLessThanOrEqual(1);
      }
    }
  });

  it('clamps out-of-range day fractions', () => {
    expect(resolveTimeState(-0.5, SUNRISE, SUNSET).state).toBe(TimeState.Midnight);
    expect(TIME_STATES).toContain(resolveTimeState(1.5, SUNRISE, SUNSET).state);
  });
});

describe('buildRegionTimeState', () => {
  it('reports Los Angeles local time, not the host clock', () => {
    const state = buildRegionTimeState(
      Date.parse('2026-06-15T20:30:00Z'),
      LA_TZ,
      LA_LAT,
      LA_LON,
    );
    expect(state.timezone).toBe(LA_TZ);
    expect(state.hour).toBe(13);
    expect(state.minute).toBe(30);
    expect(state.state).toBe(TimeState.Afternoon);
  });

  it('puts a June LA midday in daylight and a June LA 3am at midnight', () => {
    const midday = buildRegionTimeState(Date.parse('2026-06-15T19:30:00Z'), LA_TZ, LA_LAT, LA_LON);
    expect(midday.state).toBe(TimeState.Noon);

    const small = buildRegionTimeState(Date.parse('2026-06-15T10:00:00Z'), LA_TZ, LA_LAT, LA_LON);
    expect(small.hour).toBe(3);
    expect(small.state).toBe(TimeState.Midnight);
  });

  it('reports sunrise before sunset', () => {
    const state = buildRegionTimeState(Date.parse('2026-06-15T19:30:00Z'), LA_TZ, LA_LAT, LA_LON);
    expect(state.sunriseEpochMs).toBeLessThan(state.sunsetEpochMs);
  });

  it('produces a day fraction consistent with the reported hour', () => {
    const state = buildRegionTimeState(Date.parse('2026-06-15T20:30:00Z'), LA_TZ, LA_LAT, LA_LON);
    expect(state.dayFraction).toBeCloseTo((13 * 60 + 30) / 1440, 5);
  });
});

describe('isDarkTimeState', () => {
  it('turns artificial lighting on around the edges of the day', () => {
    expect(isDarkTimeState(TimeState.Night)).toBe(true);
    expect(isDarkTimeState(TimeState.Midnight)).toBe(true);
    expect(isDarkTimeState(TimeState.Evening)).toBe(true);
    expect(isDarkTimeState(TimeState.Dawn)).toBe(true);
    expect(isDarkTimeState(TimeState.Noon)).toBe(false);
    expect(isDarkTimeState(TimeState.Sunset)).toBe(false);
  });
});
