/**
 * Which time state the world is being drawn at, and the developer override for it.
 *
 * The region's local time is the truth (the design specification — the *region's* clock, never
 * the player's machine's), and this is a thin box around it holding one optional
 * override. Tuning eight lighting states by waiting for the sun is not a workflow, and
 * `?scene=driving` and `?area=venice` already establish that reaching a specific
 * condition directly is worth a shortcut.
 *
 * Kept out of the scene and free of Phaser so the key mapping and the resolution rule
 * can be asserted without a renderer — and so P4-T1, which replaces `resolve` with a
 * real `RegionState` subscription, has one function to change rather than a scene to
 * unpick.
 *
 * ## The cursor
 *
 * What this hands the renderer is not a state, it is a position on the day ring
 * (`dayCyclePositionOf`) — a single number that both sources of time can produce and
 * that nothing downstream has to disambiguate:
 *
 * - **Live** is the region's own clock, and it already moves continuously: the position
 *   is the current state's index plus its `stateBlend`, which walks from dawn to
 *   midnight over a day without ever stepping.
 * - **Forced** is a keyframe, and it *would* step - pressing `7` used to swap night in
 *   between two frames. So the cursor is animated to it instead, over
 *   `FORCED_TRANSITION_SECONDS`, taking the shorter way round the ring. Pressing a digit
 *   plays the transition into that state rather than cutting to it, which is the thing
 *   the override exists to let you look at.
 *
 * Both settle on the same representation, so the renderer has one code path and a
 * forced dusk looks exactly like a real one.
 */

import {
  buildRegionTimeState,
  dayCycleDelta,
  dayCyclePositionOf,
  timePhaseAt,
  timeStateIndex,
  wrapDayCycle,
} from '@carstasy/game-data';
import type { TimePhase } from '@carstasy/game-data';
import { TimeState } from '@carstasy/shared-types';

/** The part of a `Region` the clock needs. Structural, so a `Region` satisfies it. */
export interface RegionClock {
  timezone: string;
  latitude: number;
  longitude: number;
}

/**
 * The eight states in the order the design specification lists them, which is also the order they
 * happen in. Keys `1`-`8` pick them, `9` hands the clock back to the region.
 *
 * Digit keys rather than letters because they are already in order, they do not collide
 * with any driving binding (`bindings.ts` uses letters, arrows and modifiers), and the
 * mapping needs no legend beyond "1 is dawn, 8 is midnight".
 */
export const TIME_STATE_KEYS: readonly TimeState[] = Object.freeze([
  TimeState.Dawn,
  TimeState.Morning,
  TimeState.Noon,
  TimeState.Afternoon,
  TimeState.Sunset,
  TimeState.Evening,
  TimeState.Night,
  TimeState.Midnight,
]);

/** The digit that returns to the region's real local time. */
export const REAL_TIME_KEY_DIGIT = 9;

/**
 * The time state a digit selects, or `null` for the "back to real time" digit and for
 * any digit that is not a time key at all.
 *
 * `1`-`8` are the states, `9` is real time, `0` is nothing. Returning `null` for both
 * `9` and `0` would lose the distinction, so this only answers the first question and
 * `isRealTimeDigit` answers the second.
 */
export function timeStateForDigit(digit: number): TimeState | null {
  if (!Number.isInteger(digit) || digit < 1 || digit > TIME_STATE_KEYS.length) return null;
  return TIME_STATE_KEYS[digit - 1] as TimeState;
}

/** Whether a digit is the one that clears the override. */
export function isRealTimeDigit(digit: number): boolean {
  return digit === REAL_TIME_KEY_DIGIT;
}

/**
 * How long the cursor takes to reach a forced state, seconds.
 *
 * Fixed regardless of how far round the ring it has to go, so forcing midnight from noon
 * fast-forwards through the whole afternoon in the same time that night to midnight
 * takes. Long enough to read as a sunset rather than a fade, short enough that tuning a
 * night scene is not spent waiting for one.
 */
export const FORCED_TRANSITION_SECONDS = 1.6;

/**
 * Longest frame the cursor will integrate in one go.
 *
 * A tab-out hands back a delta of several seconds, and without this the first frame back
 * would land the transition instantly - which is fine - while a mid-transition alt-tab
 * would jump the cursor somewhere it never animated through. Clamping makes a long frame
 * a slow one instead of a discontinuous one.
 */
const MAX_STEP_SECONDS = 1 / 15;

/** An animation of the cursor from where it was to where it was asked to go. */
interface Transition {
  from: number;
  /** Signed, so it carries which way round the ring it is going. */
  delta: number;
  elapsed: number;
}

/** Ease in and out, so a forced transition starts and lands softly. */
function smoothstep(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped * clamped * (3 - 2 * clamped);
}

