/**
 * Canonical constants. **Single source of truth — never redefine these locally.**
 *
 * Changing any value in the first block changes the visual scale of the entire game
 * and the agreement between client prediction and server authority. The architecture contract
 * requires asking before touching them.
 */

import type { VehicleSizeClass } from '@carstasy/shared-types';

// ---------------------------------------------------------------------------
// Canonical
// ---------------------------------------------------------------------------

/**
 * Reference render width in native pixels.
 *
 * The frame the art is authored against and the size a baked region's screen offsets
 * are measured from. The *canvas* follows the window (see `RENDER_SURFACE_LIMITS`);
 * this is the framing every proportion here was chosen at, and the size the game falls
 * back to when no window has been measured yet.
 *
 * Doubled from 1280 x 720 at 32 px/m on 2026-09-15, together with `PIXELS_PER_METER`.
 * Exactly doubled, which is why this scale was chosen over 48 px/m: a procedural
 * generator scales by a constant rather than being redrawn, and an authored sprite that
 * has to be replaced is replaced at an integer multiple.
 *
 * The camera therefore shows 30 m rather than 40 m. That is the cost, and it was paid
 * deliberately: the Seiran's artwork is a reduction of an eight-tone illustration, and
 * at 32 px/m the whole car is 156 px long, which is not enough pixels to hold a shut
 * line, a beltline and a wheel arch apart from each other.
 */
export const NATIVE_WIDTH = 1920;
/** Reference render height in native pixels. See `NATIVE_WIDTH`. */
export const NATIVE_HEIGHT = 1080;
/** World scale: one metre is this many native pixels. */
export const PIXELS_PER_METER = 64;
/** Assets are authored 1:1. Upscaling is integer-only and happens at the viewport. */
export const PIXEL_SCALE = 1;

/**
 * How large a surface the renderer will actually draw, and the bounds it is held to.
 *
 * `NATIVE_WIDTH` x `NATIVE_HEIGHT` is the **reference** frame: the size the art is
 * authored against, the size a baked region's screen offsets are computed against, and
 * the framing every design decision here was made at. It is no longer the size of the
 * canvas, because a fixed canvas cannot fill a window that is not exactly 16:9 — a
 * maximised browser on a 1080p display is about 1920 x 950, and fitting 1920 x 1080
 * into it left a fifth of the screen black down either side.
 *
 * So the surface follows the window instead, in native pixels, at a whole-number zoom.
 * A wider window shows more street; a taller one shows more sky and more road. Nothing
 * about the world changes — `PIXELS_PER_METER` is untouched, so a metre is 64 px on
 * every display and two players at different window sizes still agree about everything
 * except how much of the scene they can see at once.
 *
 * The bounds are what keep that honest:
 *
 * - `maxWidth` / `maxHeight` cap how much world a very large display may reveal. Past
 *   them the canvas is letterboxed rather than grown, so an ultrawide monitor does not
 *   quietly become a gameplay advantage and a parallax panel does not have to tile over
 *   an unbounded span.
 * - `minWidth` / `minHeight` are the floor. A window smaller than this still draws at
 *   the floor and has the canvas scaled down by a fraction to fit — the old behaviour,
 *   and still the honest one, because there is no smaller frame the HUD fits in.
 * - `zoomFloorWidth` / `zoomFloorHeight` decide when the cap may raise the zoom instead
 *   of letterboxing. A 3840 x 2000 window is over the cap at 1x, and halving it to
 *   1920 x 1000 fills the window exactly; a 3440 x 1440 ultrawide halves to 720 rows,
 *   which is less frame than the HUD and the street need, so that one letterboxes.
 */
export const RENDER_SURFACE_LIMITS = Object.freeze({
  maxWidth: 2560,
  maxHeight: 1440,
  minWidth: 960,
  minHeight: 540,
  zoomFloorWidth: 1600,
  zoomFloorHeight: 900,
});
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

/** World width the camera shows at the reference resolution: 30 m. */
export const VIEW_WIDTH_M = NATIVE_WIDTH / PIXELS_PER_METER;
/** World height the camera shows at the reference resolution: 16.875 m. */
export const VIEW_HEIGHT_M = NATIVE_HEIGHT / PIXELS_PER_METER;

