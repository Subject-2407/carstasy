import { describe, expect, it } from 'vitest';
import {
  computeSunTimes,
  dayFractionOf,
  getZonedTimeParts,
  isValidTimeZone,
  startOfLocalDayEpochMs,
  timeZoneOffsetMinutes,
} from '../src/time.js';

const LA = 'America/Los_Angeles';
// Los Angeles, the first region target.
const LA_LAT = 34.0522;
const LA_LON = -118.2437;

describe('getZonedTimeParts', () => {
  it('resolves a region local time independent of the host timezone', () => {
    // 2026-01-15T20:30:00Z is 12:30 in Los Angeles (PST, UTC-8).
    const parts = getZonedTimeParts(Date.parse('2026-01-15T20:30:00Z'), LA);
    expect(parts).toMatchObject({ year: 2026, month: 1, day: 15, hour: 12, minute: 30 });
  });

  it('applies daylight saving from the platform tz database', () => {
    // Same UTC instant six months later is 13:30 (PDT, UTC-7).
    const parts = getZonedTimeParts(Date.parse('2026-07-15T20:30:00Z'), LA);
    expect(parts.hour).toBe(13);
  });

  it('handles a zone that crosses the date line into the previous day', () => {
    const parts = getZonedTimeParts(Date.parse('2026-01-15T02:00:00Z'), LA);
    expect(parts).toMatchObject({ day: 14, hour: 18 });
  });

  it('reads different zones from the same instant', () => {
    const instant = Date.parse('2026-03-01T12:00:00Z');
    expect(getZonedTimeParts(instant, 'Asia/Tokyo').hour).toBe(21);
    expect(getZonedTimeParts(instant, 'Europe/Rome').hour).toBe(13);
  });
});

describe('isValidTimeZone', () => {
  it('accepts real zones and rejects nonsense', () => {
    expect(isValidTimeZone(LA)).toBe(true);
    expect(isValidTimeZone('Asia/Tokyo')).toBe(true);
    expect(isValidTimeZone('Mars/Olympus_Mons')).toBe(false);
  });
});

describe('dayFractionOf', () => {
  it('maps midnight to 0 and midday to 0.5', () => {
    expect(dayFractionOf({ year: 2026, month: 1, day: 1, hour: 0, minute: 0, second: 0 })).toBe(0);
    expect(dayFractionOf({ year: 2026, month: 1, day: 1, hour: 12, minute: 0, second: 0 })).toBe(0.5);
  });

  it('stays below 1 at the last second of the day', () => {
    const fraction = dayFractionOf({ year: 2026, month: 1, day: 1, hour: 23, minute: 59, second: 59 });
    expect(fraction).toBeLessThan(1);
    expect(fraction).toBeGreaterThan(0.999);
  });
});

describe('timeZoneOffsetMinutes', () => {
  it('reports standard and daylight offsets', () => {
    expect(timeZoneOffsetMinutes(Date.parse('2026-01-15T20:30:00Z'), LA)).toBe(-480);
    expect(timeZoneOffsetMinutes(Date.parse('2026-07-15T20:30:00Z'), LA)).toBe(-420);
    expect(timeZoneOffsetMinutes(Date.parse('2026-01-15T20:30:00Z'), 'Asia/Tokyo')).toBe(540);
  });
});

describe('startOfLocalDayEpochMs', () => {
  it('lands on local midnight', () => {
    const instant = Date.parse('2026-01-15T20:30:00Z');
    const midnight = startOfLocalDayEpochMs(instant, LA);
    expect(getZonedTimeParts(midnight, LA)).toMatchObject({ day: 15, hour: 0, minute: 0, second: 0 });
  });
});

describe('computeSunTimes', () => {
  it('puts a Los Angeles winter sunrise and sunset at plausible local times', () => {
    const times = computeSunTimes(Date.parse('2026-01-15T20:00:00Z'), LA_LAT, LA_LON);
    expect(times.sunriseEpochMs).not.toBeNull();
    expect(times.sunsetEpochMs).not.toBeNull();

    const sunrise = getZonedTimeParts(times.sunriseEpochMs as number, LA);
    const sunset = getZonedTimeParts(times.sunsetEpochMs as number, LA);
    // Mid-January in LA: sunrise around 06:55, sunset around 17:05.
    expect(sunrise.hour).toBe(6);
    expect(sunset.hour).toBe(17);
  });

  it('gives a longer day in summer than in winter', () => {
    const winter = computeSunTimes(Date.parse('2026-01-15T20:00:00Z'), LA_LAT, LA_LON);
    const summer = computeSunTimes(Date.parse('2026-07-15T20:00:00Z'), LA_LAT, LA_LON);
    const length = (t: typeof winter) => (t.sunsetEpochMs as number) - (t.sunriseEpochMs as number);
    expect(length(summer)).toBeGreaterThan(length(winter));
  });

  it('orders sunrise before solar noon before sunset', () => {
    const times = computeSunTimes(Date.parse('2026-05-01T12:00:00Z'), LA_LAT, LA_LON);
    expect(times.sunriseEpochMs as number).toBeLessThan(times.solarNoonEpochMs);
    expect(times.solarNoonEpochMs).toBeLessThan(times.sunsetEpochMs as number);
  });

  it('reports polar day and polar night instead of returning nonsense', () => {
    const polarSummer = computeSunTimes(Date.parse('2026-06-21T12:00:00Z'), 78.2, 15.6);
    expect(polarSummer.alwaysDay).toBe(true);
    expect(polarSummer.sunriseEpochMs).toBeNull();

    const polarWinter = computeSunTimes(Date.parse('2026-12-21T12:00:00Z'), 78.2, 15.6);
    expect(polarWinter.alwaysNight).toBe(true);
    expect(polarWinter.sunsetEpochMs).toBeNull();
  });
});
