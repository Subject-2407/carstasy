/**
 * The avatar: walking, and the state machine around it (P2-T6, SRS §10, §22.2).
 *
 * Lives in the physics package for the same reason the vehicle does. A player on foot
 * is predicted on the client and arbitrated on the server, so the two have to reach
 * the same answer from the same inputs — which means no wall clock, no randomness, and
 * a step that is a pure function of `(state, input, environment)`.
 *
 * The state machine is the substance here. A player is idle, walking, getting into a
 * car, driving, riding, getting out, using something, or inside a building, and every
 * transition between those is either an input at a moment when it is allowed or a
 * timer running out. Making the timed transitions *states* rather than booleans on the
 * side is what stops a player steering a car they are still climbing into, or walking
 * away from a door mid-animation and arriving inside anyway.
 *
 * Like the vehicle, this is told resolved answers rather than a world to search. The
 * environment says how far the surface extends, where a step sideways would land, and
 * whether anything is in reach — never a region to look through.
 */

import {
  AVATAR_ACCELERATION_MS2,
  AVATAR_ENTER_SECONDS,
  AVATAR_EXIT_SECONDS,
  AVATAR_INTERACT_SECONDS,
  AVATAR_LATERAL_SPEED_MS,
  AVATAR_RUN_LATERAL_SCALE,
  AVATAR_RUN_SPEED_MS,
  AVATAR_RUN_STRIDE_M,
  AVATAR_STRIDE_M,
  AVATAR_WALK_SPEED_MS,
  FIXED_TIMESTEP_SECONDS,
} from '@carstasy/game-data';
import { Facing, PlayerState, SeatRole } from '@carstasy/shared-types';
import type { InputFrame, InteriorId, VehicleId } from '@carstasy/shared-types';
import { createStateHasher, moveTowards, normalizeZero } from '@carstasy/utilities';

/** Walk input below this counts as letting go. */
const WALK_DEADZONE = 0.08;

/**
 * The avatar's own simulation state.
 *
 * Deliberately not `PlayerDynamicState` plus extras the way the vehicle does it: the
 * broadcast state is per *player*, and an avatar is one of the two bodies a player can
 * be driving. `toPlayerDynamicState` projects one onto the other.
 */
export interface AvatarSimState {
  /** World x, metres. */
  positionM: number;
  /** World y — which pavement or lane the avatar is standing on, metres. */
  lateralM: number;
  /** Elevation above the ground plane, metres. */
  altitudeM: number;
  /** Signed walking speed along x, m/s. */
  velocityMs: number;
  facing: Facing;

  state: PlayerState;
  /**
   * Seconds left in a timed transition.
   *
   * Zero in every state that is not one. Carried in the state, not in a timer beside
   * it, because a replay has to reproduce a half-finished door animation exactly.
   */
  transitionRemainingSeconds: number;
  /** Where the avatar is heading when a sideways step is in flight. */
  targetLateralM: number;

  /** The vehicle being entered, occupied, or just left. */
  vehicleId: VehicleId | null;
  seatRole: SeatRole | null;
  interiorId: InteriorId | null;

  /**
   * Walk cycle position, `0..1`.
   *
   * Advanced by *distance*, not by time. A cycle driven by a timer slides its feet
   * whenever the avatar is not at full pace, and the moment of acceleration away from
   * standing is exactly where that reads worst.
   */
  walkPhase: number;

  /** Ticks simulated. The sim clock — never a wall clock. */
  tick: number;
}

/**
 * What the avatar can see around it, already resolved.
 *
 * Everything here is an answer, not a thing to search. `vehicleInReach` is `null` for
 * every reason there might not be a car to get into, and the avatar neither knows nor
 * needs to know which.
 */
export interface AvatarEnvironment {
  /** Extent of the surface the avatar is on, world metres. */
  surfaceMinM: number;
  surfaceMaxM: number;
  /**
   * How far across the depth of the scene the avatar may walk, world metres.
   *
   * A band rather than a pair of destinations, because moving in depth is a glide and
   * not a hop: the caller resolves which stretch of pavement, crossing and carriageway
   * is walkable at this x, and the avatar moves freely within it. `null` on either side
   * pins the avatar to where it stands — an interior, or a surface with nowhere to go.
   */
  depthMinM: number | null;
  depthMaxM: number | null;
  /** A vehicle close enough to get into, or `null`. */
  vehicleInReach: VehicleId | null;
  /** Seat that vehicle would offer, when one is in reach. */
  seatInReach: SeatRole | null;
  /** A door close enough to use, or `null`. */
  interiorInReach: InteriorId | null;
  /**
   * Whether there is a way out of wherever the avatar currently is.
   *
   * Defaults to true, which is right for a vehicle: you can always get out of a car.
   * An interior sets it false away from its door, so pressing use in the middle of a
   * room does nothing — without it the prompt and the action disagree, and a player
   * who has been told there is nothing to do here can still teleport onto the street
   * by pressing the button anyway.
   */
  exitInReach?: boolean;
  /** Where the avatar is put down when leaving a vehicle or an interior, world metres. */
  disembarkM: number | null;
  disembarkY: number | null;
}

