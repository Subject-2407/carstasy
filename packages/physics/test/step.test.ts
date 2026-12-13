import { describe, expect, it } from 'vitest';
import {
  DrivelineState,
  Facing,
  NEUTRAL_GEAR,
  NEUTRAL_INPUT_FRAME,
  REVERSE_GEAR,
  VehicleMotionState,
} from '@carstasy/shared-types';
import type { InputFrame, VehicleModel } from '@carstasy/shared-types';
import {
  FIXED_TIMESTEP_SECONDS,
  LANE_SPACING_M,
  VEHICLE_SEDAN_001,
  fitPart,
  getPart,
  resolveVehicleBuild,
} from '@carstasy/game-data';
import { metresPerSecondToKph } from '@carstasy/utilities';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import type { VehicleEnvironment } from '../src/surface.js';
import {
  TURNAROUND_REFERENCE_GRIP,
  TURNAROUND_SPEED_FLOOR_FRACTION,
  forwardSpeedMs,
  turnaroundExitSeconds,
} from '../src/direction.js';
import { createVehicleSimState } from '../src/state.js';
import type { VehicleSimState } from '../src/state.js';
import { stepVehicle } from '../src/step.js';
import type { StepTelemetry } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
// 6-speed manual fixture (without electronic assists) for testing 3-pedal clutch stalling,
// feathering, crunching and raw wheelspin physics.
const manualModel: VehicleModel = {
  ...resolveVehicleBuild(
    VEHICLE_SEDAN_001,
    fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_gearbox_sport')),
  ).model,
  electronics: { abs: false, tractionControl: false },
};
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
  vehicleModel: VehicleModel = model,
): { state: VehicleSimState; telemetry: StepTelemetry } {
  let current = state;
  let telemetry!: StepTelemetry;
  for (let i = 0; i < Math.round(seconds / DT); i++) {
    const result = stepVehicle(current, frame(input), vehicleModel, environment, DT);
    current = result.state;
    telemetry = result.telemetry;
  }
  return { state: current, telemetry };
}

/** A car stopped in first with the clutch pedal down, ready to pull away. */
const readyToLaunch = (rpm = 2200, vehicleModel: VehicleModel = model) =>
  createVehicleSimState(vehicleModel, { gear: 1, clutchEngagement: 0, engineRpm: rpm });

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

  it('spins the tyres on a full-throttle launch without TCS, and that costs acceleration', () => {
    // The car is traction limited in first, which is what makes throttle control matter.
    const flat = run(readyToLaunch(3000, manualModel), { throttle: 1, clutch: 0 }, 1.5, DRY, manualModel);
    expect(Math.abs(flat.state.slipRatio)).toBeGreaterThan(manualModel.tyres.peakSlipRatio);
    expect(flat.telemetry.gripUtilisation).toBeGreaterThan(0.5);
  });
});

describe('stalling and restarting', () => {
  it('stalls when the clutch is dumped at idle with no throttle', () => {
    // A Phase 1 exit criterion (3-pedal manual transmission).
    const { state } = run(
      readyToLaunch(manualModel.engine.idleRpm, manualModel),
      { clutch: 0 },
      1.5,
      DRY,
      manualModel,
    );
    expect(state.engineRunning).toBe(false);
    expect(state.motionState).toBe(VehicleMotionState.Stalled);
  });

  it('survives a clumsy launch above idle with throttle', () => {
    // "Forgiving but stallable": the clutch takes real time to clamp, so the engine
    // gets a chance to catch up.
    const { state } = run(
      readyToLaunch(1800, manualModel),
      { clutch: 0, throttle: 0.7 },
      2,
      DRY,
      manualModel,
    );
    expect(state.engineRunning).toBe(true);
    expect(state.velocityMs).toBeGreaterThan(1);
  });

  it('rewards feathering the clutch over dumping it', () => {
    const dumped = run(
      readyToLaunch(850, manualModel),
      { throttle: 0.4, clutch: 0 },
      4,
      DRY,
      manualModel,
    );
    expect(dumped.state.engineRunning).toBe(false);

    let feathered = readyToLaunch(850, manualModel);
    for (let i = 0; i < 240; i++) {
      // Ease the pedal up over 0.8 s instead of dropping it.
      const pedal = Math.max(0, 1 - i / 48);
      feathered = stepVehicle(
        feathered,
        frame({ throttle: 0.4, clutch: pedal }),
        manualModel,
        DRY,
        DT,
      ).state;
    }
    expect(feathered.engineRunning).toBe(true);
    expect(feathered.velocityMs).toBeGreaterThan(2);
  });

  it('reports the stall on the tick it happens, once', () => {
    let state = readyToLaunch(manualModel.engine.idleRpm, manualModel);
    let stalls = 0;
    for (let i = 0; i < 200; i++) {
      const result = stepVehicle(state, frame({ clutch: 0 }), manualModel, DRY, DT);
      if (result.telemetry.stalled) stalls++;
      state = result.state;
    }
    expect(stalls).toBe(1);
  });

  it('drags the car to a halt when stalled in gear rather than coasting', () => {
    const rolling = createVehicleSimState(manualModel, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 15,
      wheelAngularVelocity: 15 / manualModel.tyres.radiusM,
      engineRunning: false,
      engineRpm: 0,
    });
    const { state } = run(rolling, {}, 4, DRY, manualModel);
    expect(state.velocityMs).toBeLessThan(15);
  });

  it('restarts with the clutch held down', () => {
    let state = run(
      readyToLaunch(manualModel.engine.idleRpm, manualModel),
      { clutch: 0 },
      1.5,
      DRY,
      manualModel,
    ).state;
    expect(state.engineRunning).toBe(false);

    const restarted = run(state, { clutch: 1, startEngine: true }, 2, DRY, manualModel);
    expect(restarted.state.engineRunning).toBe(true);
    expect(restarted.state.engineRpm).toBeGreaterThan(manualModel.engine.idleRpm - 40);
  });

  it('switches a running engine off at the key', () => {
    const idling = createVehicleSimState(model);
    expect(idling.engineRunning).toBe(true);

    const { state, telemetry } = run(idling, { startEngine: true }, 0.1);
    expect(telemetry.stopped || !state.engineRunning).toBe(true);
    expect(state.engineRunning).toBe(false);
  });

  it('takes the car’s power with it when the key goes off', () => {
    const { state } = run(createVehicleSimState(model), { startEngine: true }, 0.1);
    expect(state.engineRunning).toBe(false);
    expect(state.electricalOn).toBe(false);
  });

  it('keeps the lights on through a stall', () => {
    const stalled = run(
      readyToLaunch(manualModel.engine.idleRpm, manualModel),
      { clutch: 0 },
      1.5,
      DRY,
      manualModel,
    ).state;
    expect(stalled.engineRunning).toBe(false);
    expect(stalled.electricalOn).toBe(true);
  });

  it('powers the car up the moment the key moves, caught or not', () => {
    const stalled = createVehicleSimState(manualModel, {
      gear: 1,
      clutchEngagement: 1,
      engineRunning: false,
      engineRpm: 0,
    });
    expect(stalled.electricalOn, 'a car spawned with its engine off is spawned cold').toBe(
      false,
    );

    const { state, telemetry } = run(stalled, { startEngine: true }, 0.5, DRY, manualModel);
    expect(telemetry.started).toBe(false);
    expect(state.electricalOn).toBe(true);
  });

  it('does not flap while the key is held down', () => {
    const { state } = run(createVehicleSimState(model), { startEngine: true }, 2);
    expect(state.engineRunning).toBe(false);
  });

  it('starts again on the next turn of the key', () => {
    const off = run(createVehicleSimState(model), { startEngine: true }, 0.5).state;
    expect(off.engineRunning).toBe(false);

    const released = run(off, {}, 0.2).state;
    const { state } = run(released, { startEngine: true }, 0.5);
    expect(state.engineRunning).toBe(true);
    expect(state.engineRpm).toBeGreaterThan(model.engine.stallRpm);
  });

  it('keeps cranking while the key is held until the clutch is far enough down', () => {
    const stalled = createVehicleSimState(manualModel, {
      gear: 1,
      clutchEngagement: 1,
      engineRunning: false,
      engineRpm: 0,
    });
    const firstTick = run(stalled, { clutch: 1, startEngine: true }, DT, DRY, manualModel);
    expect(firstTick.telemetry.started, 'the clutch has not travelled yet').toBe(false);

    const { state } = run(stalled, { clutch: 1, startEngine: true }, 1, DRY, manualModel);
    expect(state.engineRunning).toBe(true);
  });

  it('refuses the starter with the clutch out and a gear engaged', () => {
    const stalled = createVehicleSimState(manualModel, {
      gear: 1,
      clutchEngagement: 1,
      engineRunning: false,
      engineRpm: 0,
    });
    const { state, telemetry } = run(stalled, { startEngine: true }, 0.5, DRY, manualModel);
    expect(telemetry.started).toBe(false);
    expect(state.engineRunning).toBe(false);
  });
});

