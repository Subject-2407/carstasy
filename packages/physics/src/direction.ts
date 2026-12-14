/**
 * Two-way direction and the turnaround state machine (P1-T5).
 *
 * A vehicle faces either way and nothing may assume otherwise (the architecture invariant,
 * The design specification). The critical distinction, and the one that is easy to get wrong, is:
 *
 * - **facing** is which way the car points. Only a turnaround or a spin changes it.
 * - **velocity sign** is which way the car is travelling.
 *
 * They are independent. A car facing right with negative velocity is reversing; a car
 * facing right and rolling backwards down a hill is also negative velocity. Collapsing
 * the two into one value is what makes reverse and left-facing driving impossible to
 * tell apart, and it is why the sim keeps them separate.
 *
 * A turnaround is a timed state rather than an instant flip because the sprite needs
 * somewhere to play its transition animation — an instant mirror reads as
 * a glitch.
 */

import { Facing, VehicleMotionState } from '@carstasy/shared-types';
import type { GearIndex } from '@carstasy/shared-types';
import { NEUTRAL_GEAR, REVERSE_GEAR } from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';
import { LANE_INTENT_STEER_THRESHOLD } from './lane.js';

/**
 * Steering must be at or beyond this magnitude — effectively fully over, not merely
 * "hard" — with `turnaroundModifier` held, to ask for a turnaround.
 */
export const TURNAROUND_STEER_THRESHOLD = 0.9;

/** `turnaroundModifier` + max steer must be held this long to commit, seconds. */
export const TURNAROUND_INTENT_SECONDS = 0.12;

/**
 * Below this speed there is no momentum to turn around with at all, m/s.
 *
 * The inverse of the old rule: a turnaround used to require the car to be nearly
 * stopped. Pivoting a stationary car in place is not the manoeuvre this models any
 * more — a U-turn needs the vehicle actually moving, forward or backward, for its
 * speed to shape the arc at all.
 */
export const TURNAROUND_MIN_SPEED_MS = 0.5;

/**
 * How much of the vehicle's speed *at the moment it committed* the braking during a
 * turnaround may take away, `0..1`.
 *
 * A real U-turn scrubs off speed, but a driver does not brake to a dead stop, flip,
 * and then pull away from nothing — there is still a car's worth of momentum carrying
 * it through the apex. Braking targets this floor rather than zero, so the faster the
 * car went in, the more of a rolling speed it still has coming out.
 */
export const TURNAROUND_SPEED_FLOOR_FRACTION = 0.3;

/**
 * Minimum share of the whole manoeuvre reserved for the exit curve, `0..1`, however
 * good the grip.
 *
 * A real U-turn does not snap straight the instant the car points the new way: you
 * countersteer for a moment to bring it out of the turn — entering with a right turn,
 * say, exiting with a beat of left before the car straightens up — because the path is
 * a curve, not a corner. This is what guarantees that moment exists even at perfect
 * grip, where otherwise the whole manoeuvre would be arc and nothing would be left for
 * it. Poor grip still gets *more* than this floor, since a genuine slide takes longer
 * to gather back up than a clean exit curve does.
 */
const TURNAROUND_EXIT_MIN_FRACTION = 0.2;

/** Reference speed the base duration below is tuned against, m/s (~29 kph). */
const TURNAROUND_REFERENCE_SPEED_MS = 8;

/** Reference handling rating the base duration below is tuned against, 0..100. */
const TURNAROUND_REFERENCE_HANDLING = 50;

/**
 * Grip a turnaround is tuned against: a competent road tyre on dry asphalt.
 *
 * The figure that matters here is **absolute** — peak friction after surface and
 * weather, not as a fraction of what the tyre could manage on a perfect day. Measured
 * against its own reference, a tyre is always about as good as itself: fitting better
 * rubber moved the ratio barely at all, so upgrading tyres did nothing to how a car
 * turned around, which is not what anyone fitting them expects. Against a fixed
 * reference, better tyres are simply better and worse roads are simply worse.
 */
export const TURNAROUND_REFERENCE_GRIP = 0.85;

/**
 * Bounds on grip strength wherever it scales a duration, so sheet ice lengthens a
 * manoeuvre severely rather than to infinity, and exceptional rubber shortens it
 * markedly rather than to nothing. The outer clamps are the real limit; these only keep
 * the arithmetic honest on the way there.
 */
const TURNAROUND_MIN_GRIP_STRENGTH = 0.25;
const TURNAROUND_MAX_GRIP_STRENGTH = 1.5;

/** Grip strength, clamped to the range durations are willing to be scaled by. */
function boundedGripStrength(gripStrength: number): number {
  return Math.min(TURNAROUND_MAX_GRIP_STRENGTH, Math.max(TURNAROUND_MIN_GRIP_STRENGTH, gripStrength));
}

/**
 * Seconds the whole manoeuvre — arc plus slip — takes at the reference speed and
 * handling above. Scales with speed and inversely with handling from there.
 */
