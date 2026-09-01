/**
 * `vehicle_sedan_001` sprite set (P1-T11).
 *
 * Every curve here is *measured* off `docs/references/ref_vehicle_sedan_2019camry_side.png`,
 * not eyeballed. The reference was decoded and its silhouette, beltline and rocker
 * sampled one column per output pixel — 78 samples for a 78 px body — so the tables
 * below are the photograph at 1/21 scale with no interpolation error in between.
 *
 * The measured figures, for the record: body bounding box 1655 x 486 px, aspect 3.405;
 * the front axle sits at 0.815 of body length from the tail and the rear at 0.215,
 * which at 16 px/m puts the wheel centres 46 px apart — within a pixel of the 45 px
 * the 2.82 m wheelbase demands, so the art and the physics agree because they were
 * derived from the same car.
 *
 * Two proportions do the heavy lifting and both were wrong in the first pass. The
 * greenhouse is **seven rows deep on a 23-row body** — the beltline sits at 0.30 of
 * body height under the rear quarter window and 0.36 at the cowl. Drawing it at 0.42,
 * as the first version did, is the single change that turns a sedan into a minivan.
 * And the nose *falls*: the front tip is at 0.85 of body height where the tail is at
 * 0.57, so the car reads as pointing somewhere rather than as a box with lights on it.
 *
 * Bodywork is drawn in the neutral `bodybase` ramp and recoloured at runtime, so one
 * drawing serves every paint colour and paint never duplicates an asset (SRS §43.1).
 * The base sprite faces **right**; the left-facing sprite is its mirror, because
 * nothing may require front or rear artwork (CLAUDE.md invariant 4).
 */

import { VEHICLE_SEDAN_001, getVehicleSpriteContract } from '@carstasy/game-data';
import { PixelCanvas } from '../canvas.js';

const contract = getVehicleSpriteContract('sedan');
const model = VEHICLE_SEDAN_001;

/** Body length in pixels: 4.88 m at 16 px/m. */
const BODY_PX = Math.round(model.chassis.bodyLengthM * 16);

/**
 * Body height in pixels, from the model's own 1.45 m.
 *
 * Derived from the physical spec rather than from an aspect ratio, so there is one
 * source of truth and the reference becomes a *check* on it rather than its input.
 * 78 / 23 is 3.39 against the reference's measured 3.405, which is as close as whole
 * pixels get.
 */
const BODY_HEIGHT_PX = Math.round(model.chassis.bodyHeightM * 16);

/** Left and right edges of the body on the canvas, centred on the origin. */
const LEFT = contract.originX - Math.floor(BODY_PX / 2);
const RIGHT = LEFT + BODY_PX - 1;
/** Ground contact row: the sprite contract's origin y. */
const GROUND = contract.originY;
/** Top of the roof. */
const ROOF = GROUND - BODY_HEIGHT_PX;

/**
 * Silhouette top edge: one measured sample per body pixel column.
 *
 * Index 0 is the **rear** and index 77 the **front**, because the base sprite faces
 * right and the reference faces left — the table is the measurement already reversed,
 * so the drawing code never has to flip in its head. Values are a fraction of body
 * height, 0 at the roof.
 *
 * Read left to right the story is: rear bumper face, boot lid, C-pillar, the short
 * arched roof (the four zeroes), a long raked windscreen, the cowl, a nearly flat
 * bonnet, and a nose that drops away over its last three columns.
 *
 * The four end columns are the one place the measurement is *not* used verbatim. Both
 * bumpers wrap around the car, so photographed side-on their outermost column is a
 * single pixel of edge — 0.566 to 0.576 at the tail, 0.848 to 0.848 at the nose. Drawn
 * faithfully that is a one-pixel spike, which reads as a spoiler at the back and a
 * beak at the front. They are squared off into short vertical faces instead, which is
 * what the car actually presents to anything it hits.
 */