/** An open pavement with nothing on it. The simplest environment there is. */
export const OPEN_PAVEMENT_ENVIRONMENT: Readonly<AvatarEnvironment> = Object.freeze({
  surfaceMinM: Number.NEGATIVE_INFINITY,
  surfaceMaxM: Number.POSITIVE_INFINITY,
  depthMinM: null,
  depthMaxM: null,
  vehicleInReach: null,
  seatInReach: null,
  interiorInReach: null,
  exitInReach: true,
  disembarkM: null,
  disembarkY: null,
});

export interface AvatarTelemetry {
  /** Set on the tick a state change happened, with what it changed to. */
  stateChanged: boolean;
  enteredVehicle: boolean;
  exitedVehicle: boolean;
  enteredInterior: boolean;
  exitedInterior: boolean;
  /** Set when an interaction was asked for and there was nothing to interact with. */
  interactionRefused: boolean;
  /** Set on the tick a footfall lands, for the step sound. */
  footfall: boolean;
}

export interface AvatarStepResult {
  state: AvatarSimState;
  telemetry: AvatarTelemetry;
}

/** A player standing still on a pavement, facing right. */
export function createAvatarSimState(overrides: Partial<AvatarSimState> = {}): AvatarSimState {
  return {
    positionM: 0,
    lateralM: 0,
    altitudeM: 0,
    velocityMs: 0,
    facing: Facing.Right,
    state: PlayerState.Idle,
    transitionRemainingSeconds: 0,
    targetLateralM: 0,
    vehicleId: null,
    seatRole: null,
    interiorId: null,
    walkPhase: 0,
    tick: 0,
    ...overrides,
  };
}

export function cloneAvatarSimState(state: AvatarSimState): AvatarSimState {
  return { ...state };
}

/** States in which the avatar's own body is what moves. */
export function isOnFoot(state: PlayerState): boolean {
  return state === PlayerState.Idle || state === PlayerState.Walking;
}

/** States in which the avatar is inside a vehicle. */
export function isRiding(state: PlayerState): boolean {
  return state === PlayerState.Driving || state === PlayerState.Passenger;
}

/**
 * States that finish on a timer rather than on an input.
 *
 * The reason these are states and not flags: while one is running the avatar accepts
 * no new intent at all, so a player cannot walk away from a door halfway through
 * opening it and still end up inside.
 */
export function isInTransition(state: PlayerState): boolean {
  return (
    state === PlayerState.Entering ||
    state === PlayerState.Exiting ||
    state === PlayerState.Interacting
  );
}

/** How long a transition into a given state lasts, seconds. */
function transitionSeconds(state: PlayerState): number {
  if (state === PlayerState.Entering) return AVATAR_ENTER_SECONDS;
  if (state === PlayerState.Exiting) return AVATAR_EXIT_SECONDS;
  if (state === PlayerState.Interacting) return AVATAR_INTERACT_SECONDS;
  return 0;
}

/**
 * Stride length at a speed, metres.
 *
 * A walk's stride up to walking pace, a run's at running pace, and a straight line between
 * them — so the cycle keeps pace with the ground through the change of gait instead of
 * the feet skating while the avatar speeds up.
 */
export function strideAt(speedMs: number): number {
  if (speedMs <= AVATAR_WALK_SPEED_MS) return AVATAR_STRIDE_M;
  if (speedMs >= AVATAR_RUN_SPEED_MS) return AVATAR_RUN_STRIDE_M;
  const t = (speedMs - AVATAR_WALK_SPEED_MS) / (AVATAR_RUN_SPEED_MS - AVATAR_WALK_SPEED_MS);
  return AVATAR_STRIDE_M + (AVATAR_RUN_STRIDE_M - AVATAR_STRIDE_M) * t;
}

/**
 * Whether an avatar moving at this speed is running rather than walking — the renderer's
 * question, answered here so there is one threshold, halfway between the two paces.
 */
export function isRunningPace(speedMs: number): boolean {
  return speedMs > (AVATAR_WALK_SPEED_MS + AVATAR_RUN_SPEED_MS) / 2;
}

