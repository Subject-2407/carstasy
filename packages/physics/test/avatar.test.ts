import { describe, expect, it } from 'vitest';
import {
  AVATAR_ENTER_SECONDS,
  AVATAR_EXIT_SECONDS,
  AVATAR_HEIGHT_M,
  AVATAR_HEIGHT_PX,
  AVATAR_INTERACT_SECONDS,
  AVATAR_SPRITE_CONTRACT,
  AVATAR_HEIGHT_PRESETS_M,
  AVATAR_RUN_SPEED_MS,
  AVATAR_RUN_STRIDE_M,
  AVATAR_STRIDE_M,
  AVATAR_WALK_SPEED_MS,
  FIXED_TIMESTEP_SECONDS,
  PIXELS_PER_METER,
  getVehicleSpriteContract,
} from '@carstasy/game-data';
import { Facing, NEUTRAL_INPUT_FRAME, PlayerState, SeatRole } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import {
  OPEN_PAVEMENT_ENVIRONMENT,
  createAvatarSimState,
  hashAvatarSimState,
  isInTransition,
  isOnFoot,
  isRiding,
  isRunningPace,
  stepAvatar,
  stepAvatarSequence,
  strideAt,
} from '../src/avatar.js';
import type { AvatarEnvironment, AvatarSimState } from '../src/avatar.js';

const dt = FIXED_TIMESTEP_SECONDS;
const frame = (overrides: Partial<InputFrame> = {}): InputFrame => ({
  ...NEUTRAL_INPUT_FRAME,
  ...overrides,
});

/** Walk for a while, returning the state and whether a footfall ever landed. */
function walkFor(
  ticks: number,
  input: Partial<InputFrame>,
  start: AvatarSimState = createAvatarSimState(),
  environment: AvatarEnvironment = OPEN_PAVEMENT_ENVIRONMENT,
): { state: AvatarSimState; footfalls: number } {
  let state = start;
  let footfalls = 0;
  for (let tick = 0; tick < ticks; tick++) {
    const result = stepAvatar(state, frame(input), environment, dt);
    state = result.state;
    if (result.telemetry.footfall) footfalls++;
  }
  return { state, footfalls };
}

describe('avatar scale', () => {
  it('is 112 native pixels, scale-true against the car', () => {
    /*
     * The number the whole avatar art set is authored against, and it is derived, not
     * chosen: 1.75 m at the canonical 64 px/m. The Seiran's body is 93 px, so a person
     * standing beside it clears the roof by nineteen pixels — exactly as they do in life.
     */
    expect(AVATAR_HEIGHT_PX).toBe(112);
    expect(AVATAR_HEIGHT_M * PIXELS_PER_METER).toBe(AVATAR_HEIGHT_PX);

    const sedan = getVehicleSpriteContract('sedan');
    const sedanBodyPx = Math.round(1.45 * PIXELS_PER_METER);
    expect(AVATAR_HEIGHT_PX - sedanBodyPx).toBe(19);
    expect(sedan.originY).toBeGreaterThan(0);
  });

  it('draws every frame on one canvas with room for the tallest person in a hat', () => {
    expect(AVATAR_SPRITE_CONTRACT.canvasWidth).toBe(128);
    expect(AVATAR_SPRITE_CONTRACT.canvasHeight).toBe(160);
    expect(AVATAR_SPRITE_CONTRACT.originX).toBe(AVATAR_SPRITE_CONTRACT.canvasWidth / 2);
    // The tallest preset plus a beanie still fits above the contact line.
    const tallest = Math.max(...AVATAR_HEIGHT_PRESETS_M) * PIXELS_PER_METER;
    expect(AVATAR_SPRITE_CONTRACT.originY - tallest).toBeGreaterThan(20);
    // Rows below the origin for the contact shadow.
    expect(AVATAR_SPRITE_CONTRACT.canvasHeight - AVATAR_SPRITE_CONTRACT.originY).toBe(8);
  });
});