/** Native pixels per chunk. */
export const CHUNK_WIDTH_PX = CHUNK_WIDTH_M * PIXELS_PER_METER;

/**
 * The scale the hand-tuned procedural art was authored at, px/m.
 *
 * Roads, buildings and avatars are drawn from proportions and `PIXELS_PER_METER`, so
 * they simply came out finer when the world doubled. The street furniture and the
 * parallax panels are not: they are shapes placed pixel by pixel at sizes chosen by eye,
 * and a streetlight authored 96 px tall is 3 m at 32 px/m and 1.5 m at 64.
 *
 * Rather than a mechanical doubling of every coordinate in three thousand lines of
 * drawing code, those generators declare this as their canvas scale, and `PixelCanvas`
 * rasterises their shapes at the finer resolution — see the note on drawing space there.
 * The sizes are then right, circles and diagonals and profiles are genuinely re-drawn at
 * the new resolution, and the detail *density* is the one thing still authored for 32:
 * a single plotted pixel has no shape to rasterise more finely and does become a block.
 *
 * **This is a bridge, not a destination.** Each of those generators wants redrawing, and
 * when one is, it drops the scale and draws at `PIXELS_PER_METER` like everything else.
 */
export const AUTHORED_PIXELS_PER_METER = 32;

/** How many of today's pixels one pixel of that art is worth. */
export const AUTHORED_ART_SCALE = PIXELS_PER_METER / AUTHORED_PIXELS_PER_METER;

export const metresToPixels = (metres: number): number => metres * PIXELS_PER_METER;
export const pixelsToMetres = (pixels: number): number => pixels / PIXELS_PER_METER;

// ---------------------------------------------------------------------------
// Road network geometry
// ---------------------------------------------------------------------------

/**
 * Vertical distance between adjacent lane centrelines, in metres.
 *
 * In a side view a lane offset is a *depth* cue, not a real lane width — 3.5 m of
 * asphalt would be 224 px and put each lane most of a screen apart. 1.25 m puts them
 * 80 px apart, which is the spacing where the road still reads as receding while a
 * car two lanes over stays legible: the sedan sprite is 93 px tall, so one lane
 * nearer hides 13 px of the car behind it and two lanes nearer still leaves its whole
 * greenhouse and shoulder visible.
 *
 * Lanes declare an `index`; their world y is this multiplied by that index and added
 * to the road's baseline. There is no per-lane y in the data, so a lane cannot drift
 * away from the lane next to it.
 */
export const LANE_SPACING_M = 1.25;
/** The same spacing in native pixels: 80. */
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
 * Default depth of a pedestrian crossing along the road, in metres.
 *
 * Shared rather than an area's own number, because the crossing's artwork has to match
 * the span the region lays out for it exactly: `tools/region-builder` places a crossing
 * this deep and `tools/asset-forge` bakes its zebra stripes to fit that same span — a
 * fixed *count* of stripes over the real depth, the rule `JUNCTION_ARM_PX`'s own
 * crossing already follows, rather than a fixed pitch that lands however many stripes
 * it happens to. A number written down twice is a number that drifts.
 */
export const DEFAULT_CROSSING_WIDTH_M = 3;
/** The same in native pixels: 192. */
export const DEFAULT_CROSSING_WIDTH_PX = DEFAULT_CROSSING_WIDTH_M * PIXELS_PER_METER;

/**
 * Height of the kerb face between a pavement and the carriageway, in metres.
 *
 * Canonical because three programs have to agree about it and none of them owns it:
 * `tools/region-builder` subtracts it when it lays out a cross-section, `tools/asset-forge`
 * draws a kerb tile exactly this tall, and the client positions that tile against the
 * carriageway edge. It was three separate numbers before, and they had drifted — the
 * geometry reserved a quarter of a metre and the artwork filled four pixels of it, so at
 * 64 px/m the kerb was six centimetres of pale line and the street had no visible edge at
 * all. That is the "invisible kerb" this constant exists to make impossible.
 *
 * A real kerb is 100–150 mm; this is taller because it is doing a second job. In a side
 * view the kerb is the only thing separating the carriageway from the pavement, and a
 * 120 mm one is eight pixels of concrete between two large textured areas, which reads
 * as a gap rather than as a step.
 */
