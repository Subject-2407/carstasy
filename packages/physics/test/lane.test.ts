import { describe, expect, it } from 'vitest';
import { FIXED_TIMESTEP_SECONDS, LANE_SPACING_M } from '@carstasy/game-data';
import { VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { Facing, NEUTRAL_INPUT_FRAME } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import {
  LANE_CHANGE_MAX_SPEED_MS,
  LANE_CHANGE_MIN_SPEED_MS,
  LANE_INTENT_MIN_SPEED_MS,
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

/** Two lanes' worth of carriageway, freely traversable in either direction. */
const twoLanes: VehicleEnvironment = {
  ...DRY_ASPHALT_ENVIRONMENT,
  lane: { currentLaneY: 0, lateralMinY: -LANE_SPACING_M, lateralMaxY: LANE_SPACING_M },
};

/** A single lane with nowhere to go either side. */
const oneLane: VehicleEnvironment = {
  ...DRY_ASPHALT_ENVIRONMENT,
  lane: { currentLaneY: 0, lateralMinY: 0, lateralMaxY: 0 },
};

/** Four lanes, so a single hold has somewhere to keep going. */
const wideRoad: VehicleEnvironment = {
  ...DRY_ASPHALT_ENVIRONMENT,
  lane: { currentLaneY: 0, lateralMinY: 0, lateralMaxY: LANE_SPACING_M * 3 },
};

const frame = (overrides: Partial<InputFrame> = {}): InputFrame => ({
  ...NEUTRAL_INPUT_FRAME,
  ...overrides,
});

describe('laneChangeSpeedMs', () => {
  /** No dynamic traction interaction, so each other factor can be tested in isolation. */
  const noLoad = { longitudinalGripUtilisation: 0 };

  it('scales between its bounds with the handling rating', () => {
    // The rating's second job. Its first is permission, decided in region-schema; this
    // is pace, and it is why a nimble car takes a closing gap that a barge cannot.
    const slow = laneChangeSpeedMs({ handling: 0, velocityMs: CRUISING_MS, ...dry, ...noLoad });
    const quick = laneChangeSpeedMs({ handling: 100, velocityMs: CRUISING_MS, ...dry, ...noLoad });
    expect(slow).toBeCloseTo(LANE_CHANGE_MIN_SPEED_MS, 6);
    expect(quick).toBeCloseTo(LANE_CHANGE_MAX_SPEED_MS, 6);
    expect(
      laneChangeSpeedMs({ handling: 50, velocityMs: CRUISING_MS, ...dry, ...noLoad }),
    ).toBeGreaterThan(slow);
  });

  it('clamps a rating outside 0..100 rather than extrapolating', () => {
    expect(
      laneChangeSpeedMs({ handling: -20, velocityMs: CRUISING_MS, ...dry, ...noLoad }),
    ).toBeCloseTo(LANE_CHANGE_MIN_SPEED_MS, 6);
    expect(
      laneChangeSpeedMs({ handling: 250, velocityMs: CRUISING_MS, ...dry, ...noLoad }),
    ).toBeCloseTo(LANE_CHANGE_MAX_SPEED_MS, 6);
  });

  it('will not let a stationary car crab sideways', () => {
    /*
     * No special case anywhere makes this true — the cap is a fraction of forward
     * speed, however generous the low-speed bonus gets, so at rest it is exactly zero. A
     * car that stops half way across a lane change stops crossing on the same tick.
     */
    expect(laneChangeSpeedMs({ handling: 100, velocityMs: 0, ...dry, ...noLoad })).toBe(0);
  });

  it('turns tighter at a crawl than the flat ratio alone would allow', () => {
    /*
     * The whole point of the low-speed bonus: pulling out of a junction at not much more
     * than walking pace should already reach whatever the car's handling and grip allow,
     * not be throttled down to a sliver of it by the flat ratio. `MAX_LATERAL_TO_FORWARD_
     * RATIO` alone would cap 1 m/s at 0.35 m/s sideways; a real car eases across in a much
     * tighter arc than that at parking speed.
     */
    const crawling = laneChangeSpeedMs({ handling: 42, velocityMs: 1, ...dry, ...noLoad });
    expect(crawling).toBeGreaterThan(1 * MAX_LATERAL_TO_FORWARD_RATIO * 3);
  });

  it('settles back to the flat ratio once the bonus has faded', () => {
    // By ordinary driving speed the bonus is negligible, so nothing about normal or
    // highway-speed lane changes is any different from before this existed.
    const moving = laneChangeSpeedMs({ handling: 42, velocityMs: CRUISING_MS, ...dry, ...noLoad });
    const flatRatioCap = CRUISING_MS * MAX_LATERAL_TO_FORWARD_RATIO;
    expect(moving).toBeLessThan(flatRatioCap * 1.01);
  });

  it('reaches its ceiling at a crawl rather than only once cruising', () => {
    /*
     * The concrete claim, and the one a flat ratio could not make true: a car easing out
     * of a junction at barely more than walking pace already gets everything its
     * handling and grip allow, the same as it would cruising — not a fraction of it. A
     * ceiling shared by both speeds is the *most* "faster at low speed" can ever mean
     * once handling is the thing binding: nothing capped from above can exceed a cap
     * something else already reached, so this is the low speed catching up, not
     * overtaking.
     */
    const fromHandlingAndGrip = LANE_CHANGE_MIN_SPEED_MS + (LANE_CHANGE_MAX_SPEED_MS - LANE_CHANGE_MIN_SPEED_MS) * 0.42;
    const crawling = laneChangeSpeedMs({ handling: 42, velocityMs: 1.5, ...dry, ...noLoad });
    const cruising = laneChangeSpeedMs({ handling: 42, velocityMs: CRUISING_MS, ...dry, ...noLoad });
    expect(crawling).toBeCloseTo(fromHandlingAndGrip, 6);
    expect(crawling).toBeCloseTo(cruising, 6);
  });

  it('slows the crossing as grip falls away', () => {
    // Placing the car precisely is a demand on the tyres like any other, and it takes
    // the *resolved* grip rather than reading the weather a second time (invariant 6).
    const onIce = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      peakFrictionCoefficient: model.tyres.peakFrictionCoefficient * 0.15,
      referenceFrictionCoefficient: model.tyres.peakFrictionCoefficient,
      ...noLoad,
    });
    const onAsphalt = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      ...dry,
      ...noLoad,
    });
    expect(onIce).toBeLessThan(onAsphalt * 0.2);
  });

  it('never exceeds the dry rate when grip is unusually high', () => {
    const grippy = laneChangeSpeedMs({
      handling: 100,
      velocityMs: CRUISING_MS,
      peakFrictionCoefficient: model.tyres.peakFrictionCoefficient * 3,
      referenceFrictionCoefficient: model.tyres.peakFrictionCoefficient,
      ...noLoad,
    });
    expect(grippy).toBeCloseTo(LANE_CHANGE_MAX_SPEED_MS, 6);
  });

  it('blunts the crossing when the tyres are already busy driving or braking', () => {
    /*
     * Cornering and driving/braking share one tyre friction budget. A car already at its
     * longitudinal limit — mid-launch, or braking hard — has less grip left over for a
     * lane change, the same way it would on a real road.
     */
    const idle = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      ...dry,
      longitudinalGripUtilisation: 0,
    });
    const busy = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      ...dry,
      longitudinalGripUtilisation: 1,
    });
    expect(busy).toBeLessThan(idle);
    // Blunted, not blocked: a driver merely accelerating should not find lane changes
    // refused outright.
    expect(busy).toBeGreaterThan(0);
  });

  it('clamps a longitudinal utilisation past 1 rather than granting a bonus back', () => {
    // Already sliding lengthwise is not a state that should ever leave *more* lateral
    // grip than being right at the limit.
    const atLimit = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      ...dry,
      longitudinalGripUtilisation: 1,
    });
    const sliding = laneChangeSpeedMs({
      handling: 42,
      velocityMs: CRUISING_MS,
      ...dry,
      longitudinalGripUtilisation: 2.5,
    });
    expect(sliding).toBeCloseTo(atLimit, 10);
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