const TURNAROUND_BASE_SECONDS = 1;

/** Shortest the whole manoeuvre is ever allowed to take, seconds — a floor, not a target. */
const TURNAROUND_MIN_SECONDS = 0.3;

/** Longest the whole manoeuvre is ever allowed to take, seconds — a cap, not a target. */
const TURNAROUND_MAX_SECONDS = 3;

/**
 * How long the whole turnaround takes, before authority decides how it's spent.
 *
 * Three factors, and they are the three a driver would name. **Speed**: faster needs
 * more room to come around. **Handling**: a nimbler car does it quicker. **Grip**: a
 * car that can actually lean on its tyres turns in sooner, where a slippery surface
 * leaves it waiting for the road to bite — so the same U-turn that snaps round on dry
 * asphalt becomes a long, patient thing in the wet.
 *
 * Grip appears here *and* in `turnaroundRedirectAuthority`, deliberately and not
 * redundantly: there it decides how the time is divided between carving and sliding,
 * here it decides how much time there is. Poor grip therefore does both — a longer
 * manoeuvre, and more of that length spent sliding rather than turning.
 */
function turnaroundSeconds(
  speedMs: number,
  handlingRating: number,
  gripStrength: number,
): number {
  const speedFactor = speedMs / TURNAROUND_REFERENCE_SPEED_MS;
  const handlingFactor = TURNAROUND_REFERENCE_HANDLING / Math.max(1, handlingRating);
  const gripFactor = 1 / boundedGripStrength(gripStrength);
  const seconds = TURNAROUND_BASE_SECONDS * speedFactor * handlingFactor * gripFactor;
  return Math.min(TURNAROUND_MAX_SECONDS, Math.max(TURNAROUND_MIN_SECONDS, seconds));
}

/**
 * Speed at or below which good grip can still fully redirect the car, m/s (~36 kph).
 *
 * Past this the tyres are being asked to turn more momentum than they have the friction
 * to turn, and the excess goes into sliding instead.
 */
const TURNAROUND_REDIRECT_REFERENCE_SPEED_MS = 10;

/**
 * How long the tyres go on gathering up a leftover slide once the manoeuvre ends, s.
 *
 * Long enough that even a low-authority slide — the fast, sliding entry that is *meant*
 * to hand back a car still travelling the old way — resolves rather than gliding on
 * indefinitely, and short enough that it is plainly the tail of the manoeuvre rather
 * than a permanent change to how the car behaves.
 */
export const TURNAROUND_RECOVERY_SECONDS = 3;

/** Exit length at the reference handling and full grip, seconds. */
const TURNAROUND_EXIT_BASE_SECONDS = 1;

/** Shortest and longest an exit may take however good or bad the car and road, seconds. */
const TURNAROUND_EXIT_MIN_SECONDS = 0.35;
const TURNAROUND_EXIT_MAX_SECONDS = 3;

/**
 * How long the car takes to finish coming out of a turnaround, seconds.
 *
 * Two jobs, both of them "how long is this car still busy with the turn":
 *
 *  - It ramps the lateral rate from the manoeuvre's sweep back to an ordinary one, so
 *    there is no step in the middle of a curve the car is plainly still drawing.
 *  - It is how long a driver *holding the wheel through the flip* keeps tightening
 *    before the turn is simply finished and the controls are ordinary again. Letting go
 *    is different: nothing is finishing the turn then, so nothing times out.
 *
 * This is a genuinely different timescale from how fast a wheel moves, and the two do
 * not collapse into one. Replacing it with a steering angle and a single slew rate was
 * tried: at any rate quick enough for ordinary steering the exit leg collapsed to a
 * few tenths of a second, and the "<" stopped reading as one — the exit stopped being
 * a leg and became a corner. How fast the wheel turns and how long the turn owns the
 * car are separate facts, and this is the second one.
 */
export function turnaroundExitSeconds(handlingRating: number, gripStrength: number): number {
  const handlingFactor = TURNAROUND_REFERENCE_HANDLING / Math.max(1, handlingRating);
  const gripFactor = 1 / boundedGripStrength(gripStrength);
  const seconds = TURNAROUND_EXIT_BASE_SECONDS * handlingFactor * gripFactor;
  return Math.min(TURNAROUND_EXIT_MAX_SECONDS, Math.max(TURNAROUND_EXIT_MIN_SECONDS, seconds));
}

/**
 * How much harder a turnaround sweeps across the road than a lane change does.
 *
 * The lateral rate is otherwise `laneChangeSpeedMs`, which is tuned for easing between
 * lanes — around 1.4 m/s at the sedan's handling, and less once the manoeuvre's own
 * braking has taken its cut of the friction circle. Over a manoeuvre lasting a second
 * or two that is roughly a metre of crossing: less than a single lane, which on screen
 * reads as a straight line rather than a U-turn. Full lock is not a lane change, and
 * this is the difference said out loud rather than smuggled into the lane-change tuning,
 * where it would quietly make every ordinary lane change wrong too.
 *
 * Tuned against `LANE_SPACING_M`, because lanes are the unit a U-turn is actually judged
 * in: about two of them at ordinary speed, which is "you come out in the oncoming lane"
 * — the point of the manoeuvre — rather than the four-plus that crossing an entire
 * carriageway looks like. Faster entries still run wider, as they should.
 */