export const KERB_DEPTH_M = 0.25;
/** The same in native pixels: 16. */
export const KERB_DEPTH_PX = KERB_DEPTH_M * PIXELS_PER_METER;

/**
 * Default width of a cross street's mouth where it meets the boulevard, in metres.
 *
 * Seen end-on, so this is how much of the main street the junction eats. Sized from
 * what has to fit *across* it rather than from a real junction: two lanes of traffic
 * facing the camera at roughly 1.8 m a car, plus a kerb either side. Cars driving down
 * a cross street are P10-T7's problem, but the room for them is a geometry decision and
 * making it later would mean re-cutting every junction in the region.
 *
 * Deliberately tight. The camera shows 40 m, so a junction is already a fifth of the
 * frame; a realistically-proportioned cross street would be half of it.
 */
export const DEFAULT_INTERSECTION_MOUTH_M = 7;

/**
 * How far the pavement's corner curls into a cross street either side of the mouth.
 *
 * Part of the junction's *clearance* — the span no facade may be built across and no
 * street furniture scattered into — rather than only its artwork, because a bin
 * standing on a kerb return is standing in the road.
 */
export const INTERSECTION_KERB_RETURN_M = 1.5;

/** How far back from the mouth a car's stop line is painted, in metres. */
export const STOP_LINE_SETBACK_M = 1;

/**
 * All-red clearance between one direction losing its green and the other gaining it,
 * in seconds.
 *
 * A real junction holds every aspect red for a moment so the box empties. Kept because
 * it is what makes the derived cross-street program *safe* rather than merely opposite:
 * without it the cross street goes green on the same tick the boulevard goes red, and
 * the first thing P10-T7's traffic does is drive into the side of itself.
 */
export const SIGNAL_ALL_RED_SECONDS = 1;

/** How long the cross street shows amber before the boulevard's green returns. */
export const SIGNAL_CROSS_AMBER_SECONDS = 3;

/**
 * The traffic signal's geometry, in native pixels, at the canonical 64 px/m.
 *
 * Shared because three programs have to agree on it to the pixel: the forge draws the
 * dark fitting, the forge draws a lit lens and a bloom on the *same* canvas, and the
 * client drops a countdown digit into a recess in it. A pixel out is a glow beside its
 * lamp, or a number floating next to its box, and neither is visible until the moment
 * the light changes.
 *
 * ## The numbers are native pixels, and that is the fix
 *
 * They used to be authored-scale ones. `SIGNAL_HEAD_PX` was doubled when the world went
 * to 64 px/m, and the generator that draws from it kept its `AUTHORED_ART_SCALE` canvas
 * — so every coordinate here was doubled *twice*: the image came out 352 x 400 while
 * this contract described a 176 x 200 one. The client duly placed the mast 160 px from
 * the left of an image whose mast was at 320, and dropped the countdown 110 px above a
 * recess that was 220 px up. That is the report of "floating lights and a timer", and
 * it is the same class of mistake as the building storeys before it: one number written
 * down in two spaces.
 *
 * So the fitting is drawn at 1:1 now and every number below is a real length. A lens is
 * a 300 mm signal lens, the housing is a 1.3 m three-aspect head, the mast arm reaches
 * three metres out over the carriageway, and the countdown is a 300 mm pedestrian
 * display. Nothing here is a proportion picked to look right.
 *
 * The post is at `postX`, near the right edge rather than the middle, which is what a
 * mast arm actually looks like. The renderer mirrors the whole sprite for the opposite
 * direction and offsets the draw so the *post* lands on the kerb either way.
 */
export const SIGNAL_HEAD_PX = Object.freeze({
  /** 4.5 m across: three metres of arm plus the pole and its margins. */
  width: 288,
  /** 5.75 m to the top of the mast. */
  height: 368,
  /** Centre column of the mast. Not the canvas centre — see above. */
  postX: 264,
  /** Centre column of the head's lenses, out over the carriageway. */
  lensX: 72,
  /** Centre rows of the three lenses, in `SIGNAL_ASPECTS` order: red, amber, green. */
  lensY: Object.freeze([50, 77, 104]),
  /** A 300 mm lens. */
  lensRadius: 10,
  /** Top-left of the first countdown digit, in the recess under the head. */
  digitX: 60,
  digitY: 132,
  /** One digit's cell. Two of them, `digitGap` apart, make the display. */
  digitWidth: 12,
  digitHeight: 22,
  digitGap: 4,
});

