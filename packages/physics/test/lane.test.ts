import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS, LANE_SPACING_M } from '@carstasy/game-data';
import { VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { NEUTRAL_INPUT_FRAME } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import {
  LANE_CHANGE_MAX_SPEED_MS,
  LANE_CHANGE_MIN_SPEED_MS,
  MAX_LATERAL_TO_FORWARD_RATIO,
  laneChangeSpeedMs,
  stepLateral,
} from '../src/lane.js';
import { DRY_ASPHALT_ENVIRONMENT } from '../src/surface.js';
import type { VehicleEnvironment } from '../src/surface.js';
import { createVehicleSimState, hashVehicleSimState } from '../src/state.js';
import { stepVehicle } from '../src/step.js';

const model = VEHICLE_SEDAN_001;
const dt = FIXED_TIMESTEP_SECONDS;

/** Cruising, so the forward-speed cap on lateral motion is not the binding limit. */
const CRUISING_MS = 20;

const dry = {
  peakFrictionCoefficient: model.tyres.peakFrictionCoefficient,
  referenceFrictionCoefficient: model.tyres.peakFrictionCoefficient,
};

/** Two lanes, one spacing apart, with a change available in each direction. */
const twoLanes: VehicleEnvironment = {
  ...DRY_ASPHALT_ENVIRONMENT,
  lane: { currentLaneY: 0, laneUpY: -LANE_SPACING_M, laneDownY: LANE_SPACING_M },
};

const frame = (overrides: Partial<InputFrame> = {}): InputFrame => ({
  ...NEUTRAL_INPUT_FRAME,
  ...overrides,
});

describe('laneChangeSpeedMs', () => {
  it('scales between its bounds with the handling rating', () => {
    // The rating's second job. Its first is permission, decided in region-schema; this
    // is pace, and it is why a nimble car takes a closing gap that a barge cannot.
    const slow = laneChangeSpeedMs({ handling: 0, velocityMs: CRUISING_MS, ...dry });
    const quick = laneChangeSpeedMs({ handling: 100, velocityMs: CRUISING_MS, ...dry });
    expect(slow).toBeCloseTo(LANE_CHANGE_MIN_SPEED_MS, 6);
    expect(quick).toBeCloseTo(LANE_CHANGE_MAX_SPEED_MS, 6);
    expect(laneChangeSpeedMs({ handling: 50, velocityMs: CRUISING_MS, ...dry })).toBeGreaterThan(slow);
  });

  it('clamps a rating outside 0..100 rather than extrapolating', () => {
    expect(laneChangeSpeedMs({ handling: -20, velocityMs: CRUISING_MS, ...dry })).toBeCloseTo(
      LANE_CHANGE_MIN_SPEED_MS,
      6,
    );
    expect(laneChangeSpeedMs({ handling: 250, velocityMs: CRUISING_MS, ...dry })).toBeCloseTo(
      LANE_CHANGE_MAX_SPEED_MS,
      6,
    );
  });

  it('will not let a stationary car crab sideways', () => {
    /*
     * No special case anywhere makes this true — the cap is a fraction of forward
     * speed, so at rest it is zero. A car that stops half way across a lane change
     * stops crossing on the same tick.
     */
    expect(laneChangeSpeedMs({ handling: 100, velocityMs: 0, ...dry })).toBe(0);
  });

  it('eases the crossing at a crawl and stops capping once moving', () => {
    const crawling = laneChangeSpeedMs({ handling: 42, velocityMs: 1, ...dry });
    expect(crawling).toBeCloseTo(MAX_LATERAL_TO_FORWARD_RATIO, 6);

    const moving = laneChangeSpeedMs({ handling: 42, velocityMs: CRUISING_MS, ...dry });
    expect(moving).toBeGreaterThan(crawling);
    expect(moving).toBeLessThan(CRUISING_MS * MAX_LATERAL_TO_FORWARD_RATIO);
  });

  it('slows the crossing as grip falls away', () => {
    // Placing the car precisely is a demand on the tyres like any other, and it takes
    // the *resolved* grip rather than reading the weather a second time (invariant 6).
    const onIce = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      peakFrictionCoefficient: model.tyres.peakFrictionCoefficient * 0.15,
      referenceFrictionCoefficient: model.tyres.peakFrictionCoefficient,
    });
    const onAsphalt = laneChangeSpeedMs({ handling: 42, velocityMs: CRUISING_MS, ...dry });
    expect(onIce).toBeLessThan(onAsphalt * 0.2);
  });

  it('never exceeds the dry rate when grip is unusually high', () => {
    const grippy = laneChangeSpeedMs({
      handling: 100,
      velocityMs: CRUISING_MS,
      peakFrictionCoefficient: model.tyres.peakFrictionCoefficient * 3,
      referenceFrictionCoefficient: model.tyres.peakFrictionCoefficient,
    });
    expect(grippy).toBeCloseTo(LANE_CHANGE_MAX_SPEED_MS, 6);
  });
});

describe('stepLateral', () => {
  it('moves toward the target at the given rate', () => {
    const result = stepLateral(0, 1.25, 1, 0.5);
    expect(result.lateralM).toBeCloseTo(0.5, 10);
    expect(result.arrived).toBe(false);
  });

  it('lands exactly on the target rather than overshooting past it', () => {
    // Overshoot would leave the car a hair outside the lane band, so occupancy would
    // flicker between two lanes at the end of every change.
    const result = stepLateral(1.2, 1.25, 10, 0.5);
    expect(result.lateralM).toBe(1.25);
    expect(result.arrived).toBe(true);
  });

  it('crosses in either direction', () => {
    expect(stepLateral(1.25, 0, 1, 0.25).lateralM).toBeCloseTo(1, 10);
  });

  it('reports arrival when already there', () => {
    expect(stepLateral(2, 2, 5, dt)).toEqual({ lateralM: 2, arrived: true });
  });
});

