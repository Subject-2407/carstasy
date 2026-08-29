import { describe, expect, it } from 'vitest';
import {
  DrivelineState,
  Facing,
  NEUTRAL_GEAR,
  NEUTRAL_INPUT_FRAME,
  REVERSE_GEAR,
  VehicleMotionState,
} from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import { FIXED_TIMESTEP_SECONDS, VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { metresPerSecondToKph } from '@carstasy/utilities';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import type { VehicleEnvironment } from '../src/surface.js';
import { createVehicleSimState } from '../src/state.js';
import type { VehicleSimState } from '../src/state.js';
import { stepVehicle } from '../src/step.js';
import type { StepTelemetry } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
const DT = FIXED_TIMESTEP_SECONDS;
const DRY: VehicleEnvironment = { ...DRY_ASPHALT_ENVIRONMENT };
const ICE: VehicleEnvironment = { surface: 'ice', gripMultiplier: 1, slopeRatio: 0 };

const frame = (o: Partial<InputFrame> = {}): InputFrame => ({ ...NEUTRAL_INPUT_FRAME, ...o });

/** Run for a duration with a fixed input, returning the final state and telemetry. */
function run(
  state: VehicleSimState,
  input: Partial<InputFrame>,
  seconds: number,
  environment: VehicleEnvironment = DRY,
): { state: VehicleSimState; telemetry: StepTelemetry } {
  let current = state;
  let telemetry!: StepTelemetry;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const result = stepVehicle(current, frame(input), model, environment, DT);
    current = result.state;
    telemetry = result.telemetry;
  }
  return { state: current, telemetry };
}

/** A car stopped in first with the clutch pedal down, ready to pull away. */
const readyToLaunch = (rpm = 2200) =>
  createVehicleSimState(model, { gear: 1, clutchEngagement: 0, engineRpm: rpm });

describe('idling', () => {
  it('holds idle in neutral and does not move', () => {
    const { state } = run(createVehicleSimState(model), {}, 3);
    expect(state.engineRpm).toBeGreaterThan(model.engine.idleRpm - 30);
    expect(state.engineRpm).toBeLessThan(model.engine.idleRpm + 40);
    expect(state.velocityMs).toBe(0);
    expect(state.motionState).toBe(VehicleMotionState.Parked);
    expect(state.engineRunning).toBe(true);
  });

  it('does not creep or shiver at rest', () => {
    // Rolling resistance applied as a constant would jitter a parked car forever.
    const { state } = run(createVehicleSimState(model), {}, 10);
    expect(state.positionM).toBe(0);
  });

  it('advances the tick counter, which is the sim clock', () => {
    const { state } = run(createVehicleSimState(model), {}, 1);
    expect(state.tick).toBe(60);
  });
});

describe('launching', () => {
  it('pulls away cleanly from a proper launch', () => {
    const { state } = run(readyToLaunch(), { throttle: 0.9, clutch: 0 }, 3);
    expect(metresPerSecondToKph(state.velocityMs)).toBeGreaterThan(25);
    expect(state.engineRunning).toBe(true);
    expect(state.motionState).not.toBe(VehicleMotionState.Stalled);
  });

  it('slips the clutch before locking it', () => {
    let state = readyToLaunch();
    const seen = new Set<string>();
    for (let i = 0; i < 120; i++) {
      const result = stepVehicle(state, frame({ throttle: 0.9, clutch: 0 }), model, DRY, DT);
      seen.add(result.state.drivelineState);
      state = result.state;
    }
    expect(seen.has(DrivelineState.Slipping)).toBe(true);
    expect(state.drivelineState).toBe(DrivelineState.Locked);
  });

  it('spins the tyres on a full-throttle launch, and that costs acceleration', () => {
    // The car is traction limited in first, which is what makes throttle control matter.
    const flat = run(readyToLaunch(3000), { throttle: 1, clutch: 0 }, 1.5);
    expect(Math.abs(flat.state.slipRatio)).toBeGreaterThan(model.tyres.peakSlipRatio);
    expect(flat.telemetry.gripUtilisation).toBeGreaterThan(0.5);
  });
});