export const TURNAROUND_LATERAL_SWEEP = 1.75;

/**
 * How much of the exit's crossing survives when the steering is held through the flip.
 *
 * Below 1 so that keeping the key down tightens the turn — the same lock that opened it
 * now closes it, because the car has come around underneath the driver's hand. Above 0
 * because tightening is not reversing: the car is still coming out of the turn, still
 * crossing the same way, just less far. Sending it back the other way instead folds the
 * exit leg over the entry leg and the "<" stops being a "<" at all.
 */
export const TURNAROUND_HELD_STEER_FRACTION = 0.35;

/**
 * How much of the manoeuvre the tyres can actually carry, `0..1` — grip *and* speed.
 *
 * Grip alone was not enough: it made a 100 kph U-turn on dry asphalt behave exactly
 * like a 30 kph one, when the whole difference between a tidy U-turn and a lurid slide
 * is how much momentum the same tyres are being asked to turn. The available lateral
 * force is roughly constant (friction × weight) while the momentum to redirect grows
 * with speed, so authority falls off as `reference / speed` once past the reference —
 * a car entering twice as fast has about half the authority to come round.
 *
 * Low authority is the oversteer case the player asked for: the arc is short, so the
 * sprite comes round almost at once, and the exit's realignment ceiling is low, so the
 * car keeps travelling the old way while already facing back — a genuine drift, from
 * either bald tyres or too much speed, or both at once.
 */
export function turnaroundRedirectAuthority(speedMs: number, gripStrength: number): number {
  const speed = Math.max(TURNAROUND_REDIRECT_REFERENCE_SPEED_MS, Math.abs(speedMs));
  return clamp01(gripStrength * (TURNAROUND_REDIRECT_REFERENCE_SPEED_MS / speed));
}

/**
 * Extra uncontrolled spin turns (`0`, `0.5`, `1.0`, or `1.5`) triggered when a turnaround
 * is entered too fast for the car's grip and suspension/tyre integrity.
 *
 * - A healthy car (`handlingInstability === 0`) only spins out on extreme high-speed
 *   entries relative to grip (e.g. > 30 m/s on dry asphalt).
 * - Badly damaged suspension/tyres (`handlingInstability > 0`) slash the safe U-turn
 *   speed dramatically so throwing a damaged car into a high-speed U-turn snaps it into
 *   an uncontrolled spin-out.
 */
export function turnaroundSpinOutTurns(
  entrySpeedMs: number,
  gripStrength: number,
  handlingInstability = 0,
): number {
  const instability = clamp01(handlingInstability);
  if (instability <= 0.15) return 0;
  const speed = Math.abs(entrySpeedMs);
  const grip = boundedGripStrength(gripStrength);
  const baseSafeSpeedMs = 10 + 18 * grip;
  const safeSpeedMs = baseSafeSpeedMs * (1 - instability * 0.65);
  const excessMs = speed - safeSpeedMs;
  if (excessMs <= 2) return 0;
  const halfTurns = Math.min(3, Math.max(1, Math.floor(excessMs / 7) + 1));
  return halfTurns * 0.5;
}

/** Slip ratio beyond which the driven wheels are considered to be sliding. */
export const DRIFT_SLIP_THRESHOLD = 0.35;

/** Below this speed a drift is just wheelspin on the spot, not a drift, m/s. */
export const DRIFT_MIN_SPEED_MS = 3;

/** Speed below which the vehicle counts as stopped, m/s. */
export const STOPPED_SPEED_MS = 0.15;

/**
 * Direction-related state, held alongside the rest of the vehicle state.
 */
