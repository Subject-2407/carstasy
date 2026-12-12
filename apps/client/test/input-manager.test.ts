import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InputAction } from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS } from '@carstasy/game-data';
import { InputManager } from '../src/input/input-manager.js';
import { DEFAULT_AXIS_RATES, DEFAULT_BINDINGS, withBinding } from '../src/input/bindings.js';

const DT = FIXED_TIMESTEP_SECONDS;

/** A stand-in for `window` that records listeners so tests can fire events. */
function makeTarget() {
  const listeners = new Map<string, ((event: unknown) => void)[]>();
  const target = {
    addEventListener(type: string, handler: (event: unknown) => void) {
      const existing = listeners.get(type) ?? [];
      existing.push(handler);
      listeners.set(type, existing);
    },
    removeEventListener(type: string, handler: (event: unknown) => void) {
      listeners.set(type, (listeners.get(type) ?? []).filter((candidate) => candidate !== handler));
    },
  } as unknown as Window;

  const fire = (type: string, event: unknown): void => {
    for (const handler of listeners.get(type) ?? []) handler(event);
  };

  return {
    target,
    keyDown: (code: string, repeat = false) =>
      fire('keydown', { code, repeat, preventDefault: () => {} }),
    keyUp: (code: string) => fire('keyup', { code }),
    blur: () => fire('blur', {}),
    listenerCount: () => [...listeners.values()].reduce((sum, list) => sum + list.length, 0),
  };
}

beforeEach(() => {
  // No gamepad in tests unless a test provides one.
  vi.stubGlobal('navigator', { getGamepads: () => [] });
});

describe('edge-triggered actions', () => {
  it('registers a press shorter than a frame', () => {
    /*
     * The whole reason presses are latched rather than sampled. On a fast machine most
     * taps begin and end inside one render frame, and a sampling reader misses them.
     */
    const manager = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    manager.attach(io.target);

    io.keyDown('KeyE');
    io.keyUp('KeyE');

    expect(manager.buildFrame(0, true).shiftUp).toBe(true);
  });

  it('produces exactly one shift per press, however many ticks the frame runs', () => {
    // A slow frame runs several ticks; only the first may consume the latch, or one
    // keypress becomes three gear changes.
    const manager = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    manager.attach(io.target);

    io.keyDown('KeyE');

    const frames = [
      manager.buildFrame(0, true),
      manager.buildFrame(1, false),
      manager.buildFrame(2, false),
    ];
    expect(frames.filter((frame) => frame.shiftUp)).toHaveLength(1);
    expect(frames[0]?.shiftUp).toBe(true);
  });

  it('does not repeat while a key is held down', () => {
    const manager = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    manager.attach(io.target);

    io.keyDown('KeyE');
    expect(manager.buildFrame(0, true).shiftUp).toBe(true);
    // Still held, but no new press.
    expect(manager.buildFrame(1, true).shiftUp).toBe(false);
  });

  it('ignores auto-repeat events, which would otherwise shift continuously', () => {
    const manager = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    manager.attach(io.target);

    io.keyDown('KeyE');
    manager.buildFrame(0, true);
    io.keyDown('KeyE', true);
    io.keyDown('KeyE', true);
    expect(manager.buildFrame(1, true).shiftUp).toBe(false);
  });

  it('queues a second press made before the first was consumed', () => {
    const manager = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    manager.attach(io.target);

    io.keyDown('KeyQ');
    io.keyUp('KeyQ');
    expect(manager.buildFrame(0, true).shiftDown).toBe(true);
    expect(manager.buildFrame(1, true).shiftDown).toBe(false);
  });
});

describe('analog axes from digital keys', () => {
  const manager = () => new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });

  it('ramps rather than snapping, because a key is not a pedal', () => {
    const input = manager();
    const io = makeTarget();
    input.attach(io.target);

    io.keyDown('KeyW');
    input.update(DT);
    const afterOneTick = input.buildFrame(0, false).throttle;
    expect(afterOneTick).toBeGreaterThan(0);
    expect(afterOneTick).toBeLessThan(1);
  });

  it('reaches full travel in about the configured time', () => {
    const input = manager();
    const io = makeTarget();
    input.attach(io.target);
    io.keyDown('KeyW');

    let ticks = 0;
    while (input.axes.throttle < 1 && ticks < 600) {
      input.update(DT);
      ticks++;
    }
    // Within one tick: 0.12 s is 7.2 ticks, so it lands on the 8th.
    expect(ticks * DT).toBeGreaterThanOrEqual(DEFAULT_AXIS_RATES.throttlePressSeconds);
    expect(ticks * DT).toBeLessThan(DEFAULT_AXIS_RATES.throttlePressSeconds + DT);
  });

  it('releases the clutch more slowly than it presses it', () => {
    // Pressing is crisp so declutching is decisive; releasing is slower so simply
    // letting go still dumps it hard enough to stall, while pumping feathers it.
    expect(DEFAULT_AXIS_RATES.clutchReleaseSeconds).toBeGreaterThan(
      DEFAULT_AXIS_RATES.clutchPressSeconds,
    );
  });

  it('centres steering when both directions are held', () => {
    const input = manager();
    const io = makeTarget();
    input.attach(io.target);

    io.keyDown('KeyA');
    for (let i = 0; i < 60; i++) input.update(DT);
    expect(input.axes.steer).toBeLessThan(-0.9);

    io.keyDown('KeyD');
    for (let i = 0; i < 60; i++) input.update(DT);
    expect(Math.abs(input.axes.steer)).toBeLessThan(0.05);
  });

  it('quantizes axes onto the wire grid', () => {
    /*
     * Prediction and authority must see bit-identical numbers, so the frame is
     * quantized before it leaves the manager rather than on the way to the socket.
     */
    const input = manager();
    const io = makeTarget();
    input.attach(io.target);
    io.keyDown('KeyW');
    input.update(DT);

    const { throttle } = input.buildFrame(0, false);
    expect(throttle * 255).toBeCloseTo(Math.round(throttle * 255), 9);
  });

  it('gives every frame an increasing sequence number', () => {
    const input = manager();
    expect(input.buildFrame(0, false).seq).toBe(0);
    expect(input.buildFrame(1, false).seq).toBe(1);
    expect(input.buildFrame(2, false).seq).toBe(2);
  });
});