/**
 * The junction arm: a cross street seen end-on, in native pixels.
 *
 * Measured from the boulevard's own carriageway edge outward. There is no perspective
 * in any of it — an earlier version drew the far arm as a street receding to a
 * vanishing point with a building capping it, which looked like a painting hung in a
 * gap rather than a street, and it towered over any district whose frontages are low.
 *
 * What is drawn instead is the district's *own* road tiles running up (or down) between
 * two kerbs, a compressed crossing over them, and the cross street's own kerb and
 * pavement closing the far one off. Because the surface comes from the district
 * (`DistrictSurfaces.laneAssetIds`), a junction in the concrete-slab stretch is
 * concrete and one under the freeway is chipseal, with no new artwork for either.
 *
 * The near arm gets `pavementDepth` and nothing else. The near pavement's far edge is
 * the bottom of the world — `groundScreenYFor` puts it on the HUD's top row — so there
 * is no screen below it to run a street into.
 */
export const JUNCTION_ARM_PX = Object.freeze({
  /**
   * How deep an arm runs: **exactly the kerb and pavement the mouth replaces**, and the
   * word exactly is the fix.
   *
   * It was 56 — a number picked as "enough to park a front-view sedan in" — while the
   * street it is cut into removes `KERB_DEPTH_PX + DEFAULT_PEDESTRIAN_PATH_WIDTH_M`, or
   * 112 px, on each side for the mouth. So every junction in the region drew half an
   * arm and left the other half as a hole: sky where the pavement had been, with the
   * frontages standing behind it. That is the "junction arms only appear half" report,
   * and it is a subtraction that was written down twice and never checked against
   * itself.
   *
   * Derived now, so it cannot come apart again. A wider pavement makes a deeper arm
   * with no second edit, which is the whole point of `DEFAULT_PEDESTRIAN_PATH_WIDTH_M`
   * being the number `drawPath` also paves to.
   *
   * An arm is still a *pathway with road on it* and nothing more. It does not depict
   * the street continuing, and two earlier versions that tried both failed the same
   * way: a perspective panel read as a poster hung in the frontage, and a plain band
   * capped with the cross street's own kerb and pavement read as a road going nowhere.
   * A side view cannot show depth it does not have, and pretending otherwise looks
   * worse than not trying.
   */
  depth: KERB_DEPTH_PX + DEFAULT_PEDESTRIAN_PATH_WIDTH_M * PIXELS_PER_METER,
  /**
   * The kerb running up each side of an arm: the same 250 mm the boulevard's own kerbs
   * are deep, turned ninety degrees. It was 8 px — half of that — which left the two
   * kerbs reading as painted lines rather than as the same masonry the street either
   * side of them is edged with.
   */
  sideKerbWidth: KERB_DEPTH_PX,
  /**
   * The compressed crossing over the arm, and how far out from the boulevard it sits.
   *
   * Just off the carriageway, where somebody walking along the pavement would actually
   * step across. Both grew with the arm, and the pair still has to fit inside `depth`
   * with room for the crossing to be *on* the arm rather than at its lip.
   */
  crossingDepth: 56,
  crossingOffset: 24,
});

/**
 * How close a lane change must bring a vehicle to the target centreline before it
 * counts as arrived, in metres. A tenth of the spacing.
 */
export const LANE_SNAP_TOLERANCE_M = LANE_SPACING_M / 10;

// ---------------------------------------------------------------------------
// Avatar
// ---------------------------------------------------------------------------

/**
 * Avatar height in metres, when nobody has chosen one. An ordinary adult.
 *
 * The walking simulation does not read a height at all — a person's footprint on the
 * pavement is the same whatever their stature — so this is the default for a new
 * appearance and the figure the contract's headroom is measured against.
 */
export const AVATAR_HEIGHT_M = 1.75;

