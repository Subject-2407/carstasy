import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT_FRAME, NEUTRAL_GEAR } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import {
  FIXED_TIMESTEP_SECONDS,
  PIXELS_PER_METER,
  VEHICLE_SEDAN_001,
  fitPart,
  getPart,
  metresToPixels,
  resolveVehicleBuild,
} from '@carstasy/game-data';
import {
  PerfectShiftMiss,
  SHIFT_CLUTCH_USED_THRESHOLD,
  ShiftGrade,
  evaluatePerfectShift,
  isInShiftWindow,
  perfectShiftWindow,
  powerbandShiftWindow,
  shiftWindowProximity,
} from '../src/perfect-shift.js';
import { createVehicleSimState } from '../src/state.js';
import type { VehicleSimState } from '../src/state.js';
import { resolveTotalRatio, wheelOmegaForEngineRpm } from '../src/driveline.js';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import { stepVehicle } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
const DT = FIXED_TIMESTEP_SECONDS;
const win = perfectShiftWindow(model);

const frame = (o: Partial<InputFrame> = {}): InputFrame => ({ ...NEUTRAL_INPUT_FRAME, ...o });

/**
 * A vehicle mid-shift: the gear change has happened, the clutch is coming back, and
 * the judge is about to run. `overrides` bend one condition at a time.
 */
function midShift(overrides: Partial<VehicleSimState> = {}): VehicleSimState {
  const ratio = resolveTotalRatio(model.transmission, 3);
  return createVehicleSimState(model, {
    gear: 3,
    shiftFromGear: 2,
    secondsSinceShift: 0.08,
    rpmAtShift: win.centreRpm,
    shiftUsedClutch: true,
    shiftClutchOpenSeconds: 0.05,
    clutchEngagement: 0.9,
    effectiveThrottle: 1,
    slipRatio: 0.02,
    tractionForceN: 500,
    wheelAngularVelocity: wheelOmegaForEngineRpm(4400, ratio),
    velocityMs: 25,
    shiftTorqueDeficitNms: 400,
    ...overrides,
  });
}

/** Judge a shift: the clutch was open last tick and is closed now. */
const judge = (state: VehicleSimState, input: Partial<InputFrame> = {}) =>
  evaluatePerfectShift(state, model, frame({ throttle: 1, ...input }), {
    gearChanged: false,
    previousClutchEngagement: 0.5,
    deltaSeconds: DT,
  });

describe('perfectShiftWindow', () => {
  it('derives the band from the redline, so a tuned engine moves its own window', () => {
    expect(win.centreRpm).toBeCloseTo(model.engine.redlineRpm * model.perfectShift.optimalRpmFraction, 6);
    const tolerance = model.engine.redlineRpm * model.perfectShift.rpmToleranceFraction;
    expect(win.highRpm - win.centreRpm).toBeCloseTo(tolerance, 6);
    expect(win.centreRpm - win.lowRpm).toBeCloseTo(tolerance, 6);
  });

  it('sits below the redline, so the target is reachable without the limiter cutting', () => {
    expect(win.highRpm).toBeLessThan(model.engine.redlineRpm);
    expect(win.lowRpm).toBeGreaterThan(model.engine.idleRpm);
  });

  it('is centred where shifting is actually fastest', () => {
    /*
     * The optimal upshift is where wheel torque in the current gear falls to what the
     * next gear delivers after the ratio drop. If the window sat anywhere lower, a
     * player who ignored it and simply shifted late would go faster than one who hit
     * it every time, and the reward would be a punishment.
     */
    const ratios = model.transmission.forwardRatios;
    const optima: number[] = [];
    for (let i = 0; i < ratios.length - 1; i++) {
      const a = ratios[i] as number;
      const b = ratios[i + 1] as number;
      let crossing = model.engine.redlineRpm;
      for (let rpm = 2000; rpm <= model.engine.redlineRpm; rpm += 10) {
        const inCurrent = sampleTorque(rpm) * a;
        const inNext = sampleTorque(rpm * (b / a)) * b;
        if (inNext >= inCurrent) {
          crossing = rpm;
          break;
        }
      }
      optima.push(crossing);
    }
    const mean = optima.reduce((sum, value) => sum + value, 0) / optima.length;
    // The window must contain the average of the true per-gear optima.
    expect(mean).toBeGreaterThanOrEqual(win.lowRpm);
    expect(mean).toBeLessThanOrEqual(win.highRpm);
  });
});

