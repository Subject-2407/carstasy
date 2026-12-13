/**
 * The follow camera (P1-T15), in two modes, with free look over either.
 *
 * - **default** — no zoom, ever. On foot the avatar is centred; in a vehicle the car sits
 *   in the corner *behind* it ({@link CAMERA_VEHICLE_ANCHOR_FRACTION}) and a
 *   speed-proportional look-ahead pushes it further back as it goes faster.
 * - **dynamic** — the default framing, plus a zoom that reads the drive: close at rest,
 *   pulling back with speed until the view is the native frame, lunging in under hard
 *   braking and held through a clutch-in. The ride trembles with speed, wheelspin and
 *   the limiter.
 *
 * **Free look** is not a mode but a switch over either (the scene holds it on while the
 * right mouse button is down, or latched from the toolbar). While it is on the body is
 * centred and the view leans toward the mouse on both axes, limited so the body never
 * leaves the frame; the wheel scales the mode's own zoom rather than replacing it, so
 * dynamic still breathes with speed, only closer or wider. Released, it all eases back.
 *
 * Zoom ranges from {@link CAMERA_ZOOM_MIN} to {@link CAMERA_ZOOM_MAX}.
 *
 * ## The zoom window
 *
 * The layers are laid out in a frame the size of the screen; the camera shows a
 * *window* of that layout, `width / zoom` by `height / zoom`, scaled up or down to fill
 * the screen.
 *
 * - **Zoomed in**, the window is smaller than the frame and free to move inside it,
 *   above the world's floor (the HUD top). Horizontally it keeps the body where the
 *   follow put it; vertically it chases the body — the dynamic mode keeps it in the
 *   middle of the view, so an upper lane or a slope takes the view up with it — or leans
 *   toward the mouse under free look.
 * - **Zoomed out**, the window is larger than the frame. Its bottom stays on the floor,
 *   so all the extra height is sky, and horizontally it still keeps the body in place,
 *   so most of the extra width is road ahead. Past the frame there has to be something
 *   drawn: the scene lays the layers out {@link zoomOverscanPx} wider on each side and
 *   {@link zoomHeadroomPx} taller, streams chunks for the whole window, and fills above
 *   the sky texture with its zenith colour.
 * - At 1:1 the window is the frame, which is why the default mode never moves vertically.
 *
 * The window is never allowed past what is drawn: never below the floor, never beyond
 * the overscan and headroom.
 *
 * Two rules keep the art crisp, and they are easy to get backwards:
 *
 * - Smoothing is applied to the **target**, never to the final position. Smoothing a
 *   snapped value re-introduces the fractional offset the snap removed.
 * - The scroll and the shake handed to the renderer are whole native pixels, always.
 *
 * The smoothing and the shake use `Math.exp` and `Math.sin`, which is fine: this is
 * presentation, not simulation, and the camera is never part of the state the server
 * arbitrates.
 */

import {
  CAMERA_CURSOR_EDGE_FRACTION,
  CAMERA_DYNAMIC_BODY_ROW,
  CAMERA_DYNAMIC_FULL_SPEED_MS,
  CAMERA_DYNAMIC_REST_ZOOM,
  CAMERA_DYNAMIC_ZOOM_MIN,
  CAMERA_FOLLOW_SMOOTHING,
  CAMERA_LOOKAHEAD_FULL_SPEED_MS,
  CAMERA_LOOKAHEAD_MAX_PX,
  CAMERA_LOOKAHEAD_SMOOTHING,
  CAMERA_SHAKE_MAX_PX,
  CAMERA_VEHICLE_ANCHOR_FRACTION,
  CAMERA_WIND_ONSET_MS,
  CAMERA_ZOOM,
  CAMERA_ZOOM_MAX,
  CAMERA_ZOOM_MIN,
  CAMERA_ZOOM_SMOOTHING,
  PIXELS_PER_METER,
  metresToPixels,
} from '@carstasy/game-data';
import { NEUTRAL_GEAR, REVERSE_GEAR } from '@carstasy/shared-types';
import { clamp, clamp01, expDamp, lerp, smoothstep, snapToPixel } from '@carstasy/utilities';
import { surfaceHeight, surfaceWidth } from './viewport.js';

export type CameraMode = 'default' | 'dynamic';

