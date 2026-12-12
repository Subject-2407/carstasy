/**
 * Turning device events into `InputFrame`s.
 *
 * Three problems this solves, none of them obvious:
 *
 * 1. **Edge signals must not be lost between ticks.** A shift key pressed and released
 *    inside one render frame still has to produce exactly one shift. Presses are
 *    therefore *latched* as they arrive and consumed by the next physics tick, rather
 *    than being sampled — sampling drops any press shorter than a frame, which on a
 *    fast machine is most of them.
 *
 * 2. **Edge signals must not be duplicated either.** When one render frame produces
 *    several physics ticks (a slow frame, or a 30 Hz display), the latch is consumed by
 *    the *first* of those ticks only. Otherwise one keypress becomes three gear changes.
 *
 * 3. **A key is not a pedal.** Digital sources ramp the analog axes at configurable
 *    rates instead of snapping, which is what makes the clutch playable from a
 *    keyboard at all.
 *
 * Axes are quantized to the wire grid on the way out, so the frame the client predicts
 * with is bit-identical to the one the server re-simulates.
 */

import { InputAction, quantizeSignedAxis, quantizeUnitAxis } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import { clamp01, clampSigned, moveTowards } from '@carstasy/utilities';
import { DEFAULT_AXIS_RATES, loadBindings, sourcesFor } from './bindings.js';
import type { ActionBinding, DigitalAxisRates } from './bindings.js';

export interface InputManagerOptions {
  bindings?: ActionBinding[];
  axisRates?: DigitalAxisRates;
  /** Gamepad index to read, or `null` for keyboard only. */
  gamepadIndex?: number | null;
}

export class InputManager {
  private bindings: ActionBinding[];
  private axisRates: DigitalAxisRates;

  /** Keys currently held, by `KeyboardEvent.code`. */
  private readonly heldKeys = new Set<string>();
  /** Presses seen since the last tick consumed them. */
  private readonly latchedPresses = new Set<string>();
  /** Gamepad button indices held on the previous `update()`, for rising-edge detection. */
  private readonly heldGamepadButtons = new Set<number>();
  /** Gamepad button rising edges seen since the last tick consumed them. */
  private readonly latchedGamepadButtons = new Set<number>();

  private throttleAxis = 0;
  private brakeAxis = 0;
  private clutchAxis = 0;
  private steerAxis = 0;
  private walkAxis = 0;
  private walkDepthAxis = 0;

  private sequence = 0;
  private gamepadIndex: number | null;

