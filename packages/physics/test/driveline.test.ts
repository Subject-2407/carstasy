import { describe, expect, it } from 'vitest';
import {
  DrivelineState,
  NEUTRAL_GEAR,
  NEUTRAL_INPUT_FRAME,
  REVERSE_GEAR,
  TransmissionType,
} from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import {
  REVERSE_ENGAGE_MAX_SPEED_MS,
  advanceClutch,
  applyGearChange,
  clutchTargetForPedal,
  engineRpmForWheelSpeed,
  forwardGearCount,
  projectShiftRpm,
  resolveTotalRatio,
  solveDriveline,
  transmissionCanStall,
  transmissionCarstasyRecoveryScale,
  transmissionHasClutchPedal,
  transmissionNeedsClutchToShift,
  wheelOmegaForEngineRpm,
} from '../src/driveline.js';
import { createVehicleSimState } from '../src/state.js';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import { stepVehicle } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
const tx = model.transmission;
const DT = FIXED_TIMESTEP_SECONDS;

const NO_CHANGE = { shiftUp: false, shiftDown: false, toggleReverse: false };

function solve(overrides: Partial<Parameters<typeof solveDriveline>[0]> = {}) {
  return solveDriveline({
    totalRatio: resolveTotalRatio(tx, 1),
    clutchEngagement: 1,
    clutchTorqueCapacityNm: tx.clutchTorqueCapacityNm,
    drivetrainEfficiency: tx.drivetrainEfficiency,
    engineRpm: 2000,
    engineTorqueNm: 100,
    engineInertiaKgM2: model.engine.inertiaKgM2,
    wheelAngularVelocity: 0,
    externalWheelTorqueNm: 0,
    wheelInertiaKgM2: model.tyres.inertiaKgM2 + tx.drivelineInertiaKgM2,
    deltaSeconds: DT,
    ...overrides,
  });
}

describe('resolveTotalRatio', () => {
  it('is zero in neutral, so callers must treat it as no coupling', () => {
    expect(resolveTotalRatio(tx, NEUTRAL_GEAR)).toBe(0);
  });

  it('is positive in forward gears and descends with gear number', () => {
    for (let gear = 1; gear <= forwardGearCount(tx); gear++) {
      expect(resolveTotalRatio(tx, gear)).toBeGreaterThan(0);
    }
    for (let gear = 2; gear <= forwardGearCount(tx); gear++) {
      expect(resolveTotalRatio(tx, gear)).toBeLessThan(resolveTotalRatio(tx, gear - 1));
    }
  });

  it('is negative in reverse, which is what makes reverse fall out of the same maths', () => {
    expect(resolveTotalRatio(tx, REVERSE_GEAR)).toBeLessThan(0);
  });

  it('is zero for a gear that does not exist rather than NaN', () => {
    expect(resolveTotalRatio(tx, 99)).toBe(0);
  });
});

describe('engineRpmForWheelSpeed', () => {
  it('relates road speed and engine speed through the gear', () => {
    // 6th gear at 6800 rpm should be near the car's top speed.
    const omega = wheelOmegaForEngineRpm(6800, resolveTotalRatio(tx, 6));
    expect(engineRpmForWheelSpeed(tx, 6, omega)).toBeCloseTo(6800, 6);
  });

  it('reports zero in neutral, where the engine is not tied to the wheels', () => {
    expect(engineRpmForWheelSpeed(tx, NEUTRAL_GEAR, 100)).toBe(0);
  });

  it('never reports negative engine speed in reverse', () => {
    // Wheels turning backwards through a negative ratio give positive engine speed.
    expect(engineRpmForWheelSpeed(tx, REVERSE_GEAR, -20)).toBeGreaterThan(0);
  });
});

