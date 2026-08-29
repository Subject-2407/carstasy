/**
 * Control bindings.
 *
 * Rebindable from the start, because the design specification requires it and retrofitting rebinding
 * onto hardcoded keys means touching every reader.
 *
 * A binding maps an action to one or more *sources*. Keyboard keys are digital;
 * gamepad axes and triggers are analog and pass through unchanged, which matters more
 * here than in most games: the clutch is a core skill and a real pedal is the natural
 * way to feather it.
 */

import { InputAction } from '@carstasy/shared-types';

export type BindingSource =
  | { kind: 'key'; code: string }
  | { kind: 'gamepadButton'; index: number }
  /** `-1..1` axis. `invert` flips it; `deadZone` suppresses stick drift. */
  | { kind: 'gamepadAxis'; index: number; invert?: boolean; deadZone?: number };

export interface ActionBinding {
  action: InputAction;
  sources: BindingSource[];
}

/**
 * Default keyboard layout.
 *
 * `KeyboardEvent.code` is used rather than `key`, so bindings follow physical position
 * and do not break on a non-QWERTY layout or when a modifier changes the character
 * produced.
 */
export const DEFAULT_BINDINGS: readonly ActionBinding[] = Object.freeze([
  /*
   * The vertical arrows are lane changes, not the pedals, so throttle and brake are
   * W and S alone. Sharing them was the first arrangement and it made every attempt to
   * pull out overlap with the accelerator.
   */
  { action: InputAction.Throttle, sources: [{ kind: 'key', code: 'KeyW' }] },
  { action: InputAction.Brake, sources: [{ kind: 'key', code: 'KeyS' }] },
  { action: InputAction.Clutch, sources: [{ kind: 'key', code: 'ShiftLeft' }] },
  { action: InputAction.SteerLeft, sources: [{ kind: 'key', code: 'ArrowLeft' }, { kind: 'key', code: 'KeyA' }] },
  { action: InputAction.SteerRight, sources: [{ kind: 'key', code: 'ArrowRight' }, { kind: 'key', code: 'KeyD' }] },
  { action: InputAction.Handbrake, sources: [{ kind: 'key', code: 'Space' }] },
  { action: InputAction.ShiftUp, sources: [{ kind: 'key', code: 'KeyE' }] },
  { action: InputAction.ShiftDown, sources: [{ kind: 'key', code: 'KeyQ' }] },
  { action: InputAction.ToggleReverse, sources: [{ kind: 'key', code: 'KeyR' }] },
  { action: InputAction.Interact, sources: [{ kind: 'key', code: 'KeyF' }] },
  { action: InputAction.StartEngine, sources: [{ kind: 'key', code: 'KeyG' }] },
  /*
   * Lane changes get the vertical arrows. Steering is continuous and about the x axis —
   * it is what turns the car around; a lane change is a discrete press that moves one
   * lane up or down the screen, and on foot the same press steps across the road. They
   * started on Q and E, which are the gear shifts, so every upshift also changed lane.
   */
  { action: InputAction.LaneUp, sources: [{ kind: 'key', code: 'ArrowUp' }] },
  { action: InputAction.LaneDown, sources: [{ kind: 'key', code: 'ArrowDown' }] },
  { action: InputAction.WalkLeft, sources: [{ kind: 'key', code: 'ArrowLeft' }] },
  { action: InputAction.WalkRight, sources: [{ kind: 'key', code: 'ArrowRight' }] },
  { action: InputAction.ToggleDebugHud, sources: [{ kind: 'key', code: 'F3' }] },
]);

/**
 * How fast a *digital* source moves an analog axis, in seconds for full travel.
 *
 * A key is on or off, but the clutch and throttle are pedals. Rather than snapping,
 * a held key ramps the axis at these rates, which is what makes a keyboard playable at
 * all — and it is a setting rather than a constant because it is squarely an
 * accessibility control.
 *
 * The clutch numbers are deliberate. Pressing is quick, so declutching is crisp;
 * *releasing* takes longer, so a player who simply lets go still dumps it hard enough
 * to stall, while a player who pumps the key gets genuine feathering. An analog pedal
 * or trigger bypasses all of this and is the better way to drive.
 */