const TOP: readonly number[] = [
  0.3, 0.27, 0.247, 0.247, 0.243, 0.241, 0.235, 0.23, 0.222, 0.206,
  0.187, 0.175, 0.152, 0.136, 0.117, 0.103, 0.088, 0.072, 0.058, 0.049,
  0.041, 0.035, 0.029, 0.025, 0.019, 0.014, 0.01, 0.008, 0.004, 0.002,
  0.002, 0.0, 0.0, 0.0, 0.0, 0.002, 0.004, 0.006, 0.01, 0.014,
  0.019, 0.025, 0.029, 0.039, 0.051, 0.072, 0.091, 0.111, 0.134, 0.156,
  0.179, 0.204, 0.228, 0.253, 0.278, 0.305, 0.317, 0.317, 0.317, 0.321,
  0.327, 0.331, 0.337, 0.342, 0.348, 0.354, 0.36, 0.366, 0.374, 0.385,
  0.395, 0.407, 0.424, 0.442, 0.465, 0.494, 0.62, 0.78,
];

/**
 * Bottom edge of the bodywork, sampled the same way.
 *
 * Across the two wheel arches the measurement returns the arch lip rather than the
 * sill, so those columns are bridged linearly between the sill either side of them:
 * the arches are cut from the finished body by the wheel circles, not described here.
 *
 * The rear bumper's underside is the other correction. It is in deep shadow on the
 * reference and the sampler, which looks for paint, reads its bottom four pixels too
 * high — a tuck of 0.14 of body height where the photograph shows about 0.05. Taken
 * literally the tail hooks upward like a wing. The first ten columns are the shallower
 * undercut the picture actually has.
 */
const BOTTOM: readonly number[] = [
  0.83, 0.835, 0.84, 0.843, 0.846, 0.848, 0.85, 0.852, 0.854, 0.855,
  0.856, 0.858, 0.86, 0.862, 0.864, 0.867, 0.869, 0.871, 0.873, 0.875,
  0.877, 0.879, 0.881, 0.883, 0.883, 0.885, 0.885, 0.885, 0.885, 0.887,
  0.887, 0.887, 0.889, 0.889, 0.889, 0.891, 0.891, 0.891, 0.891, 0.893,
  0.893, 0.893, 0.893, 0.893, 0.895, 0.895, 0.895, 0.897, 0.897, 0.897,
  0.897, 0.899, 0.899, 0.899, 0.901, 0.901, 0.903, 0.903, 0.904, 0.904,
  0.905, 0.905, 0.906, 0.906, 0.906, 0.907, 0.907, 0.908, 0.908, 0.909,
  0.909, 0.907, 0.903, 0.901, 0.895, 0.889, 0.881, 0.88,
];

/**
 * The beltline — where glass ends and painted flank begins.
 *
 * Measured at 0.296 of body height under the rear quarter window and 0.360 at the
 * cowl: it *falls* towards the front, which is the same thing as saying it rises
 * towards the tail. On a 23 px body that is a one-row difference, and it is the row
 * that stops the greenhouse reading as a bus window.
 */
const BELT_AT_REAR = 0.296;
const BELT_AT_FRONT = 0.36;

/**
 * Greenhouse boundaries, as body-column indices at the roof and at the beltline.
 *
 * Measured by scanning the reference row by row rather than column by column, which
 * is the only way to see a pillar's rake: over the seven rows of glass the A-pillar
 * leans back 13 columns and the C-pillar forward by 6.
 */
const A_PILLAR_AT_ROOF = 40;
const A_PILLAR_AT_BELT = 53;
const C_PILLAR_AT_ROOF = 26;
const C_PILLAR_AT_BELT = 20;

/** Body column of the blacked-out B-pillar, and of the three door shut lines. */
const B_PILLAR_COLUMN = 36;
const SHUT_LINE_COLUMNS: readonly number[] = [21, 36, 52];
/** Body columns of the two door handles. */
const HANDLE_COLUMNS: readonly number[] = [30, 46];

/** Sample a per-column table, linearly, and convert to a canvas row. */
function sampleColumn(table: readonly number[], x: number): number {
  const position = ((x - LEFT) / (BODY_PX - 1)) * (table.length - 1);
  const clamped = position < 0 ? 0 : position > table.length - 1 ? table.length - 1 : position;
  const low = Math.floor(clamped);
  const high = Math.min(low + 1, table.length - 1);
  const fraction = clamped - low;
  const start = table[low] as number;
  return ROOF + (start + ((table[high] as number) - start) * fraction) * BODY_HEIGHT_PX;
}

const profileTop = (x: number): number => sampleColumn(TOP, x);
const profileBottom = (x: number): number => sampleColumn(BOTTOM, x);

