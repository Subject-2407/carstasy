/**
 * Rolling wheels: the maths, with no Phaser in it.
 *
 * Two sprites over the body's arches, each **genuinely rotated** — one texture per
 * rim, turned to whatever angle the wheel is actually at.
 *
 * This used to be a six-frame flip-book spanning a quarter turn, and the reason was
 * sound at the time: rotating a texture by an arbitrary angle resamples it and softens
 * every pixel, which the architecture invariant forbids, and on a ten-pixel rim the result
 * was a grey smudge. Doubling the render scale changed the arithmetic. At twenty-one
 * pixels across, a wheel drawn from filled wedges and bands two pixels thick survives
 * nearest-neighbour resampling with its shape intact, while a six-frame cycle of a
 * five-spoke alloy visibly strobes. The trade ran the other way, so the flip-book went.
 *
 * What the forge had to change for this is worth knowing, because it is the whole
 * reason it works: nothing on the wheel is one pixel wide any more. A one-pixel ring
 * rotated nine degrees comes out dashed and a one-pixel spoke comes out as dots — not
 * because the drawing is bad but because that is what resampling does to a feature
 * thinner than the sample grid.
 *
 * **Both axles are counted in the car's own frame, never the world's.** This file
 * returns turns as seen from behind the wheel — positive is forwards, whichever way the
 * car is pointing — and `wheel-view.ts` negates them once for a mirrored car. That is
 * one convention, applied in one place, and it exists because the sim publishes the two
 * inputs in *different* frames: `wheelAngularVelocity` is already car-local (it is what
 * `slipRatio` is measured against), while `velocityMs` is signed along world x with its
 * own documented warning that the sign is direction of travel and not facing.
 *
 * Mixing the two is what made a left-facing car's free axle spin backwards: the driven
 * pair were local and correct, the free pair were world-signed and got negated a second
 * time by the renderer. `forwardSpeedMs` puts them in the same frame before anything
 * else happens.
 *
 * **The angles are derived here, not simulated.** The sim integrates one lumped wheel
 * speed, and splitting it per axle in the state would change the determinism hash for
 * something only the renderer looks at. So each axle's angle is worked out from state
 * the sim already publishes:
 *
 * - the **driven** axle turns at `wheelAngularVelocity`, which is what makes wheelspin
 *   and lockup visible: under power it outruns the road, under braking it falls behind.
 * - the **free** axle turns at road speed, `v / r`, because nothing else drives it.
 * - the **handbrake** pins the rear, which is the one cue a lumped model cannot give:
 *   the front keeps rolling while the rear stops dead and starts laying rubber.
 *
 * Split from `wheel-view.ts` so the derivation can be tested without a browser: the
 * Phaser class there imports this, never the other way round — the same split
 * `parallax-layout.ts` has from `parallax.ts`.
 *
 * Grip and surface arrive already resolved (invariant 6) — the difference between a wet
 * road and a dry one reaches this file as a slip ratio and a grip coefficient, never as
 * a weather condition read a second time.
 */

import { PIXELS_PER_METER } from '@carstasy/game-data';
import type { VehicleModel } from '@carstasy/shared-types';
import type { VehicleSimState } from '@carstasy/physics';
import { forwardSpeedMs } from '@carstasy/physics';

/**
 * Slip beyond which the tyre is sliding rather than rolling, matching the sim's own
 * drift threshold. Used only to decide when to show a skid, never to change the angle.
 */
const SKID_SLIP_THRESHOLD = 0.35;

/** Below this the car is stopped and a locked wheel is just a parked one. */
const SKID_MIN_SPEED_MS = 1.5;

export interface WheelAngles {
  /** Revolutions, front and rear. Unbounded; the frame index wraps them. */
  frontTurns: number;
  rearTurns: number;
  /** Whether that axle is sliding hard enough to mark the road. */
  frontSkidding: boolean;
  rearSkidding: boolean;
}

/**
 * Advance both wheels by one frame's worth of time.
 *
 * Takes the previous angles and returns the new ones rather than holding them, so the
 * derivation stays a pure function and can be tested without a Phaser scene.
 */
