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
   * WASD in both modes, meaning what it usually means in each.
   *
   * Driving: W and S are the pedals, A and D the steering — the vehicle's ordinary
   * lateral intent, changing lane at any speed under way. Turning the car around is a
   * separate, deliberate action layered on top of the same steer axis: hold
   * `TurnaroundModifier` (Alt) and steer at or near full deflection, while moving, to
   * commit to a U-turn — see `direction.ts`. It is its own modifier rather than
   * something steer does on its own below some speed, so an ordinary hard lane change
   * at speed can never be mistaken for a driver asking to reverse direction.
   *
   * On foot: A and D walk along the street and W and S move across it. The pedals are
   * free on foot, so depth gets the natural keys — and the two modes are never active
   * at once, which is what makes sharing them safe (see `conflictsFor`).
   */
  { action: InputAction.Throttle, sources: [{ kind: 'key', code: 'KeyW' }, { kind: 'gamepadButton', index: 7 }] },
  { action: InputAction.Brake, sources: [{ kind: 'key', code: 'KeyS' }, { kind: 'gamepadButton', index: 6 }] },
  { action: InputAction.Clutch, sources: [{ kind: 'key', code: 'ShiftLeft' }, { kind: 'gamepadButton', index: 4 }] },
  {
    action: InputAction.SteerLeft,
    sources: [
      { kind: 'key', code: 'ArrowLeft' },
      { kind: 'key', code: 'KeyA' },
      { kind: 'gamepadButton', index: 14 },
    ],
  },
  {
    action: InputAction.SteerRight,
    sources: [
      { kind: 'key', code: 'ArrowRight' },
      { kind: 'key', code: 'KeyD' },
      { kind: 'gamepadButton', index: 15 },
    ],
  },
  {
    action: InputAction.TurnaroundModifier,
    sources: [
      { kind: 'key', code: 'AltLeft' },
      { kind: 'key', code: 'AltRight' },
      { kind: 'gamepadButton', index: 10 },
    ],
  },
  { action: InputAction.Handbrake, sources: [{ kind: 'key', code: 'Space' }, { kind: 'gamepadButton', index: 1 }] },
  /*
   * Nitrous on Left Ctrl: a modifier key you can hold with the same hand that is
   * already on the clutch, because the moment worth spending a bottle on is usually the
   * moment straight after a shift.
   */
  { action: InputAction.Nitrous, sources: [{ kind: 'key', code: 'ControlLeft' }, { kind: 'gamepadButton', index: 0 }] },
  { action: InputAction.ShiftUp, sources: [{ kind: 'key', code: 'KeyE' }, { kind: 'gamepadButton', index: 5 }] },
  { action: InputAction.ShiftDown, sources: [{ kind: 'key', code: 'KeyQ' }, { kind: 'gamepadButton', index: 2 }] },
  { action: InputAction.ToggleReverse, sources: [{ kind: 'key', code: 'KeyR' }, { kind: 'gamepadButton', index: 13 }] },
  { action: InputAction.Interact, sources: [{ kind: 'key', code: 'KeyF' }, { kind: 'gamepadButton', index: 3 }] },
  { action: InputAction.StartEngine, sources: [{ kind: 'key', code: 'KeyG' }, { kind: 'gamepadButton', index: 9 }] },
  {
    action: InputAction.WalkLeft,
    sources: [
      { kind: 'key', code: 'KeyA' },
      { kind: 'key', code: 'ArrowLeft' },
      { kind: 'gamepadButton', index: 14 },
    ],
  },
  {
    action: InputAction.WalkRight,
    sources: [
      { kind: 'key', code: 'KeyD' },
      { kind: 'key', code: 'ArrowRight' },
      { kind: 'gamepadButton', index: 15 },
    ],
  },
  {
    action: InputAction.WalkUp,
    sources: [
      { kind: 'key', code: 'KeyW' },
      { kind: 'key', code: 'ArrowUp' },
      { kind: 'gamepadButton', index: 12 },
    ],
  },
  {
    action: InputAction.WalkDown,
    sources: [
      { kind: 'key', code: 'KeyS' },
      { kind: 'key', code: 'ArrowDown' },
      { kind: 'gamepadButton', index: 13 },
    ],
  },
  /*
   * Jogging on Left Shift, the key every game with a sprint puts it on. It is also the
   * clutch, and that is safe for the same reason WASD is: the two modes are never live at
   * once, and the simulation ignores each while in the other.
   */
  { action: InputAction.Sprint, sources: [{ kind: 'key', code: 'ShiftLeft' }, { kind: 'gamepadButton', index: 4 }] },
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
  clutchPressSeconds: 0.08,
  clutchReleaseSeconds: 0.14,
  steerPressSeconds: 0.08,
  steerReleaseSeconds: 0.12,
});

/*
 * Bumped from v1 when walking moved to WASD and the lane actions folded into steering.
 * A stored v1 set would keep its own `walk_left` on the arrows — overriding the new A/D
 * default, since stored bindings win — and carry two actions that no longer exist. A
 * player with saved controls should get the new scheme, not a half-migrated one.
 */
/*
 * Bumped again for v3 when nitrous arrived. A stored v2 set has no binding for it at
 * all, and stored bindings win over defaults — so a returning player would have found
 * the key silently dead with no way to discover why.
 */
/*
 * And v4 for the sprint, for the same reason: a stored v3 set has no binding for it, and
 * a returning player would have found Shift did nothing on foot.
 */
/*
 * Bumped to v5 when default standard gamepad button bindings were added.
 */
const STORAGE_KEY = 'carstasy.bindings.v5';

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

const STANDARD_GAMEPAD_LABELS: Readonly<Record<number, string>> = Object.freeze({
  0: 'A',
  1: 'B',
  2: 'X',
  3: 'Y',
  4: 'LB',
  5: 'RB',
  6: 'LT',
  7: 'RT',
  8: 'BACK',
  9: 'START',
  10: 'L3',
  11: 'R3',
  12: 'D-UP',
  13: 'D-DOWN',
  14: 'D-LEFT',
  15: 'D-RIGHT',
});

/** Human-readable label for a binding, for the controls screen. */
export function describeSource(source: BindingSource): string {
  switch (source.kind) {
    case 'key':
      return source.code.replace(/^(Key|Digit|Arrow)/, '');
    case 'gamepadButton':
      return STANDARD_GAMEPAD_LABELS[source.index] ?? `PAD ${source.index}`;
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