/**
 * The heights an avatar can be, metres.
 *
 * Presets rather than a slider, like every other appearance choice, and scale-true: at
 * 64 px/m a 1.60 m woman is 102 px and a 1.90 m man 122 px, so both stand beside a car
 * exactly as tall as they would in the street.
 */
export const AVATAR_HEIGHT_PRESETS_M: readonly number[] = Object.freeze([1.6, 1.65, 1.7, 1.75, 1.8, 1.85, 1.9]);

/**
 * Avatar height in native pixels: 112.
 *
 * Scale-true rather than stylised — 1.75 m at the canonical 64 px/m — and that is the
 * point. The sedan's body is 93 px tall, so an avatar standing beside it clears the
 * roof by nineteen pixels, exactly as a person does. A rounder number would make
 * everyone exactly roof height, which reads as a world of very short people or very
 * large cars.
 */
export const AVATAR_HEIGHT_PX = AVATAR_HEIGHT_M * PIXELS_PER_METER;

/**
 * The canvas and origin every standing avatar frame is drawn on.
 *
 * 128 x 160 with the origin at the feet contact line, x centred. Grown from 128 x 128 on
 * 2026-09-23 for the avatar rework: at the old size a 1.75 m figure had eight rows above
 * its head, which could hold neither the tallest height preset nor a cap on it. Forty
 * rows now carry a 1.90 m person in a beanie with room to spare, and the eight below the
 * origin carry the contact shadow and a heel that lifts in a run.
 *
 * Avatars are drawn at runtime by `packages/avatar-rig` rather than shipped as files, so
 * this is the contract the rig draws to — and the one `tools/asset-validator` holds any
 * hand-drawn avatar override to.
 */
export const AVATAR_SPRITE_CONTRACT = Object.freeze({
  canvasWidth: 128,
  canvasHeight: 160,
  originX: 64,
  originY: 152,
  heightPx: AVATAR_HEIGHT_PX,
});

/**
 * The avatar's ground shadow: a canvas of its own, like `VEHICLE_SHADOW_CONTRACT`.
 *
 * Separate from the figure for the car's reason. A shadow belongs to the ground, so it is
 * drawn at the avatar's x and the *ground's* y, multiplied into the road and faded by the
 * hour; drawn into every frame of the rig it would rise with a jump, go day-bright at
 * midnight and have to be drawn again for every outfit. One sheet serves every look and
 * every frame.
 *
 * 64 x 12 holds a 0.65 m footprint with room to spare. The origin is the contact line,
 * two rows above the bottom: the ellipse is centred on the feet and recedes a little
 * behind them, which is where the ground is in a side view.
 */
