import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { createVehicleSimState, stepVehicle } from '@carstasy/physics';
import { SurfaceType, type InputFrame } from '@carstasy/shared-types';
import { AutoCarstasyDriver } from '../src/game/auto-carstasy.js';

describe('AutoCarstasyDriver', () => {
  it('lands Carstasy upshifts on the stock Touya Seiran when holding throttle', () => {
    const driver = new AutoCarstasyDriver();
    let state = createVehicleSimState(VEHICLE_SEDAN_001, {
      gear: 1,
      engineRunning: true,
      velocityMs: 6,
      wheelAngularVelocity: 6 / VEHICLE_SEDAN_001.tyres.radiusM,
      engineRpm: 1800,
    });
    const env = { surface: SurfaceType.Asphalt, gripMultiplier: 1, slopeRatio: 0, ambientTemperatureC: 20 };

    let landed = 0;
    let shifts = 0;
    const misses: string[] = [];
    for (let tick = 0; tick < 60 * 14; tick++) {
      const baseFrame: InputFrame = {
        seq: tick,
        tick,
        throttle: 1,
        brake: 0,
        clutch: 0,
        steer: 0,
        walk: 0,
        walkDepth: 0,
        sprint: false,
        turnaroundModifier: false,
        handbrake: false,
        nitrous: false,
        shiftUp: false,
        shiftDown: false,
        toggleReverse: false,
        interact: false,
        startEngine: false,
      };
      const frame = driver.apply(baseFrame, state, VEHICLE_SEDAN_001, true);
      const res = stepVehicle(state, frame, VEHICLE_SEDAN_001, env, FIXED_TIMESTEP_SECONDS);
      if (res.telemetry.gearChanged) shifts++;
      if (res.telemetry.perfectShift.awarded) landed++;
      if (res.telemetry.perfectShift.missReason !== null) {
        misses.push(`${res.telemetry.perfectShift.missReason}@rpm=${Math.round(res.state.rpmAtShift)}`);
      }
      state = res.state;
    }

    expect(shifts).toBeGreaterThanOrEqual(3);
    expect({ landed, misses }).toEqual({ landed: shifts, misses: [] });
  });
});
