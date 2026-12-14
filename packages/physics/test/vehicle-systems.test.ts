/**
 * Fuel, heat, boost, nitrous, damage and drafting.
 *
 * Every one of these is a *behaviour* the design asks for rather than a formula, so the
 * assertions are shaped that way: the car runs dry and stops, the brakes go long and come
 * back, the tyres are slow cold and quick warm, the big turbo is worse out of a corner
 * than the small one. If a future tuning pass moves a number, these should still pass —
 * and if one of them starts failing, a behaviour has genuinely been lost.
 */

import { describe, expect, it } from 'vitest';
import { NEUTRAL_INPUT_FRAME, SurfaceType, VehicleMotionState } from '@carstasy/shared-types';
import {
  FIXED_TIMESTEP_SECONDS,
  PART_CATALOGUE,
  REFERENCE_AIR_TEMPERATURE_C,
  SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION,
  SLIPSTREAM_LATERAL_TOLERANCE_M,
  SLIPSTREAM_MAX_DRAG_REDUCTION,
  VEHICLE_SEDAN_001 as model,
  createInitialPartStates,
  deriveVehicleDamageFromParts,
  fitPart,
  getPart,
  repairPartStates,
  resolveVehicleBuild,
} from '@carstasy/game-data';
import type { InductionSpec, InputFrame } from '@carstasy/shared-types';
import { DRY_ASPHALT_ENVIRONMENT, resolveGrip } from '../src/surface.js';
import { createVehicleSimState, hashVehicleSimState } from '../src/state.js';
import { stepVehicle } from '../src/step.js';
import { engineRpmForWheelOmega, resolveTotalRatio } from '../src/driveline.js';
import { computeEnergyDraw, efficiencyAtLoad, energyPowerScale, integrateEnergy } from '../src/energy.js';
import {
  brakeFade,
  engineHeatDerate,
  integrateTemperature,
  thermostatOpening,
  tyreTemperatureGrip,
} from '../src/thermal.js';
import { advanceBoost, boostTorqueScale, shouldBlowOff, targetBoostBar } from '../src/induction.js';
import { stepNitrous } from '../src/nitrous.js';
import {
  accumulatePartImpactDamage,
  accumulatePartWear,
  accumulateWear,
  applyDamage,
  computeCurbGrindImpact,
  overallVehicleHealth,
  repairDamage,
  shouldImpactStallEngine,
} from '../src/degradation.js';
import { ImpactSide } from '../src/collision.js';
import { isEngineMalfunctioned } from '../src/engine.js';
import {
  bestSlipstreamFraction,
  computeSlipstreamFraction,
  computeWakeFillFraction,
} from '../src/slipstream.js';

const DT = FIXED_TIMESTEP_SECONDS;
const DRY = { ...DRY_ASPHALT_ENVIRONMENT };
const frame = (o: Partial<InputFrame> = {}): InputFrame => ({ ...NEUTRAL_INPUT_FRAME, ...o });

const run = (
  state: ReturnType<typeof createVehicleSimState>,
  input: Partial<InputFrame>,
  ticks: number,
  environment = DRY,
  spec = model,
) => {
  let current = state;
  let telemetry = stepVehicle(current, frame(input), spec, environment, DT).telemetry;
  for (let i = 0; i < ticks; i++) {
    const result = stepVehicle(current, frame(input), spec, environment, DT);
    current = result.state;
    telemetry = result.telemetry;
  }
  return { state: current, telemetry };
};

// ---------------------------------------------------------------------------

describe('coasting to a stop', () => {
  /**
   * The lightest, stiffest car the catalogue can build.
   *
   * Built rather than hand-written because the bug this guards only appeared on a
   * heavily modified car: light wheels and a race clutch shrink the wheel-side inertia
   * until the wheel-speed step is the marginal one, and a stock car sails through the
   * same code. A fixture that pinned particular numbers would stop tracking the
   * catalogue the moment somebody made a wheel lighter.
   */
  const loaded = (): typeof model => {
    let fitted = model.stockParts;
    for (const part of PART_CATALOGUE) {
      if (part.category === 'cosmetic' || part.tier <= 1) continue;
      try {
        fitted = fitPart(fitted, part);
      } catch {
        /* not fittable on this car */
      }
    }
    return resolveVehicleBuild(model, fitted).model;
  };

  for (const [name, spec] of [
    ['stock', model],
    ['fully built', loaded()],
  ] as const) {
    it(`${name}: comes to rest in neutral and stays there`, () => {
      /*
       * Reported from play: a car with a lot of performance parts fitted would not stop
       * in neutral. It crept forward in small lurches, indefinitely.
       *
       * Two faults, both only reachable at very low speed. Slip is measured against a
       * floored reference speed, so a nearly-stopped car is *always* past peak slip —
       * and past the peak the tyre model used to switch its stabilising damping off
       * entirely. With a light enough wheel the step then went unstable, swinging
       * between +56 and −23 rad/s with the clutch out and nothing touched, which shoved
       * the car along. Second, nothing could ever bring a free wheel to rest: the only
       * torque on it is the tyre, so it settled at a low non-zero speed whose contact
       * patch kept nudging the stationary car out of the body rest snap.
       *
       * Asserted as a behaviour rather than a tolerance: the car stops, and the wheel
       * stops with it. A creep of a hundredth of a metre per second is still a car that
       * never stops.
       */
      let state = createVehicleSimState(spec, {
        gear: 0,
        clutchEngagement: 0,
        velocityMs: 10,
        wheelAngularVelocity: 10 / spec.tyres.radiusM,
      });
      for (let i = 0; i < 60 * 180; i++) {
        state = stepVehicle(state, NEUTRAL_INPUT_FRAME, spec, DRY, DT).state;
      }
      expect(state.velocityMs, `${name} velocity`).toBe(0);
      expect(state.wheelAngularVelocity, `${name} wheel`).toBe(0);
    });
  }

  for (const [name, spec] of [
    ['stock', model],
    ['fully built', loaded()],
  ] as const) {
    it(`${name}: braking to a stop in gear does not stutter`, () => {
      /*
       * Reported from play: braking hard to a stop *in gear*, clutch untouched, made a
       * heavily built car lurch forward in little jerks instead of settling — a
       * different route to the same symptom as the neutral-coasting bug above, and this
       * one was not fixed by anything already in this file.
       *
       * The wheel here is *driven* (clutch engaged), so `settleFreeWheel` never touches
       * it. Instead `resolveWheelSpeed`'s own brake guard forces it to exactly zero the
       * instant the coupled system would flip its sign under braking, then the still-
       * clutched (if now stalled) engine pulls it away from zero again the very next
       * tick. Each swing fed the chassis one tick of full, unrelaxed slip force — a
       * period-2 limit cycle on a light enough car, never decaying, the car forever
       * alternating between standing still and a small forward creep with the brake
       * held flat to the floor.
       */
      const totalRatio = resolveTotalRatio(spec.transmission, 1);
      const startSpeedMs = 12;
      let state = createVehicleSimState(spec, {
        gear: 1,
        clutchEngagement: 1,
        velocityMs: startSpeedMs,
        wheelAngularVelocity: startSpeedMs / spec.tyres.radiusM,
        engineRpm: Math.max(
          spec.engine.idleRpm,
          engineRpmForWheelOmega(startSpeedMs / spec.tyres.radiusM, totalRatio),
        ),
      });
      for (let i = 0; i < 60 * 10; i++) {
        state = stepVehicle(state, frame({ brake: 1, clutch: 0, throttle: 0 }), spec, DRY, DT).state;
      }
      expect(state.velocityMs, `${name} velocity`).toBe(0);
      expect(state.wheelAngularVelocity, `${name} wheel`).toBe(0);
    });
  }
});

