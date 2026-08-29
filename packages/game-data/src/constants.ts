/**
 * Canonical constants. **Single source of truth — never redefine these locally.**
 *
 * Changing any value in the first block changes the visual scale of the entire game
 * and the agreement between client prediction and server authority. CLAUDE.md §7
 * requires asking before touching them.
 */

import type { VehicleSizeClass } from '@carstasy/shared-types';

// ---------------------------------------------------------------------------
// Canonical (CLAUDE.md §3)
// ---------------------------------------------------------------------------

/** Virtual render width in native pixels. */
export const NATIVE_WIDTH = 640;
/** Virtual render height in native pixels. */
export const NATIVE_HEIGHT = 360;
/** World scale: one metre is this many native pixels. */
export const PIXELS_PER_METER = 16;
/** Assets are authored 1:1. Upscaling is integer-only and happens at the viewport. */
export const PIXEL_SCALE = 1;
/** Physics tick rate. Fixed and deterministic. */
export const FIXED_TIMESTEP_HZ = 60;
/** Colyseus state broadcast rate. */
export const SERVER_TICK_HZ = 20;
/** Region chunk width in metres. */
export const CHUNK_WIDTH_M = 128;

// ---------------------------------------------------------------------------
// Derived
// ---------------------------------------------------------------------------

/** Seconds per physics tick. */
export const FIXED_TIMESTEP_SECONDS = 1 / FIXED_TIMESTEP_HZ;
/** Seconds between server broadcasts. */
export const SERVER_TICK_SECONDS = 1 / SERVER_TICK_HZ;
/** Physics ticks per server broadcast. */
export const TICKS_PER_SERVER_BROADCAST = FIXED_TIMESTEP_HZ / SERVER_TICK_HZ;

/** World width the camera shows at native resolution: 40 m. */
export const VIEW_WIDTH_M = NATIVE_WIDTH / PIXELS_PER_METER;
/** World height the camera shows at native resolution: 22.5 m. */
export const VIEW_HEIGHT_M = NATIVE_HEIGHT / PIXELS_PER_METER;

/** Native pixels per chunk. */
export const CHUNK_WIDTH_PX = CHUNK_WIDTH_M * PIXELS_PER_METER;

export const metresToPixels = (metres: number): number => metres * PIXELS_PER_METER;
export const pixelsToMetres = (pixels: number): number => pixels / PIXELS_PER_METER;

// ---------------------------------------------------------------------------
// Road network geometry (SRS §9)
// ---------------------------------------------------------------------------

/**
 * Vertical distance between adjacent lane centrelines, in metres.
 *
 * In a side view a lane offset is a *depth* cue, not a real lane width — 3.5 m of
 * asphalt would be 56 px and put each lane most of a screen apart. 1.25 m puts them
 * 20 px apart, which is the spacing where the road still reads as receding while a
 * car two lanes over stays legible: the sedan sprite is 24 px tall, so one lane
 * nearer hides 4 px of the car behind it and two lanes nearer still leaves its whole
 * greenhouse and shoulder visible.
 *
 * Lanes declare an `index`; their world y is this multiplied by that index and added
 * to the road's baseline. There is no per-lane y in the data, so a lane cannot drift
 * away from the lane next to it.
 */
export const LANE_SPACING_M = 1.25;
/** The same spacing in native pixels: 20. */
export const LANE_SPACING_PX = LANE_SPACING_M * PIXELS_PER_METER;

/**
 * Default vertical extent of a lane's occupancy band, in metres.
 *
 * The band a vehicle is considered to be *in*. Equal to the spacing by default, so
 * bands meet without overlapping and a vehicle is in exactly one lane; a lane may
 * declare its own width for a widened or narrowed stretch.
 */
export const DEFAULT_LANE_WIDTH_M = LANE_SPACING_M;

/** Default width of a pedestrian surface, in metres. */
export const DEFAULT_PEDESTRIAN_PATH_WIDTH_M = 1.5;

/**
 * How close a lane change must bring a vehicle to the target centreline before it
 * counts as arrived, in metres. A tenth of the spacing.
 */
export const LANE_SNAP_TOLERANCE_M = LANE_SPACING_M / 10;

// ---------------------------------------------------------------------------
// Avatar (SRS §10, §22)
// ---------------------------------------------------------------------------

/** Avatar height in metres. An ordinary adult. */
export const AVATAR_HEIGHT_M = 1.75;

/**
 * Avatar height in native pixels: 28.
 *
 * Scale-true rather than stylised — 1.75 m at the canonical 16 px/m — and that is the
 * point. The sedan's body is 23 px tall, so an avatar standing beside it clears the
 * roof by five pixels, exactly as a person does. A rounder 24 px would make everyone
 * exactly roof height, which reads as a world of very short people or very large cars.
 */
export const AVATAR_HEIGHT_PX = AVATAR_HEIGHT_M * PIXELS_PER_METER;