export interface DirectionState {
  facing: Facing;
  /**
   * Seconds remaining in the pre-flip arc: the car is carving laterally across the
   * road, facing not yet flipped, no drive torque. `0` outside an active turnaround.
   */
  turnaroundArcRemainingSeconds: number;
  /**
   * Seconds remaining in the post-flip exit: facing has *already* flipped, drive is
   * still cut, and the car countersteers out of the turn — lateral motion runs
   * *opposite* the entry arc's direction, the beat of correction a real exit from a
   * U-turn always has — while the car's own momentum, still carrying whatever it had
   * relative to the new facing, catches up at whatever pace the available grip
   * allows. Poor grip stretches this well past the countersteer alone into a genuine
   * drift; good grip still reserves a brief version of it (see
   * `TURNAROUND_EXIT_MIN_FRACTION`). Ends when this reaches zero and drive re-enables.
   * `0` outside an active turnaround.
   */
  turnaroundSlipRemainingSeconds: number;
  /**
   * Which way an active turnaround's lateral arc runs, car-relative like ordinary
   * steering (`Math.sign(steer) * facing`). Captured once at commit and held for the
   * whole manoeuvre; `0` outside one.
   */
  turnaroundLateralDirection: -1 | 0 | 1;
  /**
   * Speed the vehicle was doing at the moment it committed to a turnaround, m/s.
   * Captured once and held for the whole manoeuvre — braking targets a floor relative
   * to *this*, not to whatever speed is left by the time a given tick runs, or the
   * floor would chase itself down to zero right along with the braking. `0` outside
   * an active turnaround.
   */
  turnaroundEntrySpeedMs: number;
  /**
   * How long the tyres may go on gathering up a slide the manoeuvre left behind, seconds.
   *
   * The exit window ends on a timer or on the player letting go, and neither has any
   * idea whether the car is actually straight yet. Without this, one that is not simply
   * *stays* crooked: nothing is left pulling it into line, and with the clutch down
   * there is not even engine braking to scrub it, so the car glides backwards for
   * twenty-odd seconds on rolling resistance alone. Grip does not stop acting on the
   * tyres because a timer expired, so neither does this — it just cannot run forever,
   * hence a window rather than a flag.
   *
   * `0` whenever there is nothing left to gather up.
   */
  turnaroundRecoverySeconds: number;
  /**
   * How much longer the exit's *rate* is still easing back to an ordinary one, seconds.
   *
   * Purely rate-shaping, and deliberately not what decides whether the car is still
   * turning: a turnaround sweeps across at `TURNAROUND_LATERAL_SWEEP` times a lane
   * change's pace, and dropping straight back to 1 the tick it hands over is a visible
   * step in the middle of a curve the car is plainly still drawing. This ramps it.
   *
   * Whether the car is still carving at all is `turnaroundLateralDirection`'s business,
   * and that outlives this: the wheels are wound on until the driver takes hold of them.
   *
   * Held at full value for as long as the manoeuvre itself owns the lateral axis, so the
   * ramp only starts once control is handed back — "from the end of the turn", not "from
   * the flip", which would otherwise vary with however long the exit ran.
   */
  turnaroundUnwindSeconds: number;
  /**
   * Whether the steering has been held, without let-up, since the car flipped.
   *
   * The three ways out of a turn are told apart by this, and they are genuinely three
   * different things rather than two:
   *
   *  - **Still holding from before the flip.** The hand has not moved; the same lock is
   *    now working to close the turn rather than open it, so the car keeps crossing but
   *    at `TURNAROUND_HELD_STEER_FRACTION` of the pace — a tighter "<".
   *  - **Let go.** Nothing straightens the wheels, so the car carves on at full pace for
   *    as long as the road allows — a wide "<" that keeps opening.
   *  - **A fresh grip**, taken after letting go. That is a driver steering deliberately,
   *    so they get ordinary car-relative control and the leftover is dropped entirely.
   *
   * Collapsing the first two into one is what made holding either continue at full pace
   * (no tightening at all) or reverse outright (a hairpin doubling back over its own
   * entry, which is not a sharper "<" but a degenerate one).
   */
  steerHeldThroughFlip: boolean;
  /** How long steering has been held hard over, seconds. */
  counterSteerSeconds: number;
  /**
   * Rotation still to be performed by an active spin, in turns. Signed by direction.
   *
   * Tracked as a quantity rather than resolved by a coin flip, so the final facing is
   * a consequence of the impact and re-simulates identically on the server.
   */
  spinTurns: number;

  /**
   * Rotation completed since the last facing flip, in turns.
   *
   * Separate from `spinTurns` because the flip depends on how far the car has
   * *turned*, not on how much turning is left. Reading the remainder instead means a
   * spin that has almost finished looks like a tiny rotation and never flips at all.
   * Keeping the progress also makes multi-turn spins land correctly: every half turn
   * flips again.
   */
  spinPhaseTurns: number;

  /**
   * Whether the steering has to be let go before another turnaround may start.
   *
   * Set the moment one completes and cleared when the axis returns to centre. Without
   * it a held key turns the car around, waits out the intent timer, and turns it around
   * again — a player who holds the key a beat too long gets a pirouette instead of a
   * three-point turn. Latching on the *input* rather than timing it out is what makes
   * one press mean one turnaround however long it is held.
   */
  turnaroundLatched: boolean;
}

export function createDirectionState(facing: Facing = Facing.Right): DirectionState {
  return {
    facing,
    turnaroundArcRemainingSeconds: 0,
    turnaroundSlipRemainingSeconds: 0,
    turnaroundLateralDirection: 0,
    turnaroundEntrySpeedMs: 0,
    turnaroundRecoverySeconds: 0,
    turnaroundUnwindSeconds: 0,
    steerHeldThroughFlip: false,
    counterSteerSeconds: 0,
    spinTurns: 0,
    spinPhaseTurns: 0,
    turnaroundLatched: false,
  };
}

