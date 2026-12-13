import { describe, expect, it } from 'vitest';
import { PartSlot, PlayerState } from '@carstasy/shared-types';
import {
  WORK_POLICY,
  checkVehicleWork,
  findNearestVehicleInReach,
  policyForServiceItem,
  policyForSlot,
  policyForTuneField,
  policyForTuneSetup,
} from '../src/game/vehicle-service.js';
import type { ServiceableVehicle } from '../src/game/vehicle-service.js';

const car = (overrides: Partial<ServiceableVehicle> = {}): ServiceableVehicle => ({
  id: 'car_1',
  positionM: 10,
  lateralM: 0,
  velocityMs: 0,
  engineRunning: false,
  ...overrides,
});

describe('policy resolution', () => {
  it('classifies cabin slots as cabinOrOutside, cosmetics as outsideAnyEngine, and mechanical/wheel slots as outsideEngineOff', () => {
    expect(policyForSlot(PartSlot.Ecu)).toEqual(WORK_POLICY.cabinOrOutside);
    expect(policyForSlot(PartSlot.Accessory)).toEqual(WORK_POLICY.cabinOrOutside);

    expect(policyForSlot(PartSlot.Spoiler)).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForSlot(PartSlot.PaintColour)).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForSlot(PartSlot.FrontBumper)).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForSlot(PartSlot.InteriorGutting)).toEqual(WORK_POLICY.outsideAnyEngine);

    expect(policyForSlot(PartSlot.Engine)).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForSlot(PartSlot.Gearbox)).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForSlot(PartSlot.Wheel)).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForSlot(PartSlot.BrakeCaliper)).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForSlot(PartSlot.Chassis)).toEqual(WORK_POLICY.outsideEngineOff);
  });

  it('allows tyre pressure outside with engine idling, and requires engine off for mechanical setup fields', () => {
    expect(policyForTuneField('tyrePressureBar')).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForTuneField('rideHeightM')).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForTuneField('finalDriveTrim')).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForTuneSetup({ tyrePressureBar: 2.2, rideHeightM: 0.12 })).toEqual(
      WORK_POLICY.outsideEngineOff,
    );
  });

  it('requires engine off for fuel/charge items and allows idling for repair/coolant/nitrous/tyre warmer', () => {
    expect(policyForServiceItem('item_fuel_can')).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForServiceItem('item_charge_pack')).toEqual(WORK_POLICY.outsideEngineOff);
    expect(policyForServiceItem('item_repair_kit')).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForServiceItem('item_coolant_bottle')).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForServiceItem('item_nitrous_refill')).toEqual(WORK_POLICY.outsideAnyEngine);
    expect(policyForServiceItem('item_tool_tyre_warmer')).toEqual(WORK_POLICY.outsideAnyEngine);
  });
});

describe('checkVehicleWork', () => {
  it('refuses outside-required work while inside or boarding a car', () => {
    const vehicles = [car()];
    for (const state of [
      PlayerState.Entering,
      PlayerState.Passenger,
      PlayerState.Driving,
      PlayerState.Exiting,
    ]) {
      const avatar = { positionM: 10, lateralM: 0, state, vehicleId: 'car_1' };
      expect(checkVehicleWork(avatar, vehicles, WORK_POLICY.outsideEngineOff)).toEqual({
        ok: false,
        reason: 'Step out of the car first.',
      });
      expect(checkVehicleWork(avatar, vehicles, WORK_POLICY.outsideAnyEngine)).toEqual({
        ok: false,
        reason: 'Step out of the car first.',
      });
    }
  });

  it('allows cabin work while seated inside a stopped car (even with engine running), but refuses while moving', () => {
    const stopped = [car({ engineRunning: true, velocityMs: 0 })];
    const moving = [car({ engineRunning: true, velocityMs: 5 })];
    const seated = { positionM: 10, lateralM: 0, state: PlayerState.Driving, vehicleId: 'car_1' };

    const ok = checkVehicleWork(seated, stopped, WORK_POLICY.cabinOrOutside);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.vehicle.id).toBe('car_1');

    expect(checkVehicleWork(seated, moving, WORK_POLICY.cabinOrOutside)).toEqual({
      ok: false,
      reason: 'Come to a full stop first.',
    });
  });

  it('refuses when on foot and too far from any car', () => {
    const vehicles = [car({ positionM: 20, lateralM: 0 })];
    const avatar = { positionM: 10, lateralM: 0, state: PlayerState.Idle, vehicleId: null };
    expect(checkVehicleWork(avatar, vehicles, WORK_POLICY.outsideEngineOff)).toEqual({
      ok: false,
      reason: 'Stand right next to a car.',
    });
    expect(checkVehicleWork(avatar, vehicles, WORK_POLICY.cabinOrOutside)).toEqual({
      ok: false,
      reason: 'Stand right next to a car.',
    });
  });

  it('refuses outsideEngineOff when idling, while allowing outsideAnyEngine', () => {
    const vehicles = [car({ positionM: 11, lateralM: -1, engineRunning: true })];
    const avatar = { positionM: 10, lateralM: 0, state: PlayerState.Idle, vehicleId: null };

    expect(checkVehicleWork(avatar, vehicles, WORK_POLICY.outsideEngineOff)).toEqual({
      ok: false,
      reason: 'Turn off the engine first.',
    });
    const ok = checkVehicleWork(avatar, vehicles, WORK_POLICY.outsideAnyEngine);
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.vehicle.id).toBe('car_1');
  });

  it('selects the nearest vehicle within reach when multiple cars are nearby', () => {
    const vehicles = [
      car({ id: 'far', positionM: 12.5, lateralM: 0 }),
      car({ id: 'near', positionM: 10.8, lateralM: 0 }),
    ];
    const nearest = findNearestVehicleInReach({ positionM: 10, lateralM: 0 }, vehicles);
    expect(nearest?.id).toBe('near');
  });
});