/**
 * Shared canvas and origin for the avatar and every modular part of it.
 *
 * The same contract idea as `VEHICLE_SPRITE_CONTRACTS`: base body, hair, top, bottom,
 * shoes and held items all draw on one canvas at one origin, so composition needs no
 * offsets and a replacement part cannot land half a pixel out. The origin is the feet
 * contact line. Three rows of headroom above the figure carry tall hair and hats; one
 * row below carries a contact shadow.
 */
export const AVATAR_SPRITE_CONTRACT = Object.freeze({
  canvasWidth: 32,
  canvasHeight: 32,
  originX: 16,
  originY: 30,
  heightPx: AVATAR_HEIGHT_PX,
});

/** Walking pace, m/s. An unhurried adult. */
export const AVATAR_WALK_SPEED_MS = 1.5;
/**
 * How hard an avatar accelerates to walking pace, m/s^2.
 *
 * Brisk on purpose: reaching pace in about a fifth of a second makes walking feel
 * responsive rather than sluggish, and nobody has ever wanted a run-up to walk.
 */
export const AVATAR_ACCELERATION_MS2 = 8;
/** Sideways pace when stepping between pedestrian surfaces, m/s. */
export const AVATAR_LATERAL_SPEED_MS = 1;
/** Metres per stride. Drives the walk cycle, which advances by distance, not time. */
export const AVATAR_STRIDE_M = 0.75;

/** Seconds the enter-vehicle animation takes (SRS §22.2). */
export const AVATAR_ENTER_SECONDS = 0.6;
/** Seconds the exit-vehicle animation takes. */
export const AVATAR_EXIT_SECONDS = 0.6;
/** Seconds a generic interaction takes: a door, a switch, a shop counter. */
export const AVATAR_INTERACT_SECONDS = 0.35;

/**
 * How close an avatar must be to a vehicle to get in, metres.
 *
 * Measured to the vehicle's origin, which is its ground-contact centre, so this has
 * to cover half a car plus arm's reach: 3 m puts the prompt up alongside a sedan
 * rather than only at its exact middle.
 */
export const AVATAR_VEHICLE_REACH_M = 3;

// ---------------------------------------------------------------------------
// Physical constants
// ---------------------------------------------------------------------------

/** Standard gravity, m/s^2. */
export const GRAVITY_MS2 = 9.80665;
/** Air density at sea level, kg/m^3. Used for aerodynamic drag. */
export const AIR_DENSITY_KGM3 = 1.225;

// ---------------------------------------------------------------------------
// Camera (CLAUDE.md §3 camera policy)
// ---------------------------------------------------------------------------

/**
 * There is **no dynamic zoom**. Zoom below 1.0 breaks integer pixel alignment and
 * violates the nearest-neighbour contract (SRS §30A.5). Speed is communicated by a
 * forward look-ahead offset, motion smear and audio instead.
 */
export const CAMERA_ZOOM = 1;

/** Speed at which the camera look-ahead reaches its maximum, m/s (~144 km/h). */
export const CAMERA_LOOKAHEAD_FULL_SPEED_MS = 40;
/** Maximum forward look-ahead, in native pixels. A quarter of the screen width. */
export const CAMERA_LOOKAHEAD_MAX_PX = 160;
/** Rate at which the look-ahead target is smoothed. Applied pre-snap, never post-snap. */
export const CAMERA_LOOKAHEAD_SMOOTHING = 2.5;
/** Rate at which the camera tracks the follow target. */
export const CAMERA_FOLLOW_SMOOTHING = 8;

// ---------------------------------------------------------------------------
// Vehicle sprite contract (CLAUDE.md §3)
// ---------------------------------------------------------------------------

/**
 * Canvas and origin per size class.
 *
 * Every vehicle **and every modular part for that vehicle** shares one canvas per
 * size class. The origin sits at the ground-contact centreline: x at the canvas
 * centre, y at the tyre contact line. A part that does not align is a build failure,
 * enforced by `tools/asset-validator`.
 */
export interface VehicleSpriteContract {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly originX: number;
  readonly originY: number;
  /** Typical body length in metres, for sanity-checking model data. */
  readonly typicalBodyLengthM: number;
}

export const VEHICLE_SPRITE_CONTRACTS: Readonly<Record<VehicleSizeClass, VehicleSpriteContract>> =
  Object.freeze({
    compact: { canvasWidth: 112, canvasHeight: 56, originX: 56, originY: 50, typicalBodyLengthM: 4.2 },
    sedan: { canvasWidth: 128, canvasHeight: 64, originX: 64, originY: 56, typicalBodyLengthM: 4.9 },
    suv: { canvasWidth: 128, canvasHeight: 72, originX: 64, originY: 64, typicalBodyLengthM: 4.9 },
    truck: { canvasWidth: 192, canvasHeight: 96, originX: 96, originY: 86, typicalBodyLengthM: 7.5 },
  });

/** Look up the canvas/origin contract for a size class. */
export function getVehicleSpriteContract(sizeClass: VehicleSizeClass): VehicleSpriteContract {
  return VEHICLE_SPRITE_CONTRACTS[sizeClass];
}