export interface DirectionUpdateInput {
  steer: number;
  velocityMs: number;
  gear: GearIndex;
  slipRatio: number;
  /** Set by the collision response when an impact imparts rotation. */
  spinImpulseTurns: number;
  /** Held alongside max steer to ask for a turnaround — see `InputFrame.turnaroundModifier`. */
  turnaroundModifier: boolean;
  /** Vehicle handling rating, `0..100` — how quickly and tightly it comes around. */
  handlingRating: number;
  /**
   * Grip available now relative to the tyre's dry-asphalt reference, `0..1+` — the same
   * Grip available now — peak friction after surface and weather — against
   * `TURNAROUND_REFERENCE_GRIP`, so `1` is a competent road tyre on dry asphalt, below
   * that is a worse road or worse rubber, and above it is genuinely better rubber.
   *
   * Absolute rather than measured against the tyre's own best, which is what lets
   * fitting better tyres actually shorten a U-turn. Combined with entry speed by
   * `turnaroundRedirectAuthority` to split the manoeuvre between a controlled arc and
   * an uncontrolled slide, and used again to scale how long the whole thing takes.
   */
  gripStrength: number;
  /**
   * How far the vehicle may still move in the direction a turnaround would throw it,
   * metres. Zero means it is already against the edge of what the road allows.
   *
   * Handed in rather than worked out here, because which lanes a car may use — and
   * therefore where the road ends for it — is the caller's to know (see the header of
   * `step.ts` on the sim not owning the road network).
   */
  lateralRoomM: number;
  /**
   * Lateral pace available right now at ordinary lock, m/s, as `laneChangeSpeedMs`
   * resolves it. Used to predict how far the arc would actually carve, so the room a
   * turnaround demands is the room it would really use.
   */
  lateralRateMs: number;
  /**
   * Optional handling instability (`0..1`) from damaged suspension/tyres.
   * Lowers the safe U-turn speed threshold before the rear snaps into an uncontrolled spin.
   */
  handlingInstability?: number;
  deltaSeconds: number;
}

export interface DirectionUpdateResult {
  state: DirectionState;
  /** True on the tick facing actually flipped, so the renderer can start a transition. */
  facingFlipped: boolean;
  /** True during either phase of an active turnaround; drive torque is suppressed. */
  turningAround: boolean;
  /**
   * True specifically during the post-flip slip phase: the car is now facing the new
   * direction but its motion has not caught up yet. Distinct from `turningAround` so a
   * caller can tell a controlled arc from an uncontrolled slide.
   */
  drifting: boolean;
  /**
   * True on the one tick the whole manoeuvre — arc and slip alike — finishes and
   * control hands back to the driver. The caller uses this to put the driveline in a
   * state that can actually launch: see `step.ts`.
   */
  justCompleted: boolean;
  /**
   * True on a tick a turnaround was asked for, and everything about the car said yes,
   * but the road had no room to swing it — see `lateralRoomM`.
   *
   * Reported rather than acted on, in the same spirit as `laneChangeRefused`: the sim
   * knows the manoeuvre would not fit, but *why* the road ends there — kerb, barrier,
   * a lane this vehicle may not use — is the caller's to say, and the caller is what
   * tells the player.
   */
  turnaroundRefused: boolean;
}

/**
 * Seconds a collision-induced half-turn of spin takes to unwind.
 *
 * Kept separate from the turnaround's own timing (`turnaroundSeconds` above) now that
 * the two are unrelated manoeuvres: how fast a crash spins the car has nothing to do
 * with how nimbly it steers.
 */
const SPIN_UNWIND_SECONDS_PER_HALF_TURN = 0.45;

/**
 * Advance the direction state machine.
 *
 * A turnaround requires the vehicle actually moving — forward or backward — *and*
 * `turnaroundModifier` plus max steer held for a moment. The hold is what stops a flick
 * of the stick from committing the car to a U-turn; the modifier is what stops an
 * ordinary hard lane change at speed from being mistaken for one.
 */