/** Advance the walk cycle by the distance covered, and report a footfall. */
function advanceWalkCycle(phase: number, distanceM: number, strideM: number): { phase: number; footfall: boolean } {
  if (distanceM === 0) return { phase, footfall: false };
  const next = phase + Math.abs(distanceM) / strideM;
  // Two footfalls per stride: one per foot.
  const footfall = Math.floor(next * 2) > Math.floor(phase * 2);
  return { phase: next % 1, footfall };
}

/** One tick of avatar simulation. Pure: everything read is an argument. */
export function stepAvatar(
  previous: AvatarSimState,
  input: InputFrame,
  environment: AvatarEnvironment,
  deltaSeconds: number = FIXED_TIMESTEP_SECONDS,
): AvatarStepResult {
  const state = cloneAvatarSimState(previous);
  const dt = deltaSeconds;
  const before = state.state;

  const telemetry: AvatarTelemetry = {
    stateChanged: false,
    enteredVehicle: false,
    exitedVehicle: false,
    enteredInterior: false,
    exitedInterior: false,
    interactionRefused: false,
    footfall: false,
  };

  // --- 1. Finish a transition that is already running -----------------------

  if (isInTransition(state.state)) {
    state.transitionRemainingSeconds -= dt;
    state.velocityMs = 0;

    if (state.transitionRemainingSeconds <= 0) {
      state.transitionRemainingSeconds = 0;

      if (state.state === PlayerState.Entering) {
        state.state = state.seatRole === SeatRole.Driver ? PlayerState.Driving : PlayerState.Passenger;
        telemetry.enteredVehicle = true;
      } else if (state.state === PlayerState.Exiting) {
        /*
         * Leaving covers two departures: out of a car, and out of a building. Both put
         * the avatar back on a surface at a place the environment chose, because where
         * you end up is a property of the door you came out of, not of the animation.
         */
        if (state.interiorId !== null) telemetry.exitedInterior = true;
        else telemetry.exitedVehicle = true;
        state.vehicleId = null;
        state.seatRole = null;
        state.interiorId = null;
        if (environment.disembarkM !== null) state.positionM = environment.disembarkM;
        if (environment.disembarkY !== null) {
          state.lateralM = environment.disembarkY;
          state.targetLateralM = environment.disembarkY;
        }
        state.state = PlayerState.Idle;
      } else {
        // An interaction that opened a door leaves the avatar inside it.
        if (state.interiorId !== null) {
          state.state = PlayerState.InInterior;
          telemetry.enteredInterior = true;
        } else {
          state.state = PlayerState.Idle;
        }
      }
    }

    state.tick = previous.tick + 1;
    telemetry.stateChanged = state.state !== before;
    return { state, telemetry };
  }

  // --- 2. Interaction intent ------------------------------------------------

  if (input.interact) {
    if (isRiding(state.state)) {
      state.state = PlayerState.Exiting;
      state.transitionRemainingSeconds = transitionSeconds(PlayerState.Exiting);
    } else if (state.state === PlayerState.InInterior) {
      if (environment.exitInReach ?? true) {
        state.state = PlayerState.Exiting;
        state.transitionRemainingSeconds = transitionSeconds(PlayerState.Exiting);
      } else {
        telemetry.interactionRefused = true;
      }
    } else if (environment.vehicleInReach !== null) {
      state.vehicleId = environment.vehicleInReach;
      state.seatRole = environment.seatInReach ?? SeatRole.Driver;
      state.state = PlayerState.Entering;
      state.transitionRemainingSeconds = transitionSeconds(PlayerState.Entering);
    } else if (environment.interiorInReach !== null) {
      state.interiorId = environment.interiorInReach;
      state.state = PlayerState.Interacting;
      state.transitionRemainingSeconds = transitionSeconds(PlayerState.Interacting);
    } else {
      telemetry.interactionRefused = true;
    }

    if (state.state !== before) {
      state.velocityMs = 0;
      state.tick = previous.tick + 1;
      telemetry.stateChanged = true;
      return { state, telemetry };
    }
  }

  // --- 3. Riding or indoors: the body does not walk -------------------------

  if (!isOnFoot(state.state)) {
    state.velocityMs = 0;
    state.tick = previous.tick + 1;
    telemetry.stateChanged = state.state !== before;
    return { state, telemetry };
  }

  // --- 4. Walking -----------------------------------------------------------

  const intent = Math.abs(input.walk) < WALK_DEADZONE ? 0 : input.walk;
  /*
   * The sprint picks a gait, not a speed: held, the pace the avatar accelerates towards is
   * a jog instead of a walk, and the same acceleration carries it there — so a player can
   * break into a run mid-stride without a lurch, and let go to ease back to a walk.
   */
  const wanted = intent * (input.sprint ? AVATAR_RUN_SPEED_MS : AVATAR_WALK_SPEED_MS);
  state.velocityMs = normalizeZero(
    moveTowards(state.velocityMs, wanted, AVATAR_ACCELERATION_MS2 * dt),
  );

  const travelled = state.velocityMs * dt;
  state.positionM = Math.min(
    Math.max(state.positionM + travelled, environment.surfaceMinM),
    environment.surfaceMaxM,
  );

  /*
   * Facing follows intent, not velocity. Turning on velocity means an avatar told to
   * walk left while still drifting right keeps facing right for a few frames, which
   * reads as the character ignoring the player.
   *
   * Only *along* the street, though. Walking straight across the road is neither left
   * nor right, and a character who spun to face the camera every time they stepped off
   * a kerb would be worse than one who simply kept facing the way they were going.
   */
  if (intent > 0) state.facing = Facing.Right;
  else if (intent < 0) state.facing = Facing.Left;

  // --- 5. Moving across the depth of the scene ------------------------------

  /*
   * A glide, not a hop. The avatar moves freely inside the walkable band the caller
   * resolved, at its own pace — unlike a vehicle there is no forward-speed cap, because
   * a person can step sideways from a standstill.
   *
   * `targetLateralM` is kept level with the position rather than leading it: with a
   * held axis there is no destination to aim at, only a direction to move while the key
   * is down. It stays in the state because leaving a vehicle or an interior still puts
   * the avatar down at a chosen spot, and both must agree.
   */
  const depthIntent = Math.abs(input.walkDepth) < WALK_DEADZONE ? 0 : input.walkDepth;
  const beforeLateralM = state.lateralM;
  if (depthIntent !== 0 && environment.depthMinM !== null && environment.depthMaxM !== null) {
    const lateralSpeed = AVATAR_LATERAL_SPEED_MS * (input.sprint ? AVATAR_RUN_LATERAL_SCALE : 1);
    const moved = state.lateralM + depthIntent * lateralSpeed * dt;
    state.lateralM = Math.min(Math.max(moved, environment.depthMinM), environment.depthMaxM);
  }
  state.targetLateralM = state.lateralM;
  const lateralTravelled = state.lateralM - beforeLateralM;

  state.state =
    intent === 0 && state.velocityMs === 0 && lateralTravelled === 0
      ? PlayerState.Idle
      : PlayerState.Walking;

  /*
   * The cycle advances on the *total* distance covered, both axes together, so crossing
   * a road on foot animates exactly like walking along one. Distance by hand rather
   * than `Math.hypot`, whose accuracy the spec leaves to the implementation — the walk
   * phase is hashed, so two engines disagreeing in the last bit is a desync.
   */
  const distance = Math.sqrt(travelled * travelled + lateralTravelled * lateralTravelled);
  const cycle = advanceWalkCycle(state.walkPhase, distance, strideAt(Math.abs(state.velocityMs)));
  state.walkPhase = cycle.phase;
  telemetry.footfall = cycle.footfall;

  state.tick = previous.tick + 1;
  telemetry.stateChanged = state.state !== before;
  return { state, telemetry };
}