/** In the order the toolbar cycles through them. */
export const CAMERA_MODES: readonly CameraMode[] = Object.freeze(['default', 'dynamic']);

/** What the dynamic zoom reads off a driven car. Absent on foot. */
export interface CameraDynamics {
  engineRpm: number;
  redlineRpm: number;
  /** `0..1`, after the engine's own throttle response. */
  throttle: number;
  /** `0` pedal down (disengaged) to `1` fully engaged. */
  clutchEngagement: number;
  slipRatio: number;
  /** The selected gear. Only its *changes* are read: each one kicks the view. */
  gear?: number;
}

export interface CameraTarget {
  /** World position of the followed entity, metres. */
  positionM: number;
  /** Signed velocity, m/s. Sign gives the direction to look. */
  velocityMs: number;
  /** Ground height at the target, metres. */
  altitudeM: number;
  /** Which way the followed entity is pointing, 1 for right, -1 for left. */
  facing: number;
  /** Optional direct gear index (e.g. when a raw `VehicleSimState` is passed as target). */
  gear?: number;
  /**
   * How much of a vehicle the camera is looking at, `0` on foot to `1` driving. Blended
   * across enter/exit so the framing slides from centred to corner rather than jumping.
   * Treated as `1` when absent, which is what the test strip's bare sim state is.
   */
  vehicleWeight?: number;
  dynamics?: CameraDynamics | null;
  /**
   * Layout row of the body's visual centre at 1:1, native pixels — what the zoom window
   * centres on vertically. Absent means "three-quarters down to the floor".
   */
  screenYPx?: number | undefined;
}

export interface CameraState {
  /** Un-snapped scroll position in native pixels. Smoothing acts on this. */
  readonly targetX: number;
  readonly targetY: number;
  /** Current look-ahead offset in native pixels, smoothed. */
  readonly lookAheadPx: number;
  /** Snapped scroll position, the only value the renderer should use. */
  readonly scrollX: number;
  readonly scrollY: number;
  /** `>= 1`. Applied to the zoom window below. */
  readonly zoom: number;
  /**
   * Top-left of the zoom window in layout pixels (the un-zoomed frame), shake included.
   * `WorldScene.applyCameraView` turns it into Phaser's camera origin.
   */
  readonly viewX: number;
  readonly viewY: number;
  /** Whole-pixel screen offset of the shake, already clamped to the frame. */
  readonly shakeX: number;
  readonly shakeY: number;
  /** `0..1`, how hard the wind is blowing past — for the speed streaks. Dynamic only. */
  readonly wind: number;
}

export interface CameraOptions {
  /**
   * Native pixels from the rear edge where a vehicle sits at rest in the default and
   * dynamic modes. Defaults to {@link CAMERA_VEHICLE_ANCHOR_FRACTION} of the *current*
   * frame, because the frame follows the window (`game/viewport.ts`).
   */
  restAnchorX?: number;
  /** Native pixels from the top edge for the ground line. */
  groundAnchorY?: number;
  /** The world's floor: the zoom window never reaches below it. Defaults to the frame bottom. */
  floorY?: () => number;
  /** Clamp scroll to the world, when the region extent is known. */
  worldMinM?: number;
  worldMaxM?: number;
}

/**
 * Look-ahead offset in native pixels for a given speed.
 *
 * Ramps with the square root of normalised speed rather than linearly, so the shift is
 * noticeable at ordinary road speeds instead of only appearing near the top end —
 * where a linear ramp puts almost all of its travel.
 */
export function lookAheadForSpeed(velocityMs: number): number {
  const normalised = clamp01(Math.abs(velocityMs) / CAMERA_LOOKAHEAD_FULL_SPEED_MS);
  const eased = Math.sqrt(normalised);
  const magnitude = eased * CAMERA_LOOKAHEAD_MAX_PX;
  return velocityMs < 0 ? -magnitude : magnitude;
}

/**
 * Layout pixels the world must be drawn past each side of the frame, so the widest zoom
 * (and its shake) never shows the edge of it.
 */
export function zoomOverscanPx(width: number = surfaceWidth()): number {
  return Math.ceil(width * (1 / CAMERA_ZOOM_MIN - 1)) + 2 * CAMERA_SHAKE_MAX_PX;
}