function sampleTorque(rpm: number): number {
  const curve = model.engine.torqueCurve;
  if (rpm <= (curve[0] as { rpm: number }).rpm) return (curve[0] as { torqueNm: number }).torqueNm;
  const last = curve[curve.length - 1] as { rpm: number; torqueNm: number };
  if (rpm >= last.rpm) return last.torqueNm;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1] as { rpm: number; torqueNm: number };
    const b = curve[i] as { rpm: number; torqueNm: number };
    if (rpm <= b.rpm) {
      const t = (rpm - a.rpm) / (b.rpm - a.rpm);
      return a.torqueNm + (b.torqueNm - a.torqueNm) * t;
    }
  }
  return last.torqueNm;
}

describe('isInShiftWindow and shiftWindowProximity', () => {
  it('reports membership', () => {
    expect(isInShiftWindow(model, win.centreRpm)).toBe(true);
    expect(isInShiftWindow(model, win.lowRpm - 1)).toBe(false);
    expect(isInShiftWindow(model, win.highRpm + 1)).toBe(false);
  });

  it('reports a signed distance, which is far more learnable than a boolean', () => {
    expect(shiftWindowProximity(model, win.centreRpm)).toBe(0);
    expect(shiftWindowProximity(model, win.lowRpm)).toBeCloseTo(-1, 6);
    expect(shiftWindowProximity(model, win.highRpm)).toBeCloseTo(1, 6);
  });

  it('clamps outside the band rather than running away', () => {
    expect(shiftWindowProximity(model, 0)).toBe(-1);
    expect(shiftWindowProximity(model, 99999)).toBe(1);
  });
});

describe('awarding a perfect shift', () => {
  it('lands when every condition is met', () => {
    const outcome = judge(midShift());
    expect(outcome.awarded).toBe(true);
    expect(outcome.missReason).toBeNull();
    expect(outcome.totalCount).toBe(1);
    expect(outcome.rewardSecondsRemaining).toBe(model.perfectShift.rewardDurationSeconds);
  });

  it('draws the reward from the measured delivery loss, never from thin air', () => {
    /*
     * The honesty of the mechanic: the reward is a fraction of torque that the
     * drivetrain could have delivered and did not, so it can never exceed what the
     * engine was already capable of.
     */
    const small = judge(midShift({ shiftTorqueDeficitNms: 100 }));
    const large = judge(midShift({ shiftTorqueDeficitNms: 400 }));
    expect(large.rewardWheelTorqueNm).toBeCloseTo(small.rewardWheelTorqueNm * 4, 6);
    expect(large.rewardWheelTorqueNm).toBeCloseTo(
      (400 * model.perfectShift.torqueRecoveryFraction) / model.perfectShift.rewardDurationSeconds,
      6,
    );
  });

  it('gives nothing back when nothing was lost', () => {
    const outcome = judge(midShift({ shiftTorqueDeficitNms: 0 }));
    expect(outcome.awarded).toBe(true);
    expect(outcome.rewardWheelTorqueNm).toBe(0);
  });

  it('clears the deficit after judging, so the next shift measures its own loss', () => {
    expect(judge(midShift()).accumulatedDeficitNms).toBe(0);
  });
});