/** The beltline row at a given column, interpolated across the length of the car. */
function beltlineAt(x: number): number {
  const t = (x - LEFT) / (BODY_PX - 1);
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;
  return ROOF + (BELT_AT_REAR + (BELT_AT_FRONT - BELT_AT_REAR) * clamped) * BODY_HEIGHT_PX;
}

/** The row the greenhouse floor sits on. */
const BELT_ROW = Math.round(beltlineAt(contract.originX));

/**
 * Horizontal span of glass on a given row, or `null` above or below the greenhouse.
 *
 * Both pillars are straight lines between their measured roof and beltline columns,
 * which at seven rows of glass is all the reference has to say about them.
 */
function glassSpanOnRow(y: number): { from: number; to: number } | null {
  const roofRow = ROOF + 1;
  if (y < roofRow || y > BELT_ROW) return null;
  const depth = (y - roofRow) / Math.max(1, BELT_ROW - roofRow);
  const rear = C_PILLAR_AT_ROOF + (C_PILLAR_AT_BELT - C_PILLAR_AT_ROOF) * depth;
  const front = A_PILLAR_AT_ROOF + (A_PILLAR_AT_BELT - A_PILLAR_AT_ROOF) * depth;
  return { from: LEFT + Math.round(rear), to: LEFT + Math.round(front) };
}

const WHEEL_RADIUS = Math.max(4, Math.round(model.tyres.radiusM * 16));

/** Wheel centres from the model's sprite spec, so art and metadata cannot disagree. */
const WHEELS = model.sprite.wheelCentres;

/**
 * Draw a wheel: tyre carcass, sidewall shadow, rim face and a four-fold hub.
 *
 * The rim is `radius - 2`, which is the reference's 17 inch wheel inside a 215/55
 * tyre to within a fraction of a pixel. The spoke marks sit at the four cardinal
 * offsets rather than anywhere prettier, so the wheel is unchanged under a 90 degree
 * rotation — a rim that is only nearly symmetric shimmers as it turns.
 */
function drawWheel(canvas: PixelCanvas, cx: number, cy: number, turns = 0): void {
  canvas.fillCircle(cx, cy, WHEEL_RADIUS, 'rubber_01');
  canvas.strokeCircle(cx, cy, WHEEL_RADIUS, 'rubber_00');
  canvas.fillCircle(cx, cy, WHEEL_RADIUS - 2, 'chrome_02');
  canvas.strokeCircle(cx, cy, WHEEL_RADIUS - 2, 'chrome_01');

  const radians = turns * Math.PI * 2;

  /*
   * The spokes, in polar form so a frame can be turned.
   *
   * At `turns === 0` this reproduces the original four corner plots exactly — the
   * radius is the diagonal of the old `(±spoke, ±spoke)` offsets and the angles are
   * their diagonals — so the body sprite, which composes this at rest, is unchanged.
   */
  const spokeRadius = (WHEEL_RADIUS - 3) * Math.SQRT2;
  for (let quarter = 0; quarter < 4; quarter++) {
    const angle = radians + Math.PI / 4 + (quarter * Math.PI) / 2;
    canvas.plot(
      cx + Math.round(Math.cos(angle) * spokeRadius),
      cy + Math.round(Math.sin(angle) * spokeRadius),
      'chrome_00',
    );
  }

  /*
   * Tread ticks on the carcass, offset 45° from the spokes.
   *
   * Four dots on a rim this small barely read as turning on their own — most of them
   * land on the same pixels two frames running. The tread sits at the tyre's outer edge
   * where the travel per degree is greatest, and it is what actually sells the rotation.
   */
  for (let quarter = 0; quarter < 4; quarter++) {
    const angle = radians + (quarter * Math.PI) / 2;
    canvas.plot(
      cx + Math.round(Math.cos(angle) * WHEEL_RADIUS),
      cy + Math.round(Math.sin(angle) * WHEEL_RADIUS),
      'rubber_02',
    );
  }

  canvas.plot(cx, cy, 'chrome_00');
}