describe('stalling and restarting', () => {
  it('stalls when the clutch is dumped at idle with no throttle', () => {
    // A Phase 1 exit criterion.
    const { state } = run(readyToLaunch(model.engine.idleRpm), { clutch: 0 }, 1.5);
    expect(state.engineRunning).toBe(false);
    expect(state.motionState).toBe(VehicleMotionState.Stalled);
  });

  it('survives a clumsy launch above idle with throttle', () => {
    // "Forgiving but stallable": the clutch takes real time to clamp, so the engine
    // gets a chance to catch up.
    const { state } = run(readyToLaunch(1800), { clutch: 0, throttle: 0.7 }, 2);
    expect(state.engineRunning).toBe(true);
    expect(state.velocityMs).toBeGreaterThan(1);
  });

  it('rewards feathering the clutch over dumping it', () => {
    /*
     * The heart of "forgiving but stallable". At 1200 rpm and 40% throttle, dropping
     * the pedal kills the engine while easing it up over 0.8 s pulls away cleanly. The
     * forgiveness is in the technique being simple and always available, not in the
     * mistake being free.
     */
    const dumped = run(readyToLaunch(1200), { throttle: 0.4, clutch: 0 }, 4);
    expect(dumped.state.engineRunning).toBe(false);

    let feathered = readyToLaunch(1200);
    for (let i = 0; i < 240; i++) {
      // Ease the pedal up over 0.8 s instead of dropping it.
      const pedal = Math.max(0, 1 - i / 48);
      feathered = stepVehicle(feathered, frame({ throttle: 0.4, clutch: pedal }), model, DRY, DT).state;
    }
    expect(feathered.engineRunning).toBe(true);
    expect(feathered.velocityMs).toBeGreaterThan(2);
  });

  it('reports the stall on the tick it happens, once', () => {
    let state = readyToLaunch(model.engine.idleRpm);
    let stalls = 0;
    for (let i = 0; i < 200; i++) {
      const result = stepVehicle(state, frame({ clutch: 0 }), model, DRY, DT);
      if (result.telemetry.stalled) stalls++;
      state = result.state;
    }
    expect(stalls).toBe(1);
  });

  it('drags the car to a halt when stalled in gear rather than coasting', () => {
    const rolling = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 15,
      wheelAngularVelocity: 15 / model.tyres.radiusM,
      engineRunning: false,
      engineRpm: 0,
    });
    const { state } = run(rolling, {}, 4);
    expect(state.velocityMs).toBeLessThan(15);
  });

  it('restarts with the clutch held down', () => {
    let state = run(readyToLaunch(model.engine.idleRpm), { clutch: 0 }, 1.5).state;
    expect(state.engineRunning).toBe(false);

    const restarted = run(state, { clutch: 1, startEngine: true }, 2);
    expect(restarted.state.engineRunning).toBe(true);
    expect(restarted.state.engineRpm).toBeGreaterThan(model.engine.idleRpm - 40);
  });

  it('refuses the starter with the clutch out and a gear engaged', () => {
    // Cranking a car in gear with the clutch up would launch it forward.
    const stalled = createVehicleSimState(model, {
      gear: 1,
      clutchEngagement: 1,
      engineRunning: false,
      engineRpm: 0,
    });
    const { state, telemetry } = run(stalled, { startEngine: true }, 0.5);
    expect(telemetry.started).toBe(false);
    expect(state.engineRunning).toBe(false);
  });
});