describe('jogging', () => {
  it('reaches jogging pace with the sprint held, and eases back to a walk when it is let go', () => {
    const running = walkFor(90, { walk: 1, sprint: true }).state;
    expect(running.velocityMs).toBeCloseTo(AVATAR_RUN_SPEED_MS, 6);
    expect(isRunningPace(running.velocityMs)).toBe(true);
    const easing = walkFor(90, { walk: 1 }, running).state;
    expect(easing.velocityMs).toBeCloseTo(AVATAR_WALK_SPEED_MS, 6);
    expect(isRunningPace(easing.velocityMs)).toBe(false);
  });

  it('does nothing without a direction: the sprint is a gait, not a push', () => {
    const { state } = walkFor(60, { sprint: true });
    expect(state.velocityMs).toBe(0);
    expect(state.state).toBe(PlayerState.Idle);
  });

  it('lengthens the stride with pace, so the cycle keeps up with the ground', () => {
    expect(strideAt(0)).toBe(AVATAR_STRIDE_M);
    expect(strideAt(AVATAR_WALK_SPEED_MS)).toBe(AVATAR_STRIDE_M);
    expect(strideAt(AVATAR_RUN_SPEED_MS)).toBe(AVATAR_RUN_STRIDE_M);
    const mid = strideAt((AVATAR_WALK_SPEED_MS + AVATAR_RUN_SPEED_MS) / 2);
    expect(mid).toBeGreaterThan(AVATAR_STRIDE_M);
    expect(mid).toBeLessThan(AVATAR_RUN_STRIDE_M);
    // Steps per second at a run stay human: fewer than twice the walk's cadence.
    const walkCadence = AVATAR_WALK_SPEED_MS / AVATAR_STRIDE_M;
    const runCadence = AVATAR_RUN_SPEED_MS / AVATAR_RUN_STRIDE_M;
    expect(runCadence).toBeLessThan(walkCadence * 2);
  });

  it('is ignored while driving, where the same key is the clutch', () => {
    const driving = createAvatarSimState({ state: PlayerState.Driving, vehicleId: 'car', seatRole: SeatRole.Driver });
    const { state } = walkFor(30, { walk: 1, sprint: true }, driving);
    expect(state.velocityMs).toBe(0);
    expect(state.positionM).toBe(0);
  });

  it('replays identically', () => {
    const inputs = Array.from({ length: 240 }, (_, tick) =>
      frame({ tick, walk: tick < 200 ? 1 : 0, sprint: tick >= 40 && tick < 160, walkDepth: tick % 50 < 10 ? 1 : 0 }),
    );
    const band: AvatarEnvironment = { ...OPEN_PAVEMENT_ENVIRONMENT, depthMinM: -3, depthMaxM: 3 };
    const a = stepAvatarSequence(createAvatarSimState(), inputs, band, dt);
    const b = stepAvatarSequence(createAvatarSimState(), inputs, band, dt);
    expect(hashAvatarSimState(a)).toBe(hashAvatarSimState(b));
  });
});