export const AVATAR_SHADOW_CONTRACT = Object.freeze({
  width: 64,
  height: 12,
  originX: 32,
  originY: 10,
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

/**
 * Jogging pace, m/s, with the sprint held.
 *
 * A jog rather than a sprint: a little over twice walking pace, which covers a block in a
 * few seconds without making the car pointless, and is what a person in jeans can keep up.
 */
export const AVATAR_RUN_SPEED_MS = 3.4;
/**
 * Metres per stride at a run. Longer than a walk's, so the cycle keeps pace with the
 * ground at a run instead of the feet skating.
 */
export const AVATAR_RUN_STRIDE_M = 1.1;
/** How much faster the sprint carries an avatar across the depth of the scene. */
export const AVATAR_RUN_LATERAL_SCALE = 1.6;

/** Seconds the enter-vehicle animation takes. */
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
// Camera
// ---------------------------------------------------------------------------

/**
 * The default mode's zoom: 1:1, art pixels on whole screen pixels.
 *
 * The dynamic and cursor modes range either side of it, from {@link CAMERA_ZOOM_MIN} to
 * {@link CAMERA_ZOOM_MAX}. Below 1 the view shows more world than one frame, so the
 * scene lays the world out wider and taller than the frame by the headroom the minimum
 * needs (`game/camera.ts`), and art shrinks below one screen pixel per art pixel —
 * nearest-neighbour, so still crisp, but not every pixel lands the same size. That
 * trade was chosen on 2026-09-24 for the range it buys.
 */
export const CAMERA_ZOOM = 1;
/** Furthest the dynamic and cursor modes pull back. Shows 1/0.6 = 1.67x the frame. */
export const CAMERA_ZOOM_MIN = 0.6;
/** Closest the dynamic and cursor modes zoom in. */
export const CAMERA_ZOOM_MAX = 2;
/**
 * The dynamic mode at rest, before any nudge. A gentle close-up rather than a deep one:
 * from here the progressive pull-back puts 100 km/h at about 1.14x and 200 km/h at 1:1,
 * and there is still room above for braking and the clutch to lunge into.
 */
export const CAMERA_DYNAMIC_REST_ZOOM = 1.25;
/**
 * Where the dynamic mode holds the body vertically, as a fraction of the way down the
 * world above the HUD. Below the middle, so more of the view is what is *above* the
 * street — the buildings, the skyline and the sky — rather than the kerb in front of it.
 */
export const CAMERA_DYNAMIC_BODY_ROW = 0.68;
/**
 * Furthest the dynamic mode pulls back, however hard the car is driven. Tighter than
 * {@link CAMERA_ZOOM_MIN} on purpose: stretched further than this the street reads as a
 * model, and the car as a toy on it. The cursor mode's wheel keeps the full range.
 */
export const CAMERA_DYNAMIC_ZOOM_MIN = 0.8;
/**
 * The top of the dynamic mode's speed scale, m/s (360 km/h). Zoom and shake are both
 * progressive curves of speed against this: gentle through town and motorway speeds,
 * building through the ones a tuned car reaches, and only fully out and fully violent
 * up here. A scale that topped out at ordinary top speeds would have nowhere left to go.
 */
export const CAMERA_DYNAMIC_FULL_SPEED_MS = 100;
/** Rate the zoom chases its target. Slow: a zoom that follows every lift reads as seasickness. */
export const CAMERA_ZOOM_SMOOTHING = 1.6;
/** Largest dynamic-mode shake, native pixels, before overscan clamps it. Reached near full speed. */
export const CAMERA_SHAKE_MAX_PX = 8;
/** Speed at which wind streaks start to show, m/s (~72 km/h). */
export const CAMERA_WIND_ONSET_MS = 20;
/**
 * Default-mode rest anchor, as a fraction of the frame width from the edge *behind* the
 * vehicle. Pushes the car into the rear corner so most of the frame is road ahead.
 */
export const CAMERA_VEHICLE_ANCHOR_FRACTION = 0.18;
/**
 * Closest the cursor-mode lean lets the followed body get to either frame edge, as a
 * fraction of the frame width. Keeps the player on screen however far the mouse goes.
 */
export const CAMERA_CURSOR_EDGE_FRACTION = 0.14;

/** Speed at which the camera look-ahead reaches its maximum, m/s (~144 km/h). */
export const CAMERA_LOOKAHEAD_FULL_SPEED_MS = 40;
/** Maximum forward look-ahead, in native pixels. A quarter of the screen width. */
export const CAMERA_LOOKAHEAD_MAX_PX = 160;
/** Rate at which the look-ahead target is smoothed. Applied pre-snap, never post-snap. */
export const CAMERA_LOOKAHEAD_SMOOTHING = 2.5;
/** Rate at which the camera tracks the follow target. */
export const CAMERA_FOLLOW_SMOOTHING = 8;

// ---------------------------------------------------------------------------
// Energy, heat and air
// ---------------------------------------------------------------------------

/**
 * Fraction of an engine's waste heat that goes into the coolant.
 *
 * The rest leaves down the exhaust pipe, where the cooling system never sees it. This
 * is the number that decides whether a build cooks: a 400 kW engine at 34% efficiency
 * is throwing away 780 kW, and the difference between the radiator having to deal with
 * a third of that or all of it is the difference between a hard lap and a hard hour.
 *
 * A single constant rather than a per-vehicle field because it barely varies between
 * engines, and a value every car would set identically is a canonical constant, not
 * data.
 */
export const ENGINE_COOLANT_WASTE_FRACTION = 0.45;

/**
 * How wide the thermostat's opening ramp is, kelvin.
 *
 * A cold engine has to warm up, which means it must reject almost nothing until it is
 * near operating temperature. Without a thermostat the whole cooling system runs
 * flat out from the first tick and the engine sits a few degrees above ambient
 * forever — which would make warm-up invisible and heat soak impossible.
 *
 * Ramped rather than switched, because a hard threshold at 60 Hz chatters the cooling
 * on and off across a tick boundary and shows up as a temperature that buzzes.
 */
export const THERMOSTAT_OPEN_BAND_C = 12;

/**
 * The least grip a tyre keeps when it is far outside its temperature window.
 *
 * A floor rather than a slope to zero, because a slick on a cold morning should be
 * genuinely alarming and not literally undriveable — the player has to be able to get
 * far enough to put heat in them, or the tyre is not a choice, it is a trap.
 */
export const TYRE_MIN_GRIP_FRACTION = 0.55;

/**
 * The air temperature every aerodynamic and combustion figure is quoted at, °C.
 *
 * Drag areas, torque curves and cooling rates in vehicle data are all measured here,
 * so ambient temperature acts as a *ratio* against it rather than as an absolute.
 */
export const REFERENCE_AIR_TEMPERATURE_C = 20;

/** Celsius offset of absolute zero. Air density is a ratio of absolute temperatures. */
export const ABSOLUTE_ZERO_C = -273.15;

/**
 * The most drag a vehicle can shed by sitting directly in one same-size vehicle's
 * wake (§38).
 *
 * Real slipstreaming is worth rather more than this at racing speeds, but a large
 * number turns every race into a rubber band: the car behind always closes, and
 * position stops being earned. Kept subtle enough to reward a driver who holds a line
 * and small enough that it never overtakes for them.
 */
export const SLIPSTREAM_MAX_DRAG_REDUCTION = 0.4;

/**
 * Hard ceiling on drag reduction in a multi-car drafting train or behind a much
 * larger vehicle (e.g. a sedan tucked into a truck's wake).
 */
export const SLIPSTREAM_CHAIN_MAX_DRAG_REDUCTION = 0.52;

/**
 * Diminishing weight applied to each additional aligned wake in a drafting train
 * (second-strongest wake counts at `w`, third at `w^2`, etc.).
 */
export const SLIPSTREAM_CHAIN_SECONDARY_WEIGHT = 0.25;

/**
 * Maximum drag reduction a leading vehicle gains when a follower sits tightly behind
 * its rear bumper, filling its low-pressure rear wake ("wake fill" / tandem draft).
 */
export const SLIPSTREAM_WAKE_FILL_MAX_DRAG_REDUCTION = 0.12;

/**
 * Bumper-to-bumper reach behind a leader where a trailing car can fill its rear wake,
 * in leading-vehicle body lengths. Only triggers when a follower is tucked tightly
 * behind the bumper (~1 car length).
 */
export const SLIPSTREAM_WAKE_FILL_RANGE_BODY_LENGTHS = 1.0;

/**
 * How far back a wake reaches bumper-to-bumper, in leading-vehicle body lengths.
 *
 * Expressed in body lengths rather than metres because a truck leaves a far bigger
 * hole in the air than a hatchback, and a fixed distance would have made drafting
 * behind an articulated lorry worth exactly as much as drafting behind a Kei car.
 */
export const SLIPSTREAM_RANGE_BODY_LENGTHS = 4.5;

/**
 * How close two vehicles must be across the road to count as in line, metres.
 *
 * Matched to `VEHICLE_LATERAL_EXTENT_M` (0.62 m) with a tiny wake-edge margin so
 * pulling out to overtake drops the car cleanly into fresh air rather than drafting
 * from nearly a full lane over.
 */
export const SLIPSTREAM_LATERAL_TOLERANCE_M = 0.65;

/**
 * Speed below which slipstream stops mattering, m/s.
 *
 * Drag scales with the square of speed, so at town pace there is almost nothing to
 * save. Applied to both leader and follower so a crawling car cannot project a
 * highway-speed wake.
 */
export const SLIPSTREAM_MIN_SPEED_MS = 12;

/**
 * Bounds on the `leader.dragAreaM2 / follower.dragAreaM2` wake-strength multiplier.
 *
 * A boxy truck shelters a sleek sedan more than a compact shelters a truck, while
 * clamping prevents extreme ratios from breaking balance.
 */
export const SLIPSTREAM_DRAG_AREA_SCALE_MIN = 0.7;
export const SLIPSTREAM_DRAG_AREA_SCALE_MAX = 1.3;

/**
 * Fraction of ram-air cooling lost per unit of slipstream drag reduction ("dirty air").
 *
 * Sitting tight in another car's hot wake trims radiator and brake duct airflow
 * (~14% less ram-air cooling at 0.40 drag cut), so prolonged drafting warms the
 * engine and brakes faster.
 */
export const SLIPSTREAM_COOLING_LOSS_RATIO = 0.35;

// ---------------------------------------------------------------------------
// Vehicle sprite contract
// ---------------------------------------------------------------------------

/**
 * Canvas and origin per size class.
 *
 * Every vehicle **and every modular part for that vehicle** shares one canvas per
 * size class. The origin sits at the ground-contact centreline: x at the canvas
 * centre, y at the tyre contact line. A part that does not align is a build failure,
 * enforced by `tools/asset-validator`.
 *
 * **The wheel is the one exception**, and `wheelCanvas` is why. A wheel is the only
 * part that is transformed independently of the body — it turns — so it cannot
 * compose statically no matter which canvas it is drawn on. Rotation happens about a
 * sprite's own origin, so a wheel drawn at its axle position on the shared canvas
 * would *orbit* the vehicle centre rather than spin. It therefore gets a small square
 * canvas of its own with the origin at the middle, which is the axle. Everything else
 * — alignment, swappability, the validator's checks — works exactly as before, because
 * where that square lands is still declared by the vehicle's `wheel` attachment point.
 */
export interface VehicleSpriteContract {
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  readonly originX: number;
  readonly originY: number;
  /** Typical body length in metres, for sanity-checking model data. */
  readonly typicalBodyLengthM: number;
  /**
   * Side of the square canvas a wheel sprite is drawn on, with the axle at its centre.
   *
   * Sized to swallow the largest rim-and-tyre the class can wear, not the stock one:
   * a sedan's stock tyre is 42 px across, and 64 leaves room for a plus-sized wheel
   * without a second contract. Even, so the centre falls on a pixel boundary.
   */
  readonly wheelCanvas: number;
}

export const VEHICLE_SPRITE_CONTRACTS: Readonly<Record<VehicleSizeClass, VehicleSpriteContract>> =
  Object.freeze({
    compact: {
      canvasWidth: 448, canvasHeight: 224, originX: 224, originY: 200,
      typicalBodyLengthM: 4.2, wheelCanvas: 64,
    },
    sedan: {
      canvasWidth: 512, canvasHeight: 256, originX: 256, originY: 224,
      typicalBodyLengthM: 4.9, wheelCanvas: 64,
    },
    suv: {
      canvasWidth: 512, canvasHeight: 288, originX: 256, originY: 256,
      typicalBodyLengthM: 4.9, wheelCanvas: 80,
    },
    truck: {
      canvasWidth: 768, canvasHeight: 384, originX: 384, originY: 344,
      typicalBodyLengthM: 7.5, wheelCanvas: 112,
    },
  });

/**
 * The ground shadow's own canvas, shared by every vehicle.
 *
 * Deliberately *not* the vehicle sheet. A shadow belongs to the ground, and sharing the
 * car's canvas would weld the two together so that a car leaving the road — a jump, a
 * ramp, whatever flies later — would take its shadow up with it. On its own canvas the
 * renderer draws it at the vehicle's x and the *ground's* y, and the two are free to
 * separate.
 *
 * One size for every class rather than one per class: a shadow is a smudge under a car,
 * and a truck's is the same smudge drawn wider on the same sheet. The origin is the
 * contact line, at the bottom, so the ellipse sits *under* the car and recedes behind it
 * instead of hanging below the tyres.
 */
export const VEHICLE_SHADOW_CONTRACT = Object.freeze({
  width: 320,
  height: 16,
  originX: 160,
  originY: 15,
});

/** Look up the canvas/origin contract for a size class. */
export function getVehicleSpriteContract(sizeClass: VehicleSizeClass): VehicleSpriteContract {
  return VEHICLE_SPRITE_CONTRACTS[sizeClass];
}