export function updateDirection(
  state: DirectionState,
  input: DirectionUpdateInput,
): DirectionUpdateResult {
  const {
    steer,
    velocityMs,
    deltaSeconds,
    turnaroundModifier,
    handlingRating,
    gripStrength,
    lateralRoomM,
    lateralRateMs,
  } = input;
  let turnaroundRefused = false;
  let {
    facing,
    turnaroundArcRemainingSeconds,
    turnaroundSlipRemainingSeconds,
    turnaroundLateralDirection,
    turnaroundEntrySpeedMs,
    turnaroundRecoverySeconds,
    turnaroundUnwindSeconds,
    steerHeldThroughFlip,
    counterSteerSeconds,
    spinTurns,
    spinPhaseTurns,
    turnaroundLatched,
  } = state;
  let facingFlipped = false;

  const manoeuvreOwnsLateral =
    turnaroundArcRemainingSeconds > 0 || turnaroundSlipRemainingSeconds > 0 || spinTurns !== 0;

  /*
   * Held at full value while the manoeuvre still owns the lateral axis, so the ramp is
   * measured from the moment control comes back rather than from the flip.
   */
  if (turnaroundUnwindSeconds > 0) {
    turnaroundUnwindSeconds = manoeuvreOwnsLateral
      ? turnaroundExitSeconds(handlingRating, gripStrength)
      : Math.max(0, turnaroundUnwindSeconds - deltaSeconds);
    /*
     * Held through the flip, the driver is actually working the car round, so the turn
     * finishes and the controls go back to being ordinary. Let go and nothing is
     * finishing it — the wheels simply stay where they were left, and there is nothing
     * for a timer to expire.
     */
    if (turnaroundUnwindSeconds === 0 && steerHeldThroughFlip) turnaroundLateralDirection = 0;
  }

  const steering = Math.abs(steer) >= LANE_INTENT_STEER_THRESHOLD;

  // Let-up of any length breaks the hold. From here a press is a fresh grip.
  if (!steering) steerHeldThroughFlip = false;

  /*
   * A fresh grip after letting go is a driver steering deliberately, and it drops what
   * the turn left behind — they have the wheel now. Merely keeping the key down from
   * before the flip does not: that hand never moved, and the car is still coming out of
   * the turn under it, just more tightly (`TURNAROUND_HELD_STEER_FRACTION`).
   */
  if (!manoeuvreOwnsLateral && steering && !steerHeldThroughFlip) {
    turnaroundLateralDirection = 0;
  }

  // --- Spin ----------------------------------------------------------------
  if (input.spinImpulseTurns !== 0) {
    spinTurns += input.spinImpulseTurns;
  }
  if (spinTurns !== 0) {
    // The spin unwinds at a fixed rate; whatever it rotates through this tick is
    // added to the progress, and every completed half turn flips the facing.
    const perTick = deltaSeconds / Math.max(0.2, SPIN_UNWIND_SECONDS_PER_HALF_TURN);
    const magnitude = Math.abs(spinTurns);
    const rotated = Math.min(perTick, magnitude);

    spinPhaseTurns += rotated;
    while (spinPhaseTurns >= 0.5) {
      spinPhaseTurns -= 0.5;
      facing = facing === Facing.Right ? Facing.Left : Facing.Right;
      facingFlipped = true;
    }

    const remaining = magnitude - rotated;
    if (remaining <= 0) {
      spinTurns = 0;
      // Any part-turn left over does not flip anything; the car settles as it points.
      spinPhaseTurns = 0;
    } else {
      spinTurns = spinTurns > 0 ? remaining : -remaining;
    }
  }

  const packState = (): DirectionState => ({
    facing,
    turnaroundArcRemainingSeconds,
    turnaroundSlipRemainingSeconds,
    turnaroundLateralDirection,
    turnaroundEntrySpeedMs,
    turnaroundRecoverySeconds,
    turnaroundUnwindSeconds,
    steerHeldThroughFlip,
    counterSteerSeconds,
    spinTurns,
    spinPhaseTurns,
    turnaroundLatched,
  });

  /*
   * Runs down on its own wherever the manoeuvre is not actively renewing it. The entry
   * speed outlives the exit and is released here instead, because the recovery is still
   * the same manoeuvre finishing: scaled by a *cleared* entry speed the tail would pull
   * harder than the exit it is continuing, which is precisely backwards — the whole
   * reason there is anything left to gather up is that the entry was too fast for the
   * tyres in the first place.
   */
  if (turnaroundRecoverySeconds > 0) {
    turnaroundRecoverySeconds = Math.max(0, turnaroundRecoverySeconds - deltaSeconds);
    if (turnaroundRecoverySeconds === 0) turnaroundEntrySpeedMs = 0;
  }

  /*
   * The manoeuvre has to be *held*, not merely triggered.
   *
   * It used to run to completion the moment it committed, whatever the player did next,
   * which made the most dramatic thing the car can do the one thing they had no say in
   * once it started — press two keys for a tenth of a second, then watch. Requiring the
   * hold makes the length of the turn something they are steering, not something the
   * timer decides for them: let go early and you get however much of it you paid for.
   */
  const holdingTurnaround = turnaroundModifier && Math.abs(steer) >= TURNAROUND_STEER_THRESHOLD;

  /*
   * Arc checked before slip — deliberately, and load-bearing: right after commit both
   * counters are set in the same tick (slip's full duration included), and if slip
   * were checked first it would start counting down *concurrently* with the arc
   * instead of only once the arc actually finishes. Checking arc first means slip's
   * pre-set value simply sits untouched until this branch stops being taken.
   */

  // --- Turnaround: pre-flip arc, carving laterally across the road ---------
  if (turnaroundArcRemainingSeconds > 0) {
    /*
     * Let go before the flip and it never happens: the car has carved partway across
     * and simply carries on the way it was already pointed, which is the abort a driver
     * would expect from lifting off mid-turn. Nothing is latched — they may commit
     * again straight away.
     */
    if (!holdingTurnaround) {
      return {
        state: {
          ...packState(),
          turnaroundArcRemainingSeconds: 0,
          turnaroundSlipRemainingSeconds: 0,
          turnaroundLateralDirection: 0,
          turnaroundEntrySpeedMs: 0,
          counterSteerSeconds: 0,
          turnaroundLatched: false,
        },
        facingFlipped: false,
        turningAround: false,
        drifting: false,
        justCompleted: false,
        turnaroundRefused: false,
      };
    }
    turnaroundArcRemainingSeconds -= deltaSeconds;
    if (turnaroundArcRemainingSeconds <= 0) {
      turnaroundArcRemainingSeconds = 0;
      facing = facing === Facing.Right ? Facing.Left : Facing.Right;
      facingFlipped = true;
      /*
       * The wheels are wound on from here, and stay that way after the manoeuvre lets
       * go — see `turnaroundUnwindSeconds`. Started at the flip and held at full value
       * until control comes back, so the unwind measures from the end of the turn.
       */
      turnaroundUnwindSeconds = turnaroundExitSeconds(handlingRating, gripStrength);
      // Whether the hand is on the wheel as the car comes round decides which of the
      // three exits this becomes — see `steerHeldThroughFlip`.
      steerHeldThroughFlip = Math.abs(steer) >= LANE_INTENT_STEER_THRESHOLD;

      // High-speed U-turns that exceed grip/suspension stability over-rotate into a spin-out.
      const extraSpin = turnaroundSpinOutTurns(
        turnaroundEntrySpeedMs,
        gripStrength,
        input.handlingInstability ?? 0,
      );
      if (extraSpin > 0) {
        spinTurns = turnaroundLateralDirection >= 0 ? extraSpin : -extraSpin;
        spinPhaseTurns = 0;
      }
      // The exit curve always follows the flip (see `TURNAROUND_EXIT_MIN_FRACTION`),
      // so the manoeuvre never actually finishes on this same tick — completion and
      // the latch are the slip branch's to set, below.
    }
    return {
      state: packState(),
      facingFlipped,
      turningAround: true,
      drifting: false,
      justCompleted: false,
      turnaroundRefused: false,
    };
  }

  // --- Turnaround: post-flip exit, the tyres gathering the slide back up ---
  if (turnaroundSlipRemainingSeconds > 0) {
    /*
     * Letting go here cannot un-flip the car — that already happened — so it hands
     * control back early instead, mid-slide, with whatever sideways momentum is left
     * for the player to gather up on the throttle themselves. Releasing is how you
     * choose to keep the slide rather than let the tyres finish scrubbing it off.
     */
    turnaroundSlipRemainingSeconds = holdingTurnaround
      ? Math.max(0, turnaroundSlipRemainingSeconds - deltaSeconds)
      : 0;
    const stillExiting = turnaroundSlipRemainingSeconds > 0;
    if (!stillExiting) {
      /*
       * `turnaroundLateralDirection` deliberately outlives the manoeuvre, for as long as
       * the unwind does: the car is still coming out of the turn with the wheels wound
       * on, and it is what that residual steers by. Released with the unwind, above.
       */
      if (turnaroundUnwindSeconds === 0) turnaroundLateralDirection = 0;
      // However the exit ended — timer or release — the tyres get a bounded while
      // longer to finish gathering up whatever slide is left. See the field's own note.
      // `turnaroundEntrySpeedMs` is deliberately left standing for it to scale by, and
      // is cleared when the recovery runs out instead.
      turnaroundRecoverySeconds = TURNAROUND_RECOVERY_SECONDS;
      // Held keys must not chain into a second turn; the axis has to come back first.
      turnaroundLatched = true;
    }
    return {
      state: packState(),
      facingFlipped: false,
      turningAround: true,
      drifting: stillExiting,
      justCompleted: !stillExiting,
      turnaroundRefused: false,
    };
  }

  /*
   * Either direction turns the car around, not just the one against the facing.
   *
   * Facing-relative was the first version and it made the same key do opposite things
   * depending on which way the car pointed: stopped and facing right, left turned you
   * around and right did nothing; facing left, exactly the other way about. To a driver
   * that is simply "the controls are reversed when I face left", and they are right —
   * it is the one place the lateral controls stopped being screen-absolute.
   *
   * A car has two facings, so "turn around" needs no direction to disambiguate it.
   */
  if (!holdingTurnaround) turnaroundLatched = false;

  if (
    holdingTurnaround &&
    !turnaroundLatched &&
    Math.abs(velocityMs) >= TURNAROUND_MIN_SPEED_MS &&
    spinTurns === 0
  ) {
    counterSteerSeconds += deltaSeconds;
    if (counterSteerSeconds >= TURNAROUND_INTENT_SECONDS) {
      counterSteerSeconds = 0;
      const totalSeconds = turnaroundSeconds(Math.abs(velocityMs), handlingRating, gripStrength);
      /*
       * Grip *and* entry speed decide the split, but never past the exit curve's own
       * reserved share — see `TURNAROUND_EXIT_MIN_FRACTION`. Enter fast enough and the
       * arc all but vanishes: the car flips almost immediately and spends the manoeuvre
       * sliding, which is what entering a U-turn far too quickly actually looks like.
       */
      const arcFraction =
        turnaroundRedirectAuthority(velocityMs, gripStrength) * (1 - TURNAROUND_EXIT_MIN_FRACTION);

      /*
       * A U-turn needs somewhere to go. The arc is the manoeuvre carving across the
       * road, and the road has edges — with the car already against the kerb there is
       * simply no room to swing it, and the refusal belongs here rather than in a band
       * clamp that would let the car commit and then pin it mid-sweep, sliding along
       * the edge with its facing flipping anyway.
       *
       * Measured against the sweep this particular manoeuvre would actually make, not
       * a flat clearance: the room needed is the arc's own predicted crossing, so a
       * quick U-turn in a small car fits where a fast one in a heavy one does not.
       */
      const neededRoomM = lateralRateMs * TURNAROUND_LATERAL_SWEEP * totalSeconds * arcFraction;
      if (lateralRoomM < neededRoomM) {
        // Refused, and the intent timer with it: leaning on the keys against the kerb
        // must not bank up a turn that fires the instant a gap appears.
        counterSteerSeconds = 0;
        turnaroundRefused = true;
      } else {
        turnaroundArcRemainingSeconds = totalSeconds * arcFraction;
        turnaroundSlipRemainingSeconds = totalSeconds * (1 - arcFraction);
        // Car-relative, like ordinary steering: the same key throws the arc the same way
        // relative to the driver whichever way the car already points.
        turnaroundLateralDirection = (Math.sign(steer) * facing) as -1 | 1;
        // What braking targets a floor relative to — see `TURNAROUND_SPEED_FLOOR_FRACTION`.
        turnaroundEntrySpeedMs = Math.abs(velocityMs);
      }
    }
  } else {
    counterSteerSeconds = 0;
  }

  return {
    state: packState(),
    facingFlipped,
    turningAround: turnaroundArcRemainingSeconds > 0 || turnaroundSlipRemainingSeconds > 0,
    drifting: false,
    justCompleted: false,
    turnaroundRefused,
  };
}

