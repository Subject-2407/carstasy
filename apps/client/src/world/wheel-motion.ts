/**
 * Rolling wheels: the maths, with no Phaser in it.
 *
 * Two sprites laid over the body's own baked wheels, each showing a pre-rendered
 * rotation frame. Frames rather than `setRotation`, because rotating a texture by an
 * arbitrary angle resamples it and softens every pixel — which the architecture invariant
 * forbids, and which on a twelve-pixel rim is the difference between a wheel and a
 * grey smudge. The rim is four-fold symmetric by design, so the frames span a quarter
 * turn and that quarter is the whole visual cycle.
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
import { Facing } from '@carstasy/shared-types';
import type { VehicleSimState } from '@carstasy/physics';

/** Frames in the forged rotation set. Matches `WHEEL_FRAME_COUNT` in the forge. */
export const WHEEL_FRAME_COUNT = 6;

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

  // Road speed as an angular rate: what a wheel that is neither driven nor braked does.
  const rollingTurnsPerSecond = state.velocityMs / circumferenceM;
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
 * Which forged frame shows a given angle.
 *
 * Wrapped into a quarter turn first, because that is the rim's period. `Math.floor` of a
 * negative remainder would index backwards, so the modulo is normalised — a car
 * reversing must roll its wheels backwards, not blank them.
 */
export function wheelFrameFor(turns: number): number {
  const quarters = turns * 4;
  const wrapped = ((quarters % 1) + 1) % 1;
  return Math.min(WHEEL_FRAME_COUNT - 1, Math.floor(wrapped * WHEEL_FRAME_COUNT));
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
 * Texture keys the wheel set needs, in frame order.
 *
 * Keyed by the fitted wheel's variant, because wheels are a part like any other now:
 * `vehicle_sedan_001_wheel_forged_03` is the third frame of the forged rim, and lives
 * at `sprites/components/wheel/forged_03.png`. There is deliberately no separate rule
 * for the factory wheel — it is simply the `steel` variant, which is what keeps the
 * asset resolver down to one branch instead of one plus an exception.
 */
export function wheelTextureKeys(
  model: VehicleModel,
  variant: string = DEFAULT_WHEEL_VARIANT,
): string[] {
  return Array.from(
    { length: WHEEL_FRAME_COUNT },
    (_, frame) => `${model.id}_wheel_${variant}_0${frame + 1}`,
  );
}

/** Metres a wheel of this model covers per revolution. */
export function wheelCircumferenceM(model: VehicleModel): number {
  return 2 * Math.PI * model.tyres.radiusM;
}

/** Native pixels a wheel of this model covers per revolution. */
export function wheelCircumferencePx(model: VehicleModel): number {
  return wheelCircumferenceM(model) * PIXELS_PER_METER;
}
