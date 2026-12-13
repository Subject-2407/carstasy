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
  CarstasyMiss,
  SHIFT_CLUTCH_USED_THRESHOLD,
  ShiftGrade,
  carstasyWindow,
  carstasyWindowForGear,
  carstasyWindowProximity,
  evaluateShiftAndCarstasy,
  isInCarstasyWindow,
  powerbandShiftWindow,
} from '../src/carstasy.js';
import { createVehicleSimState } from '../src/state.js';
import type { VehicleSimState } from '../src/state.js';
import {
  resolveTotalRatio,
  transmissionCarstasyRecoveryScale,
  transmissionCarstasyToleranceScale,
  wheelOmegaForEngineRpm,
} from '../src/driveline.js';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import { stepVehicle } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
const DT = FIXED_TIMESTEP_SECONDS;
const win = carstasyWindow(model);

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
  evaluateShiftAndCarstasy(state, model, frame({ throttle: 1, ...input }), {
    gearChanged: false,
    previousClutchEngagement: 0.5,
    deltaSeconds: DT,
  });

describe('carstasyWindow', () => {
  it('derives the band from the redline, so a tuned engine moves its own window', () => {
    expect(win.centreRpm).toBeCloseTo(model.engine.redlineRpm * model.carstasy.optimalRpmFraction, 6);
    const tolerance =
      model.engine.redlineRpm *
      model.carstasy.rpmToleranceFraction *
      transmissionCarstasyToleranceScale(model.transmission);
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
    // The everyday powerband and per-gear Carstasy bullseye must track the true optima.
    const band = powerbandShiftWindow(model);
    expect(mean).toBeGreaterThanOrEqual(band.lowRpm);
    expect(mean).toBeLessThanOrEqual(band.highRpm);
    const gearWin = carstasyWindowForGear(model, 2);
    expect(mean).toBeGreaterThanOrEqual(gearWin.lowRpm);
    expect(mean).toBeLessThanOrEqual(gearWin.highRpm);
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

describe('isInCarstasyWindow and carstasyWindowProximity', () => {
  it('reports membership', () => {
    expect(isInCarstasyWindow(model, win.centreRpm)).toBe(true);
    expect(isInCarstasyWindow(model, win.lowRpm - 1)).toBe(false);
    expect(isInCarstasyWindow(model, win.highRpm + 1)).toBe(false);
  });

  it('reports a signed distance, which is far more learnable than a boolean', () => {
    expect(carstasyWindowProximity(model, win.centreRpm)).toBe(0);
    expect(carstasyWindowProximity(model, win.lowRpm)).toBeCloseTo(-1, 6);
    expect(carstasyWindowProximity(model, win.highRpm)).toBeCloseTo(1, 6);
  });

  it('clamps outside the band rather than running away', () => {
    expect(carstasyWindowProximity(model, 0)).toBe(-1);
    expect(carstasyWindowProximity(model, 99999)).toBe(1);
  });
});

describe('awarding Carstasy state', () => {
  it('lands when every condition is met', () => {
    const outcome = judge(midShift());
    expect(outcome.carstasyAwarded).toBe(true);
    expect(outcome.carstasyMissReason).toBeNull();
    expect(outcome.totalCarstasyCount).toBe(1);
    expect(outcome.rewardSecondsRemaining).toBe(model.carstasy.rewardDurationSeconds);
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
      (400 *
        model.carstasy.torqueRecoveryFraction *
        transmissionCarstasyRecoveryScale(model.transmission)) /
        model.carstasy.rewardDurationSeconds,
      6,
    );
  });

  it('gives nothing back when nothing was lost', () => {
    const outcome = judge(midShift({ shiftTorqueDeficitNms: 0 }));
    expect(outcome.carstasyAwarded).toBe(true);
    expect(outcome.rewardWheelTorqueNm).toBe(0);
  });

  it('clears the deficit after judging, so the next shift measures its own loss', () => {
    expect(judge(midShift()).accumulatedDeficitNms).toBe(0);
  });
});

describe('missing Carstasy state', () => {
  const reasonFor = (state: VehicleSimState, input: Partial<InputFrame> = {}) =>
    judge(state, input).carstasyMissReason;

  it('rejects a downshift', () => {
    expect(reasonFor(midShift({ gear: 2, shiftFromGear: 3 }))).toBe(CarstasyMiss.NotAnUpshift);
  });

  it('rejects a shift made without the clutch', () => {
    // Otherwise the reward could be farmed by tapping the shift control and ignoring
    // the clutch entirely, hollowing out the skill it exists to reward.
    expect(reasonFor(midShift({ shiftUsedClutch: false }))).toBe(CarstasyMiss.ClutchNotUsed);
  });

  it('rejects revs outside the band, on either side', () => {
    expect(reasonFor(midShift({ rpmAtShift: win.lowRpm - 100 }))).toBe(
      CarstasyMiss.RpmOutsideWindow,
    );
    expect(reasonFor(midShift({ rpmAtShift: win.highRpm + 100 }))).toBe(
      CarstasyMiss.RpmOutsideWindow,
    );
  });

  it('rejects a clutch left open too long', () => {
    expect(
      reasonFor(midShift({ shiftClutchOpenSeconds: model.carstasy.maxClutchOpenSeconds + 0.05 })),
    ).toBe(CarstasyMiss.ClutchTooSlow);
  });

  it('rejects re-engaging off the throttle', () => {
    expect(reasonFor(midShift(), { throttle: model.carstasy.minThrottleOnEngage - 0.1 })).toBe(
      CarstasyMiss.ThrottleTooLow,
    );
  });

  it('rejects a shift dropped onto spinning wheels', () => {
    // The reward is for using the drivetrain well, not for wasting it.
    expect(reasonFor(midShift({ slipRatio: model.carstasy.maxSlipRatio + 0.1 }))).toBe(
      CarstasyMiss.WheelsSlipping,
    );
    expect(reasonFor(midShift({ slipRatio: -model.carstasy.maxSlipRatio - 0.1 }))).toBe(
      CarstasyMiss.WheelsSlipping,
    );
  });

  it('awards nothing on a miss', () => {
    const outcome = judge(midShift({ rpmAtShift: 3000 }));
    expect(outcome.carstasyAwarded).toBe(false);
    expect(outcome.totalCarstasyCount).toBe(0);
    expect(outcome.rewardWheelTorqueNm).toBe(0);
  });

  it('checks the clutch before the revs, because it is the more basic mistake', () => {
    const outcome = judge(midShift({ shiftUsedClutch: false, rpmAtShift: 3000 }));
    expect(outcome.carstasyMissReason).toBe(CarstasyMiss.ClutchNotUsed);
  });
});

describe('arming', () => {
  it('reports armed while a qualifying shift is still in flight', () => {
    const outcome = evaluateShiftAndCarstasy(
      // Clutch still open on both ticks, so there is no closing edge to judge.
      midShift({ clutchEngagement: 0.4 }),
      model,
      frame({ throttle: 1 }),
      { gearChanged: false, previousClutchEngagement: 0.2, deltaSeconds: DT },
    );
    expect(outcome.carstasyArmed).toBe(true);
    expect(outcome.carstasyAwarded).toBe(false);
  });

  it('is not armed when the revs were wrong', () => {
    const outcome = evaluateShiftAndCarstasy(
      midShift({ rpmAtShift: 3000, clutchEngagement: 0.4 }),
      model,
      frame(),
      { gearChanged: false, previousClutchEngagement: 0.2, deltaSeconds: DT },
    );
    expect(outcome.carstasyArmed).toBe(false);
  });

  it('is not armed with no shift in flight', () => {
    const outcome = evaluateShiftAndCarstasy(
      createVehicleSimState(model, { shiftFromGear: NEUTRAL_GEAR }),
      model,
      frame(),
      { gearChanged: false, previousClutchEngagement: 0.2, deltaSeconds: DT },
    );
    expect(outcome.carstasyArmed).toBe(false);
  });
});

describe('the reward window', () => {
  it('counts down and expires', () => {
    let state = createVehicleSimState(model, {
      carstasyRewardSeconds: 0.1,
      carstasyRewardTorqueNm: 300,
    });
    let ticks = 0;
    while (state.carstasyRewardSeconds > 0 && ticks < 100) {
      const outcome = evaluateShiftAndCarstasy(state, model, frame(), {
        gearChanged: false,
        previousClutchEngagement: 1,
        deltaSeconds: DT,
      });
      state = {
        ...state,
        carstasyRewardSeconds: outcome.rewardSecondsRemaining,
        carstasyRewardTorqueNm: outcome.rewardWheelTorqueNm,
      };
      ticks++;
    }
    // Asserted as a duration rather than a tick count: 0.1 s is not an exact multiple
    // of 1/60 in binary floating point, so the countdown can leave a ~1e-17 residue
    // and take one extra tick. That is harmless, and pinning the count would make the
    // test fail on arithmetic rather than on behaviour.
    expect(ticks * DT).toBeGreaterThanOrEqual(0.1);
    expect(ticks * DT).toBeLessThan(0.1 + DT * 1.5);
    expect(state.carstasyRewardTorqueNm).toBe(0);
  });

  it('never reports negative time remaining', () => {
    const outcome = evaluateShiftAndCarstasy(
      createVehicleSimState(model, { carstasyRewardSeconds: DT / 4 }),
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
    // The HUD renders the everyday powerband zone; it must stay legible on the tach.
    const band = powerbandShiftWindow(model);
    const fractionOfSweep =
      (band.highRpm - band.lowRpm) / (model.engine.redlineRpm - model.engine.idleRpm);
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
    const accumulating = evaluateShiftAndCarstasy(lifted, model, frame({ throttle: 0 }), {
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
      secondsSinceShift:
        model.carstasy.maxClutchOpenSeconds + model.transmission.clutchEngagementSeconds + 0.1,
      shiftTorqueDeficitNms: 2000,
    });
    const outcome = evaluateShiftAndCarstasy(riding, model, frame({ throttle: 1 }), {
      gearChanged: false,
      previousClutchEngagement: 0.25,
      deltaSeconds: DT,
    });
    expect(outcome.carstasyMissReason).toBe(CarstasyMiss.ClutchTooSlow);
    expect(outcome.accumulatedDeficitNms).toBe(0);
    expect(outcome.carstasyArmed).toBe(false);
  });

  it('does not apply reward wheel torque when coasting off-throttle or with engine off', () => {
    const activeReward = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 25,
      wheelAngularVelocity: 25 / model.tyres.radiusM,
      engineRpm: 4500,
      carstasyRewardSeconds: 0.5,
      carstasyRewardTorqueNm: 500,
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
    const turboWin = carstasyWindow(turboModel);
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
    expect(step.telemetry.shift.carstasyAwarded).toBe(true);
    expect(step.telemetry.shift.grade).toBe(ShiftGrade.Carstasy);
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

    // Good: inside broader powerband (beyond everyday Perfect band) — pure feedback, zero extra torque
    const everydayBaseTol = model.engine.redlineRpm * model.carstasy.rpmToleranceFraction;
    const goodRpm = win.centreRpm - everydayBaseTol * 1.6;
    expect(goodRpm).toBeGreaterThanOrEqual(band.lowRpm);
    const good = judge(midShift({ rpmAtShift: goodRpm, shiftTorqueDeficitNms: 400 }));
    expect(good.carstasyAwarded).toBe(false);
    expect(good.grade).toBe(ShiftGrade.Good);
    expect(good.rewardWheelTorqueNm).toBe(0);

    // Perfect: just outside Carstasy sweet spot, inside tight band — pure feedback, zero extra torque
    const perfectRpm = win.centreRpm - tol * 1.15;
    const perfect = judge(midShift({ rpmAtShift: perfectRpm, shiftTorqueDeficitNms: 400 }));
    expect(perfect.carstasyAwarded).toBe(false);
    expect(perfect.grade).toBe(ShiftGrade.Perfect);
    expect(perfect.rewardWheelTorqueNm).toBe(0);

    // Rev-Match downshift: blipped RPM matches lower gear sync speed — pure feedback
    const downshiftState = midShift({
      gear: 2,
      shiftFromGear: 3,
      velocityMs: 18,
      wheelAngularVelocity: 18 / model.tyres.radiusM,
      shiftBlippedThrottle: true,
    });
    const ratio2 =
      (model.transmission.forwardRatios[1] as number) * model.transmission.finalDriveRatio;
    const syncRpm2 = (18 / model.tyres.radiusM) * ratio2 * (30 / Math.PI);
    const revMatch = evaluateShiftAndCarstasy(downshiftState, model, frame({ throttle: 0 }), {
      gearChanged: false,
      previousClutchEngagement: 0.2,
      deltaSeconds: DT,
      preLockupEngineRpm: syncRpm2 * 1.03,
    });
    expect(revMatch.grade).toBe(ShiftGrade.RevMatch);
    expect(revMatch.rewardWheelTorqueNm).toBe(0);

    // Carstasy: dead-centre sweet spot still carries the Carstasy recovery mechanic
    const carstasy = judge(midShift({ rpmAtShift: win.centreRpm, shiftTorqueDeficitNms: 400 }));
    expect(carstasy.carstasyAwarded).toBe(true);
    expect(carstasy.grade).toBe(ShiftGrade.Carstasy);
    expect(carstasy.rewardWheelTorqueNm).toBeGreaterThan(0);
  });

  it('rejects flat-foot powershifting on a 3-pedal manual and overheating engines', () => {
    const manualModel = {
      ...model,
      transmission: { ...model.transmission, type: 'manual' as const },
    };
    const manualWin = carstasyWindowForGear(manualModel, 2);
    const noLift = evaluateShiftAndCarstasy(
      midShift({ rpmAtShift: manualWin.centreRpm, shiftLiftedThrottle: false }),
      manualModel,
      frame({ throttle: 1 }),
      { gearChanged: false, previousClutchEngagement: 0.5, deltaSeconds: DT },
    );
    expect(noLift.carstasyAwarded).toBe(false);
    expect(noLift.carstasyMissReason).toBe(CarstasyMiss.NoThrottleLift);

    const overheated = judge(
      midShift({
        rpmAtShift: win.centreRpm,
        engineTemperatureC: model.thermal.engineDerateStartC + 5,
      }),
    );
    expect(overheated.carstasyAwarded).toBe(false);
    expect(overheated.carstasyMissReason).toBe(CarstasyMiss.EngineOverheating);
  });

  it('derives per-gear shift windows below redline for every forward gear pair', () => {
    for (let g = 1; g < model.transmission.forwardRatios.length; g++) {
      const gearWin = carstasyWindowForGear(model, g);
      expect(gearWin.lowRpm).toBeGreaterThan(model.engine.idleRpm);
      expect(gearWin.highRpm).toBeLessThan(model.engine.redlineRpm);
    }
  });

  it('tightens the unmarked Carstasy RPM bullseye on clutchless gearboxes relative to 3-pedal manuals', () => {
    const manualModel = {
      ...model,
      transmission: { ...model.transmission, type: 'manual' as const },
    };
    const manualWin = carstasyWindowForGear(manualModel, 2);
    const autoWin = carstasyWindowForGear(model, 2);
    expect(autoWin.highRpm - autoWin.lowRpm).toBeLessThan(manualWin.highRpm - manualWin.lowRpm);
    expect(transmissionCarstasyToleranceScale(manualModel.transmission)).toBe(1);
    expect(transmissionCarstasyToleranceScale(model.transmission)).toBeLessThan(1);
  });

  it('disqualifies Carstasy and everyday Perfect when the engine hits the rev limiter before shifting', () => {
    const bounced = judge(midShift({ rpmAtShift: win.centreRpm, shiftHitRevLimiter: true }));
    expect(bounced.carstasyAwarded).toBe(false);
    expect(bounced.carstasyMissReason).toBe(CarstasyMiss.HitRevLimiter);
    expect(bounced.grade).toBe(ShiftGrade.Bad);

    // End-to-end: holding WOT on Seiran into the rev limiter and then shifting cannot farm Carstasy.
    const ratio2 = resolveTotalRatio(model.transmission, 2);
    let state = createVehicleSimState(model, {
      gear: 2,
      clutchEngagement: 1,
      engineRpm: model.engine.redlineRpm - 200,
      wheelAngularVelocity: wheelOmegaForEngineRpm(model.engine.redlineRpm - 200, ratio2),
      velocityMs:
        wheelOmegaForEngineRpm(model.engine.redlineRpm - 200, ratio2) * model.tyres.radiusM,
      tyreTemperatureC: model.thermal.tyreOptimalC,
    });

    // Ride WOT past the brief grace window so holding on the rev limiter latches lockout.
    for (let i = 0; i < 90 && !state.gearHitRevLimiter; i++) {
      const step = stepVehicle(state, frame({ throttle: 1 }), model, DRY_ASPHALT_ENVIRONMENT, DT);
      state = step.state;
    }
    expect(state.gearHitRevLimiter).toBe(true);

    // Now upshift while WOT (even if hysteresis bounced RPM back inside the window).
    let step = stepVehicle(
      state,
      frame({ throttle: 1, shiftUp: true }),
      model,
      DRY_ASPHALT_ENVIRONMENT,
      DT,
    );
    state = step.state;
    let sawMiss: CarstasyMiss | null = null;
    let awarded = false;
    for (let i = 0; i < 60; i++) {
      step = stepVehicle(state, frame({ throttle: 1 }), model, DRY_ASPHALT_ENVIRONMENT, DT);
      state = step.state;
      if (step.telemetry.shift.carstasyAwarded) awarded = true;
      if (step.telemetry.shift.carstasyMissReason !== null) {
        sawMiss = step.telemetry.shift.carstasyMissReason;
      }
    }
    expect(awarded).toBe(false);
    expect(sawMiss).toBe(CarstasyMiss.HitRevLimiter);
  });

  it('clears the rev-limiter lockout once the driver lifts off and RPM drops cleanly back into the shift band', () => {
    const ratio2 = resolveTotalRatio(model.transmission, 2);
    let state = createVehicleSimState(model, {
      gear: 2,
      clutchEngagement: 1,
      engineRpm: model.engine.redlineRpm - 100,
      wheelAngularVelocity: wheelOmegaForEngineRpm(model.engine.redlineRpm - 100, ratio2),
      velocityMs:
        wheelOmegaForEngineRpm(model.engine.redlineRpm - 100, ratio2) * model.tyres.radiusM,
      tyreTemperatureC: model.thermal.tyreOptimalC,
    });

    // Hit the rev limiter past the grace window so lockout latches.
    for (let i = 0; i < 90 && !state.gearHitRevLimiter; i++) {
      state = stepVehicle(state, frame({ throttle: 1 }), model, DRY_ASPHALT_ENVIRONMENT, DT).state;
    }
    expect(state.gearHitRevLimiter).toBe(true);

    // Lift off and wait until RPM drops cleanly back into the green powerband (well above 75% redline).
    const band = powerbandShiftWindow(model, 2);
    for (let i = 0; i < 240 && state.gearHitRevLimiter; i++) {
      state = stepVehicle(state, frame({ throttle: 0 }), model, DRY_ASPHALT_ENVIRONMENT, DT).state;
    }
    expect(state.gearHitRevLimiter).toBe(false);
    expect(state.revLimiterLatched).toBe(false);
    expect(state.engineRpm).toBeGreaterThan(model.engine.redlineRpm * 0.75);
    expect(state.engineRpm).toBeGreaterThanOrEqual(band.lowRpm);

    // Now upshift cleanly — must NOT grade Bad / HitRevLimiter.
    state = stepVehicle(
      state,
      frame({ throttle: 1, shiftUp: true }),
      model,
      DRY_ASPHALT_ENVIRONMENT,
      DT,
    ).state;
    let graded: ShiftGrade | null = null;
    let miss: CarstasyMiss | null = null;
    for (let i = 0; i < 60; i++) {
      const res = stepVehicle(state, frame({ throttle: 1 }), model, DRY_ASPHALT_ENVIRONMENT, DT);
      state = res.state;
      if (res.telemetry.shift.grade !== null) {
        graded = res.telemetry.shift.grade;
        miss = res.telemetry.shift.carstasyMissReason;
        break;
      }
    }
    expect(graded).not.toBeNull();
    expect(graded).not.toBe(ShiftGrade.Bad);
    expect(miss).not.toBe(CarstasyMiss.HitRevLimiter);
  });

  it('maintains a human-scale minimum time window when RPM climbs rapidly on high-power builds', () => {
    const gearWin = carstasyWindowForGear(model, 2);
    // 180 rpm below centre is outside the static ±102 rpm clutchless bullseye at low climb rate,
    // but well inside the 80 ms minimum time window when climbing at 7000 rpm/s.
    const earlyRpm = gearWin.centreRpm - 180;
    const slowClimb = judge(midShift({ rpmAtShift: earlyRpm, rpmRateAtShift: 1500 }));
    expect(slowClimb.carstasyAwarded).toBe(false);
    expect(slowClimb.carstasyMissReason).toBe(CarstasyMiss.RpmOutsideWindow);

    const rapidClimb = judge(midShift({ rpmAtShift: earlyRpm, rpmRateAtShift: 7000 }));
    expect(rapidClimb.carstasyAwarded).toBe(true);
    expect(rapidClimb.grade).toBe(ShiftGrade.Carstasy);
  });

  it('reports WHEELSPIN instead of RPM OUT OF BAND when wheelspin causes a Bad shift inside the green window', () => {
    const gearWin = carstasyWindowForGear(model, 2);
    // Inside green powerband, just outside the unmarked Carstasy bullseye, but spinning the wheels heavily.
    const spinning = judge(
      midShift({
        rpmAtShift: gearWin.centreRpm - 180,
        slipRatio: model.carstasy.maxSlipRatio * 2,
      }),
    );
    expect(spinning.grade).toBe(ShiftGrade.Bad);
    expect(spinning.carstasyMissReason).toBe(CarstasyMiss.WheelsSlipping);
  });

  it('requires an actual pre-bite throttle blip to earn RevMatch on a manual downshift', () => {
    const manualModel = {
      ...model,
      transmission: { ...model.transmission, type: 'manual' as const },
    };
    const ratio4 = resolveTotalRatio(manualModel.transmission, 4);
    const ratio3 = resolveTotalRatio(manualModel.transmission, 3);
    const startRpm = 3000;
    const startWheelOmega = wheelOmegaForEngineRpm(startRpm, ratio4);
    const startSpeedMs = startWheelOmega * manualModel.tyres.radiusM;
    const targetSyncRpm = startWheelOmega * ratio3 * (30 / Math.PI);

    const runDownshift = (blipThrottle: boolean): ShiftGrade | null => {
      let state = createVehicleSimState(manualModel, {
        gear: 4,
        clutchEngagement: 1,
        engineRpm: startRpm,
        wheelAngularVelocity: startWheelOmega,
        velocityMs: startSpeedMs,
      });

      // 1. Depress clutch until open.
      for (let i = 0; i < 15 && state.clutchEngagement > 0.05; i++) {
        state = stepVehicle(state, frame({ clutch: 1 }), manualModel, DRY_ASPHALT_ENVIRONMENT, DT)
          .state;
      }

      // 2. Shift down to 3rd with clutch held open.
      state = stepVehicle(
        state,
        frame({ clutch: 1, shiftDown: true }),
        manualModel,
        DRY_ASPHALT_ENVIRONMENT,
        DT,
      ).state;

      // 3. Optionally blip throttle while declutched until RPM approaches target syncRpm.
      if (blipThrottle) {
        for (let i = 0; i < 30 && state.engineRpm < targetSyncRpm * 0.96; i++) {
          state = stepVehicle(
            state,
            frame({ clutch: 1, throttle: 1 }),
            manualModel,
            DRY_ASPHALT_ENVIRONMENT,
            DT,
          ).state;
        }
      }

      // 4. Release clutch and observe graded downshift.
      let graded: ShiftGrade | null = null;
      for (let i = 0; i < 40; i++) {
        const res = stepVehicle(
          state,
          frame({ clutch: 0, throttle: 0 }),
          manualModel,
          DRY_ASPHALT_ENVIRONMENT,
          DT,
        );
        state = res.state;
        if (res.telemetry.shift.grade !== null) {
          graded = res.telemetry.shift.grade;
          break;
        }
      }
      return graded;
    };

    // Releasing the clutch without blipping must NOT award RevMatch even though clutch
    // drag pulls RPM up to syncRpm by the time the clutch locks.
    expect(runDownshift(false)).toBeNull();
    // Blipping to match syncRpm before the clutch bites earns RevMatch.
    expect(runDownshift(true)).toBe(ShiftGrade.RevMatch);
  });

  it('keeps full throttle authority on sequential/auto-seq downshifts so a manual blip can RevMatch', () => {
    const ratio4 = resolveTotalRatio(model.transmission, 4);
    const ratio3 = resolveTotalRatio(model.transmission, 3);
    const startRpm = 2800;
    const startWheelOmega = wheelOmegaForEngineRpm(startRpm, ratio4);
    const startSpeedMs = startWheelOmega * model.tyres.radiusM;
    const targetSyncRpm = startWheelOmega * ratio3 * (30 / Math.PI);

    const runSeqDownshift = (blipThrottle: boolean): ShiftGrade | null => {
      let state = createVehicleSimState(model, {
        gear: 4,
        clutchEngagement: 1,
        engineRpm: startRpm,
        wheelAngularVelocity: startWheelOmega,
        velocityMs: startSpeedMs,
      });

      // Trigger sequential downshift (no clutch pedal on stock Seiran 8-SPD AUTO (SEQ)).
      state = stepVehicle(
        state,
        frame({ shiftDown: true, throttle: blipThrottle ? 1 : 0 }),
        model,
        DRY_ASPHALT_ENVIRONMENT,
        DT,
      ).state;

      let graded: ShiftGrade | null = null;
      for (let i = 0; i < 60; i++) {
        const shouldBlip =
          blipThrottle &&
          state.clutchEngagement <= 0.2 &&
          state.engineRpm < targetSyncRpm * 0.98;
        const res = stepVehicle(
          state,
          frame({ throttle: shouldBlip ? 1 : 0 }),
          model,
          DRY_ASPHALT_ENVIRONMENT,
          DT,
        );
        state = res.state;
        if (res.telemetry.shift.grade !== null) {
          graded = res.telemetry.shift.grade;
          break;
        }
      }
      return graded;
    };

    expect(runSeqDownshift(false)).toBeNull();
    expect(runSeqDownshift(true)).toBe(ShiftGrade.RevMatch);
  });
});
