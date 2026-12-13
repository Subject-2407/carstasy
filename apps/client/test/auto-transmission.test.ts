import { describe, expect, it } from 'vitest';
import {
  Facing,
  NEUTRAL_GEAR,
  NEUTRAL_INPUT_FRAME,
  REVERSE_GEAR,
  TransmissionType,
  VehicleMotionState,
  type VehicleModel,
} from '@carstasy/shared-types';
import {
  FIXED_TIMESTEP_SECONDS,
  VEHICLE_SEDAN_001,
  fitPart,
  getPart,
  resolveVehicleBuild,
} from '@carstasy/game-data';
import {
  createVehicleSimState,
  DRY_ASPHALT_ENVIRONMENT,
  forwardSpeedMs,
  ShiftGrade,
  stepVehicle,
} from '@carstasy/physics';
import { AutoTransmissionDriver } from '../src/game/auto-transmission.js';
import { remapDrivingInput } from '../src/game/driving-input.js';

const DT = FIXED_TIMESTEP_SECONDS;

describe('AutoTransmissionDriver', () => {
  it('passes frames through untouched in Manual mode', () => {
    const driver = new AutoTransmissionDriver();
    const state = createVehicleSimState(VEHICLE_SEDAN_001, { gear: 1, engineRpm: 6000 });
    const raw = { ...NEUTRAL_INPUT_FRAME, seq: 1, tick: 1, throttle: 1, shiftUp: true };
    expect(driver.apply(raw, state, VEHICLE_SEDAN_001, false, DT)).toBe(raw);
  });

  it('launches smoothly from neutral, upshifts cleanly, never stalls, and only scores Normal shifts', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: NEUTRAL_GEAR,
      engineRpm: VEHICLE_SEDAN_001.engine.idleRpm,
      velocityMs: 0,
    });

    let maxGear = 0;
    let carstasyCount = 0;
    let crunches = 0;
    const grades: ShiftGrade[] = [];

    for (let tick = 1; tick <= 60 * 14; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, throttle: 1 };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;

      if (state.gear > maxGear) maxGear = state.gear;
      if (res.telemetry.shift.carstasyAwarded) carstasyCount++;
      if (res.telemetry.shift.grade !== null) grades.push(res.telemetry.shift.grade);
      if (res.telemetry.gearChangeCrunched) crunches++;
      expect(state.engineRunning).toBe(true);
    }

    expect(maxGear).toBeGreaterThanOrEqual(3);
    expect(state.velocityMs).toBeGreaterThan(30);
    expect(crunches).toBe(0);
    expect(carstasyCount).toBe(0);
    expect(grades.length).toBeGreaterThanOrEqual(2);
    expect(grades.every((g) => g === ShiftGrade.Normal)).toBe(true);
  });

  it('brakes to a complete stop without stalling and downshifts back to 1st when brake is released at rest', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: 4,
      engineRpm: 3500,
      velocityMs: 28,
    });

    for (let tick = 1; tick <= 60 * 6; tick++) {
      // Hold brake until stopped, then release at rest like stopping at a light.
      const braking = Math.abs(state.velocityMs) > 0.2;
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, brake: braking ? 1 : 0 };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    expect(Math.abs(state.velocityMs)).toBeLessThan(0.5);
    expect(state.gear).toBe(1);
    expect(state.engineRunning).toBe(true);
  });

  it('reverses immediately when holding S (brake) from a standstill in Neutral or 1st', () => {
    for (const startGear of [NEUTRAL_GEAR, 1]) {
      const driver = new AutoTransmissionDriver();
      let state = createVehicleSimState(VEHICLE_SEDAN_001, {
        gear: startGear,
        engineRpm: VEHICLE_SEDAN_001.engine.idleRpm,
        velocityMs: 0,
      });

      for (let tick = 1; tick <= 60 * 2.5; tick++) {
        const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, brake: 1 };
        const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
        const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
        state = res.state;
        expect(state.engineRunning).toBe(true);
      }

      expect(state.gear).toBe(REVERSE_GEAR);
      expect(state.velocityMs).toBeLessThan(-2);
    }
  });

  it('brakes to a stop from forward speed, then shifts into Reverse and backs up when S stays held', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: 3,
      engineRpm: 3200,
      velocityMs: 14,
    });

    let sawBraking = false;
    for (let tick = 1; tick <= 60 * 5; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, brake: 1 };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      if (state.motionState === VehicleMotionState.Braking) sawBraking = true;
      expect(state.engineRunning).toBe(true);
    }

    expect(sawBraking).toBe(true);
    expect(state.gear).toBe(REVERSE_GEAR);
    expect(state.velocityMs).toBeLessThan(-2);
  });

  it('brakes to a stop from Reverse when holding W, then seamlessly shifts R -> N -> 1 and drives forward', () => {
    const manualCar: VehicleModel = {
      ...VEHICLE_SEDAN_001,
      transmission: {
        ...VEHICLE_SEDAN_001.transmission,
        type: TransmissionType.Manual,
        clutchEngagementSeconds: 0.12,
      },
    };
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(manualCar, {
      gear: REVERSE_GEAR,
      engineRpm: 2500,
      velocityMs: -8,
    });

    let sawBraking = false;
    let crunches = 0;
    for (let tick = 1; tick <= 60 * 4; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, throttle: 1 };
      const applied = driver.apply(raw, state, manualCar, true, DT);
      const res = stepVehicle(state, applied, manualCar, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      if (state.motionState === VehicleMotionState.Braking) sawBraking = true;
      if (res.telemetry.gearChangeCrunched) crunches++;
      expect(state.engineRunning).toBe(true);
    }

    expect(sawBraking).toBe(true);
    expect(crunches).toBe(0);
    expect(state.gear).toBeGreaterThanOrEqual(1);
    expect(state.velocityMs).toBeGreaterThan(5);
  });

  it('supports holding S to reverse and W to drive forward when facing left and in side-view layout', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      facing: Facing.Left,
      gear: NEUTRAL_GEAR,
      engineRpm: VEHICLE_SEDAN_001.engine.idleRpm,
      velocityMs: 0,
    });

    // Side-View while facing Left: holding D (walk = +1) is opposite facing -> brake/reverse -> moves right (+velocityMs).
    for (let tick = 1; tick <= 60 * 2.5; tick++) {
      const raw = remapDrivingInput(
        { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, walk: 1 },
        state.facing,
        'side_view',
      );
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    expect(state.gear).toBe(REVERSE_GEAR);
    expect(forwardSpeedMs(state.velocityMs, state.facing)).toBeLessThan(-2);
    expect(state.velocityMs).toBeGreaterThan(2);

    // Now hold A (walk = -1, matching Left facing): brakes to a stop, then shifts to 1st and drives left (-velocityMs).
    for (let tick = 1; tick <= 60 * 4; tick++) {
      const raw = remapDrivingInput(
        { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, walk: -1 },
        state.facing,
        'side_view',
      );
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    expect(state.gear).toBeGreaterThanOrEqual(1);
    expect(forwardSpeedMs(state.velocityMs, state.facing)).toBeGreaterThan(5);
    expect(state.velocityMs).toBeLessThan(-5);
  });

  it('prioritises braking without gear oscillation when both W and S are held together', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: 2,
      engineRpm: 3000,
      velocityMs: 12,
    });

    for (let tick = 1; tick <= 60 * 3; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, throttle: 1, brake: 1 };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    expect(Math.abs(state.velocityMs)).toBeLessThan(0.5);
    expect(state.gear).toBe(1);
  });

  it('allows explicit R reverse toggle from a stop and reversing with S without stalling', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: NEUTRAL_GEAR,
      engineRpm: VEHICLE_SEDAN_001.engine.idleRpm,
      velocityMs: 0,
    });

    for (let tick = 1; tick <= 60 * 3; tick++) {
      const raw = {
        ...NEUTRAL_INPUT_FRAME,
        seq: tick,
        tick,
        toggleReverse: tick === 1,
        brake: tick > 25 ? 0.6 : 0,
      };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    expect(state.gear).toBe(REVERSE_GEAR);
    expect(state.velocityMs).toBeLessThan(-1);
  });

  it('holds clutch automatically when cranking a stalled engine in gear', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: 1,
      engineRunning: false,
      engineRpm: 0,
      velocityMs: 0,
    });

    for (let tick = 1; tick <= 35; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, startEngine: true };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
    }

    expect(state.engineRunning).toBe(true);
  });

  it('never stalls a manual-gearbox car during a high-speed turnaround or exit slide', () => {
    const manualCar: VehicleModel = {
      ...VEHICLE_SEDAN_001,
      transmission: {
        ...VEHICLE_SEDAN_001.transmission,
        type: TransmissionType.Manual,
        clutchEngagementSeconds: 0.12,
      },
      electronics: { abs: false, tractionControl: false },
    };
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(manualCar, {
      gear: 3,
      engineRpm: 4500,
      velocityMs: 25,
    });

    // Trigger a turnaround, slide through the exit, then accelerate out in the new direction.
    let flipped = false;
    for (let tick = 1; tick <= 60 * 7; tick++) {
      const turning = tick <= 90;
      const raw = {
        ...NEUTRAL_INPUT_FRAME,
        seq: tick,
        tick,
        steer: turning ? 1 : 0,
        turnaroundModifier: turning,
        throttle: tick > 90 ? 1 : 0,
      };
      const applied = driver.apply(raw, state, manualCar, true, DT);
      const res = stepVehicle(state, applied, manualCar, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      if (res.telemetry.facingFlipped) flipped = true;
      expect(state.engineRunning).toBe(true);
    }

    expect(flipped).toBe(true);
    expect(state.velocityMs * state.facing).toBeGreaterThan(5);
  });

  it('never stalls a manual-gearbox car under full handbrake + non-ABS brake lockup, but still stalls if out of fuel', () => {
    const manualCar: VehicleModel = {
      ...VEHICLE_SEDAN_001,
      transmission: {
        ...VEHICLE_SEDAN_001.transmission,
        type: TransmissionType.Manual,
        clutchEngagementSeconds: 0.1,
      },
      electronics: { abs: false, tractionControl: false },
    };
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(manualCar, {
      gear: 4,
      engineRpm: 4000,
      velocityMs: 30,
    });

    for (let tick = 1; tick <= 60 * 4; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, brake: 1, handbrake: true };
      const applied = driver.apply(raw, state, manualCar, true, DT);
      const res = stepVehicle(state, applied, manualCar, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    // Engine problem (out of fuel) still kills the engine in Auto mode.
    const dryState = { ...state, energyMj: 0 };
    const applied = driver.apply(
      { ...NEUTRAL_INPUT_FRAME, seq: 999, tick: 999, throttle: 0.5 },
      dryState,
      manualCar,
      true,
      DT,
    );
    const res = stepVehicle(dryState, applied, manualCar, DRY_ASPHALT_ENVIRONMENT);
    expect(res.state.engineRunning).toBe(false);
    expect(res.telemetry.energyStarved).toBe(true);
  });

  it('caps upshifts at Normal (never Good, Perfect, or Carstasy) on high-spec modified builds', () => {
    const gearboxIds = ['part_gearbox_sequential', 'part_gearbox_race'] as const;
    for (const gearboxId of gearboxIds) {
      let loadout = VEHICLE_SEDAN_001.stockParts;
      for (const partId of [
        'part_engine_5_0_v8',
        'part_engine_internals_billet',
        'part_fuel_system_competition',
        'part_ecu_aggressive_tune',
        'part_forced_induction_twin_turbo',
        'part_intercooler_race',
        'part_drivetrain_awd',
        'part_differential_race_lsd',
        'part_clutch_race_triple',
        gearboxId,
      ]) {
        loadout = fitPart(loadout, getPart(partId));
      }
      const highSpecModel = resolveVehicleBuild(VEHICLE_SEDAN_001, loadout).model;
      const driver = new AutoTransmissionDriver();
      let state = createVehicleSimState(highSpecModel, {
        gear: NEUTRAL_GEAR,
        engineRpm: highSpecModel.engine.idleRpm,
        velocityMs: 0,
        tyreTemperatureC: highSpecModel.thermal.tyreOptimalC,
      });

      const grades: ShiftGrade[] = [];
      let carstasyCount = 0;

      for (let tick = 1; tick <= 60 * 12; tick++) {
        const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, throttle: 1 };
        const applied = driver.apply(raw, state, highSpecModel, true, DT);
        const res = stepVehicle(state, applied, highSpecModel, DRY_ASPHALT_ENVIRONMENT);
        state = res.state;
        if (res.telemetry.shift.carstasyAwarded) carstasyCount++;
        if (res.telemetry.shift.grade !== null) grades.push(res.telemetry.shift.grade);
        expect(
          state.engineRunning,
          `${gearboxId} tick ${tick} gear=${state.gear} rpm=${Math.round(state.engineRpm)} v=${state.velocityMs.toFixed(2)} clu=${state.clutchEngagement.toFixed(2)} stalled=${res.telemetry.stalled} starved=${res.telemetry.energyStarved}`,
        ).toBe(true);
      }

      expect(carstasyCount).toBe(0);
      expect(grades.length).toBeGreaterThanOrEqual(3);
      for (const grade of grades) {
        expect(grade, `gearbox ${gearboxId} produced ${grade}`).not.toBe(ShiftGrade.Good);
        expect(grade, `gearbox ${gearboxId} produced ${grade}`).not.toBe(ShiftGrade.Perfect);
        expect(grade, `gearbox ${gearboxId} produced ${grade}`).not.toBe(ShiftGrade.Carstasy);
      }
    }
  });
});