export function advanceWheels(
  previous: WheelAngles,
  state: VehicleSimState,
  model: VehicleModel,
  handbrake: boolean,
  deltaSeconds: number,
): WheelAngles {
  const radiusM = model.tyres.radiusM;
  const circumferenceM = 2 * Math.PI * radiusM;

  /*
   * Road speed as an angular rate: what a wheel that is neither driven nor braked does.
   *
   * Taken in the car's own frame rather than the world's, because that is the frame
   * `wheelAngularVelocity` below is already in. `velocityMs` is signed along world x —
   * negative for anything travelling left, whichever way it is pointing — so using it
   * raw made the free axle of a left-facing car disagree with the driven one by a sign.
   */
  const rollingTurnsPerSecond = forwardSpeedMs(state.velocityMs, state.facing) / circumferenceM;
  // What the sim's own wheel is doing, which is the road speed plus whatever slip.
  const drivenTurnsPerSecond = state.wheelAngularVelocity / (2 * Math.PI);

  const drivesFront = model.driveType !== 'rwd';
  let frontTurnsPerSecond = drivesFront ? drivenTurnsPerSecond : rollingTurnsPerSecond;
  let rearTurnsPerSecond = drivesFront ? rollingTurnsPerSecond : drivenTurnsPerSecond;

  /*
   * The handbrake acts on the rear only — the same split `chassis.ts` already applies to
   * the torque, mirrored here so the picture agrees with the physics. It is what makes a
   * handbrake turn legible: the front wheels keep turning and the rear pair stop dead.
   */
  const speed = Math.abs(state.velocityMs);
  const rearLocked = handbrake && speed > 0;
  if (rearLocked) rearTurnsPerSecond = 0;

  const sliding = Math.abs(state.slipRatio) >= SKID_SLIP_THRESHOLD && speed >= SKID_MIN_SPEED_MS;

  return {
    frontTurns: previous.frontTurns + frontTurnsPerSecond * deltaSeconds,
    rearTurns: previous.rearTurns + rearTurnsPerSecond * deltaSeconds,
    frontSkidding: sliding && drivesFront,
    rearSkidding: (sliding && !drivesFront) || (rearLocked && speed >= SKID_MIN_SPEED_MS),
  };
}

/**
 * A wheel's angle in radians, for a rotation the renderer can apply directly.
 *
 * Unwrapped turns come in and a bounded angle goes out. Bounding it matters: the turn
 * count grows without limit as a car drives, and handing a renderer an ever-larger
 * float eventually costs it precision in exactly the place a wheel's angle is most
 * visible. The remainder is normalised so a reversing car turns its wheels backwards
 * rather than jumping a whole revolution.
 */
export function wheelAngleRadians(turns: number): number {
  const wrapped = ((turns % 1) + 1) % 1;
  return wrapped * Math.PI * 2;
}

/**
 * The wheel a vehicle falls back to when nothing says otherwise.
 *
 * Every vehicle has a `wheel` slot and it is required, so in practice the build always
 * names one. The fallback exists for the moment before a build is resolved and for
 * fixtures that do not care, not as a normal path.
 */
export const DEFAULT_WHEEL_VARIANT = 'steel';

/**
 * The texture key for a fitted wheel.
 *
 * One key, not six. `vehicle_sedan_001_wheel_forged` is the forged rim and lives at
 * `sprites/components/wheel/forged.png`. There is deliberately no separate rule for
 * the factory wheel — it is simply the `steel` variant, which is what keeps the asset
 * resolver down to one branch instead of one plus an exception.
 */
export function wheelTextureKey(
  model: VehicleModel,
  variant: string = DEFAULT_WHEEL_VARIANT,
): string {
  return `${model.id}_wheel_${variant}`;
}

/** Metres a wheel of this model covers per revolution. */
export function wheelCircumferenceM(model: VehicleModel): number {
  return 2 * Math.PI * model.tyres.radiusM;
}

/** Native pixels a wheel of this model covers per revolution. */
export function wheelCircumferencePx(model: VehicleModel): number {
  return wheelCircumferenceM(model) * PIXELS_PER_METER;
}