describe('crossing the road through the step function', () => {
  const cruising = () =>
    createVehicleSimState(model, { velocityMs: CRUISING_MS, gear: 4, engineRpm: 3000 });

  it('moves while the axis is held and stops exactly where it is released', () => {
    /*
     * The whole point of a band rather than a target: between two lanes is a real place
     * to be. The lane-to-lane version could not represent it — the car was always either
     * on a centreline or on its way to one.
     */
    let state = cruising();
    for (let tick = 0; tick < 30; tick++) {
      state = stepVehicle(state, frame({ steer: 1 }), model, twoLanes, dt).state;
    }

    const stoppedAt = state.lateralM;
    expect(stoppedAt).toBeGreaterThan(0);
    expect(stoppedAt).toBeLessThan(LANE_SPACING_M);

    // Released: it stays put rather than continuing to the next centreline.
    for (let tick = 0; tick < 60; tick++) {
      state = stepVehicle(state, frame(), model, twoLanes, dt).state;
    }
    expect(state.lateralM).toBe(stoppedAt);
    expect(state.targetLateralM).toBe(stoppedAt);
  });

  it('crosses a lane spacing in about a second at the sedan’s handling', () => {
    let state = cruising();
    let ticks = 0;
    while (state.lateralM < LANE_SPACING_M && ticks < 400) {
      state = stepVehicle(state, frame({ steer: 1 }), model, twoLanes, dt).state;
      ticks++;
    }
    expect(state.lateralM).toBeGreaterThanOrEqual(LANE_SPACING_M);
    expect(ticks * dt).toBeGreaterThan(0.6);
    expect(ticks * dt).toBeLessThan(1.6);
  });

  it('moves the same way relative to the driver, whichever way the car faces', () => {
    /*
     * The axis is a steering wheel, not a joystick pointed at the screen: turning it
     * toward yourself always means the same thing to the driver, whichever way the
     * chassis is pointing. That necessarily means the *screen* effect flips once the car
     * has turned around — a wheel does not know which way the world outside is facing,
     * only which way the driver's seat is.
     *
     * `facing` has to be overridden at the top level, not just on `direction.facing`:
     * that inner copy is what `updateDirection` reads and reconciles into the outer one
     * at the end of a tick, but the outer `state.facing` is what a fresh tick's lateral
     * intent is resolved against, matching how the two are always in step outside a
     * hand-built fixture like this one.
     */
    const rightward = createVehicleSimState(model, {
      velocityMs: CRUISING_MS,
      gear: 4,
      engineRpm: 3000,
    });
    const leftward = createVehicleSimState(model, {
      velocityMs: -CRUISING_MS,
      gear: 4,
      engineRpm: 3000,
      facing: Facing.Left,
      direction: { ...rightward.direction, facing: Facing.Left },
    });

    const pressRight = (start: typeof rightward): number =>
      stepVehicle(start, frame({ steer: 1 }), model, twoLanes, dt).state.lateralM;

    // Down the screen facing right, up the screen facing left — the same wheel turn.
    expect(pressRight(rightward)).toBeGreaterThan(0);
    expect(pressRight(leftward)).toBeLessThan(0);
    expect(pressRight(leftward)).toBeCloseTo(-pressRight(rightward), 12);
  });

  it('refuses to go past the edge of the carriageway', () => {
    /*
     * The sim is handed an edge, not a reason. Whoever resolved the road knows whether
     * it was a barrier, a bus lane or the car's handling, and is the one that should
     * tell the player.
     */
    const result = stepVehicle(cruising(), frame({ steer: -1 }), model, oneLane, dt);
    expect(result.telemetry.laneChangeRefused).toBe(true);
    expect(result.telemetry.lateralMovedM).toBe(0);
    expect(result.state.lateralM).toBe(0);
  });

  it('ignores a steering twitch below the intent threshold', () => {
    // The axis is analog and shared with the turnaround, so a nudge must not drift the
    // car across the road.
    const result = stepVehicle(cruising(), frame({ steer: 0.2 }), model, twoLanes, dt);
    expect(result.telemetry.lateralMovedM).toBe(0);
    expect(result.state.lateralM).toBe(0);
  });

  it('eases across on a part-pressed stick', () => {
    // Analog in, analog out: a gamepad half-deflection places the car deliberately.
    const full = stepVehicle(cruising(), frame({ steer: 1 }), model, twoLanes, dt);
    const half = stepVehicle(cruising(), frame({ steer: 0.6 }), model, twoLanes, dt);
    expect(half.telemetry.lateralMovedM).toBeGreaterThan(0);
    expect(half.telemetry.lateralMovedM).toBeLessThan(full.telemetry.lateralMovedM);
  });

  it('holds a direction below the minimum lane-change speed without moving at all', () => {
    // Below walking pace, holding the axis simply does nothing — it is not read as
    // anything else. Turning the car around is a separate, deliberate action now
    // (see `direction.ts`'s `turnaroundModifier`), not something this axis falls back
    // to below some speed.
    const crawling = createVehicleSimState(model, {
      velocityMs: LANE_INTENT_MIN_SPEED_MS - 0.1,
      gear: 1,
      engineRpm: 1200,
    });
    const result = stepVehicle(crawling, frame({ steer: -1 }), model, twoLanes, dt);
    expect(result.telemetry.lateralMovedM).toBe(0);
    expect(result.state.lateralM).toBe(0);
  });

  it('crosses the whole carriageway on one hold', () => {
    // Held means held: the band is the only thing that stops it.
    let state = cruising();
    for (let tick = 0; tick < 600; tick++) {
      state = stepVehicle(state, frame({ steer: 1, throttle: 0.3 }), model, wideRoad, dt).state;
    }
    expect(state.lateralM).toBe(LANE_SPACING_M * 3);
  });

  it('cannot crab sideways while stationary, wherever it stopped', () => {
    /*
     * Exactly at rest the lateral cap is zero, so a parked car cannot shuffle across the
     * road however hard the axis is held. No special case produces this; it falls out of
     * the forward-speed cap — and it is why the turnaround gets the axis at low speed,
     * where a lane change could not happen anyway.
     */
    const halfway = createVehicleSimState(model, {
      velocityMs: 0,
      lateralM: LANE_SPACING_M / 2,
      targetLateralM: LANE_SPACING_M / 2,
    });
    const result = stepVehicle(halfway, frame({ steer: 1, brake: 1, clutch: 1 }), model, twoLanes, dt);
    expect(result.telemetry.lateralSpeedMs).toBe(0);
    expect(result.state.lateralM).toBe(LANE_SPACING_M / 2);
  });

  it('stays put between lanes when the driver brakes mid-crossing', () => {
    /*
     * Straddling two lanes is a position the car can simply hold, which is exactly what
     * the old target-based version could not express: it would either finish the change
     * or resume it the moment the car rolled again.
     */
    let state = createVehicleSimState(model, { velocityMs: 2, gear: 1, engineRpm: 1600 });
    for (let tick = 0; tick < 12; tick++) {
      state = stepVehicle(state, frame({ steer: 1 }), model, twoLanes, dt).state;
    }
    const crossedTo = state.lateralM;
    expect(crossedTo).toBeGreaterThan(0);
    expect(crossedTo).toBeLessThan(LANE_SPACING_M);

    for (let tick = 0; tick < 300; tick++) {
      state = stepVehicle(state, frame({ brake: 1, clutch: 1 }), model, twoLanes, dt).state;
    }

    expect(Math.abs(state.velocityMs)).toBeLessThan(0.01);
    // Released and stopped: it is simply parked there, not part way through anything.
    expect(state.lateralM).toBe(crossedTo);
    expect(state.targetLateralM).toBe(crossedTo);
  });

  it('replays a lane change identically, target included', () => {
    /*
     * The reason `targetLateralM` is in the state and in the hash. A change spans many
     * ticks, so a replay that did not carry the target would abandon every one part
     * way across — and the visible position would still look plausible while doing it.
     */
    const inputs: InputFrame[] = [];
    for (let tick = 0; tick < 90; tick++) {
      inputs.push(frame({ tick, seq: tick, throttle: 0.4, steer: tick >= 5 && tick < 40 ? 1 : tick >= 60 ? -1 : 0 }));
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