describe('applyGearChange', () => {
  it('walks up and down the whole sequence', () => {
    let gear = REVERSE_GEAR;
    const visited = [gear];
    const topGear = tx.forwardRatios.length;
    for (let i = 0; i < topGear + 2; i++) {
      gear = applyGearChange(tx, gear, 0, { ...NO_CHANGE, shiftUp: true }).gear;
      visited.push(gear);
    }
    expect(visited).toEqual([-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 8]);
  });

  it('refuses to shift above top gear or below reverse', () => {
    const topGear = tx.forwardRatios.length;
    const up = applyGearChange(tx, topGear, 30, { ...NO_CHANGE, shiftUp: true });
    expect(up).toEqual({ gear: topGear, changed: false, refused: true });

    const down = applyGearChange(tx, REVERSE_GEAR, 0, { ...NO_CHANGE, shiftDown: true });
    expect(down.refused).toBe(true);
  });

  it('reports a refusal rather than silently ignoring the player', () => {
    // Silence reads as an input bug; the audio layer needs something to play.
    const result = applyGearChange(tx, 3, 25, { ...NO_CHANGE, toggleReverse: true });
    expect(result.refused).toBe(true);
    expect(result.changed).toBe(false);
  });

  it('gates reverse on road speed', () => {
    const slow = applyGearChange(tx, 1, REVERSE_ENGAGE_MAX_SPEED_MS - 0.1, {
      ...NO_CHANGE,
      toggleReverse: true,
    });
    expect(slow.gear).toBe(REVERSE_GEAR);

    const fast = applyGearChange(tx, 1, REVERSE_ENGAGE_MAX_SPEED_MS + 5, {
      ...NO_CHANGE,
      toggleReverse: true,
    });
    expect(fast.gear).toBe(1);
  });

  it('gates reverse when rolling backwards too, not just forwards', () => {
    const fast = applyGearChange(tx, NEUTRAL_GEAR, -10, { ...NO_CHANGE, toggleReverse: true });
    expect(fast.refused).toBe(true);
  });

  it('always allows leaving reverse', () => {
    expect(applyGearChange(tx, REVERSE_GEAR, -8, { ...NO_CHANGE, toggleReverse: true })).toEqual({
      gear: NEUTRAL_GEAR,
      changed: true,
      refused: false,
    });
  });

  it('does nothing without a request', () => {
    expect(applyGearChange(tx, 3, 20, NO_CHANGE)).toEqual({
      gear: 3,
      changed: false,
      refused: false,
    });
  });
});

describe('clutch pedal', () => {
  it('is fully clamped with the pedal released and fully open with it pressed', () => {
    expect(clutchTargetForPedal(0)).toBe(1);
    expect(clutchTargetForPedal(1)).toBe(0);
  });

  it('has free travel at the top of the pedal', () => {
    // Without a dead band the bite point cannot be found by feel.
    expect(clutchTargetForPedal(0.95)).toBe(0);
    expect(clutchTargetForPedal(0.85)).toBe(0);
  });

  it('is fully clamped before the pedal is all the way up', () => {
    expect(clutchTargetForPedal(0.1)).toBe(1);
  });

  it('rises monotonically through the bite band', () => {
    let previous = -1;
    for (let pedal = 1; pedal >= 0; pedal -= 0.01) {
      const value = clutchTargetForPedal(pedal);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
  });

  it('takes the specified time for a full traverse', () => {
    let engagement = 0;
    let ticks = 0;
    while (engagement < 1 && ticks < 600) {
      engagement = advanceClutch(engagement, 0, tx, DT);
      ticks++;
    }
    expect(ticks * DT).toBeCloseTo(tx.clutchEngagementSeconds, 2);
  });

  it('takes real time even when the pedal is dumped instantly', () => {
    // This is the forgiveness: a dumped pedal still gives the engine time to catch up.
    const afterOneTick = advanceClutch(0, 0, tx, DT);
    expect(afterOneTick).toBeLessThan(0.1);
  });
});

describe('solveDriveline: open', () => {
  it('leaves both sides independent in neutral', () => {
    const solution = solve({ totalRatio: 0, engineTorqueNm: 100, externalWheelTorqueNm: -50 });
    expect(solution.state).toBe(DrivelineState.Open);
    expect(solution.clutchTorqueNm).toBe(0);
    expect(solution.engineAccelerationRad).toBeCloseTo(100 / model.engine.inertiaKgM2, 6);
  });

  it('leaves both sides independent with the clutch fully pressed', () => {
    const solution = solve({ clutchEngagement: 0 });
    expect(solution.state).toBe(DrivelineState.Open);
    expect(solution.clutchTorqueNm).toBe(0);
  });

  it('lets the engine rev freely in neutral while the wheels coast', () => {
    const solution = solve({
      totalRatio: 0,
      wheelAngularVelocity: 50,
      externalWheelTorqueNm: 0,
    });
    expect(solution.wheelAccelerationRad).toBe(0);
    expect(solution.engineAccelerationRad).toBeGreaterThan(0);
  });
});

describe('solveDriveline: slipping', () => {
  it('slips when the engine is spinning far faster than the gear allows', () => {
    // A launch: engine at 3000, car stationary, clutch coming up.
    const solution = solve({
      engineRpm: 3000,
      wheelAngularVelocity: 0,
      clutchEngagement: 0.5,
      engineTorqueNm: 200,
    });
    expect(solution.state).toBe(DrivelineState.Slipping);
    expect(solution.slipRad).toBeGreaterThan(0);
  });

  it('transmits exactly the clutch capacity while slipping', () => {
    const engagement = 0.4;
    const solution = solve({
      engineRpm: 3000,
      wheelAngularVelocity: 0,
      clutchEngagement: engagement,
      engineTorqueNm: 250,
    });
    expect(Math.abs(solution.clutchTorqueNm)).toBeCloseTo(
      tx.clutchTorqueCapacityNm * engagement,
      6,
    );
  });

  it('drags the engine down and drives the wheels forward', () => {
    const solution = solve({
      engineRpm: 4000,
      wheelAngularVelocity: 0,
      clutchEngagement: 0.6,
      engineTorqueNm: 0,
    });
    expect(solution.engineAccelerationRad).toBeLessThan(0);
    expect(solution.wheelAccelerationRad).toBeGreaterThan(0);
  });

  it('reverses the flow when the wheels are driving the engine', () => {
    // Engine braking: coasting in gear with the engine below wheel speed.
    const ratio = resolveTotalRatio(tx, 3);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 1000,
      wheelAngularVelocity: wheelOmegaForEngineRpm(4000, ratio),
      clutchEngagement: 0.5,
      engineTorqueNm: 0,
    });
    expect(solution.slipRad).toBeLessThan(0);
    // The wheels spin the engine up, and the engine slows the wheels.
    expect(solution.engineAccelerationRad).toBeGreaterThan(0);
    expect(solution.wheelAccelerationRad).toBeLessThan(0);
  });

  it('scales transmitted torque with engagement, which is what makes a launch shudder', () => {
    const light = Math.abs(
      solve({ engineRpm: 3000, clutchEngagement: 0.2, engineTorqueNm: 200 }).clutchTorqueNm,
    );
    const firm = Math.abs(
      solve({ engineRpm: 3000, clutchEngagement: 0.8, engineTorqueNm: 200 }).clutchTorqueNm,
    );
    expect(firm).toBeGreaterThan(light);
  });
});

