import { describe, expect, it } from 'vitest';
import { NEUTRAL_GEAR, NEUTRAL_INPUT_FRAME, REVERSE_GEAR } from '@carstasy/shared-types';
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
      if (res.telemetry.perfectShift.awarded) carstasyCount++;
      if (res.telemetry.perfectShift.grade !== null) grades.push(res.telemetry.perfectShift.grade);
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
});
