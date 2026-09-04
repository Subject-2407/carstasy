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
 */

import { buildRegionTimeState } from '@carstasy/game-data';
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

export class TimeOfDay {
  private override: TimeState | null = null;

  constructor(private clock: RegionClock | null) {}

  /** Point the clock at a region, keeping any override the player has set. */
  setRegion(clock: RegionClock | null): void {
    this.clock = clock;
  }

  /** Force a state, or pass `null` to hand the clock back to the region. */
  set(state: TimeState | null): void {
    this.override = state;
  }

  get forced(): TimeState | null {
    return this.override;
  }

  /**
   * The state to draw.
   *
   * `epochMs` is passed in rather than read here so the caller owns the one wall-clock
   * read in the chain — which is also what lets a test sweep a whole day.
   *
   * With no region in hand it falls back to afternoon rather than throwing: an area is
   * still fully playable without its region loaded, and a missing clock should cost the
   * sky its accuracy and nothing else.
   */
  resolve(epochMs: number): TimeState {
    if (this.override !== null) return this.override;
    if (this.clock === null) return TimeState.Afternoon;
    return buildRegionTimeState(epochMs, this.clock.timezone, this.clock.latitude, this.clock.longitude)
      .state;
  }

  /** How the current state should be labelled in the debug HUD. */
  label(epochMs: number): string {
    const state = this.resolve(epochMs);
    return this.override === null ? `${state} (live)` : `${state} (forced)`;
  }
}