export interface MotionStateInput {
  velocityMs: number;
  gear: GearIndex;
  slipRatio: number;
  brakePedal: number;
  engineRunning: boolean;
  turningAround: boolean;
  /** The turnaround's post-flip slip phase specifically — see `DirectionUpdateResult`. */
  drifting: boolean;
  spinTurns: number;
}

/**
 * Classify what the vehicle is doing, for animation, audio and the HUD.
 *
 * Ordered by precedence: the states that override everything come first. A stalled
 * car is stalled whatever else is true, a spinning car is not meaningfully "braking"
 * even if the pedal is down, and a turnaround's slip phase reads as a drift rather than
 * as the more generic "turnaround" — it *is* one, just a deliberate one.
 */
export function resolveMotionState(input: MotionStateInput): VehicleMotionState {
  if (!input.engineRunning) return VehicleMotionState.Stalled;
  if (input.spinTurns !== 0) return VehicleMotionState.Spin;
  if (input.drifting) return VehicleMotionState.Drift;
  if (input.turningAround) return VehicleMotionState.Turnaround;

  const speed = Math.abs(input.velocityMs);

  if (
    Math.abs(input.slipRatio) >= DRIFT_SLIP_THRESHOLD &&
    speed >= DRIFT_MIN_SPEED_MS
  ) {
    return VehicleMotionState.Drift;
  }

  if (speed <= STOPPED_SPEED_MS) return VehicleMotionState.Parked;
  if (input.brakePedal > 0.05) return VehicleMotionState.Braking;
  if (input.gear === REVERSE_GEAR) return VehicleMotionState.Reverse;
  if (input.gear === NEUTRAL_GEAR) return VehicleMotionState.Coasting;
  return VehicleMotionState.Forward;
}

/**
 * Whether the vehicle is travelling backwards **relative to the way it faces**.
 *
 * Distinct from "velocity is negative": a left-facing car driving forwards has
 * negative velocity and is not reversing at all. The renderer needs this to decide
 * whether to show reversing cues; the sim needs it to pick tyre and gearbox audio.
 */
export function isTravellingBackwards(velocityMs: number, facing: Facing): boolean {
  if (Math.abs(velocityMs) <= STOPPED_SPEED_MS) return false;
  return Math.sign(velocityMs) !== facing;
}

/**
 * Signed forward speed in the direction the vehicle faces, m/s.
 *
 * Positive means moving the way it points. This is the value a speedometer and the
 * gear-appropriateness checks want, and computing it here once stops every caller
 * from re-deriving it with a different sign convention.
 */
export function forwardSpeedMs(velocityMs: number, facing: Facing): number {
  return velocityMs * facing;
}