/** The base, right-facing body. */
export function forgeSedanBodyRight(): PixelCanvas {
  const canvas = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);

  // ---------------------------------------------------------------------------
  // Bodywork, and the horizontal bands that make a flat side read as a curved panel
  // ---------------------------------------------------------------------------

  canvas.fillProfile(LEFT, RIGHT, profileTop, profileBottom, 'bodybase_03');

  for (let x = LEFT; x <= RIGHT; x++) {
    const top = Math.round(profileTop(x));
    const bottom = Math.round(profileBottom(x));
    // The flank starts at the beltline, except at the ends where the body is already
    // below it — there the panel simply starts at the silhouette.
    const flank = Math.max(Math.min(Math.round(beltlineAt(x)), bottom - 2), top);
    const flankHeight = Math.max(1, bottom - flank);

    /*
     * The character line. On the reference it runs from the top of the front arch
     * back into the tail light, a third of the way down the flank; a light row with a
     * dark row directly beneath it is what a crease looks like when a crease is two
     * pixels tall.
     */
    const crease = flank + Math.round(flankHeight * 0.34);
    // The lower sweep along the sills, where the panel turns under towards the road.
    const sill = flank + Math.round(flankHeight * 0.82);

    for (let y = top; y <= bottom; y++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (y === flank) {
        // The shoulder, where the flank turns over into the glass or the boot lid.
        canvas.plot(x, y, 'bodybase_05');
      } else if (y < crease) {
        canvas.plot(x, y, 'bodybase_04');
      } else if (y === crease) {
        canvas.plot(x, y, 'bodybase_02');
      } else if (y < sill) {
        canvas.plot(x, y, 'bodybase_03');
      } else if (y < bottom) {
        canvas.plot(x, y, 'bodybase_02');
      } else {
        canvas.plot(x, y, 'bodybase_01');
      }
    }

    /*
     * Top surfaces catch the sky along their leading row — but only where they are
     * near horizontal. The windscreen and the nose fall away at better than 45
     * degrees, and a sky highlight down a near-vertical face is a stripe rather than
     * a surface.
     */
    const slope = Math.abs(profileTop(x + 1) - profileTop(x - 1)) / 2;
    if (slope < 0.6 && canvas.isOpaque(x, top)) canvas.plot(x, top, 'bodybase_05');
  }

  // ---------------------------------------------------------------------------
  // Greenhouse
  // ---------------------------------------------------------------------------

  for (let y = ROOF + 1; y <= BELT_ROW; y++) {
    const span = glassSpanOnRow(y);
    if (span === null) continue;
    for (let x = span.from; x <= span.to; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (y > Math.round(profileTop(x))) canvas.plot(x, y, 'glass_00');
    }
  }

  /*
   * A reflection down the windscreen and across the front glass. The windscreen faces
   * the sky and is always the brightest pane on a car; the rear quarter, tucked under
   * the roof and facing the kerb, is always the darkest. Splitting the greenhouse on
   * a diagonal between the two is the cheapest way to say so, and without it the
   * glass is a hole rather than a window.
   */
  for (let y = ROOF + 1; y < BELT_ROW; y++) {
    const span = glassSpanOnRow(y);
    if (span === null) continue;
    const reach = span.to - Math.round((span.to - span.from) * (0.34 + (y - ROOF - 1) * 0.06));
    for (let x = reach; x <= span.to; x++) {
      if (canvas.isOpaque(x, y) && y > Math.round(profileTop(x))) canvas.plot(x, y, 'glass_02');
    }
  }

  /*
   * The chrome window surround. The Camry wears a bright strip the full length of the
   * glass, and it is one of the strongest identity cues the car has at this size — a
   * single row, but the row that says "this is that sedan" rather than "this is a
   * sedan".
   */
  const surround = glassSpanOnRow(BELT_ROW);
  if (surround !== null) {
    for (let x = surround.from; x <= surround.to; x++) {
      if (canvas.isOpaque(x, BELT_ROW)) canvas.plot(x, BELT_ROW, 'chrome_02');
    }
  }

  // Pillars. The B-pillar is blacked out on the reference; the A and C pillars are
  // body-coloured, so they are simply where the glass is not.
  const bPillar = LEFT + B_PILLAR_COLUMN;
  for (let y = ROOF + 1; y < BELT_ROW; y++) {
    const span = glassSpanOnRow(y);
    if (span === null || bPillar < span.from || bPillar > span.to) continue;
    if (y > Math.round(profileTop(bPillar))) canvas.plot(bPillar, y, 'ink_02');
  }

  // ---------------------------------------------------------------------------
  // Doors
  // ---------------------------------------------------------------------------

  /*
   * Shut lines run from the beltline to the sill and stop there — they are gaps in
   * the bodywork, so drawing one through the glass or across the rocker would be
   * drawing a gap where there is no panel edge.
   */
  for (const column of SHUT_LINE_COLUMNS) {
    const x = LEFT + column;
    const belt = Math.round(beltlineAt(x));
    const bottom = Math.round(profileBottom(x)) - 1;
    for (let y = belt + 1; y <= bottom; y++) {
      if (canvas.isOpaque(x, y)) canvas.plot(x, y, 'bodybase_01');
    }
  }

  /*
   * Bumper seams. A bumper is a separate moulding bolted to the car and the gap shows;
   * without it both ends of the sprite are one continuous slab of paint, which is the
   * thing that makes a side view read as a toy rather than as a car.
   */
  for (const column of [11, 68]) {
    const x = LEFT + column;
    const top = Math.round(profileTop(x)) + 1;
    const bottom = Math.round(profileBottom(x)) - 1;
    for (let y = Math.max(top, Math.round(beltlineAt(x)) + 2); y <= bottom; y++) {
      if (canvas.isOpaque(x, y)) canvas.plot(x, y, 'bodybase_02');
    }
  }

  // Door handles, at the trailing edge of each door just under the beltline. Two
  // pixels each, and worth every one of them: nothing else at this scale says "door".
  for (const column of HANDLE_COLUMNS) {
    const x = LEFT + column;
    const row = Math.round(beltlineAt(x)) + 2;
    for (let dx = 0; dx < 2; dx++) {
      if (canvas.isOpaque(x + dx, row)) canvas.plot(x + dx, row, 'bodybase_06');
    }
  }

  // ---------------------------------------------------------------------------
  // Lights, mirror and exhaust — all on their declared attachment points, so a
  // replacement part lands exactly where the generated one was.
  // ---------------------------------------------------------------------------

  const { headlight, taillight, mirror, exhaust } = model.sprite.attachmentPoints;

  if (headlight !== undefined) {
    /*
     * A swept cluster raking back and up along the top of the fender, the way the
     * reference's does. Three short runs rather than one rectangle: a rectangular
     * headlight is the single most toy-like thing a side view can have.
     */
    canvas.fillRect(headlight.x, headlight.y, 5, 1, 'light_head_02');
    canvas.fillRect(headlight.x + 2, headlight.y + 1, 3, 1, 'light_head_01');
    canvas.fillRect(headlight.x + 3, headlight.y, 2, 1, 'light_head_03');
  }

  if (taillight !== undefined) {
    // The tail light wings inboard from the rear corner, under the boot shoulder.
    canvas.fillRect(taillight.x, taillight.y, 6, 1, 'light_tail_02');
    canvas.fillRect(taillight.x, taillight.y + 1, 3, 1, 'light_tail_01');
  }

  if (mirror !== undefined) {
    canvas.fillRect(mirror.x, mirror.y, 2, 2, 'bodybase_02');
    canvas.plot(mirror.x + 1, mirror.y, 'bodybase_04');
  }

  if (exhaust !== undefined) {
    canvas.fillRect(exhaust.x, exhaust.y, 2, 1, 'chrome_01');
  }

  /*
   * Outline the silhouette *before* the arches are cut, so the ink pass traces the
   * outside of the car and nothing else.
   *
   * Order matters here and it is not obvious. Cutting first and outlining after gives
   * every arch a full-strength black ring, and with the tyre a pixel inside it each
   * wheel ends up sitting in a two-pixel dark hole — the car reads as skirted. The
   * arch is a panel edge, not a silhouette, so it gets its own lighter line below.
   */
  canvas.outline('ink');

  // ---------------------------------------------------------------------------
  // Wheel arches
  // ---------------------------------------------------------------------------

  for (const wheel of WHEELS) {
    /*
     * The opening is the tyre's own radius, so the tyre fills it exactly.
     *
     * Cutting a pixel proud leaves a transparent ring the width of the suspension gap
     * — which at this scale is not a gap, it is a hole with the road visible through
     * it, and it makes every wheel look like it is falling out of the car.
     */
    const opening = WHEEL_RADIUS;
    for (let y = wheel.y - opening; y <= GROUND; y++) {
      for (let x = wheel.x - opening; x <= wheel.x + opening; x++) {
        const dx = x - wheel.x;
        const dy = y - wheel.y;
        if (dx * dx + dy * dy <= opening * opening + opening) canvas.clear(x, y);
      }
    }

    /*
     * The arch lip, in the ink ramp's third step rather than its first: a panel edge
     * seen from the side is a shadow, not an outline, and at full strength it fights
     * the silhouette for attention.
     */
    const lip = opening + 1;
    const outer = lip * lip + lip;
    const inner = opening * opening + opening;
    for (let y = wheel.y - lip; y <= wheel.y; y++) {
      for (let x = wheel.x - lip; x <= wheel.x + lip; x++) {
        const dx = x - wheel.x;
        const dy = y - wheel.y;
        const distance = dx * dx + dy * dy;
        if (distance > outer || distance <= inner) continue;
        if (canvas.isOpaque(x, y)) canvas.plot(x, y, 'ink_02');
      }
    }
  }

  // Wheels last, so nothing has outlined or lipped over them.
  for (const wheel of WHEELS) drawWheel(canvas, wheel.x, wheel.y);

  return canvas;
}