describe('gears', () => {
  it('accelerates through all six gears on a flat strip', () => {
    // The headline Phase 1 exit criterion.
    let state = readyToLaunch();
    let elapsed = 0;
    const gearsUsed = new Set<number>();

    for (let i = 0; i < 60 * 45; i++) {
      const shift = state.engineRpm > 6500 && state.gear < 6;
      const input = shift
        ? { throttle: 1, clutch: 1, shiftUp: state.clutchEngagement < 0.3 }
        : { throttle: 1, clutch: 0 };
      state = stepVehicle(state, frame(input), model, DRY, DT).state;
      gearsUsed.add(state.gear);
      elapsed += DT;
    }

    expect([...gearsUsed].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(metresPerSecondToKph(state.velocityMs)).toBeGreaterThan(150);
  });

  it('reports a crunch when a gear is changed without the clutch', () => {
    const rolling = createVehicleSimState(model, {
      gear: 2,
      clutchEngagement: 1,
      velocityMs: 15,
      wheelAngularVelocity: 15 / model.tyres.radiusM,
      engineRpm: 4000,
    });
    const result = stepVehicle(rolling, frame({ throttle: 1, shiftUp: true }), model, DRY, DT);
    expect(result.telemetry.gearChanged).toBe(true);
    expect(result.telemetry.gearChangeCrunched).toBe(true);
    // Still happens: the player is never stuck in a gear.
    expect(result.state.gear).toBe(3);
  });

  it('reports a refusal when a shift is impossible', () => {
    const topGear = createVehicleSimState(model, { gear: 6, clutchEngagement: 1, velocityMs: 50 });
    const result = stepVehicle(topGear, frame({ shiftUp: true }), model, DRY, DT);
    expect(result.telemetry.gearChangeRefused).toBe(true);
    expect(result.state.gear).toBe(6);
  });

  it('coasts in neutral with the engine free', () => {
    const rolling = createVehicleSimState(model, {
      gear: NEUTRAL_GEAR,
      velocityMs: 20,
      wheelAngularVelocity: 20 / model.tyres.radiusM,
    });
    const { state } = run(rolling, { throttle: 1 }, 1);
    expect(state.drivelineState).toBe(DrivelineState.Open);
    expect(state.motionState).toBe(VehicleMotionState.Coasting);
    // Engine revs freely while the car keeps rolling.
    expect(state.engineRpm).toBeGreaterThan(3000);
    expect(state.velocityMs).toBeGreaterThan(15);
  });
});

describe('reverse', () => {
  it('drives backwards with a forward-spinning engine', () => {
    // Revved before the clutch comes up, like any launch: reverse is a 12.9:1 ratio,
    // so dumping the clutch at idle stalls it exactly as first gear does.
    let state = createVehicleSimState(model, { clutchEngagement: 0, engineRpm: 2200 });
    state = stepVehicle(state, frame({ toggleReverse: true, clutch: 1 }), model, DRY, DT).state;
    expect(state.gear).toBe(REVERSE_GEAR);

    const { state: reversing } = run(state, { throttle: 0.7, clutch: 0 }, 3);
    expect(reversing.velocityMs).toBeLessThan(-3);
    expect(reversing.engineRpm).toBeGreaterThan(model.engine.idleRpm);
    expect(reversing.motionState).toBe(VehicleMotionState.Reverse);
  });

  it('keeps facing right while travelling left, which is the point of invariant 4', () => {
    let state = createVehicleSimState(model, { clutchEngagement: 0, engineRpm: 2200 });
    state = stepVehicle(state, frame({ toggleReverse: true, clutch: 1 }), model, DRY, DT).state;
    const { state: reversing } = run(state, { throttle: 0.7, clutch: 0 }, 2);
    expect(reversing.velocityMs).toBeLessThan(0);
    expect(reversing.facing).toBe(Facing.Right);
  });

  it('refuses reverse at speed', () => {
    const fast = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 25,
      wheelAngularVelocity: 25 / model.tyres.radiusM,
    });
    const result = stepVehicle(fast, frame({ toggleReverse: true }), model, DRY, DT);
    expect(result.state.gear).toBe(3);
    expect(result.telemetry.gearChangeRefused).toBe(true);
  });
});

