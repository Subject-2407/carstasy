import { describe, expect, it } from 'vitest';
import { PerfectShiftMiss, ShiftGrade } from '@carstasy/physics';
import {
  SHIFT_FEEDBACK_HOLD_S,
  ShiftCoachingTracker,
  formatMissReason,
  resolveDrivingBanner,
} from '../src/ui/driving-hud-state.js';

describe('ShiftCoachingTracker', () => {
  it('holds everyday shift grades for SHIFT_FEEDBACK_HOLD_S and clears afterward', () => {
    const tracker = new ShiftCoachingTracker();
    expect(tracker.update(ShiftGrade.Good, null, 0.5, 0.016)).toEqual({
      grade: ShiftGrade.Good,
      reason: null,
    });
    expect(tracker.isCarstasyActive(0.5)).toBe(false);
    expect(tracker.update(null, null, 0, SHIFT_FEEDBACK_HOLD_S * 0.5)).toEqual({
      grade: ShiftGrade.Good,
      reason: null,
    });
    expect(tracker.update(null, null, 0, SHIFT_FEEDBACK_HOLD_S * 0.6)).toBeNull();
  });

  it('tracks true Carstasy separately from Good/Perfect partial rewards', () => {
    const tracker = new ShiftCoachingTracker();
    tracker.update(ShiftGrade.Carstasy, null, 1.2, 0.016);
    expect(tracker.isCarstasyActive(1.0)).toBe(true);
    expect(tracker.isCarstasyActive(0)).toBe(false);
  });

  it('attaches miss reason only for Bad shifts', () => {
    const tracker = new ShiftCoachingTracker();
    expect(
      tracker.update(ShiftGrade.Bad, PerfectShiftMiss.ClutchNotUsed, 0, 0.016),
    ).toEqual({
      grade: ShiftGrade.Bad,
      reason: PerfectShiftMiss.ClutchNotUsed,
    });
  });
});

describe('resolveDrivingBanner', () => {
  const base = {
    rpm: 3000,
    shiftLowRpm: 5800,
    shiftHighRpm: 6700,
    canUpshift: true,
    revLimiterLatched: false,
    carstasyActive: false,
    engineRunning: true,
    velocityMs: 12,
    fuelFraction: 0.8,
    hasFuelTank: true,
    engineTemperatureC: 90,
    overheatStartC: 112,
    brakeTemperatureC: 120,
    brakeFadeStartC: 420,
    heldFeedback: null,
    coachingEnabled: true,
  };

  it('renders bright gold Carstasy banner with top priority', () => {
    const banner = resolveDrivingBanner({
      ...base,
      rpm: 6100,
      carstasyActive: true,
    });
    expect(banner).toEqual({ text: '* CARSTASY! *', tone: 'gold' });
  });

  it('renders everyday shift grades (bad, normal, good, perfect)', () => {
    expect(
      resolveDrivingBanner({ ...base, heldFeedback: { grade: ShiftGrade.Good, reason: null } }),
    ).toEqual({ text: 'GOOD SHIFT', tone: 'blue' });

    expect(
      resolveDrivingBanner({ ...base, heldFeedback: { grade: ShiftGrade.Perfect, reason: null } }),
    ).toEqual({ text: 'PERFECT SHIFT!', tone: 'good' });

    expect(
      resolveDrivingBanner({ ...base, heldFeedback: { grade: ShiftGrade.RevMatch, reason: null } }),
    ).toEqual({ text: 'REV-MATCH!', tone: 'blue' });

    // Stationary or stalled car suppresses shift feedback banners.
    expect(
      resolveDrivingBanner({
        ...base,
        velocityMs: 0,
        heldFeedback: { grade: ShiftGrade.Good, reason: null },
      }),
    ).toEqual({ text: '', tone: 'plain' });
    expect(
      resolveDrivingBanner({
        ...base,
        engineRunning: false,
        heldFeedback: { grade: ShiftGrade.Bad, reason: PerfectShiftMiss.ClutchNotUsed },
      }),
    ).toEqual({ text: '', tone: 'plain' });

    expect(
      resolveDrivingBanner({ ...base, heldFeedback: { grade: ShiftGrade.Normal, reason: null } }),
    ).toEqual({ text: 'NORMAL SHIFT', tone: 'plain' });

    expect(
      resolveDrivingBanner({
        ...base,
        heldFeedback: { grade: ShiftGrade.Bad, reason: PerfectShiftMiss.ClutchNotUsed },
      }),
    ).toEqual({
      text: `BAD SHIFT - ${formatMissReason(PerfectShiftMiss.ClutchNotUsed)}`,
      tone: 'bad',
    });
  });

  it('surfaces thermal and fuel warnings when idle', () => {
    expect(resolveDrivingBanner({ ...base, engineTemperatureC: 115 })).toEqual({
      text: 'COOLANT OVERHEAT!',
      tone: 'bad',
    });
    expect(resolveDrivingBanner({ ...base, fuelFraction: 0.08 })).toEqual({
      text: 'LOW FUEL',
      tone: 'warn',
    });
  });
});
