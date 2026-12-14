import { describe, expect, it } from 'vitest';
import { VEHICLE_SEDAN_001, getPart } from '@carstasy/game-data';
import { OwnedVehicle } from '../src/game/owned-vehicle.js';
import { PlayerInventory } from '../src/game/player-inventory.js';

describe('OwnedVehicle + PlayerInventory per-part damage and temperature swaps', () => {
  it('immediately clears engine damage and cools engine temp when fitting a fresh engine, while preserving the old engine state in inventory', () => {
    const car = new OwnedVehicle({ id: 'test_car', model: VEHICLE_SEDAN_001 });
    const bag = new PlayerInventory(1000);

    // Damage and heat up the stock engine
    car.impact({ severity: 0.8, closingSpeedMs: 16, side: 'front', spinTurns: 0 });
    car.state.engineTemperatureC = 114;

    const brokenEngineDamage = car.vehicle.damage.engine;
    expect(brokenEngineDamage).toBeGreaterThan(0.2);

    // Swap in a brand-new 2.0L engine from inventory at 22 °C ambient
    const fitRes = car.fit(getPart('part_engine_2_0_turbo_four'), {
      ambientTemperatureC: 22,
      currentTick: 120,
    });
    expect(fitRes.ok).toBe(true);
    expect(fitRes.removed).toBe('part_engine_stock');
    expect(fitRes.removedState?.damage).toBeCloseTo(brokenEngineDamage);
    expect(fitRes.removedState?.temperatureC).toBeCloseTo(114);

    // Car's engine damage & engine temperature immediately reflect the brand-new engine
    expect(car.vehicle.damage.engine).toBe(0);
    expect(car.state.engineTemperatureC).toBe(22);

    // Put the displaced hot, damaged stock engine into the bag
    bag.add('part_engine_stock', 1, VEHICLE_SEDAN_001.id, fitRes.removedState);
    expect(bag.lines[0]?.partState?.damage).toBeCloseTo(brokenEngineDamage);
    expect(bag.lines[0]?.partState?.temperatureC).toBeCloseTo(114);

    // Passive cooling in inventory lowers temperature toward ambient while keeping damage
    bag.coolParts(22, 120 + 60 * 60);
    expect(bag.lines[0]?.partState?.temperatureC).toBeLessThan(114);
    expect(bag.lines[0]?.partState?.damage).toBeCloseTo(brokenEngineDamage);

    // Re-fitting that damaged stock engine brings its real wear and residual heat back onto the car
    const taken = bag.take('part_engine_stock', 1, VEHICLE_SEDAN_001.id, 0);
    const refit = car.fit(getPart('part_engine_stock'), {
      ...(taken.removedEntry?.partState !== undefined
        ? { incomingState: taken.removedEntry.partState }
        : {}),
      ambientTemperatureC: 22,
      currentTick: 120 + 60 * 60,
    });
    expect(refit.ok).toBe(true);
    expect(car.vehicle.damage.engine).toBeCloseTo(brokenEngineDamage);
    expect(car.state.engineTemperatureC).toBeGreaterThan(22);
    expect(car.state.engineTemperatureC).toBeLessThan(114);
  });

  it('fixes clutch-slip transmission damage when swapping clutch and gearbox-crunch damage when swapping gearbox', () => {
    const car = new OwnedVehicle({ id: 'test_car_tx', model: VEHICLE_SEDAN_001 });

    // Slip clutch heavily
    car.wear(
      { engineHeatStress: 0, brakeHeatStress: 0, clutchSlipEnergyJ: 1_500_000, tyreScrubM: 0, overRevRpm: 0 },
      1,
    );
    expect(car.vehicle.damage.transmission).toBeGreaterThan(0.1);

    // Fitting a fresh sport clutch immediately fixes the clutch-slip transmission damage
    const clutchSwap = car.fit(getPart('part_clutch_sport'));
    expect(clutchSwap.ok).toBe(true);
    expect(clutchSwap.removedState?.damage).toBeGreaterThan(0.1);
    expect(car.vehicle.damage.transmission).toBe(0);

    // Crunch the gearbox several times
    for (let i = 0; i < 6; i++) {
      car.wear(
        {
          engineHeatStress: 0,
          brakeHeatStress: 0,
          clutchSlipEnergyJ: 0,
          tyreScrubM: 0,
          overRevRpm: 0,
          gearCrunched: true,
        },
        1 / 60,
      );
    }
    expect(car.vehicle.damage.transmission).toBeGreaterThan(0.05);

    // Fitting a fresh sport gearbox immediately fixes the gearbox transmission damage
    const boxSwap = car.fit(getPart('part_gearbox_sport'));
    expect(boxSwap.ok).toBe(true);
    expect(boxSwap.removedState?.damage).toBeGreaterThan(0.05);
    expect(car.vehicle.damage.transmission).toBe(0);
  });

  it('preserves asymmetric left/right sideDamage in livePartStates and across part swaps', () => {
    const car = new OwnedVehicle({ id: 'test_car_side', model: VEHICLE_SEDAN_001 });
    car.impact({ severity: 0.65, closingSpeedMs: 5, side: 'left', spinTurns: 0 });

    const live = car.livePartStates();
    expect(live.door?.sideDamage?.left ?? 0).toBeGreaterThan(0.4);
    expect(live.door?.sideDamage?.right ?? 0).toBe(0);
    expect(live.window?.sideDamage?.left ?? 0).toBeGreaterThan(0.4);
    expect(live.window?.sideDamage?.right ?? 0).toBe(0);

    // Swapping in a fresh stock door preserves the asymmetric L/R damage on the displaced doors
    const swap = car.fit(getPart('part_door_stock'));
    expect(swap.ok).toBe(true);
    expect(swap.removedState?.sideDamage?.left ?? 0).toBeGreaterThan(0.4);
    expect(swap.removedState?.sideDamage?.right ?? 0).toBe(0);
  });
});