describe('gears', () => {
  it('accelerates through all six gears on a manual gearbox', () => {
    let state = readyToLaunch(2200, manualModel);
    const gearsUsed = new Set<number>();

    for (let i = 0; i < 60 * 45; i++) {
      const shift = state.engineRpm > 6500 && state.gear < 6;
      const input = shift
        ? { throttle: 1, clutch: 1, shiftUp: state.clutchEngagement < 0.3 }
        : { throttle: 1, clutch: 0 };
      state = stepVehicle(state, frame(input), manualModel, DRY, DT).state;
      gearsUsed.add(state.gear);
    }

    expect([...gearsUsed].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(metresPerSecondToKph(state.velocityMs)).toBeGreaterThan(150);
  });

  it('accelerates cleanly through its 8-speed automatic sequential gears', () => {
    let state = createVehicleSimState(model, { gear: 1, engineRpm: 2000 });
    const gearsUsed = new Set<number>();

    for (let i = 0; i < 60 * 45; i++) {
      // Shift at 5800 rpm so 5th->6th happens before the 225 km/h electronic governor.
      const canShift =
        state.shiftActuationRemainingSeconds <= 0 &&
        state.clutchEngagement > 0.9 &&
        state.engineRpm > 5800 &&
        state.gear < 6;
      state = stepVehicle(state, frame({ throttle: 1, shiftUp: canShift }), model, DRY, DT).state;
      gearsUsed.add(state.gear);
    }

    expect([...gearsUsed].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(metresPerSecondToKph(state.velocityMs)).toBeGreaterThan(200);
  });

  it('reports a crunch when a gear is changed without the clutch on a manual gearbox', () => {
    const rolling = createVehicleSimState(manualModel, {
      gear: 2,
      clutchEngagement: 1,
      velocityMs: 15,
      wheelAngularVelocity: 15 / manualModel.tyres.radiusM,
      engineRpm: 4000,
    });
    const result = stepVehicle(rolling, frame({ throttle: 1, shiftUp: true }), manualModel, DRY, DT);
    expect(result.telemetry.gearChanged).toBe(true);
    expect(result.telemetry.gearChangeCrunched).toBe(true);
    // Still happens: the player is never stuck in a gear.
    expect(result.state.gear).toBe(3);
  });

  it('reports a refusal when a shift is impossible', () => {
    const topGearIndex = model.transmission.forwardRatios.length;
    const topGear = createVehicleSimState(model, {
      gear: topGearIndex,
      clutchEngagement: 1,
      velocityMs: 50,
    });
    const result = stepVehicle(topGear, frame({ shiftUp: true }), model, DRY, DT);
    expect(result.telemetry.gearChangeRefused).toBe(true);
    expect(result.state.gear).toBe(topGearIndex);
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
    /*
     * Loosened from 48 m when tyre temperature arrived. The car starts on cold rubber at
     * the reference 20 °C, a good fifty degrees below where an economy compound grips
     * best, and it is worth about six percent of the peak — which is exactly the
     * behaviour the thermal model exists to produce. A warm car still stops inside 48.
     */
    expect(state.positionM).toBeLessThan(52);
  });

  it('comes to a true standstill instead of creeping on forever', () => {
    /*
     * Rolling resistance used to switch off below 0.05 m/s, leaving only aero drag —
     * worth a fraction of a newton at walking pace — to finish the job. A car that
     * stalled while creeping in first therefore decayed asymptotically and never
     * actually stopped.
     */
    let state = createVehicleSimState(model, {
      gear: 1,
      clutchEngagement: 1,
      velocityMs: 0.04,
      wheelAngularVelocity: 0.04 / model.tyres.radiusM,
      engineRpm: 0,
      engineRunning: false,
    });
    state = run(state, { throttle: 0 }, 3).state;
    expect(state.velocityMs).toBe(0);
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
    /*
     * Started at the compound's own optimum so this measures the *surface*, which is
     * what it is about. Grip is now a product of the surface, the weather multiplier and
     * how warm the tyres are (`thermal.ts`), and leaving them at the ambient 20 °C would
     * have folded a six percent cold-tyre penalty into an assertion about wet asphalt.
     */
    const warm = readyToLaunch();
    warm.tyreTemperatureC = model.thermal.tyreOptimalC;
    const damp = run(warm, { throttle: 0.5, clutch: 0 }, 1, {
      surface: 'asphalt',
      gripMultiplier: 0.7,
      slopeRatio: 0,
    });
    // Three places, not six: the tyres cool a fraction of a degree inside the tick
    // being measured, and a grip figure that could not move at all would mean the
    // temperature model was not running.
    expect(damp.state.gripCoefficient).toBeCloseTo(model.tyres.peakFrictionCoefficient * 0.7, 3);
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

describe('turnaround', () => {
  /** A car cruising in a gear, ready to commit to a turnaround. */
  const cruising = (velocityMs: number) =>
    createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs,
      wheelAngularVelocity: velocityMs / model.tyres.radiusM,
      engineRpm: 3000,
    });

  /*
   * Commit to a turnaround and run until the whole manoeuvre (arc and slip alike)
   * finishes, returning the velocity and lateral position at the moment facing
   * flipped, alongside the final state.
   */
  function driveThrough(
    velocityMs: number,
    environment: VehicleEnvironment,
    overrides: Partial<InputFrame> & { gear?: number } = {},
  ) {
    const { gear, ...inputOverrides } = overrides;
    let state = gear === undefined ? cruising(velocityMs) : { ...cruising(velocityMs), gear };
    const input = { steer: -1, turnaroundModifier: true, ...inputOverrides };
    let velocityAtFlip: number | null = null;
    let lateralAtFlip: number | null = null;
    let flipTick: number | null = null;
    let arcFraction: number | null = null;
    for (let i = 0; i < 60 * 10; i++) {
      const result = stepVehicle(state, frame(input), model, environment, DT);
      state = result.state;
      // Captured at commit, when both counters are still their full allocation.
      if (arcFraction === null && state.direction.turnaroundArcRemainingSeconds > 0) {
        const arc = state.direction.turnaroundArcRemainingSeconds;
        arcFraction = arc / (arc + state.direction.turnaroundSlipRemainingSeconds);
      }
      if (result.telemetry.facingFlipped) {
        velocityAtFlip = state.velocityMs;
        lateralAtFlip = state.lateralM;
        flipTick = i;
      }
      const stillTurning =
        state.direction.turnaroundArcRemainingSeconds > 0 ||
        state.direction.turnaroundSlipRemainingSeconds > 0;
      if (velocityAtFlip !== null && !stillTurning) break;
    }
    return { state, velocityAtFlip, lateralAtFlip, flipTick, arcFraction };
  }

  it('brakes hard into the corner, not just cuts drive', () => {
    // Full pedal, the same grip-limited force a player's own hard brake would
    // produce — sheds far more speed than the weak passive drag of merely coasting
    // in neutral with the engine disconnected would.
    const turningAround = run(cruising(15), { steer: -1, turnaroundModifier: true }, 0.5).state;
    const justCoasting = run({ ...cruising(15), gear: NEUTRAL_GEAR }, {}, 0.5).state;
    expect(turningAround.velocityMs).toBeLessThan(justCoasting.velocityMs);
  });

  it('scrubs speed to a floor on good grip, not to a stop', () => {
    const entrySpeedMs = 12;
    const { velocityAtFlip } = driveThrough(entrySpeedMs, DRY);
    expect(velocityAtFlip).not.toBeNull();
    // Braking targets a floor relative to the entry speed, not zero — a real U-turn
    // still has a speed at the apex, not nothing.
    const floor = entrySpeedMs * TURNAROUND_SPEED_FLOOR_FRACTION;
    expect(Math.abs(velocityAtFlip as number)).toBeGreaterThan(floor * 0.5);
    expect(Math.abs(velocityAtFlip as number)).toBeLessThan(floor * 1.5);
  });

  it('leaves real momentum in the old direction on poor grip — the drift is genuine', () => {
    const { velocityAtFlip } = driveThrough(20, ICE);
    // Weak, grip-limited braking barely dents a high-speed car on ice.
    expect(Math.abs(velocityAtFlip as number)).toBeGreaterThan(10);
  });

  it('sheds far less speed by the flip on poor grip than on good grip, same starting speed', () => {
    const dry = driveThrough(20, DRY).velocityAtFlip as number;
    const ice = driveThrough(20, ICE).velocityAtFlip as number;
    expect(Math.abs(ice)).toBeGreaterThan(Math.abs(dry));
  });

  it('retains proportionally more speed entering faster, on the same good grip', () => {
    // The floor is relative to entry speed, so a faster U-turn still comes out faster.
    const slow = Math.abs(driveThrough(6, DRY).velocityAtFlip as number);
    const fast = Math.abs(driveThrough(20, DRY).velocityAtFlip as number);
    expect(fast).toBeGreaterThan(slow);
  });

  it('keeps crossing the road all the way through — a U-turn ends in the opposite lane', () => {
    // Wide open, so the band never clamps the crossing short and hides which way the
    // exit leg actually went.
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -20, lateralMaxY: 20 } };
    const startingLateralM = cruising(12).lateralM;
    const { state, lateralAtFlip } = driveThrough(12, wideOpen);
    expect(lateralAtFlip).not.toBeNull();

    const arcDeltaM = (lateralAtFlip as number) - startingLateralM;
    const exitDeltaM = state.lateralM - (lateralAtFlip as number);
    // Entered carving across…
    expect(arcDeltaM).not.toBe(0);
    // …and left still carving the same way across, because the car is facing the other
    // way by then: opposite lock at the wheel, same direction over the road. Reversing
    // it here would retrace the entry and put the car back where it started.
    expect(exitDeltaM).not.toBe(0);
    expect(Math.sign(exitDeltaM)).toBe(Math.sign(arcDeltaM));
    // Net result: further across than the entry leg alone ever got it.
    expect(Math.abs(state.lateralM - startingLateralM)).toBeGreaterThan(Math.abs(arcDeltaM));
  });

  it('gathers the slide back up over the exit on good grip, rather than leaving it running', () => {
    const { state, velocityAtFlip } = driveThrough(12, DRY);
    expect(velocityAtFlip).not.toBeNull();
    /*
     * At the flip the car is carrying the old direction's speed — the whole point of a
     * two-phase manoeuvre. By the end of the exit the tyres have scrubbed most of that
     * off. They do not hand back *forward* speed: nothing is driving the car, and it is
     * the player's throttle that turns a gathered-up slide into going somewhere. What
     * the grip owes them is a car that is no longer travelling backwards at speed.
     */
    const atFlip = forwardSpeedMs(velocityAtFlip as number, state.facing);
    const atEnd = forwardSpeedMs(state.velocityMs, state.facing);
    expect(atFlip).toBeLessThan(0);
    expect(atEnd).toBeGreaterThan(atFlip);
    expect(Math.abs(atEnd)).toBeLessThan(Math.abs(atFlip) * 0.5);
  });

  it('answers the throttle during the exit — the slide is the player’s to drive out of', () => {
    /*
     * The heart of it: the exit used to pin the velocity to a fixed figure, so the same
     * slide played out every time no matter what the player did with their feet. Drive
     * and the clutch come back the moment the car flips, so throttling against the slide
     * gathers it up sooner than coasting through the same manoeuvre does.
     */
    const coasting = driveThrough(12, DRY, { steer: -1, turnaroundModifier: true });
    const onThrottle = driveThrough(12, DRY, {
      steer: -1,
      turnaroundModifier: true,
      throttle: 1,
      gear: 1,
    });
    expect(forwardSpeedMs(onThrottle.state.velocityMs, onThrottle.state.facing)).toBeGreaterThan(
      forwardSpeedMs(coasting.state.velocityMs, coasting.state.facing),
    );
  });

  it('keeps far more of the slide alive on poor grip than on good grip', () => {
    // Same modest entry speed both times, so this isolates grip: speed has its own,
    // separate say in how much the tyres can gather up (see the too-fast case below).
    const dry = driveThrough(9, DRY).state;
    const ice = driveThrough(9, ICE).state;
    // Ice hands the car back still travelling the old way in earnest; dry has all but
    // scrubbed it off by then.
    expect(forwardSpeedMs(ice.velocityMs, ice.facing)).toBeLessThan(-2);
    expect(forwardSpeedMs(dry.velocityMs, dry.facing)).toBeGreaterThan(
      forwardSpeedMs(ice.velocityMs, ice.facing),
    );
  });

  it('comes round quicker on better tyres, and slower on a worse road', () => {
    /*
     * Grip is measured absolutely, against `TURNAROUND_REFERENCE_GRIP`, rather than as a
     * fraction of what these tyres could manage on a perfect day. Against its own best a
     * tyre is always about as good as itself, so fitting better rubber used to change
     * nothing at all about how a car turned around — which is not what anyone buying it
     * expects.
     */
    const WET: VehicleEnvironment = { ...DRY, surface: 'wet_asphalt' };
    const withTyres = (peakFrictionCoefficient: number) => ({
      ...model,
      tyres: { ...model.tyres, peakFrictionCoefficient },
    });
    const manoeuvreSeconds = (m: VehicleModel, environment: VehicleEnvironment) => {
      let state = createVehicleSimState(m, {
        gear: 3,
        clutchEngagement: 1,
        velocityMs: 12,
        wheelAngularVelocity: 12 / m.tyres.radiusM,
        engineRpm: 3000,
      });
      for (let i = 0; i < Math.round(2 / DT); i++) {
        state = stepVehicle(state, frame({ steer: -1, turnaroundModifier: true }), m, environment, DT).state;
        const arc = state.direction.turnaroundArcRemainingSeconds;
        if (arc > 0) return arc + state.direction.turnaroundSlipRemainingSeconds;
      }
      throw new Error('never committed');
    };

    const budget = manoeuvreSeconds(withTyres(0.85), DRY);
    const stock = manoeuvreSeconds(model, DRY);
    const sport = manoeuvreSeconds(withTyres(1.35), DRY);

    // Better rubber, quicker turn — the whole point of being able to buy it.
    expect(sport).toBeLessThan(stock);
    expect(stock).toBeLessThan(budget);

    // And the road still has its own say, independently of what is fitted.
    expect(manoeuvreSeconds(model, WET)).toBeGreaterThan(stock);
  });

  it('refuses to turn around with no room to swing the car', () => {
    /*
     * Pinned against the edge of the road — the kerb, the pavement beyond it — there is
     * nowhere for the arc to go, so the manoeuvre never starts. Refusing at the commit
     * rather than letting the band clamp it mid-sweep matters: clamped, the car would
     * commit, slide along the edge going nowhere, and flip its facing anyway.
     */
    const atTheKerb: VehicleEnvironment = {
      ...DRY,
      // The car sits exactly on the upper edge, so a left turn has nothing to use.
      lane: { currentLaneY: 0, lateralMinY: 0, lateralMaxY: 5 },
    };

    let state = { ...cruising(12), lateralM: 0 };
    let refused = false;
    let flipped = false;
    for (let i = 0; i < Math.round(4 / DT); i++) {
      const result = stepVehicle(state, frame({ steer: -1, turnaroundModifier: true }), model, atTheKerb, DT);
      state = result.state;
      if (result.telemetry.turnaroundRefused) refused = true;
      if (result.telemetry.facingFlipped) flipped = true;
    }

    expect(refused).toBe(true);
    expect(flipped).toBe(false);
    expect(state.facing).toBe(cruising(12).facing);
    // And it does not bank up: leaning on the keys against the kerb must not fire a
    // turn the moment room appears.
    expect(state.direction.counterSteerSeconds).toBe(0);
  });

  it('turns around away from the kerb even when it cannot turn toward it', () => {
    // The refusal is about the direction asked for, not about the car. Same spot, same
    // speed, other way — that way there is road, so it goes.
    const atTheKerb: VehicleEnvironment = {
      ...DRY,
      lane: { currentLaneY: 0, lateralMinY: 0, lateralMaxY: 5 },
    };

    let state = { ...cruising(12), lateralM: 0 };
    let flipped = false;
    for (let i = 0; i < Math.round(4 / DT); i++) {
      const result = stepVehicle(state, frame({ steer: 1, turnaroundModifier: true }), model, atTheKerb, DT);
      state = result.state;
      if (result.telemetry.facingFlipped) flipped = true;
    }
    expect(flipped).toBe(true);
  });

  it('turns around just the same when the car is reversing', () => {
    /*
     * Nothing in the manoeuvre reads the gear — it goes off which way the car is
     * *travelling* and which way it points, and those are independent (see the header
     * of `direction.ts`). So backing up and turning around works the same as doing it
     * forwards, which is the whole reason the two are kept apart.
     */
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const reversing = {
      ...createVehicleSimState(model, {
        gear: REVERSE_GEAR,
        clutchEngagement: 1,
        velocityMs: -6,
        wheelAngularVelocity: -6 / model.tyres.radiusM,
        engineRpm: 2500,
      }),
    };
    const startingLateralM = reversing.lateralM;

    let state = reversing;
    let flipped = false;
    for (let i = 0; i < Math.round(8 / DT); i++) {
      const result = stepVehicle(
        state,
        frame({ steer: -1, turnaroundModifier: true }),
        model,
        wideOpen,
        DT,
      );
      state = result.state;
      if (result.telemetry.facingFlipped) flipped = true;
    }

    expect(flipped).toBe(true);
    expect(state.facing).toBe(-reversing.facing);
    expect(state.lateralM).not.toBeCloseTo(startingLateralM, 2);
    // And the gearstick is still exactly where they left it, reverse included.
    expect(state.gear).toBe(REVERSE_GEAR);
  });

  it('leaves the gearbox exactly where the player left it', () => {
    /*
     * The manoeuvre owns the steering and the speed. It does not own the gearstick:
     * it used to drop the car into first and blip the revs on the way out, which chose
     * for the player in the one part of the car this game is actually about. Whatever
     * gear they were in going in is the gear they come out in — including, as here,
     * a gear far too tall for the speed the manoeuvre scrubbed them down to, which is
     * theirs to have seen coming.
     */
    const { state: justFinished } = driveThrough(12, DRY);
    expect(justFinished.gear).toBe(cruising(12).gear);
  });

  it('flips sooner and keeps far more of the slide when entered too fast, on the very same grip', () => {
    // Same dry asphalt both times: speed alone is enough to turn a tidy U-turn into a
    // slide, because it is the same tyres being asked to turn far more momentum.
    const measured = driveThrough(9, DRY);
    const tooFast = driveThrough(30, DRY);

    /*
     * Measured as a share of the manoeuvre rather than in ticks. A fast entry also makes
     * the whole thing longer, so its arc can be more seconds while being far less of the
     * turn — and it is the share that decides whether the car comes round under control
     * or is thrown round and left sliding.
     */
    expect(tooFast.arcFraction as number).toBeLessThan(measured.arcFraction as number);
    // …and the car is handed back still travelling the way it came from in earnest,
    // where the measured entry has been all but gathered up.
    expect(forwardSpeedMs(tooFast.state.velocityMs, tooFast.state.facing)).toBeLessThan(-2);
    expect(forwardSpeedMs(measured.state.velocityMs, measured.state.facing)).toBeGreaterThan(
      forwardSpeedMs(tooFast.state.velocityMs, tooFast.state.facing),
    );
  });

  it('comes out roughly a carriageway over — about two lanes, not four', () => {
    /*
     * Bounded at both ends on purpose. Left at the bare `laneChangeSpeedMs` rate the
     * whole U-turn crossed less than one lane, which on screen is a straight line with
     * a kink in it; opened right up it crossed four-plus and threw the car clear across
     * the road. Two lanes is "you come out in the oncoming lane", which is the point of
     * turning around.
     */
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const startingLateralM = cruising(12).lateralM;
    const { state, lateralAtFlip } = driveThrough(12, wideOpen);
    expect(lateralAtFlip).not.toBeNull();

    const arcLanes = Math.abs((lateralAtFlip as number) - startingLateralM) / LANE_SPACING_M;
    const totalLanes = Math.abs(state.lateralM - startingLateralM) / LANE_SPACING_M;
    expect(arcLanes).toBeGreaterThan(1);
    expect(totalLanes).toBeGreaterThan(1.5);
    expect(totalLanes).toBeLessThan(3);
  });

  it('runs wider the faster it is entered, without ever getting silly about it', () => {
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const crossing = (entryMs: number) => {
      const startingLateralM = cruising(entryMs).lateralM;
      const { state } = driveThrough(entryMs, wideOpen);
      return Math.abs(state.lateralM - startingLateralM) / LANE_SPACING_M;
    };
    // A fast U-turn is a wide one — that was in the brief from the start — but a wide
    // one is still a road's worth, not a field's.
    expect(crossing(20)).toBeGreaterThan(crossing(9));
    expect(crossing(30)).toBeLessThan(5);
  });

  it('does not slide on forever when the clutch is held down through it', () => {
    /*
     * The clutch is what exposed this. Without it the engine stalls and drags the car
     * to a halt, hiding the fact that nothing was resolving the slide; hold it down and
     * there is no engine braking either, so a car left travelling backwards relative to
     * its facing glided that way for twenty-odd seconds on rolling resistance alone.
     * The tyres keep gathering it up past the end of the manoeuvre now.
     */
    let state = cruising(12);
    const input = { steer: -1, turnaroundModifier: true, clutch: 1 };
    for (let i = 0; i < Math.round(6 / DT); i++) {
      state = stepVehicle(state, frame(input), model, DRY, DT).state;
    }
    expect(state.direction.turnaroundSlipRemainingSeconds).toBe(0);
    // Six seconds in — long past the manoeuvre and its recovery — it is not still
    // travelling backwards at a speed anyone would call a slide.
    expect(forwardSpeedMs(state.velocityMs, state.facing)).toBeGreaterThan(-0.2);
  });

  it('still lets the player reverse deliberately after a turnaround', () => {
    // The recovery must not fight a driver who has chosen to back up: selecting reverse
    // is asking to travel backwards, not asking to be rescued from it.
    const { state: justFinished } = driveThrough(9, DRY);
    expect(justFinished.direction.turnaroundRecoverySeconds).toBeGreaterThan(0);

    const reversing = run(
      { ...justFinished, gear: REVERSE_GEAR, engineRunning: true, engineRpm: 1500 },
      { throttle: 1, clutch: 0 },
      2,
    ).state;
    expect(forwardSpeedMs(reversing.velocityMs, reversing.facing)).toBeLessThan(-1);
  });

  it('tightens the exit when the steer is held through, and never doubles back on itself', () => {
    /*
     * Facing right, hold ALT+A for a left U-turn, and never let go of A. The exit gets
     * tighter, which means the legs of the "<" diverge less — *not* that the car turns
     * around and comes back across. Sending it back folds the exit leg over the entry
     * leg, and two legs on top of each other are a hairpin rather than a sharper "<".
     */
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const held = { steer: -1, turnaroundModifier: true, throttle: 1 };

    let state = cruising(12);
    let lateralAtEnd: number | null = null;
    let lateralAtExitDone: number | null = null;
    let everReversedDuringExit = false;
    for (let i = 0; i < Math.round(8 / DT); i++) {
      const previousLateralM = state.lateralM;
      state = stepVehicle(state, frame(held), model, wideOpen, DT).state;
      const turning =
        state.direction.turnaroundArcRemainingSeconds > 0 ||
        state.direction.turnaroundSlipRemainingSeconds > 0;
      if (state.facing !== cruising(12).facing && !turning && lateralAtEnd === null) {
        lateralAtEnd = state.lateralM;
      }
      // The exit is over once the leftover has been released — see `turnaroundExitSeconds`.
      const exiting = state.direction.turnaroundLateralDirection !== 0;
      if (lateralAtEnd !== null && exiting && state.lateralM > previousLateralM) {
        everReversedDuringExit = true;
      }
      if (lateralAtEnd !== null && !exiting && lateralAtExitDone === null) {
        lateralAtExitDone = state.lateralM;
      }
    }
    expect(lateralAtEnd).not.toBeNull();
    expect(lateralAtExitDone).not.toBeNull();

    // It crossed one way during the manoeuvre, and went on crossing that way through
    // the exit — tighter, but never turning back across at any point on the way.
    expect(lateralAtEnd as number).toBeLessThan(cruising(12).lateralM);
    expect(lateralAtExitDone as number).toBeLessThan(lateralAtEnd as number);
    expect(everReversedDuringExit).toBe(false);

    // Once the exit is done the turn is simply over, and the held key is ordinary
    // steering again — which, facing left, pulls the car back down the screen.
    expect(state.lateralM).toBeGreaterThan(lateralAtExitDone as number);
  });

  it('crosses less held through than let go — a tighter “<”, not a different one', () => {
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const { state: handedBack } = driveThrough(12, wideOpen, { throttle: 1 });

    // Sampled inside the exit, where the two differ — past it the held case has simply
    // finished its turn and gone back to ordinary steering.
    const heldOn = run(handedBack, { steer: -1, throttle: 1 }, 0.4, wideOpen).state;
    const letGo = run(handedBack, { throttle: 1 }, 0.4, wideOpen).state;

    // Both keep going the same way — that is what makes it the same shape…
    expect(heldOn.lateralM).toBeLessThan(handedBack.lateralM);
    expect(letGo.lateralM).toBeLessThan(handedBack.lateralM);
    // …and holding simply covers less of it.
    expect(heldOn.lateralM).toBeGreaterThan(letGo.lateralM);
  });

  it('hands back ordinary steering on a fresh grip, after letting go', () => {
    // Let go, drift a while, then take hold of the wheel again: that is a deliberate
    // input and gets ordinary car-relative control, leftover dropped.
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const { state: handedBack } = driveThrough(12, wideOpen, { throttle: 1 });

    const drifted = run(handedBack, { throttle: 1 }, 1.5, wideOpen).state;
    expect(drifted.direction.turnaroundLateralDirection).not.toBe(0);

    const regripped = run(drifted, { steer: -1, throttle: 1 }, 1, wideOpen).state;
    expect(regripped.direction.turnaroundLateralDirection).toBe(0);
    // Facing left now, so A pulls the car back down the screen: normal steering.
    expect(regripped.lateralM).toBeGreaterThan(drifted.lateralM);
  });

  it('keeps turning out of the exit after the steer key is let go entirely', () => {
    /*
     * A car comes out of a U-turn with the wheels still wound on. Taking your finger off
     * the key does not straighten them instantly — it used to, and the car snapped dead
     * straight the tick the manoeuvre ended. The wheels keep their angle until someone
     * takes hold of them, so the exit carries on with nothing held but the throttle.
     */
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    // On the throttle through the turn, as a player driving out of one would be — a car
    // left to coast comes out below the speed any steering works at at all.
    const { state: handedBack } = driveThrough(12, wideOpen, { throttle: 1 });
    expect(handedBack.direction.turnaroundUnwindSeconds).toBeGreaterThan(0);

    // Nothing but throttle from here — no steering input at all.
    const easing = run(handedBack, { throttle: 1 }, 0.3, wideOpen).state;
    expect(easing.lateralM).toBeLessThan(handedBack.lateralM);

    /*
     * And it keeps going: the wheels are wound on and nothing but the driver straightens
     * them, so it does not quietly stop after a second because a timer ran out. Checked
     * well past the rate ramp, which is a separate thing and does expire.
     */
    const muchLater = run(handedBack, { throttle: 1 }, 4, wideOpen).state;
    const laterStill = run(muchLater, { throttle: 1 }, 0.5, wideOpen).state;
    expect(muchLater.direction.turnaroundUnwindSeconds).toBe(0);
    expect(muchLater.lateralM).toBeLessThan(easing.lateralM);
    expect(laterStill.lateralM).toBeLessThan(muchLater.lateralM);

    // Taking hold of the wheel is what ends it, and hands back ordinary steering.
    const steered = run(muchLater, { steer: -1, throttle: 1 }, 0.5, wideOpen).state;
    expect(steered.direction.turnaroundLateralDirection).toBe(0);
    // Facing left by now, so A pulls the car back the other way across the screen.
    expect(steered.lateralM).toBeGreaterThan(muchLater.lateralM);
  });

  it('runs wider let go than held — holding tightens the line coming out', () => {
    /*
     * The point of summing the residual with the driver's input instead of overriding
     * it. Let the key go and the residual is all there is, so the car finishes the turn
     * on its own and runs wide. Keep holding and — the car having turned around
     * underneath you — that same key is now steering back against the residual, which
     * tightens the exit. Holding lock past an apex does exactly this.
     */
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const { state: handedBack } = driveThrough(12, wideOpen, { throttle: 1 });
    const crossedSoFar = handedBack.lateralM;

    const letGo = run(handedBack, { throttle: 1 }, 0.4, wideOpen).state;
    const stillHeld = run(handedBack, { steer: -1, throttle: 1 }, 0.4, wideOpen).state;

    // The turn went up the screen, so "wider" is further negative.
    expect(letGo.lateralM).toBeLessThan(crossedSoFar);
    expect(stillHeld.lateralM).toBeGreaterThan(letGo.lateralM);
  });

  it('holds the unwind only until the manoeuvre has handed back, then counts it down', () => {
    // Measured from the end of the turn, not from the flip — otherwise a long slide
    // would eat the whole unwind and a short one would leave most of it.
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const held = { steer: -1, turnaroundModifier: true, throttle: 1 };

    let state = cruising(12);
    for (let i = 0; i < Math.round(8 / DT); i++) {
      state = stepVehicle(state, frame(held), model, wideOpen, DT).state;
      /*
       * Nothing is armed before the flip — there is no exit to be part-way through yet
       * — and from the flip on it sits at full value for however long the exit runs.
       */
      const exiting = state.direction.turnaroundSlipRemainingSeconds > 0;
      const flipped = state.facing !== cruising(12).facing;
      if (exiting && flipped) {
        expect(state.direction.turnaroundUnwindSeconds).toBeCloseTo(
          turnaroundExitSeconds(model.ratings.handling, state.gripCoefficient / TURNAROUND_REFERENCE_GRIP),
          5,
        );
      }
    }
    expect(state.direction.turnaroundUnwindSeconds).toBe(0);
  });

  it('keeps the steering axis car-relative throughout — the turn never speaks over it', () => {
    /*
     * An earlier version pinned the axis to the facing it was pressed against for a
     * moment after a turnaround, to stop the car snapping straight. The unwind residual
     * does that job now, and does it without overriding anyone: the axis is plain
     * car-relative at every moment, so the driver can always tighten the line.
     *
     * Checked on cars at speed rather than on one that just turned around, which the
     * manoeuvre leaves too slow to steer at all (`LANE_INTENT_MIN_SPEED_MS`).
     */
    const wideOpen: VehicleEnvironment = { ...DRY, lane: { currentLaneY: 0, lateralMinY: -50, lateralMaxY: 50 } };
    const facingRight = run(cruising(12), { steer: -1 }, 0.5, wideOpen).state;
    const leftward = cruising(12);
    const facingLeft = run(
      {
        ...leftward,
        facing: Facing.Left,
        // Facing is derived from the direction state each tick, so setting only the
        // top-level field would be quietly overwritten straight back to Right.
        direction: { ...leftward.direction, facing: Facing.Left },
        velocityMs: -12,
        wheelAngularVelocity: -leftward.wheelAngularVelocity,
      },
      { steer: -1 },
      0.5,
      wideOpen,
    ).state;
    expect(facingRight.lateralM).toBeLessThan(cruising(12).lateralM);
    expect(facingLeft.lateralM).toBeGreaterThan(cruising(12).lateralM);
  });

  it('abandons the turn if the modifier is released before the flip', () => {
    // Held, not merely triggered. Two seconds of full commitment is far more than the
    // manoeuvre needs, so the only reason it never comes round is the release.
    let state = cruising(12);
    const committed = { steer: -1, turnaroundModifier: true };
    for (let i = 0; i < Math.round(0.3 / DT); i++) {
      state = stepVehicle(state, frame(committed), model, DRY, DT).state;
    }
    expect(state.direction.turnaroundArcRemainingSeconds).toBeGreaterThan(0);

    let flipped = false;
    for (let i = 0; i < Math.round(2 / DT); i++) {
      const result = stepVehicle(state, frame({ steer: 0 }), model, DRY, DT);
      state = result.state;
      if (result.telemetry.facingFlipped) flipped = true;
    }
    expect(flipped).toBe(false);
    expect(state.facing).toBe(cruising(12).facing);
    // Drive is the player's again immediately, not held hostage by a dead manoeuvre.
    expect(state.direction.turnaroundArcRemainingSeconds).toBe(0);
    expect(state.direction.turnaroundSlipRemainingSeconds).toBe(0);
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
    expect(telemetry.shift.carstasyWindow.centreRpm).toBeGreaterThan(0);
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

describe('electronics and governors', () => {
  it('enforces the factory electronic speed limiter and lifts it when ungoverned', () => {
    const start = createVehicleSimState(model, {
      gear: 6,
      clutchEngagement: 1,
      velocityMs: 55,
      wheelAngularVelocity: 55 / model.tyres.radiusM,
    });
    const governed = run(start, { throttle: 1 }, 60, DRY, model).state;
    const governedKph = metresPerSecondToKph(governed.velocityMs);
    expect(governedKph).toBeGreaterThan(220);
    expect(governedKph).toBeLessThanOrEqual(226);

    const ungovernedModel: VehicleModel = {
      ...model,
      engine: { ...model.engine, speedLimiterKph: null },
    };
    const ungoverned = run(start, { throttle: 1 }, 60, DRY, ungovernedModel).state;
    expect(metresPerSecondToKph(ungoverned.velocityMs)).toBeGreaterThan(governedKph + 2);
  });

  it('uses traction control to curb excessive launch wheelspin', () => {
    const noTcsModel: VehicleModel = {
      ...model,
      electronics: { abs: true, tractionControl: false },
    };
    const start = createVehicleSimState(model, { gear: 1, clutchEngagement: 0, engineRpm: 3500 });
    let maxSlipWithTcs = 0;
    let maxSlipWithoutTcs = 0;
    let withTcs = start;
    let withoutTcs = start;

    for (let i = 0; i < 90; i++) {
      withTcs = stepVehicle(withTcs, frame({ throttle: 1 }), model, DRY, DT).state;
      withoutTcs = stepVehicle(withoutTcs, frame({ throttle: 1 }), noTcsModel, DRY, DT).state;
      maxSlipWithTcs = Math.max(maxSlipWithTcs, Math.abs(withTcs.slipRatio));
      maxSlipWithoutTcs = Math.max(maxSlipWithoutTcs, Math.abs(withoutTcs.slipRatio));
    }

    expect(maxSlipWithTcs).toBeLessThan(maxSlipWithoutTcs);
  });

  it('uses ABS to prevent driven-wheel lockup during a panic stop', () => {
    const noAbsModel: VehicleModel = {
      ...model,
      electronics: { abs: false, tractionControl: true },
    };
    const start = createVehicleSimState(model, {
      gear: 3,
      clutchEngagement: 1,
      velocityMs: 30,
      wheelAngularVelocity: 30 / model.tyres.radiusM,
    });
    let worstAbsSlip = 0;
    let worstNoAbsSlip = 0;
    let withAbs = start;
    let withoutAbs = start;

    for (let i = 0; i < 60; i++) {
      withAbs = stepVehicle(withAbs, frame({ brake: 1 }), model, DRY, DT).state;
      withoutAbs = stepVehicle(withoutAbs, frame({ brake: 1 }), noAbsModel, DRY, DT).state;
      worstAbsSlip = Math.min(worstAbsSlip, withAbs.slipRatio);
      worstNoAbsSlip = Math.min(worstNoAbsSlip, withoutAbs.slipRatio);
    }

    // Without ABS the front wheels lock hard toward -1.0; ABS keeps braking slip controlled.
    expect(worstNoAbsSlip).toBeLessThan(-0.4);
    expect(worstAbsSlip).toBeGreaterThan(worstNoAbsSlip);
  });

  it('keeps idle RPM smooth without dropping to 0 when shifting N->1 or N->R at standstill on clutchless boxes', () => {
    for (const type of ['automatic', 'dual_clutch', 'cvt'] as const) {
      const clutchlessModel: VehicleModel = {
        ...model,
        transmission: { ...model.transmission, type },
      };
      // Idle in Neutral at standstill, then shift N -> 1, then N -> R
      let state = createVehicleSimState(clutchlessModel, {
        gear: 0,
        engineRunning: true,
        engineRpm: clutchlessModel.engine.idleRpm,
      });
      state = run(state, {}, 30, DRY, clutchlessModel).state;

      // Shift N -> 1 at standstill
      const toFirst = stepVehicle(state, frame({ shiftUp: true }), clutchlessModel, DRY, DT).state;
      expect(toFirst.gear).toBe(1);
      expect(toFirst.engineRpm).toBeGreaterThan(clutchlessModel.engine.idleRpm * 0.85);
      const settledFirst = run(toFirst, {}, 30, DRY, clutchlessModel).state;
      expect(settledFirst.engineRpm).toBeGreaterThan(clutchlessModel.engine.idleRpm * 0.85);

      // Back to Neutral, then shift N -> R at standstill
      const backNeutral = stepVehicle(
        settledFirst,
        frame({ shiftDown: true }),
        clutchlessModel,
        DRY,
        DT,
      ).state;
      expect(backNeutral.gear).toBe(0);
      const toReverse = stepVehicle(
        backNeutral,
        frame({ shiftDown: true }),
        clutchlessModel,
        DRY,
        DT,
      ).state;
      expect(toReverse.gear).toBe(-1);
      expect(toReverse.engineRpm).toBeGreaterThan(clutchlessModel.engine.idleRpm * 0.85);
    }
  });

  it('coasts down cleanly instead of accelerating when upshifting into tall gears at low speed on clutchless boxes', () => {
    for (const type of ['automatic', 'dual_clutch', 'cvt'] as const) {
      const clutchlessModel: VehicleModel = {
        ...model,
        transmission: { ...model.transmission, type },
      };
      // Rolling at ~10 km/h (~2.78 m/s) in 1st gear with 0% throttle
      const startSpeedMs = 10 / 3.6;
      let state = createVehicleSimState(clutchlessModel, {
        gear: 1,
        engineRunning: true,
        velocityMs: startSpeedMs,
        wheelAngularVelocity: startSpeedMs / clutchlessModel.tyres.radiusM,
        engineRpm: clutchlessModel.engine.idleRpm,
      });

      // Shift up through 2nd..7th (up to available gear count) while coasting off-throttle
      const targetGears = Math.min(7, clutchlessModel.transmission.forwardRatios.length);
      let prevSpeedMs = startSpeedMs;
      for (let g = 2; g <= targetGears; g++) {
        state = stepVehicle(state, frame({ shiftUp: true }), clutchlessModel, DRY, DT).state;
        state = run(state, {}, 0.2, DRY, clutchlessModel).state;
        expect(state.velocityMs).toBeLessThanOrEqual(prevSpeedMs + 1e-6);
        prevSpeedMs = state.velocityMs;
      }

      const speedAfterShifts = state.velocityMs;
      expect(speedAfterShifts).toBeGreaterThan(0);
      const coasted = run(state, {}, 2, DRY, clutchlessModel).state;
      expect(coasted.velocityMs).toBeLessThan(speedAfterShifts);
      expect(coasted.velocityMs).toBeLessThan(startSpeedMs);
      expect(coasted.engineRpm).toBeGreaterThan(clutchlessModel.engine.idleRpm * 0.85);
    }
  });
});