describe('walking', () => {
  it('accelerates to walking pace and holds it', () => {
    const { state } = walkFor(60, { walk: 1 });
    expect(state.velocityMs).toBeCloseTo(AVATAR_WALK_SPEED_MS, 6);
    expect(state.state).toBe(PlayerState.Walking);
    expect(state.positionM).toBeGreaterThan(0.9);
  });

  it('reaches pace in about a fifth of a second', () => {
    // Brisk on purpose. Nobody has ever wanted a run-up to walk.
    const { state } = walkFor(12, { walk: 1 });
    expect(state.velocityMs).toBeCloseTo(AVATAR_WALK_SPEED_MS, 6);
  });

  it('comes to a stop and returns to idle when the key is let go', () => {
    const walking = walkFor(60, { walk: 1 }).state;
    const { state } = walkFor(30, {}, walking);
    expect(state.velocityMs).toBe(0);
    expect(state.state).toBe(PlayerState.Idle);
  });

  it('ignores a stick barely off centre', () => {
    const { state } = walkFor(30, { walk: 0.05 });
    expect(state.state).toBe(PlayerState.Idle);
    expect(state.positionM).toBe(0);
  });

  it('turns on intent rather than on velocity', () => {
    /*
     * An avatar told to walk left while still drifting right must face left *now*.
     * Turning on velocity leaves them facing the old way for a few frames, which reads
     * as the character ignoring the player.
     */
    const walking = walkFor(60, { walk: 1 }).state;
    expect(walking.facing).toBe(Facing.Right);
    const turned = stepAvatar(walking, frame({ walk: -1 }), OPEN_PAVEMENT_ENVIRONMENT, dt).state;
    expect(turned.facing).toBe(Facing.Left);
    expect(turned.velocityMs).toBeGreaterThan(0);
  });

  it('advances the walk cycle by distance, not by time', () => {
    /*
     * A cycle on a timer slides its feet whenever the avatar is below full pace, and
     * accelerating away from standing is exactly where that reads worst. Half pace has
     * to produce half the cycle.
     */
    const full = walkFor(120, { walk: 1 }).footfalls;
    const half = walkFor(120, { walk: 0.5 }).footfalls;
    expect(full).toBeGreaterThan(0);
    expect(half / full).toBeGreaterThan(0.4);
    expect(half / full).toBeLessThan(0.6);
  });

  it('lands no footfall while standing still', () => {
    expect(walkFor(60, {}).footfalls).toBe(0);
  });

  it('stays inside the surface it is standing on', () => {
    // The pedestrian counterpart of a lane band: the surface itself is the constraint,
    // so walking a street needs no collision geometry along it.
    const bounded: AvatarEnvironment = {
      ...OPEN_PAVEMENT_ENVIRONMENT,
      surfaceMinM: -2,
      surfaceMaxM: 5,
    };
    expect(walkFor(600, { walk: 1 }, createAvatarSimState(), bounded).state.positionM).toBe(5);
    expect(walkFor(600, { walk: -1 }, createAvatarSimState(), bounded).state.positionM).toBe(-2);
  });

  it('moves across the scene from a standstill, unlike a vehicle', () => {
    // People can step sideways without moving forward first, so there is no
    // forward-speed cap here — the one that stops a car crabbing.
    const band: AvatarEnvironment = {
      ...OPEN_PAVEMENT_ENVIRONMENT,
      depthMinM: -3,
      depthMaxM: 3,
    };
    let state = createAvatarSimState();
    for (let tick = 0; tick < 300; tick++) {
      state = stepAvatar(state, frame({ walkDepth: -1 }), band, dt).state;
    }
    // A held axis glides all the way to the far edge of the walkable band and stops.
    expect(state.lateralM).toBe(-3);
  });

  it('glides rather than hopping, so releasing stops it where it stands', () => {
    /*
     * The behaviour a held axis buys over the edge signal this used to be: a player can
     * stand in the middle of the road. With a hop there was no such position to be in.
     */
    const band: AvatarEnvironment = {
      ...OPEN_PAVEMENT_ENVIRONMENT,
      depthMinM: -3,
      depthMaxM: 3,
    };
    let state = createAvatarSimState();
    for (let tick = 0; tick < 30; tick++) {
      state = stepAvatar(state, frame({ walkDepth: 1 }), band, dt).state;
    }
    const released = stepAvatar(state, frame(), band, dt).state;

    expect(state.lateralM).toBeGreaterThan(0);
    expect(state.lateralM).toBeLessThan(3);
    expect(released.lateralM).toBe(state.lateralM);
    // Nothing is in flight, so nothing keeps moving after the key comes up.
    expect(released.targetLateralM).toBe(released.lateralM);
  });

  it('walks the cycle on total distance, so crossing a road animates too', () => {
    /*
     * A cycle advanced on x alone leaves an avatar walking straight across the road
     * sliding along on frozen feet — the one direction of travel with no animation.
     */
    const band: AvatarEnvironment = {
      ...OPEN_PAVEMENT_ENVIRONMENT,
      depthMinM: -3,
      depthMaxM: 3,
    };
    let state = createAvatarSimState();
    let footfalls = 0;
    for (let tick = 0; tick < 120; tick++) {
      const result = stepAvatar(state, frame({ walkDepth: 1 }), band, dt);
      state = result.state;
      if (result.telemetry.footfall) footfalls++;
    }

    expect(state.state).toBe(PlayerState.Walking);
    expect(footfalls).toBeGreaterThan(0);
  });

  it('does not move in depth where there is nowhere to go', () => {
    const state = stepAvatar(
      createAvatarSimState(),
      frame({ walkDepth: 1 }),
      OPEN_PAVEMENT_ENVIRONMENT,
      dt,
    ).state;
    expect(state.lateralM).toBe(0);
    expect(state.targetLateralM).toBe(0);
  });
});