/** The same above the top of the frame, for a floor at layout row `floorY`. */
export function zoomHeadroomPx(floorY: number): number {
  return Math.ceil(floorY * (1 / CAMERA_ZOOM_MIN - 1)) + 2 * CAMERA_SHAKE_MAX_PX;
}

/** Peak amplitude allowed for short collision impulses (stays within the 2× overscan margin). */
const IMPULSE_SHAKE_MAX_PX = CAMERA_SHAKE_MAX_PX * 2;

/**
 * Adaptive camera shake parameters for a vehicle collision of `severity` (`0..1`).
 * Light bumps give a brief, small jolt; high-speed wrecks deliver a strong, longer rattle.
 */
export function impactCameraShakeFor(severity: number): { amplitudePx: number; durationS: number } {
  const s = clamp(severity, 0, 1);
  if (s <= 0) return { amplitudePx: 0, durationS: 0 };
  const amplitudePx = 1.2 + Math.pow(s, 0.9) * (IMPULSE_SHAKE_MAX_PX - 1.2);
  const durationS = 0.12 + Math.pow(s, 0.85) * 0.46;
  return { amplitudePx, durationS };
}
function revTension(dynamics: CameraDynamics | null | undefined): number {
  if (dynamics === null || dynamics === undefined || dynamics.redlineRpm <= 0) return 0;
  return smoothstep(0.85, 1, dynamics.engineRpm / dynamics.redlineRpm);
}

/** Forward acceleration that counts as flooring it, m/s^2. A brisk saloon's launch. */
const PUSH_REFERENCE_MS2 = 4;
/** Deceleration that counts as a hard stop, m/s^2. Most of a dry-road emergency stop. */
const BRAKE_REFERENCE_MS2 = 8;

/**
 * What the car is doing right now, each `0..1` — the dynamic mode's inputs.
 *
 * **Speed leads**; the rest are the driver's actions, which add a little on top so a
 * launch, a hard stop or a gear change is felt without drowning out what speed says.
 */
export interface DriveSignals {
  /** Speed against the dynamic mode's full speed ({@link CAMERA_DYNAMIC_FULL_SPEED_MS}). */
  speed: number;
  /** How much of a car the camera is on: `0` walking, `1` driving. */
  driving: number;
  /** Driving the car forward: real acceleration, and throttle through an engaged clutch. */
  push: number;
  /** Decelerating against the direction of travel. Gated to moving, so a stop ends it. */
  brake: number;
  /** The clutch pedal down while moving: a shift, or coasting. */
  clutchHeld: number;
  /** How close the limiter is. */
  rev: number;
  /** Wheelspin or lock-up. */
  slip: number;
  /** A gear change just happened; decays over a fraction of a second. */
  kick: number;
}

/**
 * Which way along the road the camera should look (`1` right, `-1` left).
 *
 * Normally matches `target.facing`, but flips behind the vehicle whenever Reverse is
 * selected (`REVERSE_GEAR`) so reversing frames the road behind the car in both manual
 * and automatic modes.
 */
function effectiveLookDirection(target: CameraTarget): 1 | -1 {
  const facing: 1 | -1 = target.facing === -1 ? -1 : 1;
  const gear = target.dynamics?.gear ?? target.gear;
  return gear === REVERSE_GEAR ? (-facing as 1 | -1) : facing;
}

/**
 * Read the signals off a target.
 *
 * `accelerationMs2` is signed along the world axis, like `velocityMs`; `shiftKick` is the
 * camera's own decaying gear-change pulse. Everything a driver does is weighted by
 * `vehicleWeight`, so walking — which has a speed and an acceleration too — never shakes
 * the world.
 */