export class TimeOfDay {
  private override: TimeState | null = null;
  /** Where the light is being drawn, `0..8`. `null` until the first advance snaps it. */
  private shown: number | null = null;
  private transition: Transition | null = null;
  /**
   * The live position, and the second it was worked out for.
   *
   * `buildRegionTimeState` runs `Intl.DateTimeFormat` and a solar position solve, which
   * is nothing once an hour and real money sixty times a second. The position moves by
   * one part in 86,400 of a day per second, so a one-second cache is exact to far below
   * anything a pixel can show.
   */
  private cachedLive: { second: number; position: number } | null = null;

  constructor(private clock: RegionClock | null) {}

  /** Point the clock at a region, keeping any override the player has set. */
  setRegion(clock: RegionClock | null): void {
    this.clock = clock;
    this.cachedLive = null;
  }

  /**
   * Force a state, or pass `null` to hand the clock back to the region.
   *
   * Either way this only names a destination - the cursor animates there. Pressing a
   * second digit mid-transition retargets from wherever the light currently is, rather
   * than from where the last one started.
   */
  set(state: TimeState | null, epochMs = Date.now()): void {
    this.override = state;
    if (this.shown === null) return;
    const delta = dayCycleDelta(this.shown, this.targetPosition(epochMs));
    this.transition = delta === 0 ? null : { from: this.shown, delta, elapsed: 0 };
  }

  get forced(): TimeState | null {
    return this.override;
  }

  /** Whether the light is still moving toward a state it was asked for. */
  get transitioning(): boolean {
    return this.transition !== null;
  }

  /**
   * Where the light is being asked to be.
   *
   * `epochMs` is passed in rather than read here so the caller owns the one wall-clock
   * read in the chain - which is also what lets a test sweep a whole day.
   *
   * With no region in hand it falls back to afternoon rather than throwing: an area is
   * still fully playable without its region loaded, and a missing clock should cost the
   * sky its accuracy and nothing else.
   */
  private targetPosition(epochMs: number): number {
    if (this.override !== null) return timeStateIndex(this.override);
    if (this.clock === null) return timeStateIndex(TimeState.Afternoon);

    const second = Math.floor(epochMs / 1000);
    if (this.cachedLive !== null && this.cachedLive.second === second) {
      return this.cachedLive.position;
    }

    const time = buildRegionTimeState(
      epochMs,
      this.clock.timezone,
      this.clock.latitude,
      this.clock.longitude,
    );
    const position = dayCyclePositionOf({ state: time.state, blend: time.stateBlend });
    this.cachedLive = { second, position };
    return position;
  }

  /**
   * Move the cursor and report where it landed.
   *
   * Called once a frame with the frame's own delta. The first call snaps rather than
   * animating: an area opening at midnight should open at midnight, not sweep into it
   * from wherever the ring's zero happens to be.
   */
  advance(epochMs: number, deltaSeconds: number): TimePhase {
    const target = this.targetPosition(epochMs);

    if (this.shown === null) {
      this.shown = target;
      this.transition = null;
      return timePhaseAt(this.shown);
    }

    const active = this.transition;
    if (active === null) {
      // Settled. Live time keeps moving on its own and needs no animation to follow it;
      // a forced state does not move at all.
      this.shown = target;
      return timePhaseAt(this.shown);
    }

    active.elapsed += Math.min(Math.max(0, deltaSeconds), MAX_STEP_SECONDS);
    const through = active.elapsed / FORCED_TRANSITION_SECONDS;
    if (through >= 1) {
      this.transition = null;
      this.shown = target;
      return timePhaseAt(this.shown);
    }

    this.shown = wrapDayCycle(active.from + active.delta * smoothstep(through));
    return timePhaseAt(this.shown);
  }

  /** Where the light is right now, without moving it. For the HUD and for tests. */
  phase(epochMs: number): TimePhase {
    return timePhaseAt(this.shown ?? this.targetPosition(epochMs));
  }

  /**
   * The state the world reads as, in one word.
   *
   * The phase's *lower* keyframe, which is the segment the clock is in - and emphatically
   * not the nearer of the two. Noon's segment runs from eleven to one, so twelve o'clock
   * sits exactly halfway to afternoon; "nearest" calls that afternoon, and a readout that
   * says afternoon at midday is wrong however defensible the arithmetic is.
   *
   * Kept as one word because a debug readout, an ambience track and a save file all want
   * a name for the hour even though the renderer wants two keyframes and a blend.
   */
  resolve(epochMs: number): TimeState {
    return this.phase(epochMs).from;
  }

  /** How the current state should be labelled in the debug HUD. */
  label(epochMs: number): string {
    const state = this.resolve(epochMs);
    const source = this.override === null ? 'live' : 'forced';
    return this.transition === null ? `${state} (${source})` : `${state} (${source}, easing)`;
  }
}