describe('the state machine', () => {
  const nextToCar: AvatarEnvironment = {
    ...OPEN_PAVEMENT_ENVIRONMENT,
    vehicleInReach: 'vehicle_1',
    seatInReach: SeatRole.Driver,
    disembarkM: 4,
    disembarkY: -3,
  };

  const atDoor: AvatarEnvironment = {
    ...OPEN_PAVEMENT_ENVIRONMENT,
    interiorInReach: 'interior_garage',
    disembarkM: 12,
    disembarkY: -3,
  };

  it('classifies states into on foot, riding and mid-transition', () => {
    expect(isOnFoot(PlayerState.Idle)).toBe(true);
    expect(isOnFoot(PlayerState.Walking)).toBe(true);
    expect(isRiding(PlayerState.Driving)).toBe(true);
    expect(isRiding(PlayerState.Passenger)).toBe(true);
    expect(isInTransition(PlayerState.Entering)).toBe(true);
    expect(isInTransition(PlayerState.Exiting)).toBe(true);
    expect(isInTransition(PlayerState.Interacting)).toBe(true);
    expect(isInTransition(PlayerState.Idle)).toBe(false);
  });

  it('gets into a car through the entering state, not straight into the seat', () => {
    const entering = stepAvatar(createAvatarSimState(), frame({ interact: true }), nextToCar, dt);
    expect(entering.state.state).toBe(PlayerState.Entering);
    expect(entering.state.vehicleId).toBe('vehicle_1');
    expect(entering.state.seatRole).toBe(SeatRole.Driver);
    expect(entering.telemetry.enteredVehicle).toBe(false);

    let state = entering.state;
    let seated = false;
    for (let tick = 0; tick < Math.ceil(AVATAR_ENTER_SECONDS / dt) + 2; tick++) {
      const result = stepAvatar(state, frame(), nextToCar, dt);
      state = result.state;
      if (result.telemetry.enteredVehicle) seated = true;
    }
    expect(seated).toBe(true);
    expect(state.state).toBe(PlayerState.Driving);
  });

  it('takes a passenger seat when that is what is offered', () => {
    const asPassenger: AvatarEnvironment = { ...nextToCar, seatInReach: SeatRole.Passenger };
    let state = stepAvatar(createAvatarSimState(), frame({ interact: true }), asPassenger, dt).state;
    for (let tick = 0; tick < 60; tick++) state = stepAvatar(state, frame(), asPassenger, dt).state;
    expect(state.state).toBe(PlayerState.Passenger);
  });

  it('accepts no intent at all while a transition is running', () => {
    /*
     * The reason these are states rather than flags on the side. A player must not be
     * able to walk away from a door halfway through opening it and still end up
     * inside, nor steer a car they are still climbing into.
     */
    let state = stepAvatar(createAvatarSimState(), frame({ interact: true }), nextToCar, dt).state;
    const midway = stepAvatar(state, frame({ walk: 1, walkDepth: -1, interact: true }), nextToCar, dt);
    expect(midway.state.state).toBe(PlayerState.Entering);
    expect(midway.state.positionM).toBe(0);
    expect(midway.state.velocityMs).toBe(0);
    expect(midway.state.targetLateralM).toBe(0);
    state = midway.state;
  });

  it('gets out where the environment puts them down, not where the car is', () => {
    // Where you end up is a property of the door you came out of, not of the animation.
    let state = createAvatarSimState({
      state: PlayerState.Driving,
      vehicleId: 'vehicle_1',
      seatRole: SeatRole.Driver,
      positionM: 400,
    });
    state = stepAvatar(state, frame({ interact: true }), nextToCar, dt).state;
    expect(state.state).toBe(PlayerState.Exiting);

    let out = false;
    for (let tick = 0; tick < Math.ceil(AVATAR_EXIT_SECONDS / dt) + 2; tick++) {
      const result = stepAvatar(state, frame(), nextToCar, dt);
      state = result.state;
      if (result.telemetry.exitedVehicle) out = true;
    }
    expect(out).toBe(true);
    expect(state.state).toBe(PlayerState.Idle);
    expect(state.vehicleId).toBeNull();
    expect(state.seatRole).toBeNull();
    expect(state.positionM).toBe(4);
    expect(state.lateralM).toBe(-3);
  });

  it('goes through a door into an interior', () => {
    let state = stepAvatar(createAvatarSimState(), frame({ interact: true }), atDoor, dt).state;
    expect(state.state).toBe(PlayerState.Interacting);
    expect(state.interiorId).toBe('interior_garage');

    let inside = false;
    for (let tick = 0; tick < Math.ceil(AVATAR_INTERACT_SECONDS / dt) + 2; tick++) {
      const result = stepAvatar(state, frame(), atDoor, dt);
      state = result.state;
      if (result.telemetry.enteredInterior) inside = true;
    }
    expect(inside).toBe(true);
    expect(state.state).toBe(PlayerState.InInterior);
  });

  it('will not leave an interior away from its door', () => {
    /*
     * The prompt and the action have to agree. Without this the player is told there is
     * nothing to do in the middle of the room and can still teleport onto the street by
     * pressing the button anyway — which is worse than either behaviour on its own,
     * because it teaches that the prompt is not to be trusted.
     */
    const inside = createAvatarSimState({
      state: PlayerState.InInterior,
      interiorId: 'interior_garage',
    });
    const away: AvatarEnvironment = { ...atDoor, exitInReach: false };

    const refused = stepAvatar(inside, frame({ interact: true }), away, dt);
    expect(refused.state.state).toBe(PlayerState.InInterior);
    expect(refused.telemetry.interactionRefused).toBe(true);

    const allowed = stepAvatar(inside, frame({ interact: true }), { ...atDoor, exitInReach: true }, dt);
    expect(allowed.state.state).toBe(PlayerState.Exiting);
  });

  it('always lets a player out of a car, whatever the environment says', () => {
    // You can always get out of a car. `exitInReach` defaults to true for exactly that.
    const riding = createAvatarSimState({
      state: PlayerState.Driving,
      vehicleId: 'vehicle_1',
      seatRole: SeatRole.Driver,
    });
    const result = stepAvatar(riding, frame({ interact: true }), OPEN_PAVEMENT_ENVIRONMENT, dt);
    expect(result.state.state).toBe(PlayerState.Exiting);
  });

  it('comes back out of an interior onto a surface', () => {
    let state = createAvatarSimState({
      state: PlayerState.InInterior,
      interiorId: 'interior_garage',
    });
    state = stepAvatar(state, frame({ interact: true }), atDoor, dt).state;
    expect(state.state).toBe(PlayerState.Exiting);

    let out = false;
    for (let tick = 0; tick < 60; tick++) {
      const result = stepAvatar(state, frame(), atDoor, dt);
      state = result.state;
      if (result.telemetry.exitedInterior) out = true;
    }
    expect(out).toBe(true);
    expect(state.state).toBe(PlayerState.Idle);
    expect(state.interiorId).toBeNull();
    expect(state.positionM).toBe(12);
  });

  it('reports an interaction with nothing to interact with', () => {
    const result = stepAvatar(
      createAvatarSimState(),
      frame({ interact: true }),
      OPEN_PAVEMENT_ENVIRONMENT,
      dt,
    );
    expect(result.telemetry.interactionRefused).toBe(true);
    expect(result.state.state).toBe(PlayerState.Idle);
  });

  it('prefers a car to a door when both are in reach', () => {
    // Standing between a parked car and a shop front, pressing use should get you into
    // the car — it is the thing you were walking to, and the door is not going anywhere.
    const both: AvatarEnvironment = { ...nextToCar, interiorInReach: 'interior_shop' };
    const result = stepAvatar(createAvatarSimState(), frame({ interact: true }), both, dt);
    expect(result.state.state).toBe(PlayerState.Entering);
    expect(result.state.interiorId).toBeNull();
  });

  it('does not walk while riding', () => {
    const riding = createAvatarSimState({
      state: PlayerState.Driving,
      vehicleId: 'vehicle_1',
      seatRole: SeatRole.Driver,
    });
    const result = stepAvatar(riding, frame({ walk: 1 }), nextToCar, dt);
    expect(result.state.positionM).toBe(0);
    expect(result.state.velocityMs).toBe(0);
    expect(result.state.state).toBe(PlayerState.Driving);
  });
});