describe('missing a perfect shift', () => {
  const reasonFor = (state: VehicleSimState, input: Partial<InputFrame> = {}) =>
    judge(state, input).missReason;

  it('rejects a downshift', () => {
    expect(reasonFor(midShift({ gear: 2, shiftFromGear: 3 }))).toBe(PerfectShiftMiss.NotAnUpshift);
  });

  it('rejects a shift made without the clutch', () => {
    // Otherwise the reward could be farmed by tapping the shift control and ignoring
    // the clutch entirely, hollowing out the skill it exists to reward.
    expect(reasonFor(midShift({ shiftUsedClutch: false }))).toBe(PerfectShiftMiss.ClutchNotUsed);
  });

  it('rejects revs outside the band, on either side', () => {
    expect(reasonFor(midShift({ rpmAtShift: win.lowRpm - 100 }))).toBe(
      PerfectShiftMiss.RpmOutsideWindow,
    );
    expect(reasonFor(midShift({ rpmAtShift: win.highRpm + 100 }))).toBe(
      PerfectShiftMiss.RpmOutsideWindow,
    );
  });

  it('rejects a clutch left open too long', () => {
    expect(
      reasonFor(midShift({ shiftClutchOpenSeconds: model.perfectShift.maxClutchOpenSeconds + 0.05 })),
    ).toBe(PerfectShiftMiss.ClutchTooSlow);
  });

  it('rejects re-engaging off the throttle', () => {
    expect(reasonFor(midShift(), { throttle: model.perfectShift.minThrottleOnEngage - 0.1 })).toBe(
      PerfectShiftMiss.ThrottleTooLow,
    );
  });

  it('rejects a shift dropped onto spinning wheels', () => {
    // The reward is for using the drivetrain well, not for wasting it.
    expect(reasonFor(midShift({ slipRatio: model.perfectShift.maxSlipRatio + 0.1 }))).toBe(
      PerfectShiftMiss.WheelsSlipping,
    );
    expect(reasonFor(midShift({ slipRatio: -model.perfectShift.maxSlipRatio - 0.1 }))).toBe(
      PerfectShiftMiss.WheelsSlipping,
    );
  });

  it('awards nothing on a miss', () => {
    const outcome = judge(midShift({ rpmAtShift: 3000 }));
    expect(outcome.awarded).toBe(false);
    expect(outcome.totalCount).toBe(0);
    expect(outcome.rewardWheelTorqueNm).toBe(0);
  });

  it('checks the clutch before the revs, because it is the more basic mistake', () => {
    const outcome = judge(midShift({ shiftUsedClutch: false, rpmAtShift: 3000 }));
    expect(outcome.missReason).toBe(PerfectShiftMiss.ClutchNotUsed);
  });
});

describe('arming', () => {
  it('reports armed while a qualifying shift is still in flight', () => {
    const outcome = evaluatePerfectShift(
      // Clutch still open on both ticks, so there is no closing edge to judge.
      midShift({ clutchEngagement: 0.4 }),
      model,
      frame({ throttle: 1 }),
      { gearChanged: false, previousClutchEngagement: 0.2, deltaSeconds: DT },
    );
    expect(outcome.armed).toBe(true);
    expect(outcome.awarded).toBe(false);
  });

  it('is not armed when the revs were wrong', () => {
    const outcome = evaluatePerfectShift(
      midShift({ rpmAtShift: 3000, clutchEngagement: 0.4 }),
      model,
      frame(),
      { gearChanged: false, previousClutchEngagement: 0.2, deltaSeconds: DT },
    );
    expect(outcome.armed).toBe(false);
  });

  it('is not armed with no shift in flight', () => {
    const outcome = evaluatePerfectShift(
      createVehicleSimState(model, { shiftFromGear: NEUTRAL_GEAR }),
      model,
      frame(),
      { gearChanged: false, previousClutchEngagement: 0.2, deltaSeconds: DT },
    );
    expect(outcome.armed).toBe(false);
  });
});

describe('the reward window', () => {
  it('counts down and expires', () => {
    let state = createVehicleSimState(model, {
      perfectShiftRewardSeconds: 0.1,
      perfectShiftRewardTorqueNm: 300,
    });
    let ticks = 0;
    while (state.perfectShiftRewardSeconds > 0 && ticks < 100) {
      const outcome = evaluatePerfectShift(state, model, frame(), {
        gearChanged: false,
        previousClutchEngagement: 1,
        deltaSeconds: DT,
      });
      state = {
        ...state,
        perfectShiftRewardSeconds: outcome.rewardSecondsRemaining,
        perfectShiftRewardTorqueNm: outcome.rewardWheelTorqueNm,
      };
      ticks++;
    }
    // Asserted as a duration rather than a tick count: 0.1 s is not an exact multiple
    // of 1/60 in binary floating point, so the countdown can leave a ~1e-17 residue
    // and take one extra tick. That is harmless, and pinning the count would make the
    // test fail on arithmetic rather than on behaviour.
    expect(ticks * DT).toBeGreaterThanOrEqual(0.1);
    expect(ticks * DT).toBeLessThan(0.1 + DT * 1.5);
    expect(state.perfectShiftRewardTorqueNm).toBe(0);
  });

  it('never reports negative time remaining', () => {
    const outcome = evaluatePerfectShift(
      createVehicleSimState(model, { perfectShiftRewardSeconds: DT / 4 }),
      model,
      frame(),
      { gearChanged: false, previousClutchEngagement: 1, deltaSeconds: DT },
    );
    expect(outcome.rewardSecondsRemaining).toBe(0);
  });
});