export function driveSignals(target: CameraTarget, accelerationMs2: number, shiftKick = 0): DriveSignals {
  const speedMs = Math.abs(target.velocityMs);
  // At a standstill there is no direction of travel yet; a launch goes the way the car will move.
  const direction = speedMs > 0.3 ? Math.sign(target.velocityMs) : effectiveLookDirection(target);
  const along = accelerationMs2 * direction;
  const dynamics = target.dynamics ?? null;
  const engaged = dynamics === null ? 1 : clamp01(dynamics.clutchEngagement);
  const throttle = dynamics === null ? 0 : clamp01(dynamics.throttle);
  /*
   * Throttle only counts as pushing when it can reach the wheels. Revving in neutral
   * moves nothing, and must not pull the view back as though the car were launching.
   * A car that reports no gear is taken to be in one.
   */
  const inGear = dynamics?.gear === undefined || dynamics.gear !== NEUTRAL_GEAR;
  const driving = clamp01(target.vehicleWeight ?? 1);
  return {
    speed: clamp01(speedMs / CAMERA_DYNAMIC_FULL_SPEED_MS),
    driving,
    push: driving * clamp01(0.6 * clamp01(along / PUSH_REFERENCE_MS2) + (inGear ? 0.5 * throttle * engaged : 0)),
    brake: driving * clamp01(-along / BRAKE_REFERENCE_MS2) * clamp01(speedMs / 2),
    clutchHeld: dynamics === null ? 0 : (1 - engaged) * clamp01(speedMs / 5),
    rev: revTension(dynamics),
    slip: dynamics === null ? 0 : clamp01((Math.abs(dynamics.slipRatio) - 0.1) / 0.4),
    kick: driving * clamp01(shiftKick),
  };
}

/**
 * How far along its pull-back the dynamic zoom is, `0..1`, for a normalised speed.
 *
 * Half linear, half smoothstep: it moves from the first few km/h, so a town drive is not
 * static, but the steepest part of the curve is in the upper speeds where a real sense of
 * pace comes from. Roughly: a quarter of the way at 100 km/h, well over half at 200,
 * nine-tenths at 300.
 */
export function speedPullBack(speed: number): number {
  const n = clamp01(speed);
  return 0.5 * n + 0.5 * smoothstep(0, 1, n);
}

/**
 * The dynamic mode's zoom for one moment of driving.
 *
 * Speed sets it, from {@link CAMERA_DYNAMIC_REST_ZOOM} at rest to the
 * {@link CAMERA_DYNAMIC_ZOOM_MIN} cap at full speed, along {@link speedPullBack}. The
 * driver's actions nudge it by a few hundredths: pushing pulls back a little further,
 * more so at speed; a hard stop lunges in; the clutch and the limiter tighten it; a gear
 * change punches it back. None of them is ever worth as much as a real change of speed.
 */
export function dynamicZoomFor(signals: DriveSignals): number {
  let zoom = lerp(CAMERA_DYNAMIC_REST_ZOOM, CAMERA_DYNAMIC_ZOOM_MIN, speedPullBack(signals.speed));
  zoom -= 0.08 * signals.push * (0.3 + 0.7 * signals.speed);
  zoom += 0.15 * signals.brake;
  zoom += 0.05 * signals.clutchHeld;
  zoom += 0.03 * signals.rev;
  zoom -= 0.03 * signals.kick;
  return clamp(zoom, CAMERA_DYNAMIC_ZOOM_MIN, CAMERA_ZOOM_MAX);
}

/**
 * Shake amplitude, native pixels, before overscan limits it.
 *
 * **Mostly speed, and steeply progressive**: `speed^2.2`, so the ride is still through
 * town (a fraction of a pixel, which rounds away), a soft tremble at motorway speed (well
 * under a pixel at 100 km/h, about two at 200), and only violent at the top of the scale.
 * On top of that, smaller and at any speed: flooring it rumbles, a hard stop judders,
 * wheelspin and the limiter buzz, and a gear change jolts. Nothing while stationary and
 * idle, and nothing on foot.
 */
export function shakeAmplitudeFor(signals: DriveSignals): number {
  const moving = clamp01(signals.speed * 20);
  const road = signals.speed ** 2.2;
  const actions =
    0.12 * signals.push * (0.3 + signals.speed) +
    0.2 * signals.brake +
    0.15 * signals.slip * moving +
    0.08 * signals.rev * moving +
    0.15 * signals.kick;
  return CAMERA_SHAKE_MAX_PX * signals.driving * Math.min(1, road + actions);
}

/**
 * How fast the shake runs, as a multiple of the noise's base rate (about 6 Hz).
 *
 * A slow car sways; a fast one buzzes. Half the base rate at walking pace, rising
 * progressively to three times it — a high-frequency tremble around 18 Hz — at full
 * speed. The camera integrates this into a phase, so a change of speed changes the
 * pitch of the shake without making it jump.
 */