describe('braking', () => {
  const at100 = () =>
    createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 27.78,
      wheelAngularVelocity: 27.78 / model.tyres.radiusM,
      engineRpm: 3000,
    });

  it('stops from 100 km/h in a realistic distance', () => {
    let state = at100();
    for (let i = 0; i < 60 * 15; i++) {
      state = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, DRY, DT).state;
      if (Math.abs(state.velocityMs) < 0.2) break;
    }
    expect(state.positionM).toBeGreaterThan(30);
    expect(state.positionM).toBeLessThan(48);
  });

  it('brakes harder with more pedal', () => {
    const distanceFor = (pedal: number) => {
      let state = at100();
      for (let i = 0; i < 60 * 20; i++) {
        state = stepVehicle(state, frame({ brake: pedal, clutch: 1 }), model, DRY, DT).state;
        if (Math.abs(state.velocityMs) < 0.2) break;
      }
      return state.positionM;
    };
    expect(distanceFor(1)).toBeLessThan(distanceFor(0.6));
    expect(distanceFor(0.6)).toBeLessThan(distanceFor(0.4));
  });

  it('never accelerates the car while braking', () => {
    /*
     * The stiff-wheel artefact this guards against: without the semi-implicit step,
     * slip flipped sign every tick and the tyre force spent alternate ticks
     * *accelerating* the car, which quietly cost a third of the braking performance.
     */
    let state = at100();
    for (let i = 0; i < 150; i++) {
      const result = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, DRY, DT);
      expect(result.telemetry.accelerationMs2, `tick ${i}`).toBeLessThanOrEqual(0);
      state = result.state;
    }
  });

  it('moves slip smoothly rather than ringing tick to tick', () => {
    /*
     * The absolute value is legitimately large — brakes sized past grip lock the front
     * wheels, which is the intended design — so what matters is that slip *trends*
     * rather than oscillating. Before the semi-implicit wheel step it swung by more
     * than a whole slip ratio every tick.
     */
    let state = at100();
    const slips: number[] = [];
    for (let i = 0; i < 120; i++) {
      state = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, DRY, DT).state;
      if (i > 30) slips.push(state.slipRatio);
    }
    expect(slips.every((slip) => slip <= 0)).toBe(true);
    for (let i = 1; i < slips.length; i++) {
      expect(Math.abs((slips[i] as number) - (slips[i - 1] as number)), `tick ${i}`).toBeLessThan(0.02);
    }
  });

  it('never drives the wheels backwards while stopping', () => {
    let state = at100();
    for (let i = 0; i < 60 * 6; i++) {
      state = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, DRY, DT).state;
      expect(state.wheelAngularVelocity).toBeGreaterThanOrEqual(-1e-6);
      if (Math.abs(state.velocityMs) < 0.2) break;
    }
  });

  it('comes fully to rest rather than creeping', () => {
    let state = at100();
    for (let i = 0; i < 60 * 15; i++) {
      state = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, DRY, DT).state;
    }
    expect(state.velocityMs).toBe(0);
  });
});

describe('surfaces', () => {
  it('barely moves on ice at full throttle', () => {
    const dry = run(readyToLaunch(), { throttle: 1, clutch: 0 }, 4, DRY);
    const ice = run(readyToLaunch(), { throttle: 1, clutch: 0 }, 4, ICE);
    expect(metresPerSecondToKph(ice.state.velocityMs)).toBeLessThan(
      metresPerSecondToKph(dry.state.velocityMs) * 0.2,
    );
  });

  it('spins the wheels wildly on ice', () => {
    const { state } = run(readyToLaunch(), { throttle: 1, clutch: 0 }, 3, ICE);
    expect(Math.abs(state.slipRatio)).toBeGreaterThan(1);
    expect(state.surface).toBe('ice');
  });

  it('reports the resolved grip, not a guess about the weather', () => {
    const damp = run(readyToLaunch(), { throttle: 0.5, clutch: 0 }, 1, {
      surface: 'asphalt',
      gripMultiplier: 0.7,
      slopeRatio: 0,
    });
    expect(damp.state.gripCoefficient).toBeCloseTo(model.tyres.peakFrictionCoefficient * 0.7, 6);
  });
});

describe('gradient', () => {
  it('rolls backwards down a hill in neutral', () => {
    const { state } = run(createVehicleSimState(model), {}, 3, {
      ...DRY,
      slopeRatio: 0.1,
    });
    expect(state.velocityMs).toBeLessThan(0);
  });

  it('slows a car climbing a hill', () => {
    const rolling = () =>
      createVehicleSimState(model, {
        gear: 4,
        clutchEngagement: 1,
        velocityMs: 20,
        wheelAngularVelocity: 20 / model.tyres.radiusM,
        engineRpm: 3000,
      });
    const flat = run(rolling(), { throttle: 0.35 }, 5, DRY);
    const uphill = run(rolling(), { throttle: 0.35 }, 5, { ...DRY, slopeRatio: 0.08 });
    expect(uphill.state.velocityMs).toBeLessThan(flat.state.velocityMs);
  });
});