/** Mirror of the base body. No separate artwork (CLAUDE.md invariant 4). */
export function forgeSedanBodyLeft(): PixelCanvas {
  return forgeSedanBodyRight().mirrored();
}

/**
 * How many wheel frames span a full visual cycle.
 *
 * Six, covering a *quarter* turn at fifteen degrees apiece — not a whole one. The rim
 * is deliberately four-fold symmetric (see `drawWheel`), so a quarter turn is the whole
 * cycle and three quarters of the frames would be duplicates.
 *
 * Pre-rendered rather than rotated live: `setRotation` resamples the texture and softens
 * the pixels at every angle that is not a multiple of 90°, which CLAUDE.md invariant 8
 * forbids. Frames stay nearest-neighbour crisp at every angle.
 */
export const WHEEL_FRAME_COUNT = 6;

/** The turn, in revolutions, that frame `index` represents. */
export function wheelFrameTurns(index: number): number {
  return (index % WHEEL_FRAME_COUNT) / (WHEEL_FRAME_COUNT * 4);
}

/**
 * A wheel on its own, for the runtime to animate.
 *
 * On the shared canvas at the front wheel's own position, so composition needs no
 * offsets: every part of a vehicle uses one canvas and one origin (CLAUDE.md §3). The
 * rear wheel is the same sprite shifted by the wheelbase, which is why only one is
 * forged rather than a set per corner.
 */