export interface DigitalAxisRates {
  throttlePressSeconds: number;
  throttleReleaseSeconds: number;
  brakePressSeconds: number;
  brakeReleaseSeconds: number;
  clutchPressSeconds: number;
  clutchReleaseSeconds: number;
  steerPressSeconds: number;
  steerReleaseSeconds: number;
}

export const DEFAULT_AXIS_RATES: Readonly<DigitalAxisRates> = Object.freeze({
  throttlePressSeconds: 0.12,
  throttleReleaseSeconds: 0.1,
  brakePressSeconds: 0.1,
  brakeReleaseSeconds: 0.08,
  clutchPressSeconds: 0.1,
  clutchReleaseSeconds: 0.22,
  steerPressSeconds: 0.08,
  steerReleaseSeconds: 0.12,
});

const STORAGE_KEY = 'carstasy.bindings.v1';

/** Look up the sources bound to an action. */
export function sourcesFor(
  bindings: readonly ActionBinding[],
  action: InputAction,
): readonly BindingSource[] {
  return bindings.find((binding) => binding.action === action)?.sources ?? [];
}

/**
 * Replace the sources for one action, returning a new binding list.
 *
 * Immutable so a rebinding UI can preview a change and discard it.
 */
export function withBinding(
  bindings: readonly ActionBinding[],
  action: InputAction,
  sources: BindingSource[],
): ActionBinding[] {
  const next = bindings.filter((binding) => binding.action !== action);
  next.push({ action, sources });
  return next;
}

/**
 * Actions already using a source, so a rebinding UI can warn about a clash.
 *
 * Clashes are reported rather than prevented: sharing a key between driving and
 * walking actions is deliberate here, since the two are never active at once.
 */
export function conflictsFor(
  bindings: readonly ActionBinding[],
  source: BindingSource,
): InputAction[] {
  return bindings
    .filter((binding) => binding.sources.some((candidate) => sameSource(candidate, source)))
    .map((binding) => binding.action);
}

export function sameSource(a: BindingSource, b: BindingSource): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'key' && b.kind === 'key') return a.code === b.code;
  if (a.kind === 'gamepadButton' && b.kind === 'gamepadButton') return a.index === b.index;
  if (a.kind === 'gamepadAxis' && b.kind === 'gamepadAxis') return a.index === b.index;
  return false;
}

/** Human-readable label for a binding, for the controls screen. */
export function describeSource(source: BindingSource): string {
  switch (source.kind) {
    case 'key':
      return source.code.replace(/^(Key|Digit|Arrow)/, '');
    case 'gamepadButton':
      return `PAD ${source.index}`;
    case 'gamepadAxis':
      return `AXIS ${source.index}${source.invert === true ? '-' : '+'}`;
  }
}

/**
 * Load saved bindings, falling back to the defaults.
 *
 * Any stored value that does not parse is discarded rather than repaired: a player
 * with corrupt settings should get working controls, not a subtly broken subset.
 */
export function loadBindings(): ActionBinding[] {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return [...DEFAULT_BINDINGS];

    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [...DEFAULT_BINDINGS];

    const valid = parsed.filter(
      (entry): entry is ActionBinding =>
        typeof entry === 'object' &&
        entry !== null &&
        typeof (entry as ActionBinding).action === 'string' &&
        Array.isArray((entry as ActionBinding).sources),
    );
    if (valid.length === 0) return [...DEFAULT_BINDINGS];

    // Any action the stored set does not cover keeps its default binding.
    const covered = new Set(valid.map((binding) => binding.action));
    return [...valid, ...DEFAULT_BINDINGS.filter((binding) => !covered.has(binding.action))];
  } catch {
    return [...DEFAULT_BINDINGS];
  }
}

export function saveBindings(bindings: readonly ActionBinding[]): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(bindings));
  } catch {
    // Private browsing or a full quota. Losing a preference is not worth a crash.
  }
}
