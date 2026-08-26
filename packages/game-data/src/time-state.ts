/**
 * Mapping a moment to one of the eight region time states (SRS §18.2).
 *
 * Boundaries are anchored to the region's actual sunrise and sunset rather than to
 * fixed clock hours, so "sunset" is sunset in Los Angeles in December as well as in
 * June. `stateBlend` reports progress through the current state so lighting can
 * interpolate toward the next profile continuously and never pop (SRS §19.4).
 */

import { TimeState } from '@carstasy/shared-types';
import type { RegionTimeState } from '@carstasy/shared-types';
import { clamp01, computeSunTimes, dayFractionOf, getZonedTimeParts } from '@carstasy/utilities';

/** Ordered boundaries as fractions of the local day. */
interface DaySegment {
  state: TimeState;
  /** Start of the segment, `0..1`. */
  start: number;
}

const HOUR = 1 / 24;

/** Fallback sun times when a latitude has no sunrise or sunset on this date. */
const FALLBACK_SUNRISE_FRACTION = 6.5 * HOUR;
const FALLBACK_SUNSET_FRACTION = 19.5 * HOUR;

/**
 * Build the day's segment table.
 *
 * Dawn opens an hour before sunrise and sunset opens an hour before sundown, which
 * is where the interesting light actually is. The fixed-hour boundaries (noon,
 * evening, night, midnight) are clock-anchored because that is how they read to a
 * player, and they are clamped into order so a polar or near-polar region cannot
 * produce a segment that starts before the one before it.
 */
function buildSegments(sunriseFraction: number, sunsetFraction: number): DaySegment[] {
  const raw: DaySegment[] = [
    { state: TimeState.Midnight, start: 0 },
    { state: TimeState.Dawn, start: sunriseFraction - HOUR },
    { state: TimeState.Morning, start: sunriseFraction + HOUR * 0.5 },
    { state: TimeState.Noon, start: 11 * HOUR },
    { state: TimeState.Afternoon, start: 13 * HOUR },
    { state: TimeState.Sunset, start: sunsetFraction - HOUR },
    { state: TimeState.Evening, start: sunsetFraction + HOUR * 0.5 },
    { state: TimeState.Night, start: 21 * HOUR },
  ];

  // Force monotonic starts. Segments may collapse to zero width at extreme latitudes;
  // a zero-width segment is simply never selected, which is the correct behaviour.
  let previous = 0;
  for (const segment of raw) {
    if (segment.start < previous) segment.start = previous;
    if (segment.start > 1) segment.start = 1;
    previous = segment.start;
  }
  return raw;
}

export interface ResolvedTimeState {
  state: TimeState;
  /** `0..1` progress through the current state, i.e. blend toward the next one. */
  blend: number;
}

/**
 * Pick the time state for a fraction of the day, given the day's sun times.
 *
 * Exposed separately from {@link buildRegionTimeState} so tests and tooling can sweep
 * a whole day without constructing timestamps.
 */
export function resolveTimeState(
  dayFraction: number,
  sunriseFraction: number,
  sunsetFraction: number,
): ResolvedTimeState {
  const segments = buildSegments(sunriseFraction, sunsetFraction);
  const t = clamp01(dayFraction);

  let index = 0;
  for (let i = segments.length - 1; i >= 0; i--) {
    if (t >= (segments[i] as DaySegment).start) {
      index = i;
      break;
    }
  }

  const current = segments[index] as DaySegment;
  // The day wraps: the segment after the last one is midnight of the next day.
  const nextStart = index + 1 < segments.length ? (segments[index + 1] as DaySegment).start : 1;
  const width = nextStart - current.start;
  const blend = width <= 0 ? 0 : clamp01((t - current.start) / width);

  return { state: current.state, blend };
}

/**
 * Build the full region clock for an instant.
 *
 * This is the only place region local time is derived. Systems read
 * `RegionState.time`; they never call `Date.now()` or read the player's locale
 * (CLAUDE.md invariant 3).
 */
export function buildRegionTimeState(
  epochMs: number,
  timezone: string,
  latitude: number,
  longitude: number,
): RegionTimeState {
  const parts = getZonedTimeParts(epochMs, timezone);
  const dayFraction = dayFractionOf(parts);

  const sun = computeSunTimes(epochMs, latitude, longitude);

  const sunriseFraction =
    sun.sunriseEpochMs === null
      ? sun.alwaysDay
        ? 0
        : FALLBACK_SUNRISE_FRACTION
      : dayFractionOf(getZonedTimeParts(sun.sunriseEpochMs, timezone));

  const sunsetFraction =
    sun.sunsetEpochMs === null
      ? sun.alwaysDay
        ? 1
        : FALLBACK_SUNSET_FRACTION
      : dayFractionOf(getZonedTimeParts(sun.sunsetEpochMs, timezone));

  const resolved = resolveTimeState(dayFraction, sunriseFraction, sunsetFraction);

  return {
    epochMs,
    timezone,
    hour: parts.hour,
    minute: parts.minute,
    dayFraction,
    state: resolved.state,
    stateBlend: resolved.blend,
    sunriseEpochMs: sun.sunriseEpochMs ?? epochMs,
    sunsetEpochMs: sun.sunsetEpochMs ?? epochMs,
  };
}

/** Whether artificial lighting should be on by default in this state (SRS §18.3). */
export function isDarkTimeState(state: TimeState): boolean {
  return (
    state === TimeState.Evening ||
    state === TimeState.Night ||
    state === TimeState.Midnight ||
    state === TimeState.Dawn
  );
}