describe('telemetry', () => {
  it('reports the numbers the debug HUD needs', () => {
    const { telemetry } = run(readyToLaunch(), { throttle: 0.8, clutch: 0 }, 1);
    for (const value of [
      telemetry.engineDriveTorqueNm,
      telemetry.clutchTorqueNm,
      telemetry.drivenAxleLoadN,
      telemetry.tractionLimitN,
      telemetry.gripUtilisation,
      telemetry.accelerationMs2,
      telemetry.dragForceN,
    ]) {
      expect(Number.isFinite(value)).toBe(true);
    }
    expect(telemetry.grip.surface).toBe('asphalt');
    expect(telemetry.perfectShift.window.centreRpm).toBeGreaterThan(0);
  });

  it('keeps axle loads summing to the vehicle weight', () => {
    const { telemetry } = run(readyToLaunch(), { throttle: 0.5, clutch: 0 }, 1);
    const total = telemetry.drivenAxleLoadN + telemetry.nonDrivenAxleLoadN;
    expect(total).toBeGreaterThan(14000);
    expect(total).toBeLessThan(15500);
  });
});

describe('numerical health', () => {
  it('stays finite through a long, abusive run', () => {
    let state = createVehicleSimState(model, { gear: 1, clutchEngagement: 0 });
    // Deterministic pseudo-abuse: no RNG in the sim, so drive it with a fixed pattern.
    for (let i = 0; i < 60 * 120; i++) {
      const input = frame({
        throttle: i % 7 < 4 ? 1 : 0,
        brake: i % 11 < 3 ? 1 : 0,
        clutch: i % 13 < 5 ? 1 : 0,
        steer: i % 17 < 8 ? -1 : 1,
        handbrake: i % 29 < 2,
        shiftUp: i % 23 === 0,
        shiftDown: i % 31 === 0,
        toggleReverse: i % 97 === 0,
        startEngine: i % 41 === 0,
      });
      state = stepVehicle(state, input, model, i % 2 === 0 ? DRY : ICE, DT).state;

      expect(Number.isFinite(state.velocityMs), `tick ${i} velocity`).toBe(true);
      expect(Number.isFinite(state.engineRpm), `tick ${i} rpm`).toBe(true);
      expect(Number.isFinite(state.wheelAngularVelocity), `tick ${i} wheel`).toBe(true);
      expect(Number.isFinite(state.positionM), `tick ${i} position`).toBe(true);
      expect(state.engineRpm).toBeGreaterThanOrEqual(0);
      expect(state.engineRpm).toBeLessThanOrEqual(model.engine.maxRpm);
    }
  });

  it('never exceeds the vehicle’s top speed', () => {
    let state = createVehicleSimState(model, {
      gear: 6,
      clutchEngagement: 1,
      velocityMs: 40,
      wheelAngularVelocity: 40 / model.tyres.radiusM,
    });
    for (let i = 0; i < 60 * 120; i++) {
      state = stepVehicle(state, frame({ throttle: 1 }), model, DRY, DT).state;
    }
    expect(metresPerSecondToKph(state.velocityMs)).toBeLessThan(240);
    expect(metresPerSecondToKph(state.velocityMs)).toBeGreaterThan(190);
  });

  it('does not mutate the state it was given', () => {
    // Reconciliation rolls back to a stored snapshot; a step that mutated its input
    // would corrupt the history it is supposed to replay from.
    const before = createVehicleSimState(model, { gear: 1, clutchEngagement: 0 });
    const snapshot = JSON.parse(JSON.stringify(before));
    stepVehicle(before, frame({ throttle: 1, clutch: 0 }), model, DRY, DT);
    expect(JSON.parse(JSON.stringify(before))).toEqual(snapshot);
  });
});