describe('energy', () => {
  it('burns less per unit of power at high load than at low', () => {
    // The whole reason the model interpolates: a flat efficiency would make gentle
    // driving worth exactly its power saving and nothing more.
    expect(efficiencyAtLoad(model.energy, 1)).toBeGreaterThan(efficiencyAtLoad(model.energy, 0.1));
    expect(efficiencyAtLoad(model.energy, 0)).toBeCloseTo(model.energy.lightLoadEfficiency, 6);
  });

  it('draws nothing at all with the engine stopped', () => {
    const terms = computeEnergyDraw(model.energy, {
      driveTorqueNm: 0,
      wideOpenTorqueNm: 250,
      engineRpm: 0,
      engineRunning: false,
      brakingPowerW: 0,
      extraDrawMjPerSecond: 0,
    });
    expect(terms.drawMjPerSecond).toBe(0);
  });

  it('cannot be driven below empty or filled past the tank', () => {
    expect(integrateEnergy(0.5, model.energy, 100, 1)).toBe(0);
    expect(integrateEnergy(model.energy.capacityMj, model.energy, -100, 1)).toBe(
      model.energy.capacityMj,
    );
  });

  it('holds full power to the limp threshold and then pulls it hard', () => {
    const { capacityMj, limpFraction, limpPowerFraction } = model.energy;
    expect(energyPowerScale(capacityMj * (limpFraction + 0.02), model.energy)).toBe(1);
    expect(energyPowerScale(capacityMj * (limpFraction - 0.001), model.energy)).toBe(limpPowerFraction);
    expect(energyPowerScale(0, model.energy)).toBe(0);
  });

  it('stops the engine when the tank runs out, through the stall path', () => {
    /*
     * Routed through `engineRunning` rather than through an engine mode of its own, so
     * `resolveMotionState`, the audio layer and the HUD all agree about what happened
     * without any of them needing to know it was fuel.
     */
    const dry = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 20,
      // The wheels have to be turning with the car. A state factory starts them stopped,
      // and a locked driveline at 20 m/s with stationary wheels stalls the engine on the
      // first tick for a reason that has nothing to do with fuel.
      wheelAngularVelocity: 20 / model.tyres.radiusM,
      energyMj: 0.0001,
    });
    const { state, telemetry } = run(dry, { throttle: 1 }, 4);
    expect(state.engineRunning).toBe(false);
    expect(telemetry.stalled || !state.engineRunning).toBe(true);
    expect(state.energyMj).toBe(0);
  });

  it('will not restart on an empty tank', () => {
    const dry = createVehicleSimState(model, { engineRunning: false, engineRpm: 0, energyMj: 0 });
    const { state } = run(dry, { startEngine: true, clutch: 1 }, 10);
    expect(state.engineRunning).toBe(false);
  });

  it('drinks measurably more at full throttle than at idle', () => {
    const idling = run(createVehicleSimState(model), {}, 60);
    const revving = run(createVehicleSimState(model), { throttle: 1 }, 60);
    expect(revving.state.energyMj).toBeLessThan(idling.state.energyMj);
  });
});

// ---------------------------------------------------------------------------

describe('heat', () => {
  it('keeps the thermostat shut on a cold engine and open on a hot one', () => {
    expect(thermostatOpening(20, model.thermal.engineOperatingC)).toBe(0);
    expect(thermostatOpening(model.thermal.engineOperatingC, model.thermal.engineOperatingC)).toBe(1);
  });

  it('never cools a subsystem past the air around it, however large the coefficient', () => {
    /*
     * The bound that stops the model oscillating. An unbounded Newtonian term with a big
     * coefficient overshoots ambient every tick at 60 Hz, exactly as an unbounded rolling
     * resistance shoves a parked car back and forth.
     */
    const settled = integrateTemperature(200, 0, 1e9, 20, 1000, DT);
    expect(settled).toBeCloseTo(20, 6);
    const warmed = integrateTemperature(-40, 0, 1e9, 20, 1000, DT);
    expect(warmed).toBeCloseTo(20, 6);
  });

  it('costs nothing until the derate threshold and then costs progressively', () => {
    const { engineDerateStartC, engineDerateFullC, engineMaxDerate } = model.thermal;
    expect(engineHeatDerate(engineDerateStartC - 1, model.thermal)).toBe(1);
    expect(engineHeatDerate(engineDerateFullC, model.thermal)).toBeCloseTo(1 - engineMaxDerate, 6);
    expect(engineHeatDerate(engineDerateFullC + 200, model.thermal)).toBeCloseTo(1 - engineMaxDerate, 6);
  });

  it('fades the brakes only once they are genuinely hot', () => {
    expect(brakeFade(20, model.thermal)).toBe(1);
    expect(brakeFade(model.thermal.brakeFadeStartC + 1, model.thermal)).toBeLessThan(1);
    expect(brakeFade(model.thermal.brakeFadeFullC, model.thermal)).toBeCloseTo(
      1 - model.thermal.brakeMaxFade,
      6,
    );
  });

  it('gives the most grip at the compound optimum and less either side of it', () => {
    const { tyreOptimalC, tyreWindowC } = model.thermal;
    expect(tyreTemperatureGrip(tyreOptimalC, model.thermal)).toBe(1);
    expect(tyreTemperatureGrip(tyreOptimalC - tyreWindowC, model.thermal)).toBeLessThan(1);
    expect(tyreTemperatureGrip(tyreOptimalC + tyreWindowC, model.thermal)).toBeLessThan(1);
    // A floor rather than a slide to zero: cold slicks must be alarming, not undriveable.
    expect(tyreTemperatureGrip(-200, model.thermal)).toBeGreaterThan(0.5);
  });

  it('warms the tyres up by driving them', () => {
    const cold = createVehicleSimState(model, {
      gear: 1,
      clutchEngagement: 1,
      velocityMs: 8,
      tyreTemperatureC: REFERENCE_AIR_TEMPERATURE_C,
    });
    const { state } = run(cold, { throttle: 1 }, 240);
    expect(state.tyreTemperatureC).toBeGreaterThan(REFERENCE_AIR_TEMPERATURE_C);
  });

  it('puts heat into the brakes when they are used and takes it out again when they are not', () => {
    const moving = createVehicleSimState(model, { velocityMs: 30, wheelAngularVelocity: 30 / model.tyres.radiusM, clutchEngagement: 0 });
    const braked = run(moving, { brake: 1, clutch: 1 }, 90);
    expect(braked.state.brakeTemperatureC).toBeGreaterThan(REFERENCE_AIR_TEMPERATURE_C);

    const cooling = run(braked.state, {}, 600);
    expect(cooling.state.brakeTemperatureC).toBeLessThan(braked.state.brakeTemperatureC);
  });

  it('makes less power on a hot day than a cold one', () => {
    // Air density, and the reason §10a exists: a cold morning is worth real horsepower.
    const cold = run(createVehicleSimState(model, { gear: 2, clutchEngagement: 1, velocityMs: 15 }), { throttle: 1 }, 120, { ...DRY, ambientTemperatureC: 2 });
    const hot = run(createVehicleSimState(model, { gear: 2, clutchEngagement: 1, velocityMs: 15 }), { throttle: 1 }, 120, { ...DRY, ambientTemperatureC: 40 });
    expect(cold.state.velocityMs).toBeGreaterThan(hot.state.velocityMs);
  });
});