describe('solveDriveline: locked', () => {
  it('locks when already synchronised and the torque is within capacity', () => {
    const ratio = resolveTotalRatio(tx, 4);
    const wheelOmega = wheelOmegaForEngineRpm(3000, ratio);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 3000,
      wheelAngularVelocity: wheelOmega,
      engineTorqueNm: 150,
    });
    expect(solution.state).toBe(DrivelineState.Locked);
    expect(solution.slipRad).toBe(0);
    expect(solution.synchronizeEngineToWheels).toBe(true);
  });

  it('keeps engine and wheel acceleration tied by the gear ratio', () => {
    const ratio = resolveTotalRatio(tx, 4);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 3000,
      wheelAngularVelocity: wheelOmegaForEngineRpm(3000, ratio),
      engineTorqueNm: 150,
    });
    expect(solution.engineAccelerationRad / solution.wheelAccelerationRad).toBeCloseTo(ratio, 6);
  });

  it('asks the caller to synchronise rather than integrating both sides', () => {
    /*
     * A locked clutch is a rigid constraint. Integrating both sides and hoping they
     * stay equal accumulates drift, which shows up as a jittering tachometer and as
     * client and server disagreeing by a hair every tick.
     */
    const ratio = resolveTotalRatio(tx, 2);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 4000,
      wheelAngularVelocity: wheelOmegaForEngineRpm(4000, ratio),
      engineTorqueNm: 200,
    });
    expect(solution.synchronizeEngineToWheels).toBe(true);
  });

  it('slips instead of locking when holding the lock would exceed capacity', () => {
    // A clutch barely touching cannot hold peak torque against a real road load,
    // however synchronised the two sides already are.
    const ratio = resolveTotalRatio(tx, 1);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 3000,
      wheelAngularVelocity: wheelOmegaForEngineRpm(3000, ratio),
      engineTorqueNm: 255,
      // The car's mass resisting, as the tyre reaction supplies in the full sim.
      externalWheelTorqueNm: -3000,
      clutchEngagement: 0.05,
    });
    expect(solution.state).toBe(DrivelineState.Slipping);
  });

  it('can hold a lock with almost no clutch when there is no load to hold', () => {
    /*
     * This looks wrong and is right. Wheel-side inertia referred through first gear
     * is divided by the square of a 14.4:1 ratio, leaving 0.016 kg*m^2 against the
     * engine's 0.22 — from the crankshaft the driveline is nearly weightless. With no
     * road load there is almost nothing to hold, so a barely-engaged clutch holds it.
     * The moment the car's mass appears in `externalWheelTorqueNm` it slips, which is
     * the case the test above covers and the one that actually occurs when driving.
     */
    const ratio = resolveTotalRatio(tx, 1);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 3000,
      wheelAngularVelocity: wheelOmegaForEngineRpm(3000, ratio),
      engineTorqueNm: 255,
      externalWheelTorqueNm: 0,
      clutchEngagement: 0.05,
    });
    expect(solution.state).toBe(DrivelineState.Locked);
  });

  it('locks when slip would cross zero inside one tick, rather than overshooting', () => {
    /*
     * Slip crossing zero mid-step is what a fixed timestep cannot represent. Allowing
     * the overshoot makes the coupling ring audibly around the synchronisation point.
     */
    const ratio = resolveTotalRatio(tx, 3);
    const wheelOmega = wheelOmegaForEngineRpm(3000, ratio);
    // Engine a whisker above sync, with the clutch clamped hard: it must land, not pass.
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 3020,
      wheelAngularVelocity: wheelOmega,
      engineTorqueNm: 0,
      clutchEngagement: 1,
    });
    expect(solution.state).toBe(DrivelineState.Locked);
  });

  it('converges to a locked state over a launch rather than oscillating', () => {
    const ratio = resolveTotalRatio(tx, 1);
    let engineRpm = 2500;
    let wheelOmega = 0;
    let engagement = 0;
    const states: string[] = [];

    for (let i = 0; i < 240; i++) {
      engagement = advanceClutch(engagement, 0, tx, DT);
      const solution = solveDriveline({
        totalRatio: ratio,
        clutchEngagement: engagement,
        clutchTorqueCapacityNm: tx.clutchTorqueCapacityNm,
        drivetrainEfficiency: tx.drivetrainEfficiency,
        engineRpm,
        engineTorqueNm: 200,
        engineInertiaKgM2: model.engine.inertiaKgM2,
        wheelAngularVelocity: wheelOmega,
        // A resisting road load, so the wheels do not simply free-spin.
        externalWheelTorqueNm: -400,
        wheelInertiaKgM2: model.tyres.inertiaKgM2 + tx.drivelineInertiaKgM2,
        deltaSeconds: DT,
      });
      states.push(solution.state);

      wheelOmega += solution.wheelAccelerationRad * DT;
      if (solution.synchronizeEngineToWheels) {
        engineRpm = (wheelOmega * ratio * 30) / Math.PI;
      } else {
        engineRpm = Math.max(0, engineRpm + (solution.engineAccelerationRad * DT * 30) / Math.PI);
      }
    }

    // Starts slipping, ends locked, and does not flap between the two at the end.
    expect(states[0]).toBe(DrivelineState.Slipping);
    expect(states.slice(-30).every((state) => state === DrivelineState.Locked)).toBe(true);
  });
});