describe('lane changes through the step function', () => {
  const cruising = () =>
    createVehicleSimState(model, { velocityMs: CRUISING_MS, gear: 4, engineRpm: 3000 });

  it('starts a change on the press and reaches the next lane', () => {
    let state = cruising();
    const started = stepVehicle(state, frame({ laneDown: true }), model, twoLanes, dt);
    expect(started.telemetry.laneChangeStarted).toBe(true);
    expect(started.state.targetLateralM).toBe(LANE_SPACING_M);
    state = started.state;

    let arrivedOn = -1;
    for (let tick = 0; tick < 300; tick++) {
      const result = stepVehicle(state, frame(), model, twoLanes, dt);
      state = result.state;
      if (result.telemetry.laneChangeArrived) {
        arrivedOn = tick;
        break;
      }
    }

    expect(arrivedOn).toBeGreaterThanOrEqual(0);
    expect(state.lateralM).toBe(LANE_SPACING_M);
    // The sedan's 42 handling should cross 1.25 m in roughly a second.
    expect((arrivedOn + 1) * dt).toBeGreaterThan(0.6);
    expect((arrivedOn + 1) * dt).toBeLessThan(1.6);
  });

  it('refuses a change the environment offers nowhere to go', () => {
    /*
     * The sim is handed a `null`, not a reason. Whoever resolved the lane against the
     * region knows whether it was a barrier, a bus lane or the car's handling, and is
     * the one that should tell the player.
     */
    const result = stepVehicle(cruising(), frame({ laneUp: true }), model, DRY_ASPHALT_ENVIRONMENT, dt);
    expect(result.telemetry.laneChangeRefused).toBe(true);
    expect(result.telemetry.laneChangeStarted).toBe(false);
    expect(result.state.lateralM).toBe(0);
  });

  it('ignores both directions pressed at once', () => {
    const result = stepVehicle(cruising(), frame({ laneUp: true, laneDown: true }), model, twoLanes, dt);
    expect(result.telemetry.laneChangeStarted).toBe(false);
    expect(result.state.targetLateralM).toBe(0);
  });

  it('will not retarget a change already in flight', () => {
    /*
     * Letting a second press retarget mid-crossing would let a player walk across a
     * carriageway without ever settling, and every lane passed through would have its
     * limit and its restrictions skipped on the way.
     */
    let state = stepVehicle(cruising(), frame({ laneDown: true }), model, twoLanes, dt).state;
    const interrupted = stepVehicle(state, frame({ laneUp: true }), model, twoLanes, dt);
    expect(interrupted.telemetry.laneChangeStarted).toBe(false);
    expect(interrupted.telemetry.laneChangeRefused).toBe(true);
    expect(interrupted.state.targetLateralM).toBe(LANE_SPACING_M);
  });

  it('cannot cross while stationary, even mid-change', () => {
    // Exactly at rest the lateral cap is zero, so the car sits wherever the change had
    // got to. No special case produces this; it falls out of the forward-speed cap.
    const halfway = createVehicleSimState(model, {
      velocityMs: 0,
      lateralM: LANE_SPACING_M / 2,
      targetLateralM: LANE_SPACING_M,
    });
    const result = stepVehicle(halfway, frame({ brake: 1, clutch: 1 }), model, twoLanes, dt);
    expect(result.telemetry.lateralSpeedMs).toBe(0);
    expect(result.state.lateralM).toBe(LANE_SPACING_M / 2);
    // And the change is not abandoned — it resumes when the car moves again.
    expect(result.state.targetLateralM).toBe(LANE_SPACING_M);
  });

  it('parks part way across when the driver brakes mid-change', () => {
    let state = createVehicleSimState(model, { velocityMs: 0.6, gear: 1, engineRpm: 1200 });
    state = stepVehicle(state, frame({ laneDown: true }), model, twoLanes, dt).state;
    expect(state.targetLateralM).toBe(LANE_SPACING_M);

    for (let tick = 0; tick < 120; tick++) {
      state = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, twoLanes, dt).state;
    }

    expect(Math.abs(state.velocityMs)).toBeLessThan(0.01);
    expect(state.lateralM).toBeGreaterThan(0);
    expect(state.lateralM).toBeLessThan(LANE_SPACING_M);

    // Whatever residual crawl the car has, the crossing has effectively stopped.
    const before = state.lateralM;
    const after = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, twoLanes, dt).state;
    expect(after.lateralM - before).toBeLessThan(1e-4);
  });

  it('replays a lane change identically, target included', () => {
    /*
     * The reason `targetLateralM` is in the state and in the hash. A change spans many
     * ticks, so a replay that did not carry the target would abandon every one part
     * way across — and the visible position would still look plausible while doing it.
     */
    const inputs: InputFrame[] = [];
    for (let tick = 0; tick < 90; tick++) {
      inputs.push(frame({ tick, seq: tick, throttle: 0.4, laneDown: tick === 5, laneUp: tick === 60 }));
    }

    const run = (): string => {
      let state = cruising();
      for (const input of inputs) state = stepVehicle(state, input, model, twoLanes, dt).state;
      return hashVehicleSimState(state);
    };

    expect(run()).toBe(run());
  });

  it('leaves lateral position alone on a single-lane strip', () => {
    // Phase 1's world, and the default: no region, one lane, nothing to change to.
    let state = cruising();
    for (let tick = 0; tick < 60; tick++) {
      state = stepVehicle(state, frame({ throttle: 0.5 }), model, DRY_ASPHALT_ENVIRONMENT, dt).state;
    }
    expect(state.lateralM).toBe(0);
    expect(state.targetLateralM).toBe(0);
  });
});
