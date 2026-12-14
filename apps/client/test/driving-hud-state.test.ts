import { describe, expect, it } from 'vitest';
import { CarstasyMiss, ShiftGrade } from '@carstasy/physics';
import {
  CARSTASY_FEEDBACK_HOLD_S,
  SHIFT_FEEDBACK_HOLD_S,
  ShiftCoachingTracker,
  buildShiftFeedbackPopup,
  formatHudTransmissionType,
  formatMissReason,
  resolveDrivingBanner,
} from '../src/ui/driving-hud-state.js';

describe('ShiftCoachingTracker', () => {
  it('holds shift grades for SHIFT_FEEDBACK_HOLD_S, advances elapsedS, and clears afterward', () => {
    const tracker = new ShiftCoachingTracker();
    expect(tracker.update(ShiftGrade.Good, null, 0.5, 0.016)).toEqual({
      grade: ShiftGrade.Good,
      reason: null,
      elapsedS: 0,
      durationS: SHIFT_FEEDBACK_HOLD_S,
    });
    expect(tracker.isCarstasyActive(0.5)).toBe(false);
    const mid = tracker.update(null, null, 0, SHIFT_FEEDBACK_HOLD_S * 0.5);
    expect(mid?.grade).toBe(ShiftGrade.Good);
    expect(mid?.elapsedS).toBeCloseTo(SHIFT_FEEDBACK_HOLD_S * 0.5, 5);
    expect(tracker.update(null, null, 0, SHIFT_FEEDBACK_HOLD_S * 0.6)).toBeNull();
  });

  it('tracks true Carstasy separately with extended showcase duration', () => {
    const tracker = new ShiftCoachingTracker();
    const held = tracker.update(ShiftGrade.Carstasy, null, 1.2, 0.016);
    expect(held?.durationS).toBe(CARSTASY_FEEDBACK_HOLD_S);
    expect(tracker.isCarstasyActive(1.0)).toBe(true);
    expect(tracker.isCarstasyActive(0)).toBe(false);
  });

  it('stays silent on Normal shifts and clears any prior stale grade', () => {
    const tracker = new ShiftCoachingTracker();
    tracker.update(ShiftGrade.Good, null, 0, 0.016);
    expect(tracker.update(ShiftGrade.Normal, null, 0, 0.016)).toBeNull();
    expect(tracker.currentFeedback).toBeNull();
  });

  it('attaches miss reason only for Bad shifts', () => {
    const tracker = new ShiftCoachingTracker();
    expect(
      tracker.update(ShiftGrade.Bad, CarstasyMiss.ClutchNotUsed, 0, 0.016),
    ).toEqual({
      grade: ShiftGrade.Bad,
      reason: CarstasyMiss.ClutchNotUsed,
      elapsedS: 0,
      durationS: SHIFT_FEEDBACK_HOLD_S,
    });
  });
});

describe('buildShiftFeedbackPopup', () => {
  it('formats each shift grade for the above-HUD popup and hides Normal shifts', () => {
    expect(
      buildShiftFeedbackPopup({
        grade: ShiftGrade.Carstasy,
        reason: null,
        elapsedS: 0.5,
        durationS: 2,
      }),
    ).toEqual({
      grade: ShiftGrade.Carstasy,
      title: 'CARSTASY!',
      subtitle: null,
      elapsedS: 0.5,
      durationS: 2,
      progress: 0.25,
    });

    expect(
      buildShiftFeedbackPopup({
        grade: ShiftGrade.Perfect,
        reason: null,
        elapsedS: 0,
        durationS: 1,
      })?.title,
    ).toBe('PERFECT SHIFT!');

    expect(
      buildShiftFeedbackPopup({
        grade: ShiftGrade.Good,
        reason: null,
        elapsedS: 0,
        durationS: 1,
      })?.title,
    ).toBe('GOOD SHIFT');

    expect(
      buildShiftFeedbackPopup({
        grade: ShiftGrade.RevMatch,
        reason: null,
        elapsedS: 0,
        durationS: 1,
      })?.title,
    ).toBe('REV-MATCH!');

    expect(
      buildShiftFeedbackPopup({
        grade: ShiftGrade.Bad,
        reason: CarstasyMiss.WheelsSlipping,
        elapsedS: 0,
        durationS: 1,
      }),
    ).toMatchObject({
      title: 'BAD SHIFT',
      subtitle: formatMissReason(CarstasyMiss.WheelsSlipping),
    });

    expect(
      buildShiftFeedbackPopup({
        grade: ShiftGrade.Normal,
        reason: null,
        elapsedS: 0,
        durationS: 1,
      }),
    ).toBeNull();
  });
});

describe('resolveDrivingBanner', () => {
  const base = {
    revLimiterLatched: false,
    engineRunning: true,
    fuelFraction: 0.8,
    hasFuelTank: true,
    engineTemperatureC: 90,
    overheatStartC: 112,
    brakeTemperatureC: 120,
    brakeFadeStartC: 420,
  };

  it('stays clean during normal driving without >> SHIFT << prompts', () => {
    expect(resolveDrivingBanner(base)).toEqual({ text: '', tone: 'plain' });
  });

  it('surfaces redline, thermal and fuel warnings', () => {
    expect(resolveDrivingBanner({ ...base, revLimiterLatched: true })).toEqual({
      text: '!! REDLINE !!',
      tone: 'bad',
    });
    expect(resolveDrivingBanner({ ...base, engineTemperatureC: 115 })).toEqual({
      text: 'COOLANT OVERHEAT!',
      tone: 'bad',
    });
    expect(resolveDrivingBanner({ ...base, fuelFraction: 0.08 })).toEqual({
      text: 'LOW FUEL',
      tone: 'warn',
    });
    expect(resolveDrivingBanner({ ...base, engineMalfunctioned: true })).toEqual({
      text: 'ENGINE MALFUNCTION!',
      tone: 'bad',
    });
    expect(resolveDrivingBanner({ ...base, engineHealth: 0.25 })).toEqual({
      text: 'ENGINE CRITICAL!',
      tone: 'bad',
    });
  });
});

describe('formatHudTransmissionType', () => {
  const baseTx = {
    forwardRatios: [3.5, 2.2, 1.5, 1.1, 0.9, 0.75],
    reverseRatio: 3.2,
    finalDriveRatio: 3.9,
    clutchTorqueCapacityNm: 400,
    clutchEngagementSeconds: 0.3,
    drivetrainEfficiency: 0.92,
    drivelineInertiaKgM2: 1.1,
  };

  it('formats each transmission hardware type cleanly for the pixel HUD', () => {
    expect(
      formatHudTransmissionType({
        ...baseTx,
        type: 'automatic',
        hasSequentialMode: true,
        forwardRatios: [5.25, 3.028, 1.95, 1.456, 1.22, 1.0, 0.808, 0.673],
      }),
    ).toBe('8-SPD AUTO (SEQ)');
    expect(formatHudTransmissionType({ ...baseTx, type: 'automatic' })).toBe('6-SPD AUTO');
    expect(formatHudTransmissionType({ ...baseTx, type: 'manual' })).toBe('6-SPD MANUAL');
    expect(formatHudTransmissionType({ ...baseTx, type: 'dual_clutch' })).toBe('6-SPD DCT');
    expect(formatHudTransmissionType({ ...baseTx, type: 'sequential' })).toBe('6-SPD SEQ');
    expect(formatHudTransmissionType({ ...baseTx, type: 'cvt' })).toBe('CVT');
    expect(formatHudTransmissionType({ ...baseTx, type: 'single_speed' })).toBe('1-SPD EV');
  });
});