describe('determinism', () => {
  it('reaches an identical verdict from identical state', () => {
    // Explicitly not a random QTE: the same inputs always judge the same.
    const a = judge(midShift());
    const b = judge(midShift());
    expect(a).toEqual(b);
  });
});

describe('the window as the HUD sees it', () => {
  it('is wide enough to draw as a distinct band on screen', () => {
    // A window that cannot be rendered legibly cannot be learned.
    const fractionOfSweep =
      (win.highRpm - win.lowRpm) / (model.engine.redlineRpm - model.engine.idleRpm);
    expect(fractionOfSweep).toBeGreaterThan(0.05);
    expect(metresToPixels(1)).toBe(PIXELS_PER_METER);
  });

  it('leaves the clutch threshold reachable without flooring the pedal', () => {
    expect(SHIFT_CLUTCH_USED_THRESHOLD).toBeGreaterThan(0);
    expect(SHIFT_CLUTCH_USED_THRESHOLD).toBeLessThan(0.5);
  });
});

describe('realism and exploit regressions', () => {
  it('rewards real lift-off shifting instead of zeroing the deficit while off throttle', () => {
    // Lifting off the throttle while the clutch is depressed is proper manual technique.
    const lifted = midShift({
      clutchEngagement: 0.1,
      effectiveThrottle: 0,
      tractionForceN: 0,
      shiftTorqueDeficitNms: 0,
    });
    const accumulating = evaluatePerfectShift(lifted, model, frame({ throttle: 0 }), {
      gearChanged: false,
      previousClutchEngagement: 0.1,
      deltaSeconds: DT,
      engineTorqueScale: 1,
    });
    expect(accumulating.accumulatedDeficitNms).toBeGreaterThan(0);
  });

  it('rejects riding a partial analog clutch past the shift time budget', () => {
    // Holding engagement in [0.12, 0.35] never incremented `clutchOpenSeconds`; the total
    // shift-flight budget must still time it out and zero any banked deficit.
    const riding = midShift({
      clutchEngagement: 0.25,
      shiftClutchOpenSeconds: 0,
      secondsSinceShift: model.perfectShift.maxClutchOpenSeconds + model.transmission.clutchEngagementSeconds + 0.1,
      shiftTorqueDeficitNms: 2000,
    });
    const outcome = evaluatePerfectShift(riding, model, frame({ throttle: 1 }), {
      gearChanged: false,
      previousClutchEngagement: 0.25,
      deltaSeconds: DT,
    });
    expect(outcome.missReason).toBe(PerfectShiftMiss.ClutchTooSlow);
    expect(outcome.accumulatedDeficitNms).toBe(0);
    expect(outcome.armed).toBe(false);
  });

  it('does not apply reward wheel torque when coasting off-throttle or with engine off', () => {
    const activeReward = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 25,
      wheelAngularVelocity: 25 / model.tyres.radiusM,
      engineRpm: 4500,
      perfectShiftRewardSeconds: 0.5,
      perfectShiftRewardTorqueNm: 500,
    });
    const coasting = stepVehicle(activeReward, frame({ throttle: 0 }), model, DRY_ASPHALT_ENVIRONMENT, DT);
    expect(coasting.telemetry.rewardTorqueNm).toBe(0);

    const engineOff = stepVehicle(
      { ...activeReward, engineRunning: false },
      frame({ throttle: 1 }),
      model,
      DRY_ASPHALT_ENVIRONMENT,
      DT,
    );
    expect(engineOff.telemetry.rewardTorqueNm).toBe(0);
  });

  it('preserves meaningful turbo boost across a landed Carstasy upshift', () => {
    const turboFitted = fitPart(
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_fuel_system_uprated_pump')),
      getPart('part_forced_induction_turbo_small'),
    );
    const turboModel = resolveVehicleBuild(VEHICLE_SEDAN_001, turboFitted).model;
    const ratio = resolveTotalRatio(turboModel.transmission, 3);
    const turboWin = perfectShiftWindow(turboModel);
    const ready = createVehicleSimState(turboModel, {
      gear: 3,
      shiftFromGear: 2,
      secondsSinceShift: 0.1,
      rpmAtShift: turboWin.centreRpm,
      shiftUsedClutch: true,
      shiftClutchOpenSeconds: 0.08,
      clutchEngagement: 0.82,
      effectiveThrottle: 1,
      boostBar: 0.05,
      slipRatio: 0.02,
      velocityMs: 30,
      wheelAngularVelocity: wheelOmegaForEngineRpm(4800, ratio),
      engineRpm: 4800,
      shiftTorqueDeficitNms: 300,
    });
    const step = stepVehicle(
      ready,
      frame({ throttle: 1, clutch: 0 }),
      turboModel,
      DRY_ASPHALT_ENVIRONMENT,
      DT,
    );
    expect(step.telemetry.perfectShift.awarded).toBe(true);
    expect(step.telemetry.perfectShift.grade).toBe(ShiftGrade.Carstasy);
    expect(step.state.boostBar).toBeGreaterThan(turboModel.induction.peakBoostBar * 0.5);
  });

  it('classifies everyday shift grades (bad, normal, good, perfect, rev_match) as pure feedback without modifying torque', () => {
    const band = powerbandShiftWindow(model);
    const tol = win.highRpm - win.centreRpm;

    // Stationary / stalled car produces no everyday shift grade.
    const parked = judge(midShift({ velocityMs: 0, shiftUsedClutch: false }));
    expect(parked.grade).toBeNull();
    const stalled = judge(midShift({ engineRunning: false, shiftUsedClutch: false }));
    expect(stalled.grade).toBeNull();

    // Bad: crunched without clutch while moving
    const bad = judge(midShift({ shiftUsedClutch: false }));
    expect(bad.grade).toBe(ShiftGrade.Bad);
    expect(bad.rewardWheelTorqueNm).toBe(0);

    // Normal: calm cruising shift well below powerband
    const normal = judge(midShift({ rpmAtShift: 3200 }));
    expect(normal.grade).toBe(ShiftGrade.Normal);
    expect(normal.rewardWheelTorqueNm).toBe(0);

    // Good: inside broader powerband (beyond tight band) — pure feedback, zero extra torque
    const goodRpm = win.centreRpm - tol * 1.6;
    expect(goodRpm).toBeGreaterThanOrEqual(band.lowRpm);
    const good = judge(midShift({ rpmAtShift: goodRpm, shiftTorqueDeficitNms: 400 }));
    expect(good.awarded).toBe(false);
    expect(good.grade).toBe(ShiftGrade.Good);
    expect(good.rewardWheelTorqueNm).toBe(0);

    // Perfect: just outside Carstasy sweet spot, inside tight band — pure feedback, zero extra torque
    const perfectRpm = win.centreRpm - tol * 1.15;
    const perfect = judge(midShift({ rpmAtShift: perfectRpm, shiftTorqueDeficitNms: 400 }));
    expect(perfect.awarded).toBe(false);
    expect(perfect.grade).toBe(ShiftGrade.Perfect);
    expect(perfect.rewardWheelTorqueNm).toBe(0);

    // Rev-Match downshift: blipped RPM matches lower gear sync speed — pure feedback
    const downshiftState = midShift({
      gear: 2,
      shiftFromGear: 3,
      velocityMs: 18,
      wheelAngularVelocity: 18 / model.tyres.radiusM,
    });
    const ratio2 =
      (model.transmission.forwardRatios[1] as number) * model.transmission.finalDriveRatio;
    const syncRpm2 = (18 / model.tyres.radiusM) * ratio2 * (30 / Math.PI);
    const revMatch = evaluatePerfectShift(downshiftState, model, frame({ throttle: 0 }), {
      gearChanged: false,
      previousClutchEngagement: 0.2,
      deltaSeconds: DT,
      preLockupEngineRpm: syncRpm2 * 1.03,
    });
    expect(revMatch.grade).toBe(ShiftGrade.RevMatch);
    expect(revMatch.rewardWheelTorqueNm).toBe(0);

    // Carstasy: dead-centre sweet spot still carries the Carstasy recovery mechanic
    const carstasy = judge(midShift({ rpmAtShift: win.centreRpm, shiftTorqueDeficitNms: 400 }));
    expect(carstasy.awarded).toBe(true);
    expect(carstasy.grade).toBe(ShiftGrade.Carstasy);
    expect(carstasy.rewardWheelTorqueNm).toBeGreaterThan(0);
  });
});