  /**
   * Whether the driving controls are being ignored.
   *
   * Set while the player is typing into an overlay panel. This listener is on `window`,
   * not on the canvas, so without it every keystroke in a search box would also reach
   * the car — typing "turbo" would floor the throttle and select reverse.
   *
   * Only *typing* suspends. A panel merely being open leaves the controls live on
   * purpose: reading telemetry while driving is the entire point of a telemetry panel.
   */
  private suspended = false;

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (this.suspended) return;
    // Repeat events fire while a key is held; latching them would produce a gear
    // change every few milliseconds.
    if (event.repeat) return;
    this.heldKeys.add(event.code);
    this.latchedPresses.add(event.code);
    if (this.shouldPreventDefault(event.code)) event.preventDefault();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.heldKeys.delete(event.code);
  };

  private readonly onBlur = (): void => {
    // Without this, a key held while the window loses focus stays held forever and the
    // car drives away on its own.
    this.heldKeys.clear();
  };

  constructor(options: InputManagerOptions = {}) {
    this.bindings = options.bindings ?? loadBindings();
    this.axisRates = options.axisRates ?? DEFAULT_AXIS_RATES;
    this.gamepadIndex = options.gamepadIndex ?? 0;
  }

  attach(target: Window = window): () => void {
    target.addEventListener('keydown', this.onKeyDown);
    target.addEventListener('keyup', this.onKeyUp);
    target.addEventListener('blur', this.onBlur);
    return () => {
      target.removeEventListener('keydown', this.onKeyDown);
      target.removeEventListener('keyup', this.onKeyUp);
      target.removeEventListener('blur', this.onBlur);
    };
  }

  setBindings(bindings: ActionBinding[]): void {
    this.bindings = bindings;
  }

  setAxisRates(rates: DigitalAxisRates): void {
    this.axisRates = rates;
  }

  /**
   * Arrow keys and space scroll the page; the game needs them. Alt is here too — held
   * alone it shifts focus to the browser's menu bar in Firefox, which a player holding
   * it to commit to a turnaround has no reason to trigger.
   */
  private shouldPreventDefault(code: string): boolean {
    return (
      code.startsWith('Arrow') ||
      code.startsWith('Alt') ||
      code === 'Space' ||
      code === 'F3' ||
      code === 'Tab'
    );
  }

  /** Whether any digital source for an action is held. */
  private isActionHeld(action: InputAction): boolean {
    const pad = this.readGamepad();
    for (const source of sourcesFor(this.bindings, action)) {
      if (source.kind === 'key' && this.heldKeys.has(source.code)) return true;
      if (source.kind === 'gamepadButton' && pad?.buttons[source.index]?.pressed === true) {
        return true;
      }
    }
    return false;
  }

  /** Analog value for an action, or `null` when no analog source is bound or active. */
  private readAnalog(action: InputAction): number | null {
    const pad = this.readGamepad();
    if (pad === null) return null;

    for (const source of sourcesFor(this.bindings, action)) {
      if (source.kind !== 'gamepadAxis') continue;
      const raw = pad.axes[source.index];
      if (raw === undefined) continue;
      const value = source.invert === true ? -raw : raw;
      const deadZone = source.deadZone ?? 0.08;
      if (Math.abs(value) < deadZone) return 0;
      // Rescale past the dead zone so the usable travel still spans the full range.
      const scaled = (Math.abs(value) - deadZone) / (1 - deadZone);
      return value < 0 ? -scaled : scaled;
    }
    return null;
  }

  private readGamepad(): Gamepad | null {
    if (this.gamepadIndex === null) return null;
    const pads = navigator.getGamepads?.() ?? [];
    return pads[this.gamepadIndex] ?? null;
  }

  /** Advance a digital axis toward its target at the configured rate. */
  private advanceAxis(
    current: number,
    held: boolean,
    pressSeconds: number,
    releaseSeconds: number,
    deltaSeconds: number,
  ): number {
    const target = held ? 1 : 0;
    const seconds = held ? pressSeconds : releaseSeconds;
    if (seconds <= 0) return target;
    return moveTowards(current, target, deltaSeconds / seconds);
  }

  /** Poll gamepad buttons for rising edges so shift/reverse buttons latch cleanly. */
  private pollGamepadEdges(): void {
    const pad = this.readGamepad();
    if (pad === null || this.suspended) {
      this.heldGamepadButtons.clear();
      return;
    }

    for (let i = 0; i < pad.buttons.length; i++) {
      const pressed = pad.buttons[i]?.pressed === true;
      if (pressed) {
        if (!this.heldGamepadButtons.has(i)) this.latchedGamepadButtons.add(i);
        this.heldGamepadButtons.add(i);
      } else {
        this.heldGamepadButtons.delete(i);
      }
    }
  }

  /**
   * Advance the analog axes. Called once per *render* frame with real elapsed time,
   * because pedal travel is a property of the player's hands, not of the sim clock.
   */
  update(deltaSeconds: number): void {
    this.pollGamepadEdges();
    const rates = this.axisRates;

    const analogThrottle = this.readAnalog(InputAction.Throttle);
    this.throttleAxis =
      analogThrottle ?? this.advanceAxis(
        this.throttleAxis,
        this.isActionHeld(InputAction.Throttle),
        rates.throttlePressSeconds,
        rates.throttleReleaseSeconds,
        deltaSeconds,
      );

    const analogBrake = this.readAnalog(InputAction.Brake);
    this.brakeAxis =
      analogBrake ?? this.advanceAxis(
        this.brakeAxis,
        this.isActionHeld(InputAction.Brake),
        rates.brakePressSeconds,
        rates.brakeReleaseSeconds,
        deltaSeconds,
      );

    const analogClutch = this.readAnalog(InputAction.Clutch);
    this.clutchAxis =
      analogClutch ?? this.advanceAxis(
        this.clutchAxis,
        this.isActionHeld(InputAction.Clutch),
        rates.clutchPressSeconds,
        rates.clutchReleaseSeconds,
        deltaSeconds,
      );

    this.walkAxis = this.advanceDigitalAxisPair(
      this.walkAxis,
      InputAction.WalkLeft,
      InputAction.WalkRight,
      deltaSeconds,
    );

    /*
     * Depth on foot, ramped like every other digital axis so a held key glides rather
     * than snapping. `WalkUp` is negative: up the screen is away from the camera, which
     * is the direction lateral metres decrease in.
     */
    this.walkDepthAxis = this.advanceDigitalAxisPair(
      this.walkDepthAxis,
      InputAction.WalkUp,
      InputAction.WalkDown,
      deltaSeconds,
    );

    const analogSteer = this.readAnalog(InputAction.SteerRight);
    this.steerAxis =
      analogSteer ?? this.advanceDigitalAxisPair(
        this.steerAxis,
        InputAction.SteerLeft,
        InputAction.SteerRight,
        deltaSeconds,
      );
  }

  /**
   * Advance a bipolar digital axis from a left/right action pair.
   *
   * Both held cancels out and centres, rather than favouring one arbitrarily — a
   * player rolling their fingers across two keys should not get a lurch out of it.
   */
  private advanceDigitalAxisPair(
    current: number,
    leftAction: InputAction,
    rightAction: InputAction,
    deltaSeconds: number,
  ): number {
    const rates = this.axisRates;
    const left = this.isActionHeld(leftAction);
    const right = this.isActionHeld(rightAction);
    const target = left === right ? 0 : right ? 1 : -1;
    const seconds = target === 0 ? rates.steerReleaseSeconds : rates.steerPressSeconds;
    return seconds <= 0 ? target : moveTowards(current, target, deltaSeconds / seconds);
  }

  /**
   * Whether an action was pressed since the latch was last consumed.
   *
   * Does **not** clear the latch: several callers may ask, and `consumeEdges` clears it
   * once per tick.
   */
  private wasPressed(action: InputAction): boolean {
    for (const source of sourcesFor(this.bindings, action)) {
      if (source.kind === 'key' && this.latchedPresses.has(source.code)) return true;
      if (source.kind === 'gamepadButton' && this.latchedGamepadButtons.has(source.index)) return true;
    }
    return false;
  }

  /**
   * Build the frame for one physics tick.
   *
   * `consumeEdges` must be true for exactly one tick per render frame — the first —
   * so a single keypress produces a single gear change even when the frame runs
   * several ticks to catch up.
   */
  buildFrame(tick: number, consumeEdges: boolean): InputFrame {
    const frame: InputFrame = {
      seq: this.sequence++,
      tick,
      throttle: quantizeUnitAxis(clamp01(this.throttleAxis)),
      brake: quantizeUnitAxis(clamp01(this.brakeAxis)),
      clutch: quantizeUnitAxis(clamp01(this.clutchAxis)),
      steer: quantizeSignedAxis(clampSigned(this.steerAxis)),
      walk: quantizeSignedAxis(clampSigned(this.walkAxis)),
      walkDepth: quantizeSignedAxis(clampSigned(this.walkDepthAxis)),
      // Held: a gait, not a toggle. The simulation ignores it in a vehicle, where the same
      // key is the clutch.
      sprint: this.isActionHeld(InputAction.Sprint),
      handbrake: this.isActionHeld(InputAction.Handbrake),
      // Held, not edged: a nitrous valve is something you hold, and letting go part way
      // through to save the rest of the bottle is exactly the decision it exists for.
      nitrous: this.isActionHeld(InputAction.Nitrous),
      shiftUp: consumeEdges && this.wasPressed(InputAction.ShiftUp),
      shiftDown: consumeEdges && this.wasPressed(InputAction.ShiftDown),
      toggleReverse: consumeEdges && this.wasPressed(InputAction.ToggleReverse),
      turnaroundModifier: this.isActionHeld(InputAction.TurnaroundModifier),
      // Held rather than edge-triggered: using something is a thing you hold a moment.
      interact: this.isActionHeld(InputAction.Interact),
      // Likewise the starter — you hold a key until the engine catches.
      startEngine: this.isActionHeld(InputAction.StartEngine),
    };

    if (consumeEdges) {
      this.latchedPresses.clear();
      this.latchedGamepadButtons.clear();
    }
    return frame;
  }

  /** Current pedal positions, for the HUD. Not quantized. */
  get axes(): { throttle: number; brake: number; clutch: number; steer: number } {
    return {
      throttle: this.throttleAxis,
      brake: this.brakeAxis,
      clutch: this.clutchAxis,
      steer: this.steerAxis,
    };
  }

  get gamepadConnected(): boolean {
    return this.readGamepad() !== null;
  }

  /**
   * Stop or resume reading the keyboard.
   *
   * Suspending also clears what is currently held, because the alternative is a
   * throttle key that was down when a field took focus staying down until the player
   * happens to press and release it again — the car driving itself while they type.
   */
  setSuspended(suspended: boolean): void {
    if (this.suspended === suspended) return;
    this.suspended = suspended;
    if (suspended) this.reset();
  }

  /** Clear all held keys and pending edges, e.g. when a menu opens. */
  reset(): void {
    this.heldKeys.clear();
    this.latchedPresses.clear();
    this.heldGamepadButtons.clear();
    this.latchedGamepadButtons.clear();
    this.throttleAxis = 0;
    this.brakeAxis = 0;
    this.clutchAxis = 0;
    this.steerAxis = 0;
    this.walkAxis = 0;
    this.walkDepthAxis = 0;
  }
}