/** Run a whole input stream. Used by the determinism tests and by reconciliation. */
export function stepAvatarSequence(
  initial: AvatarSimState,
  inputs: readonly InputFrame[],
  environment: AvatarEnvironment,
  deltaSeconds: number = FIXED_TIMESTEP_SECONDS,
): AvatarSimState {
  let state = initial;
  for (const input of inputs) state = stepAvatar(state, input, environment, deltaSeconds).state;
  return state;
}

/**
 * Hash the complete state, for the determinism gate.
 *
 * Every field, including the walk phase and the transition timer. A divergence in
 * either has already broken the simulation even while the visible position still
 * matches, and catching it on the tick it happens is the whole point.
 */
export function hashAvatarSimState(state: AvatarSimState): string {
  const hasher = createStateHasher();
  hasher.float(state.positionM);
  hasher.float(state.lateralM);
  hasher.float(state.altitudeM);
  hasher.float(state.velocityMs);
  hasher.int(state.facing);
  hasher.text(state.state);
  hasher.float(state.transitionRemainingSeconds);
  hasher.float(state.targetLateralM);
  hasher.text(state.vehicleId ?? '');
  hasher.text(state.seatRole ?? '');
  hasher.text(state.interiorId ?? '');
  hasher.float(state.walkPhase);
  hasher.int(state.tick);
  return hasher.hex();
}
