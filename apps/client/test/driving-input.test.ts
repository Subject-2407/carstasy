import { describe, expect, it } from 'vitest';
import { Facing, NEUTRAL_INPUT_FRAME } from '@carstasy/shared-types';
import { lateralIntentFromSteer } from '@carstasy/physics';
import { remapDrivingInput } from '../src/game/driving-input.js';

describe('remapDrivingInput', () => {
  it('leaves Pedals layout untouched in both facings', () => {
    const raw = { ...NEUTRAL_INPUT_FRAME, throttle: 0.8, steer: -1 };
    expect(remapDrivingInput(raw, Facing.Right, 'pedals')).toBe(raw);
    expect(remapDrivingInput(raw, Facing.Left, 'pedals')).toBe(raw);
  });

  it('maps D/A to facing-matched gas/brake and W/S to screen up/down lanes in Side-View layout', () => {
    // Facing right: D (walk = +1) is throttle, A (walk = -1) is brake.
    const pressD = { ...NEUTRAL_INPUT_FRAME, walk: 1, steer: 1 };
    const rightD = remapDrivingInput(pressD, Facing.Right, 'side_view');
    expect(rightD.throttle).toBe(1);
    expect(rightD.brake).toBe(0);
    expect(rightD.steer).toBe(0);

    const leftD = remapDrivingInput(pressD, Facing.Left, 'side_view');
    expect(leftD.throttle).toBe(0);
    expect(leftD.brake).toBe(1);

    // Facing left: A (walk = -1) is throttle.
    const pressA = { ...NEUTRAL_INPUT_FRAME, walk: -1, steer: -1 };
    const leftA = remapDrivingInput(pressA, Facing.Left, 'side_view');
    expect(leftA.throttle).toBe(1);
    expect(leftA.brake).toBe(0);

    // W (walkDepth = -1) moves up-screen in BOTH facings without triggering throttle.
    const pressW = { ...NEUTRAL_INPUT_FRAME, throttle: 1, walkDepth: -1 };
    const rightW = remapDrivingInput(pressW, Facing.Right, 'side_view');
    const leftW = remapDrivingInput(pressW, Facing.Left, 'side_view');
    expect(rightW.throttle).toBe(0);
    expect(leftW.throttle).toBe(0);
    expect(lateralIntentFromSteer(rightW.steer, 10, Facing.Right)).toBeLessThan(0);
    expect(lateralIntentFromSteer(leftW.steer, 10, Facing.Left)).toBeLessThan(0);

    // S (walkDepth = +1) moves down-screen in BOTH facings without triggering brake.
    const pressS = { ...NEUTRAL_INPUT_FRAME, brake: 1, walkDepth: 1 };
    const rightS = remapDrivingInput(pressS, Facing.Right, 'side_view');
    const leftS = remapDrivingInput(pressS, Facing.Left, 'side_view');
    expect(rightS.brake).toBe(0);
    expect(leftS.brake).toBe(0);
    expect(lateralIntentFromSteer(rightS.steer, 10, Facing.Right)).toBeGreaterThan(0);
    expect(lateralIntentFromSteer(leftS.steer, 10, Facing.Left)).toBeGreaterThan(0);
  });
});