export function shakeRateFor(signals: DriveSignals): number {
  return lerp(0.5, 3, signals.speed ** 1.5);
}

/** Two incommensurate sines per axis: irregular enough to read as road, never repeating visibly. */
function shakeNoise(t: number): { x: number; y: number } {
  return {
    x: 0.6 * Math.sin(t * 37.1) + 0.4 * Math.sin(t * 23.7 + 1.3),
    y: 0.6 * (0.6 * Math.sin(t * 41.3 + 0.7) + 0.4 * Math.sin(t * 29.1 + 2.1)),
  };
}

/**
 * Zoom ratio per wheel notch under free look. A ratio, not a step: over a range this wide
 * a fixed step crawls when zoomed out and jumps when zoomed in.
 */
const MANUAL_ZOOM_RATIO = 1.08;
/** Accelerations beyond this are handoffs and teleports, not driving. */
const ACCELERATION_CLAMP_MS2 = 15;
const ACCELERATION_SMOOTHING = 6;
/** How fast a gear change's kick dies away, per second. About a fifth of a second. */
const SHIFT_KICK_DECAY = 5;

export class FollowCamera {
  private targetX = 0;
  private targetY = 0;
  private lookAheadPx = 0;
  private zoom: number = CAMERA_ZOOM;
  /** Free look's wheel zoom: a multiplier on the mode's own zoom. Back to 1 on release. */
  private freeLookZoomScale = 1;
  private freeLookOn = false;
  private cursorN = 0;
  private cursorNY = 0;
  /** Zoom window top, layout pixels, un-snapped. Smoothed like the follow target. */
  private viewTop = 0;
  private accelerationMs2 = 0;
  private shiftKick = 0;
  /** Integrated shake time: advances faster at speed, so the tremble's pitch rises smoothly. */
  private shakePhase = 0;
  private lastGear: number | null = null;
  private previousVelocityMs = 0;
  private elapsedSeconds = 0;
  private cameraMode: CameraMode = 'default';
  private readonly fixedRestAnchorX: number | null;
  private readonly fixedGroundAnchorY: number | null;
  private readonly floorY: () => number;
  private readonly worldMinM: number | null;
  private readonly worldMaxM: number | null;
  private initialised = false;
  /** Short decaying screen-shake impulse (collisions, Carstasy shift punch). */
  private impulseAmplitudePx = 0;
  private impulseRemainingS = 0;
  private impulseDurationS = 0;
  /** When false, suppresses dynamic speed shake and impulse shakes. */
  shakeEnabled = true;

  constructor(options: CameraOptions = {}) {
    this.fixedRestAnchorX = options.restAnchorX ?? null;
    this.fixedGroundAnchorY = options.groundAnchorY ?? null;
    this.floorY = options.floorY ?? surfaceHeight;
    this.worldMinM = options.worldMinM ?? null;
    this.worldMaxM = options.worldMaxM ?? null;
  }

  get mode(): CameraMode {
    return this.cameraMode;
  }

  /** Switch modes. Nothing snaps: the framing and the zoom ease into the new mode. */
  set mode(mode: CameraMode) {
    this.cameraMode = mode;
  }

  get freeLook(): boolean {
    return this.freeLookOn;
  }

  /**
   * Free look on or off. Nothing snaps either way. Turning it off also drops the wheel
   * zoom, so the next look starts from the mode's own framing rather than wherever the
   * last one was left.
   */
  set freeLook(on: boolean) {
    if (!on) this.freeLookZoomScale = 1;
    this.freeLookOn = on;
  }

  /**
   * Where the mouse is, `-1..1` on each axis: left to right, and top of the frame to the
   * floor. Only free look reads it; the last value is kept when the pointer leaves the
   * canvas, so reaching for a panel does not swing the view back.
   */
  setCursor(normalisedX: number, normalisedY = 0): void {
    this.cursorN = clamp(normalisedX, -1, 1);
    this.cursorNY = clamp(normalisedY, -1, 1);
  }

  /**
   * Free look's wheel zoom. Positive steps zoom in. Ignored while free look is off.
   *
   * Scales the mode's zoom; the scale itself is bounded so that it can cover the whole
   * range from either end — the product is clamped to the range again when it is used.
   */
  stepManualZoom(steps: number): void {
    if (!this.freeLookOn) return;
    const span = CAMERA_ZOOM_MAX / CAMERA_ZOOM_MIN;
    this.freeLookZoomScale = clamp(this.freeLookZoomScale * MANUAL_ZOOM_RATIO ** steps, 1 / span, span);
  }