describe('solveDriveline: reverse', () => {
  it('drives the wheels backwards from a forward-spinning engine', () => {
    const ratio = resolveTotalRatio(tx, REVERSE_GEAR);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 2000,
      wheelAngularVelocity: 0,
      clutchEngagement: 0.6,
      engineTorqueNm: 180,
    });
    expect(solution.wheelAccelerationRad).toBeLessThan(0);
    expect(solution.engineAccelerationRad).toBeLessThan(
      180 / model.engine.inertiaKgM2,
    );
  });

  it('locks in reverse with the same maths as a forward gear', () => {
    const ratio = resolveTotalRatio(tx, REVERSE_GEAR);
    const solution = solve({
      totalRatio: ratio,
      engineRpm: 1500,
      wheelAngularVelocity: wheelOmegaForEngineRpm(1500, ratio),
      engineTorqueNm: 60,
    });
    expect(solution.state).toBe(DrivelineState.Locked);
    expect(solution.wheelAccelerationRad).toBeLessThan(0);
  });
});

describe('projectShiftRpm', () => {
  it('drops rpm on an upshift and raises it on a downshift', () => {
    expect(projectShiftRpm(tx, 2, 3, 6300)).toBeLessThan(6300);
    expect(projectShiftRpm(tx, 3, 2, 3000)).toBeGreaterThan(3000);
  });

  it('matches the ratio change exactly', () => {
    const from = resolveTotalRatio(tx, 2);
    const to = resolveTotalRatio(tx, 3);
    expect(projectShiftRpm(tx, 2, 3, 6000)).toBeCloseTo((6000 * to) / from, 6);
  });

  it('passes rpm through when either gear is neutral', () => {
    expect(projectShiftRpm(tx, NEUTRAL_GEAR, 2, 3000)).toBe(3000);
    expect(projectShiftRpm(tx, 2, NEUTRAL_GEAR, 3000)).toBe(3000);
  });
});