export function forgeSedanWheel(frame = 0): PixelCanvas {
  const canvas = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);
  const wheel = WHEELS[0] as { x: number; y: number };
  drawWheel(canvas, wheel.x, wheel.y, wheelFrameTurns(frame));
  return canvas;
}

/** Headlight and tail light glow overlays, lit at runtime rather than baked. */
export function forgeSedanLights(): PixelCanvas {
  const canvas = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);
  const { headlight, taillight } = model.sprite.attachmentPoints;
  if (headlight !== undefined) {
    canvas.fillRect(headlight.x, headlight.y, 5, 2, 'light_head_03');
  }
  if (taillight !== undefined) {
    canvas.fillRect(taillight.x, taillight.y, 6, 2, 'light_tail_03');
  }
  return canvas;
}

/** Everything this generator produces, keyed by path under the vehicle directory. */
export function forgeSedanSprites(): Map<string, PixelCanvas> {
  const sprites = new Map<string, PixelCanvas>([
    ['sprites/base/body_right.png', forgeSedanBodyRight()],
    ['sprites/base/body_left.png', forgeSedanBodyLeft()],
    ['sprites/lights/lights_on.png', forgeSedanLights()],
  ]);

  // `wheel_01` stays the resting frame so the existing slot keeps working; the rotation
  // set is numbered from it.
  for (let frame = 0; frame < WHEEL_FRAME_COUNT; frame++) {
    sprites.set(`sprites/wheels/wheel_0${frame + 1}.png`, forgeSedanWheel(frame));
  }

  return sprites;
}

/** Geometry the generator derived, exported so tests can assert against it. */
export const SEDAN_GEOMETRY = Object.freeze({
  bodyPx: BODY_PX,
  bodyHeightPx: BODY_HEIGHT_PX,
  left: LEFT,
  right: RIGHT,
  ground: GROUND,
  roof: ROOF,
  wheelRadius: WHEEL_RADIUS,
  /** Beltline row at the centre of the car — the greenhouse floor. */
  beltlineY: BELT_ROW,
  /** Aspect ratio measured off the reference, for the cross-check in the tests. */
  referenceAspect: 1655 / 486,
});
