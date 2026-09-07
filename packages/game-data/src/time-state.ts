/**
 * Mapping a moment to one of the eight region time states (SRS §18.2).
 *
 * Boundaries are anchored to the region's actual sunrise and sunset rather than to
 * fixed clock hours, so "sunset" is sunset in Los Angeles in December as well as in
 * June. `stateBlend` reports progress through the current state so lighting can
 * interpolate toward the next profile continuously and never pop (SRS §19.4).
 */

import { TIME_STATES, TimeState } from '@carstasy/shared-types';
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

// ---------------------------------------------------------------------------
// The day as a ring
// ---------------------------------------------------------------------------

/**
 * The eight states are keyframes on a ring, and the light is a cursor running round it.
 *
 * `resolveTimeState` answers "which state is it", which is the right question for a
 * label and the wrong one for a renderer: it makes the world's light a step function
 * with eight values, so evening arrives all at once and the street changes colour
 * between one frame and the next. `stateBlend` has always been there to fix that — the
 * type has said "drives continuous lighting blends" since it was written — and nothing
 * consumed it.
 *
 * What consumes it is a single number. `TIME_STATES` is already in the order the day
 * happens, so `index(state) + blend` is a position on a ring of length eight, and every
 * time-dependent thing in the game becomes a function of that one scalar instead of a
 * lookup keyed by an enum. Live time walks the ring at the speed of the region's clock;
 * a forced state is a cursor animated to a keyframe; both produce the same value and
 * neither is a special case downstream.
 *
 * **Region-agnostic on purpose.** Nothing here knows about Los Angeles. A region brings
 * its own `lightingProfile` — eight entries, one per keyframe — and its own sunrise and
 * sunset, which is what moves the keyframes around in real time. A second region gets
 * continuous lighting by existing.
 */

/** Keyframes on the day ring. `TIME_STATES` is already in the order the day happens. */
export const DAY_CYCLE_LENGTH = TIME_STATES.length;

/**
 * Where the light is: between two keyframes, and how far.
 *
 * `from === to` with `blend` at zero is a state exactly, which is what a forced time
 * settles on and what a keyframe boundary passes through.
 */
export interface TimePhase {
  from: TimeState;
  to: TimeState;
  /** `0..1` from `from` toward `to`. */
  blend: number;
}

/** A state's index on the ring, `0..7`. */
export function timeStateIndex(state: TimeState): number {
  const index = TIME_STATES.indexOf(state);
  return index < 0 ? 0 : index;
}

/** The keyframe after this one, wrapping midnight round to dawn. */
export function nextTimeState(state: TimeState): TimeState {
  return TIME_STATES[(timeStateIndex(state) + 1) % DAY_CYCLE_LENGTH] as TimeState;
}

/** A resolved state as a position on the ring, `0..8`. */
export function dayCyclePositionOf(resolved: ResolvedTimeState): number {
  return timeStateIndex(resolved.state) + clamp01(resolved.blend);
}

/** Bring any real number onto the ring, `0 <= position < DAY_CYCLE_LENGTH`. */
export function wrapDayCycle(position: number): number {
  const wrapped = position % DAY_CYCLE_LENGTH;
  return wrapped < 0 ? wrapped + DAY_CYCLE_LENGTH : wrapped;
}

/**
 * The shortest way round the ring from one position to another, signed.
 *
 * Midnight to dawn is one step forward, not seven back — and dawn to midnight is one
 * step *back* rather than seven forward, which is what makes forcing an adjacent state
 * a short transition whichever direction it is in.
 */
export function dayCycleDelta(from: number, to: number): number {
  const half = DAY_CYCLE_LENGTH / 2;
  let delta = wrapDayCycle(to) - wrapDayCycle(from);
  if (delta > half) delta -= DAY_CYCLE_LENGTH;
  if (delta < -half) delta += DAY_CYCLE_LENGTH;
  return delta;
}

/** The phase a ring position sits at: the keyframe below it, the one above, and how far. */
export function timePhaseAt(position: number): TimePhase {
  const wrapped = wrapDayCycle(position);
  const index = Math.floor(wrapped);
  return {
    from: TIME_STATES[index % DAY_CYCLE_LENGTH] as TimeState,
    to: TIME_STATES[(index + 1) % DAY_CYCLE_LENGTH] as TimeState,
    blend: wrapped - index,
  };
}
