import { describe, expect, it } from 'vitest';
import { Facing } from '@carstasy/shared-types';
import {
  TURN_MAX_BODY_SQUAT_PX,
  TURN_MIN_SCALE_X,
  TURN_MIN_SHADOW_SCALE_X,
  TURN_REBOUND_PX,
  advanceTurnTransition,
  createTurnTransitionState,
  evaluateTurnTransition,
} from '../src/world/turn-transition.js';

const DT = 1 / 60;

describe('turn-transition', () => {
  it('returns exact 1:1 identity when driving straight', () => {
    const state = createTurnTransitionState(Facing.Left);
    const next = advanceTurnTransition(
      state,
      {
        facing: Facing.Left,
        velocityMs: 18,
        turnaroundArcRemainingSeconds: 0,
        turnaroundSlipRemainingSeconds: 0,
        spinTurns: 0,
        spinPhaseTurns: 0,
      },
      DT,
    );
    const pose = evaluateTurnTransition(next);
    expect(pose.visualFacing).toBe(Facing.Left);
    expect(pose.scaleX).toBe(1);
    expect(pose.shadowScaleX).toBe(1);
    expect(pose.bodyOffsetY).toBe(0);
    expect(pose.lightFactor).toBe(1);
    expect(pose.scrubIntensity).toBe(0);
    expect(pose.smearActive).toBe(false);
    expect(pose.apexBurst).toBe(false);
  });

  it('keeps 1:1 width during approach arc, squats suspension, then executes a snappy whip across the flip', () => {
    let state = createTurnTransitionState(Facing.Right);
    let maxApproachSquat = 0;

    // Pre-flip arc: stays 1:1 width (no slow accordion squish) while suspension squats under load.
    for (let i = 0; i < 20; i++) {
      state = advanceTurnTransition(
        state,
        {
          facing: Facing.Right,
          velocityMs: 10,
          turnaroundArcRemainingSeconds: 0.4 - i * DT,
          turnaroundSlipRemainingSeconds: 0.2,
          spinTurns: 0,
          spinPhaseTurns: 0,
        },
        DT,
      );
      const pose = evaluateTurnTransition(state);
      expect(pose.visualFacing).toBe(Facing.Right);
      expect(pose.scaleX).toBe(1);
      expect(pose.smearActive).toBe(false);
      maxApproachSquat = Math.max(maxApproachSquat, pose.bodyOffsetY);
    }
    expect(maxApproachSquat).toBe(TURN_MAX_BODY_SQUAT_PX);

    // Flip happens in physics: facing switches to Left.
    let apexTriggered = false;
    let sawSmear = false;
    let sawRebound = false;
    for (let i = 0; i < 30; i++) {
      state = advanceTurnTransition(
        state,
        {
          facing: Facing.Left,
          velocityMs: -5,
          turnaroundArcRemainingSeconds: 0,
          turnaroundSlipRemainingSeconds: i < 10 ? 0.16 - i * DT : 0,
          spinTurns: 0,
          spinPhaseTurns: 0,
        },
        DT,
      );
      const pose = evaluateTurnTransition(state);
      if (pose.smearActive) sawSmear = true;
      if (pose.bodyOffsetY === TURN_REBOUND_PX) sawRebound = true;
      if (pose.apexBurst) {
        expect(apexTriggered).toBe(false);
        apexTriggered = true;
        expect(pose.visualFacing).toBe(Facing.Left);
        expect(pose.scaleX).toBeCloseTo(TURN_MIN_SCALE_X, 3);
        expect(pose.shadowScaleX).toBeCloseTo(TURN_MIN_SHADOW_SCALE_X, 3);
        expect(pose.lightFactor).toBeCloseTo(0, 3);
      }
    }

    expect(apexTriggered).toBe(true);
    expect(sawSmear).toBe(true);
    expect(sawRebound).toBe(true);

    const finalPose = evaluateTurnTransition(state);
    expect(finalPose.visualFacing).toBe(Facing.Left);
    expect(finalPose.scaleX).toBe(1);
    expect(finalPose.bodyOffsetY).toBe(0);
    expect(finalPose.lightFactor).toBe(1);
    expect(finalPose.smearActive).toBe(false);
  });

  it('eases suspension back to 0 without flipping when a U-turn is aborted mid-arc', () => {
    let state = createTurnTransitionState(Facing.Right);
    for (let i = 0; i < 15; i++) {
      state = advanceTurnTransition(
        state,
        {
          facing: Facing.Right,
          velocityMs: 9,
          turnaroundArcRemainingSeconds: 0.5 - i * DT,
          turnaroundSlipRemainingSeconds: 0.2,
          spinTurns: 0,
          spinPhaseTurns: 0,
        },
        DT,
      );
    }
    expect(evaluateTurnTransition(state).bodyOffsetY).toBeGreaterThan(0);

    for (let i = 0; i < 20; i++) {
      state = advanceTurnTransition(
        state,
        {
          facing: Facing.Right,
          velocityMs: 8,
          turnaroundArcRemainingSeconds: 0,
          turnaroundSlipRemainingSeconds: 0,
          spinTurns: 0,
          spinPhaseTurns: 0,
        },
        DT,
      );
      expect(evaluateTurnTransition(state).visualFacing).toBe(Facing.Right);
      expect(evaluateTurnTransition(state).scaleX).toBe(1);
    }

    expect(evaluateTurnTransition(state).bodyOffsetY).toBe(0);
  });
});