  /** Trigger a short decaying screen-shake impulse (e.g. collision impact or Carstasy shift). */
  addImpulseShake(amplitudePx: number, durationS: number): void {
    if (!this.shakeEnabled || amplitudePx <= 0 || durationS <= 0) return;
    const clamped = Math.min(IMPULSE_SHAKE_MAX_PX, amplitudePx);
    if (clamped >= this.impulseAmplitudePx || this.impulseRemainingS <= 0) {
      this.impulseAmplitudePx = clamped;
      this.impulseDurationS = durationS;
      this.impulseRemainingS = durationS;
    }
  }

  /** Read per call, not cached, so it tracks a resized window. */
  private get restAnchorX(): number {
    return this.fixedRestAnchorX ?? Math.round(surfaceWidth() * CAMERA_VEHICLE_ANCHOR_FRACTION);
  }

  /** Ground low on the screen: the interesting things are above it. */
  private get groundAnchorY(): number {
    return this.fixedGroundAnchorY ?? Math.round(surfaceHeight() * 0.72);
  }

  /** Jump straight to the target without smoothing, e.g. on spawn or a scene change. */
  snapTo(target: CameraTarget): void {
    this.lookAheadPx = lookAheadForSpeed(target.velocityMs);
    this.targetX = this.desiredX(target);
    this.targetY = this.desiredY(target);
    this.zoom = this.desiredZoom(target);
    this.viewTop = this.desiredViewTop(target, clamp(this.zoom, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX));
    this.accelerationMs2 = 0;
    this.shiftKick = 0;
    this.lastGear = target.dynamics?.gear ?? null;
    this.previousVelocityMs = target.velocityMs;
    this.initialised = true;
  }

  /** Screen x the followed body should sit at. */
  private anchorX(target: CameraTarget): number {
    const width = surfaceWidth();
    if (this.freeLookOn) {
      const maxLean = width / 2 - width * CAMERA_CURSOR_EDGE_FRACTION;
      // Mouse to the right shows more to the right, which puts the body left of centre.
      return width / 2 - this.cursorN * maxLean;
    }
    const lookDirection = effectiveLookDirection(target);
    const vehicleAnchor = lookDirection === -1 ? width - this.restAnchorX : this.restAnchorX;
    return lerp(width / 2, vehicleAnchor, clamp01(target.vehicleWeight ?? 1));
  }

  private desiredX(target: CameraTarget): number {
    // On foot the avatar is centred, so it gets no look-ahead; under free look the mouse
    // decides what is ahead.
    const lookAhead = this.freeLookOn ? 0 : this.lookAheadPx * clamp01(target.vehicleWeight ?? 1);
    return metresToPixels(target.positionM) - this.anchorX(target) + lookAhead;
  }

  private desiredY(target: CameraTarget): number {
    return -this.groundAnchorY - metresToPixels(target.altitudeM);
  }

  /**
   * Where the zoom window's top wants to be, layout pixels, before it is clamped.
   *
   * `floor / zoom` is how much of the world above the floor the view holds; the body is
   * put low in that ({@link CAMERA_DYNAMIC_BODY_ROW}, dynamic) or leaned off its middle
   * toward the mouse (free look). The
   * default mode never gets here with room to move — at 1:1 the clamp pins it to 0 —
   * and nor does a zoom below 1, whose window is pinned to the floor.
   */
  private desiredViewTop(target: CameraTarget, zoom: number): number {
    const floor = this.floorY();
    const bodyY = target.screenYPx ?? floor * 0.75;
    // Dynamic holds the body low, so the view looks up at the street rather than down at it.
    let screenY = floor * CAMERA_DYNAMIC_BODY_ROW;
    if (this.freeLookOn) {
      screenY = floor / 2;
      // Mouse up shows more above, which puts the body lower on screen.
      screenY -= this.cursorNY * (floor / 2 - floor * CAMERA_CURSOR_EDGE_FRACTION);
    } else if (this.cameraMode === 'default') {
      return 0;
    }
    return bodyY - screenY / zoom;
  }