describe('determinism', () => {
  it('produces bit-identical solutions for identical inputs', () => {
    const a = solve({ engineRpm: 3333.33, clutchEngagement: 0.37, engineTorqueNm: 213.5 });
    const b = solve({ engineRpm: 3333.33, clutchEngagement: 0.37, engineTorqueNm: 213.5 });
    expect(a).toEqual(b);
  });
});

describe('transmission hardware capabilities', () => {
  it('distinguishes manual, sequential, and clutchless automatic/DCT/CVT/EV hardware', () => {
    expect(transmissionHasClutchPedal(TransmissionType.Manual)).toBe(true);
    expect(transmissionNeedsClutchToShift(TransmissionType.Manual)).toBe(true);
    expect(transmissionCanStall(TransmissionType.Manual)).toBe(true);

    expect(transmissionHasClutchPedal(TransmissionType.Sequential)).toBe(true);
    expect(transmissionNeedsClutchToShift(TransmissionType.Sequential)).toBe(false);
    expect(transmissionCanStall(TransmissionType.Sequential)).toBe(true);

    for (const type of [
      TransmissionType.Automatic,
      TransmissionType.DualClutch,
      TransmissionType.Cvt,
      TransmissionType.SingleSpeed,
    ]) {
      expect(transmissionHasClutchPedal(type)).toBe(false);
      expect(transmissionNeedsClutchToShift(type)).toBe(false);
      expect(transmissionCanStall(type)).toBe(false);
    }
  });

  it('allows sequential and DCT gearboxes to upshift without crunching', () => {
    for (const type of [TransmissionType.Sequential, TransmissionType.DualClutch]) {
      const customModel = {
        ...model,
        transmission: { ...model.transmission, type },
      };
      const base = createVehicleSimState(customModel, { gear: 1, engineRpm: 4500, velocityMs: 12 });
      const res = stepVehicle(
        base,
        { ...NEUTRAL_INPUT_FRAME, seq: 1, tick: 1, throttle: 0.5, clutch: 0, shiftUp: true },
        customModel,
        DRY_ASPHALT_ENVIRONMENT,
      );
      expect(res.state.gear).toBe(2);
      expect(res.telemetry.gearChanged).toBe(true);
      expect(res.telemetry.gearChangeCrunched).toBe(false);
    }
  });

  it('prevents automatic and DCT transmissions from stalling at rest in gear', () => {
    const autoModel = {
      ...model,
      transmission: { ...model.transmission, type: TransmissionType.Automatic },
    };
    let state = createVehicleSimState(autoModel, { gear: 1, engineRpm: 750, velocityMs: 0 });
    for (let tick = 1; tick <= 120; tick++) {
      state = stepVehicle(
        state,
        { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, throttle: 0, brake: 1, clutch: 0 },
        autoModel,
        DRY_ASPHALT_ENVIRONMENT,
      ).state;
    }
    expect(state.engineRunning).toBe(true);
    expect(state.engineRpm).toBeGreaterThanOrEqual(autoModel.engine.stallRpm);
  });

  it('scales Carstasy recovery realistically across transmission hardware types', () => {
    expect(
      transmissionCarstasyRecoveryScale({ ...model.transmission, type: TransmissionType.Manual }),
    ).toBe(1);
    expect(
      transmissionCarstasyRecoveryScale({
        ...model.transmission,
        type: TransmissionType.Sequential,
      }),
    ).toBe(1);
    expect(
      transmissionCarstasyRecoveryScale({
        ...model.transmission,
        type: TransmissionType.DualClutch,
      }),
    ).toBe(0.85);
    expect(
      transmissionCarstasyRecoveryScale({
        ...model.transmission,
        type: TransmissionType.Automatic,
        hasSequentialMode: true,
      }),
    ).toBe(0.5);
    expect(
      transmissionCarstasyRecoveryScale({
        ...model.transmission,
        type: TransmissionType.Automatic,
        hasSequentialMode: false,
      }),
    ).toBe(0);
    expect(
      transmissionCarstasyRecoveryScale({ ...model.transmission, type: TransmissionType.Cvt }),
    ).toBe(0);
    expect(
      transmissionCarstasyRecoveryScale({
        ...model.transmission,
        type: TransmissionType.SingleSpeed,
      }),
    ).toBe(0);
  });
});
