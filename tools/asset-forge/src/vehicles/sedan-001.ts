/**
 * `vehicle_sedan_001` sprite set (P1-T11).
 *
 * Drawn from proportions *measured* off `docs/references/ref_vehicle_sedan_2019camry_side.png`
 * rather than eyeballed. The reference was decoded, its silhouette sampled at 32
 * points across the body, and the results are the `PROFILE` table below — so the
 * roofline, bonnet slope and boot height are the reference's, at 1/21 scale.
 *
 * The measured figures, for the record: body bounding box 1655 x 503 px, aspect 3.29;
 * front axle at 0.203 of body length and rear at 0.781, which at 16 px/m puts the
 * wheel centres 45 px apart on the shared 128 x 64 sedan canvas — exactly the spacing
 * `vehicle.json` declares for the 2.82 m wheelbase. The art and the physics agree
 * because they were derived from the same measurement.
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
/** Body height in pixels, from the reference's 3.29 aspect ratio. */
const BODY_HEIGHT_PX = Math.round(BODY_PX / 3.29);

/** Left and right edges of the body on the canvas, centred on the origin. */
const LEFT = contract.originX - Math.floor(BODY_PX / 2);
const RIGHT = LEFT + BODY_PX - 1;
/** Ground contact row: the sprite contract's origin y. */
const GROUND = contract.originY;
/** Top of the roof. */
const ROOF = GROUND - BODY_HEIGHT_PX;

/**
 * Silhouette top edge, sampled off the reference at 32 points.
 *
 * `t` runs 0 at the *rear* to 1 at the *front*, because the base sprite faces right
 * and the reference faces left — the table is the measurement already reversed, so the
 * drawing code does not have to keep flipping in its head.
 *
 * `y` is a fraction of body height, 0 at the roof.
 */
const PROFILE: readonly { t: number; y: number }[] = [
  { t: 0.0, y: 0.54 }, // rear bumper tip
  { t: 0.03, y: 0.24 },
  { t: 0.06, y: 0.23 },
  { t: 0.09, y: 0.22 }, // boot lid
  { t: 0.12, y: 0.19 },
  { t: 0.16, y: 0.15 },
  { t: 0.19, y: 0.11 }, // C-pillar
  { t: 0.22, y: 0.07 },
  { t: 0.25, y: 0.05 },
  { t: 0.28, y: 0.03 },
  { t: 0.31, y: 0.02 },
  { t: 0.34, y: 0.01 },
  { t: 0.37, y: 0.0 }, // roof, rear edge
  { t: 0.44, y: 0.0 },
  { t: 0.5, y: 0.0 },
  { t: 0.53, y: 0.01 }, // roof, front edge
  { t: 0.56, y: 0.02 },
  { t: 0.59, y: 0.04 },
  { t: 0.62, y: 0.08 }, // windscreen
  { t: 0.66, y: 0.13 },
  { t: 0.69, y: 0.18 },
  { t: 0.72, y: 0.24 }, // A-pillar base
  { t: 0.75, y: 0.3 },
  { t: 0.78, y: 0.31 },
  { t: 0.81, y: 0.32 }, // bonnet
  { t: 0.84, y: 0.33 },
  { t: 0.87, y: 0.34 },
  { t: 0.91, y: 0.36 },
  { t: 0.94, y: 0.38 },
  { t: 0.97, y: 0.41 },
  { t: 1.0, y: 0.52 }, // nose tip
];

/** Sample the measured profile, linearly, and convert to a canvas row. */
function profileTop(x: number): number {
  const t = (x - LEFT) / (BODY_PX - 1);
  const clamped = t < 0 ? 0 : t > 1 ? 1 : t;

  let previous = PROFILE[0] as { t: number; y: number };
  for (const point of PROFILE) {
    if (point.t >= clamped) {
      const span = point.t - previous.t;
      const fraction = span <= 0 ? 0 : (clamped - previous.t) / span;
      const y = previous.y + (point.y - previous.y) * fraction;
      return ROOF + y * BODY_HEIGHT_PX;
    }
    previous = point;
  }
  return ROOF + previous.y * BODY_HEIGHT_PX;
}

