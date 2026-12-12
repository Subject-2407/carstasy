import { describe, expect, it } from 'vitest';
import {
  NEUTRAL_GEAR,
  NEUTRAL_INPUT_FRAME,
  REVERSE_GEAR,
  TransmissionType,
  type VehicleModel,
} from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import {
  createVehicleSimState,
  DRY_ASPHALT_ENVIRONMENT,
  ShiftGrade,
  stepVehicle,
} from '@carstasy/physics';
import { AutoTransmissionDriver } from '../src/game/auto-transmission.js';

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

  it('brakes to a complete stop without stalling and downshifts back to 1st', () => {
    const driver = new AutoTransmissionDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: 4,
      engineRpm: 3500,
      velocityMs: 28,
    });

    for (let tick = 1; tick <= 60 * 6; tick++) {
      const raw = { ...NEUTRAL_INPUT_FRAME, seq: tick, tick, brake: 1 };
      const applied = driver.apply(raw, state, VEHICLE_SEDAN_001, true, DT);
      const res = stepVehicle(state, applied, VEHICLE_SEDAN_001, DRY_ASPHALT_ENVIRONMENT);
      state = res.state;
      expect(state.engineRunning).toBe(true);
    }

    expect(Math.abs(state.velocityMs)).toBeLessThan(0.5);
    expect(state.gear).toBe(1);
    expect(state.engineRunning).toBe(true);
  });

  it('allows toggling reverse from a stop and reversing without stalling', () => {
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
        throttle: tick > 25 ? 0.6 : 0,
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
});