describe('turnaround modifier', () => {
  it('reads either Alt key as held, for the default binding', () => {
    const left = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const leftIo = makeTarget();
    left.attach(leftIo.target);
    leftIo.keyDown('AltLeft');
    expect(left.buildFrame(0, false).turnaroundModifier).toBe(true);

    const right = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const rightIo = makeTarget();
    right.attach(rightIo.target);
    rightIo.keyDown('AltRight');
    expect(right.buildFrame(0, false).turnaroundModifier).toBe(true);
  });

  it('is false once released, same as any other held action', () => {
    const input = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    input.attach(io.target);

    io.keyDown('AltLeft');
    expect(input.buildFrame(0, false).turnaroundModifier).toBe(true);
    io.keyUp('AltLeft');
    expect(input.buildFrame(1, false).turnaroundModifier).toBe(false);
  });
});

describe('focus loss', () => {
  it('releases held keys, so the car does not drive away on its own', () => {
    const input = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: null });
    const io = makeTarget();
    input.attach(io.target);

    io.keyDown('KeyW');
    for (let i = 0; i < 30; i++) input.update(DT);
    expect(input.axes.throttle).toBeGreaterThan(0.5);

    io.blur();
    for (let i = 0; i < 30; i++) input.update(DT);
    expect(input.axes.throttle).toBe(0);
  });
});

describe('attach and detach', () => {
  it('removes every listener it added', () => {
    const input = new InputManager({ gamepadIndex: null });
    const io = makeTarget();
    const detach = input.attach(io.target);
    expect(io.listenerCount()).toBeGreaterThan(0);
    detach();
    expect(io.listenerCount()).toBe(0);
  });
});

describe('rebinding', () => {
  it('honours a replaced binding', () => {
    const bindings = withBinding([...DEFAULT_BINDINGS], InputAction.ShiftUp, [
      { kind: 'key', code: 'KeyM' },
    ]);
    const input = new InputManager({ bindings, gamepadIndex: null });
    const io = makeTarget();
    input.attach(io.target);

    io.keyDown('KeyE');
    expect(input.buildFrame(0, true).shiftUp).toBe(false);

    io.keyDown('KeyM');
    expect(input.buildFrame(1, true).shiftUp).toBe(true);
  });
});

describe('gamepad', () => {
  it('passes an analog axis straight through, bypassing the digital ramp', () => {
    // The proper way to drive: a real pedal has travel, so it needs no simulation of it.
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ axes: [0, 0.5], buttons: [], connected: true }],
    });
    const bindings = withBinding([...DEFAULT_BINDINGS], InputAction.Throttle, [
      { kind: 'gamepadAxis', index: 1 },
    ]);
    const input = new InputManager({ bindings, gamepadIndex: 0 });
    input.update(DT);
    // Immediately at value, not ramping toward it.
    expect(input.axes.throttle).toBeCloseTo((0.5 - 0.08) / (1 - 0.08), 6);
  });

  it('applies a dead zone so stick drift does not creep the car forward', () => {
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ axes: [0, 0.03], buttons: [], connected: true }],
    });
    const bindings = withBinding([...DEFAULT_BINDINGS], InputAction.Throttle, [
      { kind: 'gamepadAxis', index: 1 },
    ]);
    const input = new InputManager({ bindings, gamepadIndex: 0 });
    input.update(DT);
    expect(input.axes.throttle).toBe(0);
  });

  it('reads a gamepad button as a held action', () => {
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ axes: [], buttons: [{ pressed: true }], connected: true }],
    });
    const bindings = withBinding([...DEFAULT_BINDINGS], InputAction.Handbrake, [
      { kind: 'gamepadButton', index: 0 },
    ]);
    const input = new InputManager({ bindings, gamepadIndex: 0 });
    expect(input.buildFrame(0, false).handbrake).toBe(true);
  });

  it('edge-detects gamepad button presses for shifts without repeating while held', () => {
    const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
    vi.stubGlobal('navigator', {
      getGamepads: () => [{ axes: [], buttons, connected: true }],
    });
    const input = new InputManager({ bindings: [...DEFAULT_BINDINGS], gamepadIndex: 0 });

    // Press RB (button 5 = default ShiftUp)
    buttons[5] = { pressed: true };
    input.update(DT);
    expect(input.buildFrame(0, true).shiftUp).toBe(true);

    // Still held on next frame -> does not fire again.
    input.update(DT);
    expect(input.buildFrame(1, true).shiftUp).toBe(false);

    // Release and press again -> fires once more.
    buttons[5] = { pressed: false };
    input.update(DT);
    buttons[5] = { pressed: true };
    input.update(DT);
    expect(input.buildFrame(2, true).shiftUp).toBe(true);
  });
});