describe('determinism', () => {
  it('replays an identical input stream to an identical state', () => {
    const nextToCar: AvatarEnvironment = {
      ...OPEN_PAVEMENT_ENVIRONMENT,
      surfaceMinM: -50,
      surfaceMaxM: 50,
      depthMinM: -3,
      depthMaxM: 3,
      vehicleInReach: 'vehicle_1',
      seatInReach: SeatRole.Driver,
      disembarkM: 4,
      disembarkY: -3,
    };

    const inputs: InputFrame[] = [];
    for (let tick = 0; tick < 240; tick++) {
      inputs.push(
        frame({
          tick,
          seq: tick,
          walk: tick < 60 ? 1 : tick < 90 ? -0.4 : 0,
          walkDepth: tick >= 100 && tick < 140 ? -1 : 0,
          interact: tick === 150 || tick === 200,
        }),
      );
    }

    const run = (): string =>
      hashAvatarSimState(stepAvatarSequence(createAvatarSimState(), inputs, nextToCar, dt));

    expect(run()).toBe(run());
  });

  it('hashes the transition timer, so a half-open door replays as one', () => {
    const atDoor: AvatarEnvironment = {
      ...OPEN_PAVEMENT_ENVIRONMENT,
      interiorInReach: 'interior_garage',
    };
    const opening = stepAvatar(createAvatarSimState(), frame({ interact: true }), atDoor, dt).state;
    const halfway = stepAvatar(opening, frame(), atDoor, dt).state;
    expect(hashAvatarSimState(opening)).not.toBe(hashAvatarSimState(halfway));
  });
});