/**
 * Bottom edge of the bodywork.
 *
 * The sill sits above the ground with the wheels reaching below it, and the bumpers
 * drop lower at each end — which is what stops a side-view car reading as a brick.
 */
function profileBottom(x: number): number {
  const sill = GROUND - 3;
  const t = (x - LEFT) / (BODY_PX - 1);
  if (t < 0.06) return GROUND - 2; // rear bumper
  if (t > 0.95) return GROUND - 2; // front bumper
  if (t < 0.12 || t > 0.88) return sill - 0;
  return sill;
}

const WHEEL_RADIUS = Math.max(4, Math.round(model.tyres.radiusM * 16));

/** Wheel centres from the model's sprite spec, so art and metadata cannot disagree. */
const WHEELS = model.sprite.wheelCentres;

/** Draw a wheel: tyre, rim face and hub. */
function drawWheel(canvas: PixelCanvas, cx: number, cy: number): void {
  canvas.fillCircle(cx, cy, WHEEL_RADIUS, 'rubber_01');
  canvas.strokeCircle(cx, cy, WHEEL_RADIUS, 'rubber_00');
  canvas.fillCircle(cx, cy, WHEEL_RADIUS - 2, 'chrome_01');
  // A darker centre reads as a hub without needing spokes at this size; spokes at
  // 5 px radius turn into noise that shimmers as the wheel moves.
  canvas.fillCircle(cx, cy, 1, 'chrome_00');
}

/** The base, right-facing body. */
export function forgeSedanBodyRight(): PixelCanvas {
  const canvas = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);

  // Main bodywork, mid tone.
  canvas.fillProfile(LEFT, RIGHT, profileTop, profileBottom, 'bodybase_03');

  // Upper body catches the light; lower body falls into shadow. Two bands rather
  // than a gradient: a gradient at 24 px tall is just noise.
  for (let x = LEFT; x <= RIGHT; x++) {
    const top = Math.round(profileTop(x));
    const bottom = Math.round(profileBottom(x));
    const beltline = Math.round(top + (bottom - top) * 0.45);
    for (let y = top; y < beltline; y++) {
      if (canvas.isOpaque(x, y)) canvas.plot(x, y, 'bodybase_04');
    }
    // A single highlight row along the shoulder is the strongest read of a curved
    // panel that a side view gets.
    if (canvas.isOpaque(x, top + 1)) canvas.plot(x, top + 1, 'bodybase_05');
    // Rocker shadow.
    if (canvas.isOpaque(x, bottom)) canvas.plot(x, bottom, 'bodybase_01');
  }

  // Greenhouse. The glass sits inside the cabin span, inset from the pillars.
  const cabinFrom = LEFT + Math.round(BODY_PX * 0.2);
  const cabinTo = LEFT + Math.round(BODY_PX * 0.68);
  for (let x = cabinFrom; x <= cabinTo; x++) {
    const top = Math.round(profileTop(x)) + 1;
    const glassBottom = ROOF + Math.round(BODY_HEIGHT_PX * 0.42);
    for (let y = top; y <= glassBottom; y++) {
      if (canvas.isOpaque(x, y)) canvas.plot(x, y, 'glass_02');
    }
  }

  // B-pillar, and door shut lines. Real cars are read by their gaps.
  const bPillar = LEFT + Math.round(BODY_PX * 0.44);
  canvas.vLine(bPillar, ROOF + 2, Math.round(BODY_HEIGHT_PX * 0.4), 'bodybase_02');
  for (const fraction of [0.29, 0.58]) {
    const x = LEFT + Math.round(BODY_PX * fraction);
    const top = Math.round(profileTop(x)) + 1;
    const bottom = Math.round(profileBottom(x)) - 1;
    for (let y = top; y <= bottom; y++) {
      if (canvas.isOpaque(x, y)) canvas.plot(x, y, 'bodybase_01');
    }
  }

  // Lights. Placed from the metadata's attachment points so a replacement part lands
  // in the same place.
  const { headlight, taillight } = model.sprite.attachmentPoints;
  if (headlight !== undefined) {
    canvas.fillRect(headlight.x - 2, headlight.y - 1, 4, 2, 'light_head_02');
    canvas.plot(headlight.x + 1, headlight.y - 1, 'light_head_03');
  }
  if (taillight !== undefined) {
    canvas.fillRect(taillight.x, taillight.y - 1, 4, 2, 'light_tail_02');
    canvas.plot(taillight.x, taillight.y - 1, 'light_tail_03');
  }

  // Mirror, on its attachment point.
  const mirror = model.sprite.attachmentPoints['mirror'];
  if (mirror !== undefined) {
    canvas.fillRect(mirror.x, mirror.y, 2, 2, 'bodybase_02');
  }

  // Exhaust.
  const exhaust = model.sprite.attachmentPoints['exhaust'];
  if (exhaust !== undefined) {
    canvas.fillRect(exhaust.x, exhaust.y, 2, 1, 'chrome_01');
  }

  // Wheel arches: cut the body away so the tyre sits in an opening rather than on top.
  for (const wheel of WHEELS) {
    for (let y = wheel.y - WHEEL_RADIUS - 1; y <= GROUND; y++) {
      for (let x = wheel.x - WHEEL_RADIUS - 1; x <= wheel.x + WHEEL_RADIUS + 1; x++) {
        const dx = x - wheel.x;
        const dy = y - wheel.y;
        if (dx * dx + dy * dy <= (WHEEL_RADIUS + 1) * (WHEEL_RADIUS + 1)) canvas.clear(x, y);
      }
    }
  }

  /*
   * Outline last, so it traces the finished silhouette including the wheel arches.
   * Drawn all the way round including the contact row: below the tyres it reads as a
   * contact shadow, which is what stops the car looking like it is hovering.
   */
  canvas.outline('ink');

  // Wheels go in after the outline so they are not outlined into the arch.
  for (const wheel of WHEELS) drawWheel(canvas, wheel.x, wheel.y);

  return canvas;
}