  private desiredZoom(target: CameraTarget): number {
    const own =
      this.cameraMode === 'dynamic'
        ? dynamicZoomFor(driveSignals(target, this.accelerationMs2, this.shiftKick))
        : CAMERA_ZOOM;
    // Free look scales the mode's zoom, so dynamic keeps breathing under the wheel.
    return this.freeLookOn ? clamp(own * this.freeLookZoomScale, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX) : own;
  }

  /**
   * Advance the camera. `deltaSeconds` is real frame time: the camera is presentation,
   * so it moves with the display rather than with the simulation clock.
   */
  update(target: CameraTarget, deltaSeconds: number): CameraState {
    if (!this.initialised) this.snapTo(target);
    this.elapsedSeconds += deltaSeconds;

    if (deltaSeconds > 0) {
      const raw = (target.velocityMs - this.previousVelocityMs) / deltaSeconds;
      this.accelerationMs2 = expDamp(
        this.accelerationMs2,
        clamp(raw, -ACCELERATION_CLAMP_MS2, ACCELERATION_CLAMP_MS2),
        ACCELERATION_SMOOTHING,
        deltaSeconds,
      );
    }
    this.previousVelocityMs = target.velocityMs;

    // A gear change kicks; boarding or leaving a car (no gear, or a different car's) does not.
    const gear = target.dynamics?.gear ?? null;
    if (gear !== null && this.lastGear !== null && gear !== this.lastGear) this.shiftKick = 1;
    this.lastGear = gear;
    this.shiftKick *= Math.exp(-SHIFT_KICK_DECAY * deltaSeconds);

    // Look-ahead is smoothed separately and more slowly than the follow itself.
    // Sharing one rate makes the camera lurch on every throttle lift, because the
    // offset then chases speed as fast as it chases position.
    this.lookAheadPx = expDamp(
      this.lookAheadPx,
      lookAheadForSpeed(target.velocityMs),
      CAMERA_LOOKAHEAD_SMOOTHING,
      deltaSeconds,
    );

    this.targetX = expDamp(this.targetX, this.desiredX(target), CAMERA_FOLLOW_SMOOTHING, deltaSeconds);
    this.targetY = expDamp(this.targetY, this.desiredY(target), CAMERA_FOLLOW_SMOOTHING, deltaSeconds);
    this.zoom = expDamp(this.zoom, this.desiredZoom(target), CAMERA_ZOOM_SMOOTHING, deltaSeconds);
    // The smoothing never overshoots, but a mode switch mid-ease must not leave it outside.
    const zoom = clamp(this.zoom, CAMERA_ZOOM_MIN, CAMERA_ZOOM_MAX);

    let scrollX = this.targetX;
    if (this.worldMinM !== null) {
      scrollX = Math.max(scrollX, metresToPixels(this.worldMinM));
    }
    if (this.worldMaxM !== null) {
      scrollX = Math.min(scrollX, metresToPixels(this.worldMaxM) - surfaceWidth());
    }
    const snappedX = snapToPixel(scrollX);

    const width = surfaceWidth();
    const floor = clamp(this.floorY(), 0, surfaceHeight());
    const viewWidth = width / zoom;
    // What is drawn, layout pixels: the frame plus the overscan and the headroom.
    const overscan = zoomOverscanPx(width);
    const headroom = zoomHeadroomPx(floor);
    const leftBound = -overscan;
    const rightBound = width + overscan - viewWidth;
    // The window's bottom never goes below the floor; that is its highest top.
    const floorTop = floor - floor / zoom;

    // Horizontally the window keeps the body where the follow placed it at 1:1.
    const bodyX = clamp(metresToPixels(target.positionM) - snappedX, 0, width);
    const viewLeft = clamp(bodyX * (1 - 1 / zoom), leftBound, rightBound);

    let shakeX = 0;
    let shakeY = 0;
    let wind = 0;
    let amplitude = 0;
    if (this.cameraMode === 'dynamic') {
      const signals = driveSignals(target, this.accelerationMs2, this.shiftKick);
      if (this.shakeEnabled) {
        amplitude = shakeAmplitudeFor(signals);
        this.shakePhase += deltaSeconds * shakeRateFor(signals);
      }
      wind =
        smoothstep(CAMERA_WIND_ONSET_MS, CAMERA_DYNAMIC_FULL_SPEED_MS, Math.abs(target.velocityMs)) *
        clamp01(target.vehicleWeight ?? 1);
    }

    if (this.impulseRemainingS > 0) {
      this.impulseRemainingS = Math.max(0, this.impulseRemainingS - deltaSeconds);
      if (this.shakeEnabled && this.impulseDurationS > 0) {
        const decay = this.impulseRemainingS / this.impulseDurationS;
        const impulseNow = this.impulseAmplitudePx * decay * Math.sqrt(decay);
        amplitude = Math.min(IMPULSE_SHAKE_MAX_PX, Math.max(amplitude, impulseNow));
        this.shakePhase += deltaSeconds * (24 + (impulseNow / IMPULSE_SHAKE_MAX_PX) * 18);
      }
    }

    /*
     * Vertically: zoomed in the window may range from the frame top down to the floor;
     * zoomed out it is taller than that and sits on the floor. A shaking window rests
     * one amplitude above the floor, so that it has somewhere to shake *down* into
     * rather than only up — the floor hides that far under the HUD, which is a few
     * pixels of kerb.
     */
    const restTop = floorTop - amplitude / zoom;
    this.viewTop = expDamp(
      this.viewTop,
      this.desiredViewTop(target, zoom),
      CAMERA_FOLLOW_SMOOTHING,
      deltaSeconds,
    );
    /*
     * Clamped after the smoothing, never inside it: a target held against the edge
     * would otherwise wind up and lag coming back off it.
     *
     * The top may rise past the frame into the headroom — sky and full-height buildings
     * are drawn there for the zoom-out anyway — so a body on the far pavement can still
     * be held low and the view still look up. The shake keeps its own margin inside it.
     */
    const topLimit = -(headroom - 2 * CAMERA_SHAKE_MAX_PX);
    this.viewTop = clamp(this.viewTop, Math.min(topLimit, restTop), restTop);

    if (amplitude > 0) {
      const noise = shakeNoise(this.shakePhase);
      // A screen shake of `s` moves the window by `-s / zoom`; it may not leave what is drawn.
      shakeX = Math.trunc(
        clamp(amplitude * noise.x, zoom * (viewLeft - rightBound), zoom * (viewLeft - leftBound)),
      );
      shakeY = Math.trunc(
        clamp(amplitude * noise.y, zoom * (this.viewTop - floorTop), zoom * (this.viewTop + headroom)),
      );
    }
    shakeX += 0;
    shakeY += 0;

    /*
     * The window's on-screen offset, `zoom * view`, is what snaps: that keeps the
     * world moving in whole screen pixels as the window slides, the same guarantee the
     * scroll gives at 1:1. Clamped in whole screen pixels, so rounding can never step
     * past what is drawn either.
     */
    const snapWindow = (view: number, shake: number, low: number, high: number): number =>
      clamp(Math.round(zoom * view) - shake, Math.ceil(zoom * low - 1e-9), Math.floor(zoom * high + 1e-9)) /
      zoom;
    const viewX = snapWindow(viewLeft, shakeX, leftBound, rightBound);
    const viewY = snapWindow(this.viewTop, shakeY, Math.min(0, floorTop) - headroom, floorTop);

    return {
      targetX: this.targetX,
      targetY: this.targetY,
      lookAheadPx: this.lookAheadPx,
      // Snapped last, and only here. Everything above works in continuous space.
      scrollX: snappedX,
      scrollY: snapToPixel(this.targetY),
      zoom,
      viewX,
      viewY,
      shakeX,
      shakeY,
      wind,
    };
  }

  /**
   * World metres on screen, for chunk streaming in P2-T5. With a view, the zoom
   * window's own span — wider than the frame when zoomed out — and never narrower than
   * the frame itself, so zooming back in has nothing to wait for.
   */
  visibleRangeM(
    scrollX: number,
    view?: Pick<CameraState, 'viewX' | 'zoom'>,
  ): { fromM: number; toM: number } {
    const width = surfaceWidth();
    const left = view === undefined ? 0 : Math.min(0, view.viewX);
    const right = view === undefined ? width : Math.max(width, view.viewX + width / view.zoom);
    return {
      fromM: (scrollX + left) / PIXELS_PER_METER,
      toM: (scrollX + right) / PIXELS_PER_METER,
    };
  }
}