// ---------------------------------------------------------------------------

describe('boost', () => {
  const turbo = {
    peakBoostBar: 1.2,
    spoolSeconds: 1,
    bleedSeconds: 0.3,
    spoolThresholdRpm: 3000,
    peakTorqueScale: 1.8,
    peakHeatKw: 40,
    blowOff: true,
    aspiration: 'turbocharger',
  } satisfies InductionSpec;

  it('makes nothing below the compressor threshold', () => {
    expect(targetBoostBar(turbo, 1500, 1)).toBe(0);
    expect(targetBoostBar(turbo, 3000, 1)).toBe(0);
  });

  it('comes in over a band rather than at a single rpm', () => {
    const low = targetBoostBar(turbo, 3600, 1);
    const high = targetBoostBar(turbo, 4400, 1);
    expect(low).toBeGreaterThan(0);
    expect(high).toBeGreaterThan(low);
  });

  it('takes the part’s own time to spool and less to bleed away', () => {
    let rising = 0;
    for (let i = 0; i < 60; i++) rising = advanceBoost(rising, turbo.peakBoostBar, turbo, DT);
    expect(rising).toBeCloseTo(turbo.peakBoostBar, 6);

    let falling = turbo.peakBoostBar;
    for (let i = 0; i < 18; i++) falling = advanceBoost(falling, 0, turbo, DT);
    expect(falling).toBeCloseTo(0, 6);
  });

  it('is a multiply by one on a naturally aspirated engine', () => {
    expect(boostTorqueScale(model.induction, 0)).toBe(1);
    expect(targetBoostBar(model.induction, 6000, 1)).toBe(0);
  });

  it('fires the wastegate only on a throttle that has just shut with boost behind it', () => {
    expect(shouldBlowOff(turbo, 1, 0.05, 0.9)).toBe(true);
    expect(shouldBlowOff(turbo, 1, 0.9, 0.9)).toBe(false);
    expect(shouldBlowOff(turbo, 0.05, 0.05, 0.9)).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('nitrous', () => {
  const bottle = { durationSeconds: 6, torqueGainNm: 90, heatKw: 22, minRpm: 2800, extraDrawMjPerSecond: 0.09 };

  it('does nothing at all when no bottle is fitted', () => {
    const terms = stepNitrous(null, { requested: true, charge: 1, engineRpm: 5000, engineRunning: true }, false, DT);
    expect(terms.active).toBe(false);
    expect(terms.torqueNm).toBe(0);
  });

  it('refuses below the arming speed, and empties over its own duration', () => {
    expect(stepNitrous(bottle, { requested: true, charge: 1, engineRpm: 2000, engineRunning: true }, false, DT).active).toBe(false);

    let charge = 1;
    for (let i = 0; i < bottle.durationSeconds * 60; i++) {
      charge = stepNitrous(bottle, { requested: true, charge, engineRpm: 5000, engineRunning: true }, true, DT).charge;
    }
    expect(charge).toBeCloseTo(0, 6);
  });

  it('reports the moment delivery starts, once', () => {
    const first = stepNitrous(bottle, { requested: true, charge: 1, engineRpm: 5000, engineRunning: true }, false, DT);
    const second = stepNitrous(bottle, { requested: true, charge: 1, engineRpm: 5000, engineRunning: true }, true, DT);
    expect(first.triggered).toBe(true);
    expect(second.triggered).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('damage', () => {
  const wrecked = {
    cosmetic: 0.8,
    engine: 0.6,
    transmission: 0.5,
    brakes: 0.5,
    suspension: 0.4,
    tyres: 0.4,
    brokenLights: [] as readonly string[],
  };

  it('hands back the same object when nothing is wrong', () => {
    // Identity, not a copy: a pristine car is the common case and every parked vehicle in
    // the area would otherwise allocate a whole model on every rebuild.
    const clean = { cosmetic: 0, engine: 0, transmission: 0, brakes: 0, suspension: 0, tyres: 0, brokenLights: [] };
    expect(applyDamage(model, clean)).toBe(model);
  });

  it('makes a broken car slower, weaker and thirstier all at once', () => {
    const derated = applyDamage(model, wrecked);
    const peak = (spec: typeof model): number => Math.max(...spec.engine.torqueCurve.map((p) => p.torqueNm));
    expect(peak(derated)).toBeLessThan(peak(model));
    expect(derated.chassis.maxBrakeTorqueNm).toBeLessThan(model.chassis.maxBrakeTorqueNm);
    expect(derated.transmission.clutchTorqueCapacityNm).toBeLessThan(model.transmission.clutchTorqueCapacityNm);
    expect(derated.tyres.peakFrictionCoefficient).toBeLessThan(model.tyres.peakFrictionCoefficient);
    expect(derated.energy.peakEfficiency).toBeLessThan(model.energy.peakEfficiency);
    expect(derated.chassis.dragAreaM2).toBeGreaterThan(model.chassis.dragAreaM2);
    const wingedDamaged = applyDamage(
      { ...model, chassis: { ...model.chassis, liftCoefficient: 1.0 } },
      wrecked,
    );
    expect(wingedDamaged.chassis.liftCoefficient).toBeLessThan(1.0);
  });

  it('actually drives worse, not just reads worse', () => {
    /*
     * A roll-on in a tall gear rather than a standing start, deliberately. Off the line the
     * healthy car is traction-limited and the broken one is not — less torque means less
     * wheelspin — so the *damaged* car can genuinely get away better, which is real and
     * makes a launch a terrible measure of whether damage works. In fourth from 25 m/s
     * both cars are power-limited, and the comparison means what it looks like it means.
     */
    const rollOn = (spec: typeof model) =>
      run(
        createVehicleSimState(spec, {
          gear: 4,
          clutchEngagement: 1,
          velocityMs: 25,
          wheelAngularVelocity: 25 / spec.tyres.radiusM,
        }),
        { throttle: 1 },
        300,
        DRY,
        spec,
      );

    const healthy = rollOn(model);
    const broken = rollOn(applyDamage(model, wrecked));
    expect(broken.state.velocityMs).toBeLessThan(healthy.state.velocityMs);
  });

  it('wears a tough car more slowly than a fragile one', () => {
    const stress = { engineHeatStress: 1, brakeHeatStress: 1, clutchSlipEnergyJ: 1e5, tyreScrubM: 10, overRevRpm: 200 };
    const clean = { cosmetic: 0, engine: 0, transmission: 0, brakes: 0, suspension: 0, tyres: 0, brokenLights: [] };
    const tough = accumulateWear(clean, stress, 1.5, 1);
    const fragile = accumulateWear(clean, stress, 0.6, 1);
    expect(fragile.engine).toBeGreaterThan(tough.engine);
  });

  it('repairs what a kit can and leaves the paint to a garage', () => {
    const partial = repairDamage(wrecked, 0.3);
    expect(partial.engine).toBeCloseTo(0.3, 6);
    expect(partial.cosmetic).toBe(wrecked.cosmetic);

    const full = repairDamage(wrecked, 1);
    expect(full.engine).toBe(0);
    expect(full.cosmetic).toBe(0);
  });

  it('prevents a completely malfunctioned (100% damaged) engine from catching on the starter', () => {
    const deadDamage = { ...wrecked, engine: 1 };
    const deadModel = applyDamage(model, deadDamage);
    expect(isEngineMalfunctioned(deadModel.engine)).toBe(true);

    let state = createVehicleSimState(deadModel, { engineRunning: false, engineRpm: 0 });
    for (let i = 0; i < 240; i++) {
      const res = stepVehicle(state, frame({ startEngine: true }), deadModel, DRY);
      state = res.state;
      expect(res.telemetry.started).toBe(false);
      // Fires crankAttempted on the key-turn edge so key-on + starter SFX play without catching.
      expect(res.telemetry.crankAttempted).toBe(i === 0);
    }
    expect(state.engineRunning).toBe(false);
    expect(state.engineRpm).toBeGreaterThan(0); // starter motor turns the crank without catching
  });

  it('requires sustained cranking to start a worn engine', () => {
    const wornModel = applyDamage(model, { ...wrecked, engine: 0.65 });
    let state = createVehicleSimState(wornModel, { engineRunning: false, engineRpm: 0 });

    const first = stepVehicle(state, frame({ startEngine: true }), wornModel, DRY);
    expect(first.state.engineRunning).toBe(false);
    expect(first.state.ignitionCrankSeconds).toBeGreaterThan(0);

    state = first.state;
    let started = false;
    for (let i = 0; i < 360; i++) {
      const res = stepVehicle(state, frame({ startEngine: true }), wornModel, DRY);
      state = res.state;
      if (res.telemetry.started) {
        started = true;
        break;
      }
    }
    expect(started).toBe(true);
    expect(state.engineRunning).toBe(true);
  });

  it('deterministically stalls a severely damaged running engine without triggering key-off', () => {
    const dyingModel = applyDamage(model, { ...wrecked, engine: 0.92 });
    const runUntilDeath = () => {
      let state = createVehicleSimState(dyingModel, { engineRunning: true });
      let sawStall = false;
      let sawStop = false;
      for (let i = 0; i < 600; i++) {
        const res = stepVehicle(state, frame(), dyingModel, DRY);
        state = res.state;
        if (res.telemetry.stopped) sawStop = true;
        if (res.telemetry.stalled) {
          sawStall = true;
          break;
        }
      }
      return { state, sawStall, sawStop };
    };

    const a = runUntilDeath();
    const b = runUntilDeath();
    expect(a.sawStall).toBe(true);
    expect(a.sawStop).toBe(false);
    expect(a.state.engineRunning).toBe(false);
    expect(a.state.electricalOn).toBe(true);
    expect(hashVehicleSimState(a.state)).toBe(hashVehicleSimState(b.state));
  });

  it('stalls the engine on severe or fatal impacts, but not on gentle healthy nudges', () => {
    const gentle = { closingSpeedMs: 1.5, severity: 0.04, side: ImpactSide.Rear, spinTurns: 0 };
    expect(shouldImpactStallEngine(gentle, 0, true, 120)).toBe(false);

    const heavyFront = { closingSpeedMs: 25, severity: 0.7, side: ImpactSide.Front, spinTurns: 0 };
    expect(shouldImpactStallEngine(heavyFront, 0, true, 120)).toBe(true);

    const fatalDamage = { closingSpeedMs: 5, severity: 0.08, side: ImpactSide.Front, spinTurns: 0 };
    expect(shouldImpactStallEngine(fatalDamage, 1, true, 120)).toBe(true);
    expect(shouldImpactStallEngine(fatalDamage, 1, false, 120)).toBe(false);
  });

  it('computes overall vehicle health across all subsystems', () => {
    const clean = { cosmetic: 0, engine: 0, transmission: 0, brakes: 0, suspension: 0, tyres: 0, brokenLights: [] };
    const totalled = { cosmetic: 1, engine: 1, transmission: 1, brakes: 1, suspension: 1, tyres: 1, brokenLights: ['headlight'] };
    expect(overallVehicleHealth(clean)).toBe(1);
    expect(overallVehicleHealth(totalled)).toBe(0);
    expect(overallVehicleHealth(wrecked)).toBeGreaterThan(0);
    expect(overallVehicleHealth(wrecked)).toBeLessThan(1);
  });

  it('localises collision damage to the struck end and respects engine placement', () => {
    const fitted = model.stockParts;
    const fresh = createInitialPartStates(fitted);
    const frontHit = { closingSpeedMs: 18, severity: 0.6, side: ImpactSide.Front, spinTurns: 0 };
    const rearHit = { closingSpeedMs: 18, severity: 0.6, side: ImpactSide.Rear, spinTurns: 0 };

    // Front-engine car hit in the front: front panels, headlight, and engine take damage; rear is untouched.
    const afterFront = accumulatePartImpactDamage(fitted, fresh, frontHit, 1, 'front');
    expect(afterFront.front_bumper?.damage ?? 0).toBeGreaterThan(0.3);
    expect(afterFront.hood?.damage ?? 0).toBeGreaterThan(0.3);
    expect(afterFront.headlight?.damage ?? 0).toBeGreaterThan(0.3);
    expect(afterFront.engine?.damage ?? 0).toBeGreaterThan(0.15);
    expect(afterFront.rear_bumper?.damage ?? 0).toBe(0);
    expect(afterFront.taillight?.damage ?? 0).toBe(0);

    // Front-engine car hit in the rear: rear panels & taillight take damage; front & engine are untouched.
    const afterRearFrontEng = accumulatePartImpactDamage(fitted, fresh, rearHit, 1, 'front');
    expect(afterRearFrontEng.rear_bumper?.damage ?? 0).toBeGreaterThan(0.3);
    expect(afterRearFrontEng.taillight?.damage ?? 0).toBeGreaterThan(0.3);
    expect(afterRearFrontEng.front_bumper?.damage ?? 0).toBe(0);
    expect(afterRearFrontEng.headlight?.damage ?? 0).toBe(0);
    expect(afterRearFrontEng.engine?.damage ?? 0).toBe(0);

    // Rear-engine car hit in the rear: rear panels, taillight, AND engine take damage; front is untouched.
    const afterRearRearEng = accumulatePartImpactDamage(fitted, fresh, rearHit, 1, 'rear');
    expect(afterRearRearEng.engine?.damage ?? 0).toBeGreaterThan(0.15);
    expect(afterRearRearEng.front_bumper?.damage ?? 0).toBe(0);

    // Mid-engine car: spared on light nose tap, takes reduced ripple on heavy impact.
    const lightFront = { closingSpeedMs: 7, severity: 0.2, side: ImpactSide.Front, spinTurns: 0 };
    const afterLightMid = accumulatePartImpactDamage(fitted, fresh, lightFront, 1, 'mid');
    expect(afterLightMid.engine?.damage ?? 0).toBe(0);
    expect(afterLightMid.door?.damage ?? 0).toBe(0);
    const afterHeavyMid = accumulatePartImpactDamage(fitted, fresh, frontHit, 1, 'mid');
    expect(afterHeavyMid.engine?.damage ?? 0).toBeGreaterThan(0);
    expect(afterHeavyMid.engine?.damage ?? 0).toBeLessThan(afterFront.engine?.damage ?? 0);
  });

  it('degrades handling and introduces deterministic steering pull/wander when suspension or tyres are badly damaged', () => {
    const collapsed = applyDamage(model, { ...wrecked, suspension: 0.9, tyres: 0.85 });
    expect(collapsed.ratings.handling).toBeLessThan(model.ratings.handling);
    expect(collapsed.chassis.handlingInstability ?? 0).toBeGreaterThan(0.5);

    const wideRoad = {
      ...DRY,
      lane: { currentLaneY: 0, lateralMinY: -5, lateralMaxY: 5 },
    };
    const healthyRun = run(
      createVehicleSimState(model, { gear: 3, clutchEngagement: 1, velocityMs: 20 }),
      { throttle: 0.2, steer: 0 },
      120,
      wideRoad,
      model,
    );
    const damagedRunA = run(
      createVehicleSimState(collapsed, { gear: 3, clutchEngagement: 1, velocityMs: 20 }),
      { throttle: 0.2, steer: 0 },
      120,
      wideRoad,
      collapsed,
    );
    const damagedRunB = run(
      createVehicleSimState(collapsed, { gear: 3, clutchEngagement: 1, velocityMs: 20 }),
      { throttle: 0.2, steer: 0 },
      120,
      wideRoad,
      collapsed,
    );

    expect(healthyRun.state.lateralM).toBe(0);
    expect(Math.abs(damagedRunA.state.lateralM)).toBeGreaterThan(0.15);
    expect(hashVehicleSimState(damagedRunA.state)).toBe(hashVehicleSimState(damagedRunB.state));
  });

  it('drops blown-tyre grip severely and hydroplanes even worse on wet surfaces', () => {
    const blown = applyDamage(model, { ...wrecked, suspension: 0, tyres: 1 });
    expect(blown.tyres.peakFrictionCoefficient).toBeCloseTo(
      model.tyres.peakFrictionCoefficient * 0.32,
      4,
    );
    expect(blown.tyres.peakSlipRatio).toBeLessThan(model.tyres.peakSlipRatio);

    const wetEnv = { ...DRY, surface: SurfaceType.WetAsphalt };
    const freshWet = resolveGrip(model.tyres, wetEnv).peakFrictionCoefficient;
    const blownDry = resolveGrip(blown.tyres, DRY).peakFrictionCoefficient;
    const blownWet = resolveGrip(blown.tyres, wetEnv).peakFrictionCoefficient;

    // Bald/blown tread loses disproportionately more grip on wet asphalt (hydroplaning).
    expect(blownWet / blownDry).toBeLessThan(freshWet / model.tyres.peakFrictionCoefficient);
  });

  it('spins out on a high-speed U-turn when suspension and tyres are badly damaged', () => {
    const collapsed = applyDamage(model, { ...wrecked, suspension: 0.9, tyres: 0.9 });
    const wideRoad = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -6, lateralMaxY: 6 } };

    let state = createVehicleSimState(collapsed, { gear: 3, clutchEngagement: 1, velocityMs: 22 });
    let sawSpin = false;
    for (let i = 0; i < 180; i++) {
      state = stepVehicle(
        state,
        frame({ steer: -1, turnaroundModifier: true }),
        collapsed,
        wideRoad,
        DT,
      ).state;
      if (state.motionState === VehicleMotionState.Spin || state.direction.spinTurns !== 0) {
        sawSpin = true;
        break;
      }
    }
    expect(sawSpin).toBe(true);
  });

  it('severely weakens stopping power and lowers fade thresholds when brakes fail', () => {
    const failedBrakes = applyDamage(model, { ...wrecked, engine: 0, tyres: 0, suspension: 0, brakes: 1 });
    expect(failedBrakes.chassis.maxBrakeTorqueNm).toBeCloseTo(model.chassis.maxBrakeTorqueNm * 0.12, 2);
    expect(failedBrakes.chassis.handbrakeTorqueNm).toBeCloseTo(model.chassis.handbrakeTorqueNm * 0.2, 2);
    expect(failedBrakes.thermal.brakeFadeStartC).toBeLessThan(model.thermal.brakeFadeStartC * 0.7);

    const healthyStop = run(
      createVehicleSimState(model, { gear: 0, velocityMs: 25 }),
      { brake: 1 },
      90,
      DRY,
      model,
    );
    const failedStop = run(
      createVehicleSimState(failedBrakes, { gear: 0, velocityMs: 25 }),
      { brake: 1 },
      90,
      DRY,
      failedBrakes,
    );
    expect(failedStop.state.velocityMs).toBeGreaterThan(healthyStop.state.velocityMs + 8);
  });

  it('pops a ruined transmission out of gear under load and degrades boost on damaged turbos', () => {
    const ruinedTx = applyDamage(model, { ...wrecked, engine: 0, transmission: 0.98 });
    expect(ruinedTx.transmission.clutchTorqueCapacityNm).toBeLessThan(
      model.transmission.clutchTorqueCapacityNm * 0.2,
    );

    let state = createVehicleSimState(ruinedTx, { gear: 2, clutchEngagement: 1, velocityMs: 12 });
    let poppedToNeutral = false;
    for (let i = 0; i < 300; i++) {
      const res = stepVehicle(state, frame({ throttle: 0.9 }), ruinedTx, DRY, DT);
      state = res.state;
      if (state.gear === 0 && res.telemetry.gearChangeCrunched) {
        poppedToNeutral = true;
        break;
      }
    }
    expect(poppedToNeutral).toBe(true);

    const turboModel = {
      ...model,
      induction: {
        ...model.induction,
        peakBoostBar: 1.2,
        peakTorqueScale: 1.45,
        spoolSeconds: 0.8,
      },
    };
    const damagedTurbo = applyDamage(turboModel, { ...wrecked, engine: 0.8 });
    expect(damagedTurbo.induction.peakBoostBar).toBeLessThan(turboModel.induction.peakBoostBar);
    expect(damagedTurbo.induction.spoolSeconds).toBeGreaterThan(turboModel.induction.spoolSeconds);
  });

  it('stalls on severe coolant boil-over and adds cold high-rev wear stress', () => {
    // Boil-over past engineDerateFullC + 10C deterministically kills the engine.
    let hotState = createVehicleSimState(model, {
      engineRunning: true,
      engineTemperatureC: model.thermal.engineDerateFullC + 15,
    });
    let boiledStall = false;
    for (let i = 0; i < 300; i++) {
      const res = stepVehicle(hotState, frame(), model, DRY, DT);
      hotState = { ...res.state, engineTemperatureC: model.thermal.engineDerateFullC + 15 };
      if (res.telemetry.stalled) {
        boiledStall = true;
        expect(res.telemetry.stopped).toBe(false);
        break;
      }
    }
    expect(boiledStall).toBe(true);

    // Cold high-RPM revving produces wear stress, while warm high-RPM below overheat does not.
    const coldRev = stepVehicle(
      createVehicleSimState(model, { engineTemperatureC: 20, engineRpm: model.engine.redlineRpm * 0.92 }),
      frame({ throttle: 0.8 }),
      model,
      DRY,
      DT,
    );
    const warmRev = stepVehicle(
      createVehicleSimState(model, {
        engineTemperatureC: model.thermal.engineOperatingC,
        engineRpm: model.engine.redlineRpm * 0.92,
      }),
      frame({ throttle: 0.8 }),
      model,
      DRY,
      DT,
    );
    expect(coldRev.telemetry.wear.engineHeatStress).toBeGreaterThan(0);
    expect(warmRev.telemetry.wear.engineHeatStress).toBe(0);
  });

  it('inflicts heavy engine/internals damage on mechanical money-shifts and disables ABS/TCS when critically damaged', () => {
    const fresh = createInitialPartStates(model.stockParts);
    const afterMoneyShift = accumulatePartWear(
      model.stockParts,
      fresh,
      {
        engineHeatStress: 0,
        brakeHeatStress: 0,
        clutchSlipEnergyJ: 0,
        tyreScrubM: 0,
        overRevRpm: 1600,
        severeOverRevRpm: 1000,
      },
      1,
      0.5,
    );
    expect(afterMoneyShift.engine?.damage ?? 0).toBeGreaterThan(0.2);
    expect(afterMoneyShift.engine_internals?.damage ?? 0).toBeGreaterThan(0.25);

    const brokenBrakes = applyDamage(model, { ...wrecked, engine: 0, tyres: 0, suspension: 0, brakes: 0.75 });
    expect(brokenBrakes.electronics?.abs).toBe(false);
    expect(brokenBrakes.electronics?.tractionControl).toBe(true);

    const blownTyres = applyDamage(model, { ...wrecked, engine: 0, brakes: 0, suspension: 0, tyres: 0.85 });
    expect(blownTyres.electronics?.tractionControl).toBe(false);
  });

  it('refuses suicidal high-speed downshifts on automatic/DCT gearboxes (TCU over-rev protection)', () => {
    // Stock Seiran has an 8-speed automatic: downshifting into 1st at 45 m/s (~162 km/h)
    // would exceed redline, so the TCU refuses the shift cleanly.
    const fast = createVehicleSimState(model, {
      gear: 2,
      clutchEngagement: 1,
      velocityMs: 45,
      wheelAngularVelocity: 45 / model.tyres.radiusM,
    });
    const res = stepVehicle(fast, frame({ shiftDown: true }), model, DRY, DT);
    expect(res.state.gear).toBe(2);
    expect(res.telemetry.gearChangeRefused).toBe(true);
    expect(res.telemetry.gearChanged).toBe(false);
  });
});

// ---------------------------------------------------------------------------

describe('slipstream', () => {
  const follower = { positionM: 0, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 };

  it('shelters a car tucked in directly behind another, reaching max drag cut bumper-to-bumper', () => {
    const close = computeSlipstreamFraction(follower, {
      positionM: 4.88,
      lateralM: 0,
      velocityMs: 40,
      bodyLengthM: 4.88,
    });
    expect(close).toBeCloseTo(SLIPSTREAM_MAX_DRAG_REDUCTION, 6);

    const mid = computeSlipstreamFraction(follower, {
      positionM: 12,
      lateralM: 0,
      velocityMs: 40,
      bodyLengthM: 4.88,
    });
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(close);
  });

  it('gives nothing when side-by-side, outside lateral tolerance, too far back, or too slow', () => {
    // Side-by-side (centre slightly ahead, but bumpers overlap laterally/longitudinally)
    expect(
      computeSlipstreamFraction(follower, { positionM: 2, lateralM: 0.4, velocityMs: 40, bodyLengthM: 4.88 }),
    ).toBe(0);
    // Just outside tight lateral tolerance (pulling out to pass drops into clean air)
    expect(
      computeSlipstreamFraction(follower, {
        positionM: 8,
        lateralM: SLIPSTREAM_LATERAL_TOLERANCE_M + 0.05,
        velocityMs: 40,
        bodyLengthM: 4.88,
      }),
    ).toBe(0);
    // Too far back
    expect(
      computeSlipstreamFraction(follower, { positionM: 200, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 }),
    ).toBe(0);
    // Follower too slow
    expect(
      computeSlipstreamFraction(
        { ...follower, velocityMs: 5 },
        { positionM: 8, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 },
      ),
    ).toBe(0);
    // Leader crawling — cannot project a highway-speed wake
    expect(
      computeSlipstreamFraction(follower, { positionM: 8, lateralM: 0, velocityMs: 2, bodyLengthM: 4.88 }),
    ).toBe(0);
  });

  it('gives nothing behind a car coming the other way', () => {
    expect(
      computeSlipstreamFraction(follower, { positionM: 8, lateralM: 0, velocityMs: -40, bodyLengthM: 4.88 }),
    ).toBe(0);
  });

  it('scales wake strength by leader vs follower dragAreaM2 when provided', () => {
    const behindSedan = computeSlipstreamFraction(
      { ...follower, dragAreaM2: 0.65 },
      { positionM: 10, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88, dragAreaM2: 0.65 },
    );
    const behindTruck = computeSlipstreamFraction(
      { ...follower, dragAreaM2: 0.65 },
      { positionM: 10, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88, dragAreaM2: 1.5 },
    );
    const truckBehindCompact = computeSlipstreamFraction(
      { ...follower, dragAreaM2: 1.5 },
      { positionM: 10, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88, dragAreaM2: 0.55 },
    );
    expect(behindTruck).toBeGreaterThan(behindSedan);
    expect(truckBehindCompact).toBeLessThan(behindSedan);
  });

  it('chains wakes with diminishing returns in a multi-car train, strictly below linear sum and capped', () => {
    const car2 = { positionM: 8, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 };
    const car1 = { positionM: 15, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 };
    const w2 = computeSlipstreamFraction(follower, car2);
    const w1 = computeSlipstreamFraction(follower, car1);
    const chained = bestSlipstreamFraction(follower, [car2, car1]);

    expect(chained).toBeGreaterThan(Math.max(w1, w2));
    expect(chained).toBeLessThan(w1 + w2);
    expect(chained).toBeLessThanOrEqual(SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION);
  });

  it('gives a leading car modest rear wake-fill when a follower tucks in closely behind', () => {
    const leader = { positionM: 10, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 };
    const closeTail = { positionM: 3, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 };
    const farTail = { positionM: -20, lateralM: 0, velocityMs: 40, bodyLengthM: 4.88 };

    const fill = computeWakeFillFraction(leader, closeTail);
    expect(fill).toBeGreaterThan(0);
    expect(fill).toBeLessThan(0.15);
    expect(computeWakeFillFraction(leader, farTail)).toBe(0);
    expect(bestSlipstreamFraction(leader, [closeTail])).toBeCloseTo(fill, 6);
  });

  it('actually makes the sheltered car quicker and warms the engine slightly faster in dirty air', () => {
    const start = createVehicleSimState(model, {
      gear: 6,
      clutchEngagement: 1,
      velocityMs: 45,
      engineTemperatureC: model.thermal.engineOperatingC,
    });
    const alone = run(start, { throttle: 1 }, 300);
    const drafting = run(start, { throttle: 1 }, 300, {
      ...DRY,
      slipstreamFraction: 0.4,
    });
    expect(drafting.state.velocityMs).toBeGreaterThan(alone.state.velocityMs);
    expect(drafting.state.engineTemperatureC).toBeGreaterThan(alone.state.engineTemperatureC);
  });
});

// ---------------------------------------------------------------------------

describe('determinism of the new state', () => {
  it('hashes every new field, so a drift in any of them fails the gate', () => {
    const base = createVehicleSimState(model);
    for (const field of [
      'energyMj',
      'boostBar',
      'engineTemperatureC',
      'brakeTemperatureC',
      'tyreTemperatureC',
      'nitrousCharge',
      'ignitionCrankSeconds',
      'engineMisfireRemainingSeconds',
    ] as const) {
      const moved = { ...base, [field]: (base[field] as number) + 1 };
      expect(hashVehicleSimState(moved), field).not.toBe(hashVehicleSimState(base));
    }
    expect(hashVehicleSimState({ ...base, nitrousActive: !base.nitrousActive })).not.toBe(
      hashVehicleSimState(base),
    );
  });

  it('replays a run over the new systems identically', () => {
    const inputs = Array.from({ length: 400 }, (_, i) =>
      frame({ throttle: i % 90 < 60 ? 1 : 0, brake: i % 90 < 60 ? 0 : 1, clutch: 0, nitrous: i > 200 }),
    );
    const play = (): string => {
      let state = createVehicleSimState(model, { gear: 2, clutchEngagement: 1, velocityMs: 12 });
      for (const input of inputs) state = stepVehicle(state, input, model, DRY, DT).state;
      return hashVehicleSimState(state);
    };
    expect(play()).toBe(play());
  });
});

describe('realism regressions', () => {
  it('makes wet tyres beat slicks in rain, off-road tyres beat slicks on dirt/mud, and cold slicks worse than street', () => {
    const withTyre = (id: string) =>
      resolveVehicleBuild(model, fitPart(model.stockParts, getPart(id))).model;
    const slick = withTyre('part_tyre_racing_slick');
    const wet = withTyre('part_tyre_wet');
    const offRoad = withTyre('part_tyre_off_road');
    const street = withTyre('part_tyre_street');

    const effectiveGrip = (spec: typeof model, surface: SurfaceType, tempC: number) => {
      const thermalScale = tyreTemperatureGrip(tempC, spec.thermal);
      return resolveGrip(spec.tyres, { surface, gripMultiplier: 1, slopeRatio: 0 }, { gripScale: thermalScale })
        .peakFrictionCoefficient;
    };

    // Rain: wet tyres easily beat racing slicks (both cold and warm).
    expect(effectiveGrip(wet, SurfaceType.WetAsphalt, 20)).toBeGreaterThan(
      effectiveGrip(slick, SurfaceType.WetAsphalt, 20),
    );
    expect(effectiveGrip(wet, SurfaceType.WetAsphalt, 45)).toBeGreaterThan(
      effectiveGrip(slick, SurfaceType.WetAsphalt, 90),
    );

    // Loose surfaces: off-road tyres beat racing slicks on dirt and mud.
    expect(effectiveGrip(offRoad, SurfaceType.Dirt, 45)).toBeGreaterThan(
      effectiveGrip(slick, SurfaceType.Dirt, 90),
    );
    expect(effectiveGrip(offRoad, SurfaceType.Mud, 45)).toBeGreaterThan(
      effectiveGrip(slick, SurfaceType.Mud, 90),
    );

    // Cold slicks (20 C) are genuinely sketchy — worse than street rubber until warmed.
    expect(effectiveGrip(slick, SurfaceType.Asphalt, 20)).toBeLessThan(
      effectiveGrip(street, SurfaceType.Asphalt, 20),
    );
    expect(effectiveGrip(slick, SurfaceType.Asphalt, 90)).toBeGreaterThan(
      effectiveGrip(street, SurfaceType.Asphalt, 75),
    );
  });

  it('fires the blow-off valve on a real multi-tick throttle lift from WOT', () => {
    const turboModel = resolveVehicleBuild(
      model,
      fitPart(
        fitPart(model.stockParts, getPart('part_fuel_system_uprated_pump')),
        getPart('part_forced_induction_turbo_small'),
      ),
    ).model;
    let state = createVehicleSimState(turboModel, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 28,
      wheelAngularVelocity: 28 / turboModel.tyres.radiusM,
      engineRpm: 5000,
      effectiveThrottle: 1,
      boostBar: turboModel.induction.peakBoostBar,
    });
    let blewOff = false;
    for (let i = 0; i < 15; i++) {
      const res = stepVehicle(state, frame({ throttle: 0 }), turboModel, DRY, DT);
      if (res.telemetry.blowOff) blewOff = true;
      state = res.state;
    }
    expect(blewOff).toBe(true);
  });

  it('refuses to spool boost with the engine off and refuses nitrous at zero throttle', () => {
    const turboModel = resolveVehicleBuild(
      model,
      fitPart(
        fitPart(model.stockParts, getPart('part_fuel_system_uprated_pump')),
        getPart('part_forced_induction_turbo_small'),
      ),
    ).model;
    const dead = createVehicleSimState(turboModel, {
      engineRunning: false,
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 30,
      wheelAngularVelocity: 30 / turboModel.tyres.radiusM,
      engineRpm: 5000,
      boostBar: 0,
    });
    const deadRun = run(dead, { throttle: 1 }, 30, DRY, turboModel);
    expect(deadRun.state.boostBar).toBe(0);

    const bottle = { durationSeconds: 6, torqueGainNm: 90, heatKw: 22, minRpm: 2800, extraDrawMjPerSecond: 0.09 };
    const closedThrottle = stepNitrous(
      bottle,
      { requested: true, charge: 1, engineRpm: 5000, engineRunning: true, throttle: 0 },
      false,
      DT,
    );
    expect(closedThrottle.active).toBe(false);
    expect(closedThrottle.torqueNm).toBe(0);
  });

  it('warms an idling engine and lets a switched-off engine cool below thermostat shutoff', () => {
    const idling = run(createVehicleSimState(model, { engineTemperatureC: 20 }), {}, 300);
    expect(idling.state.engineTemperatureC).toBeGreaterThan(20);

    const parkedOff = run(
      createVehicleSimState(model, { engineRunning: false, engineRpm: 0, engineTemperatureC: 75 }),
      {},
      600,
    );
    expect(parkedOff.state.engineTemperatureC).toBeLessThan(75);
  });

  it('accumulates clutch and tyre integral wear independent of tick size', () => {
    const clean = {
      cosmetic: 0,
      engine: 0,
      transmission: 0,
      brakes: 0,
      suspension: 0,
      tyres: 0,
      brokenLights: [] as readonly string[],
    };
    const oneStep = accumulateWear(
      clean,
      { engineHeatStress: 0, brakeHeatStress: 0, clutchSlipEnergyJ: 6000, tyreScrubM: 6, overRevRpm: 0 },
      1,
      1,
    );
    let sixtySteps = clean;
    for (let i = 0; i < 60; i++) {
      sixtySteps = accumulateWear(
        sixtySteps,
        { engineHeatStress: 0, brakeHeatStress: 0, clutchSlipEnergyJ: 100, tyreScrubM: 0.1, overRevRpm: 0 },
        1,
        1 / 60,
      );
    }
    expect(sixtySteps.transmission).toBeCloseTo(oneStep.transmission, 9);
    expect(sixtySteps.tyres).toBeCloseTo(oneStep.tyres, 9);
  });

  it('breaks rear traction into Drift when pulling the handbrake at speed on FWD', () => {
    const cruising = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 20,
      wheelAngularVelocity: 20 / model.tyres.radiusM,
      engineRpm: 3500,
    });
    const pulled = stepVehicle(cruising, frame({ handbrake: true }), model, DRY, DT);
    expect(pulled.state.motionState).toBe(VehicleMotionState.Drift);
  });

  it('routes wear onto individual physical parts (clutch slip vs gearbox crunch vs engine heat)', () => {
    const fitted = model.stockParts;
    const fresh = createInitialPartStates(fitted);

    // Slipping the clutch wears `clutch` only, not `gearbox`.
    const slipped = accumulatePartWear(
      fitted,
      fresh,
      { engineHeatStress: 0, brakeHeatStress: 0, clutchSlipEnergyJ: 500_000, tyreScrubM: 0, overRevRpm: 0 },
      1,
      1,
    );
    expect(slipped.clutch?.damage ?? 0).toBeGreaterThan(0);
    expect(slipped.gearbox?.damage ?? 0).toBe(0);

    // Crunching a gear wears `gearbox` only, not `clutch`.
    const crunched = accumulatePartWear(
      fitted,
      fresh,
      {
        engineHeatStress: 0,
        brakeHeatStress: 0,
        clutchSlipEnergyJ: 0,
        tyreScrubM: 0,
        overRevRpm: 0,
        gearCrunched: true,
      },
      1,
      DT,
    );
    expect(crunched.gearbox?.damage ?? 0).toBeGreaterThan(0);
    expect(crunched.clutch?.damage ?? 0).toBe(0);

    // Collision damages engine, gearbox, panels, and shatters headlight on hard impact.
    const crashed = accumulatePartImpactDamage(
      fitted,
      fresh,
      { severity: 0.7, closingSpeedMs: 14, side: 'front', spinTurns: 0 },
      1,
    );
    const dmg = deriveVehicleDamageFromParts(fitted, crashed);
    expect(dmg.engine).toBeGreaterThan(0.2);
    expect(dmg.transmission).toBeGreaterThan(0.05);
    expect(crashed.front_bumper?.damage ?? 0).toBeGreaterThan(0.4);
    expect(crashed.rear_bumper?.damage ?? 0).toBe(0);
    expect(dmg.cosmetic).toBeGreaterThan(0.2);
    expect(dmg.brokenLights).toEqual(['headlight']);
  });

  it('routes side impacts onto the struck flank only for bilateral parts (doors, windows, mirrors, skirts)', () => {
    const fitted = model.stockParts;
    const fresh = createInitialPartStates(fitted);

    const hitLeft = accumulatePartImpactDamage(
      fitted,
      fresh,
      { severity: 0.6, closingSpeedMs: 4.5, side: 'left', spinTurns: 0 },
      1,
    );

    // Left flank took heavy damage; right flank is untouched.
    expect(hitLeft.door?.sideDamage?.left ?? 0).toBeGreaterThan(0.4);
    expect(hitLeft.door?.sideDamage?.right ?? 0).toBe(0);
    expect(hitLeft.window?.sideDamage?.left ?? 0).toBeGreaterThan(0.4);
    expect(hitLeft.window?.sideDamage?.right ?? 0).toBe(0);
    expect(hitLeft.mirror?.sideDamage?.left ?? 0).toBeGreaterThan(0.4);
    expect(hitLeft.mirror?.sideDamage?.right ?? 0).toBe(0);

    // Subsequent lighter hit on the right flank damages right independently without altering left.
    const leftDoorBefore = hitLeft.door!.sideDamage!.left;
    const hitRight = accumulatePartImpactDamage(
      fitted,
      hitLeft,
      { severity: 0.25, closingSpeedMs: 2.2, side: 'right', spinTurns: 0 },
      1,
    );
    expect(hitRight.door?.sideDamage?.left).toBeCloseTo(leftDoorBefore, 6);
    expect(hitRight.door?.sideDamage?.right ?? 0).toBeGreaterThan(0.15);
    expect(hitRight.door?.sideDamage?.right ?? 0).toBeLessThan(leftDoorBefore);

    // Full repair clears bilateral sideDamage.
    const repaired = repairPartStates(fitted, hitRight, 1);
    expect(repaired.door?.damage).toBe(0);
    expect(repaired.door?.sideDamage).toBeUndefined();
    expect(repaired.window?.damage).toBe(0);
  });

  it('applies gradual curb-friction damage strictly on the curb-facing flank scaled by speed and push pressure', () => {
    // Too slow -> no curb grind damage.
    expect(
      computeCurbGrindImpact({
        velocityMs: 1.0,
        facing: 1,
        curbDirection: -1,
        pushForceFactor: 1.0,
        deltaSeconds: DT,
      }),
    ).toBeNull();

    // Facing right (+1) pinned to top/far curb (-1) grinds the LEFT flank; higher pressure wears faster.
    const lightGrind = computeCurbGrindImpact({
      velocityMs: 25,
      facing: 1,
      curbDirection: -1,
      pushForceFactor: 0.7,
      deltaSeconds: 1.0,
    });
    const heavyGrind = computeCurbGrindImpact({
      velocityMs: 25,
      facing: 1,
      curbDirection: -1,
      pushForceFactor: 2.0,
      deltaSeconds: 1.0,
    });
    expect(lightGrind?.impact.side).toBe('left');
    expect(heavyGrind?.impact.severity ?? 0).toBeGreaterThan(lightGrind?.impact.severity ?? 0);
    expect(heavyGrind?.dragDecelMs2 ?? 0).toBeGreaterThan(lightGrind?.dragDecelMs2 ?? 0);

    // Facing left (-1) pinned to top/far curb (-1) grinds the RIGHT flank.
    const leftFacingGrind = computeCurbGrindImpact({
      velocityMs: -25,
      facing: -1,
      curbDirection: -1,
      pushForceFactor: 1.2,
      deltaSeconds: 1.0,
    });
    expect(leftFacingGrind?.impact.side).toBe('right');
  });
});