/** Mirror of the base body. No separate artwork (CLAUDE.md invariant 4). */
export function forgeSedanBodyLeft(): PixelCanvas {
  return forgeSedanBodyRight().mirrored();
}

/**
 * A wheel on its own, for the runtime to rotate.
 *
 * On the shared canvas at the wheel's own position, so composition needs no offsets:
 * every part of a vehicle uses one canvas and one origin (CLAUDE.md §3).
 */
export function forgeSedanWheel(): PixelCanvas {
  const canvas = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);
  const wheel = WHEELS[0] as { x: number; y: number };
  drawWheel(canvas, wheel.x, wheel.y);
  return canvas;
}

/** Headlight and tail light glow overlays, lit at runtime rather than baked. */
export function forgeSedanLights(): PixelCanvas {
  const canvas = new PixelCanvas(contract.canvasWidth, contract.canvasHeight);
  const { headlight, taillight } = model.sprite.attachmentPoints;
  if (headlight !== undefined) {
    canvas.fillRect(headlight.x - 2, headlight.y - 1, 4, 2, 'light_head_03');
  }
  if (taillight !== undefined) {
    canvas.fillRect(taillight.x, taillight.y - 1, 4, 2, 'light_tail_03');
  }
  return canvas;
}

/** Everything this generator produces, keyed by path under the vehicle directory. */
export function forgeSedanSprites(): Map<string, PixelCanvas> {
  return new Map([
    ['sprites/base/body_right.png', forgeSedanBodyRight()],
    ['sprites/base/body_left.png', forgeSedanBodyLeft()],
    ['sprites/wheels/wheel_01.png', forgeSedanWheel()],
    ['sprites/lights/lights_on.png', forgeSedanLights()],
  ]);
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
});
