/**
 * Modular part artwork for `vehicle_sedan_001` (P1A, Vehicle Feature Design §3, §50).
 *
 * Every sprite here is drawn on the **same 128 × 64 canvas at the same origin** as the
 * body, which is the entire reason composing a vehicle needs no offset arithmetic: the
 * renderer adds an image at the container's origin and the part lands where the artist
 * put it. A part drawn on its own tight bounding box is a build failure, not an art
 * note (CLAUDE.md §3).
 *
 * ## Driven by the catalogue, not by a list here
 *
 * This module does not know which parts exist. It walks `PART_CATALOGUE`, takes every
 * part that declares a sprite and fits a sedan, and draws it — so **authoring a part is
 * a data edit and the art appears on the next forge run**. That matters more than it
 * sounds: it is what makes "add your own turbo" a thing somebody can actually do
 * without opening this file.
 *
 * A slot it has never heard of still gets something. `drawFallback` blocks in a shape
 * from the slot's own attachment point and the variant's name, so a newly authored part
 * is visible on the car immediately and can be replaced with real artwork later by
 * dropping a PNG into the same path. That is the swappability rule (CLAUDE.md §5) used
 * as a development workflow rather than as a promise.
 *
 * ## Determinism
 *
 * No RNG, no clock, no iteration over anything whose order is not fixed. The catalogue
 * is a frozen array, the slot table is a frozen record, and the same input produces
 * byte-identical PNGs — which matters because these are Git LFS objects and a generator
 * that shifted by a pixel would rewrite the whole store every run.
 */

import {
  PART_CATALOGUE,
  VEHICLE_SEDAN_001,
  getVehicleSpriteContract,
} from '@carstasy/game-data';
import type { PartDefinition, PartSlot, PixelPoint } from '@carstasy/shared-types';
import { PixelCanvas } from '../canvas.js';
import { WHEEL_FRAME_COUNT, forgeSedanWheel } from './sedan-001.js';

const contract = getVehicleSpriteContract('sedan');
const model = VEHICLE_SEDAN_001;

/** Body extent on the canvas, derived the same way the body generator derives it. */
const BODY_PX = Math.round(model.chassis.bodyLengthM * 16);
const LEFT = contract.originX - Math.floor(BODY_PX / 2);
const RIGHT = LEFT + BODY_PX - 1;
const GROUND = contract.originY;

/** A blank canvas on the size-class contract. Every part starts here. */
const sheet = (): PixelCanvas => new PixelCanvas(contract.canvasWidth, contract.canvasHeight);

/**
 * The material a variant is made of, inferred from its name.
 *
 * Inferred rather than read off `panelMaterial`, because plenty of parts that are not
 * panels still want to look like carbon or chrome — a race splitter, a set of mirrors —
 * and the name is the thing both the catalogue author and the artist already agree on.
 */
function ramp(variant: string): { base: string; shade: string; light: string } {
  if (variant.includes('carbon') || variant === 'race' || variant === 'swan_neck') {
    return { base: 'ink_03', shade: 'ink_01', light: 'ink_04' };
  }
  if (variant.includes('chrome') || variant.includes('polycarbonate')) {
    return { base: 'chrome_02', shade: 'chrome_00', light: 'chrome_03' };
  }
  if (variant.includes('alloy') || variant.includes('aluminium') || variant.includes('forged')) {
    return { base: 'metal_03', shade: 'metal_01', light: 'metal_05' };
  }
  // Painted bodywork draws in the neutral ramp and is recoloured at runtime (SRS §43.1).
  return { base: 'bodybase_03', shade: 'bodybase_01', light: 'bodybase_05' };
}

/** How aggressive a variant is, `0..3`. Drives how far a shape protrudes. */
function aggression(variant: string): number {
  if (variant === 'stock' || variant === 'steel') return 0;
  if (variant.includes('street') || variant.includes('slim') || variant.includes('lip')) return 1;
  if (variant.includes('race') || variant.includes('gt_') || variant.includes('widebody')) return 3;
  return 2;
}

// ---------------------------------------------------------------------------
// Per-slot drawing
// ---------------------------------------------------------------------------

type Drawer = (canvas: PixelCanvas, variant: string, at: PixelPoint) => void;

/**
 * A soft rectangular panel with a lit top edge and a shadowed bottom one.
 *
 * The whole visual vocabulary of this module in one helper: at sixteen pixels to the
 * metre a bumper is six pixels tall, and three tones across it is the difference
 * between a shape and a smear.
 */
function panel(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  variant: string,
): void {
  const tone = ramp(variant);
  canvas.fillRect(x, y, width, height, tone.base);
  if (height >= 2) canvas.hLine(x, y, width, tone.light);
  if (height >= 3) canvas.hLine(x, y + height - 1, width, tone.shade);
}

const drawFrontBumper: Drawer = (canvas, variant, at) => {
  const reach = aggression(variant);
  const x = at.x - 4;
  panel(canvas, x, at.y - 4, RIGHT - x + 1 + reach, 6, variant);
  // The lower lip: what actually separates a factory nose from an aftermarket one.
  canvas.hLine(x + 1, at.y + 2, RIGHT - x + reach, ramp(variant).shade);
  if (reach >= 2) {
    // Canards, two rows up from the lip, one either side of the arch.
    canvas.hLine(RIGHT - 2 + reach, at.y - 1, 3, 'ink_02');
  }
};

const drawRearBumper: Drawer = (canvas, variant, at) => {
  const reach = aggression(variant);
  const width = at.x + 5 - (LEFT - reach) + 1;
  panel(canvas, LEFT - reach, at.y - 4, width, 6, variant);
  canvas.hLine(LEFT - reach + 1, at.y + 2, width - 2, ramp(variant).shade);
};

const drawSideSkirt: Drawer = (canvas, variant, at) => {
  const drop = aggression(variant);
  const x = LEFT + 12;
  const width = RIGHT - LEFT - 23;
  panel(canvas, x, at.y - 1, width, 2 + drop, variant);
};

const drawHood: Drawer = (canvas, variant, at) => {
  panel(canvas, at.x - 12, at.y - 2, 22, 4, variant);
  if (variant === 'vented' || variant === 'carbon') {
    // Louvres. Two slots is all there is room for and all it takes to read as vented.
    canvas.hLine(at.x - 6, at.y - 1, 5, 'ink_01');
    canvas.hLine(at.x - 6, at.y + 1, 5, 'ink_01');
  }
};

const drawRoof: Drawer = (canvas, variant, at) => {
  panel(canvas, at.x - 10, at.y, 24, 2, variant);
};

const drawFender: Drawer = (canvas, variant, at) => {
  const flare = aggression(variant);
  const tone = ramp(variant);
  // An arch, drawn as a quarter of a ring above the wheel centre.
  const radius = 7 + flare;
  for (let angle = 0; angle <= 180; angle += 6) {
    const radians = (angle * Math.PI) / 180;
    canvas.plot(
      at.x - Math.round(Math.cos(radians) * radius),
      at.y + 6 - Math.round(Math.sin(radians) * radius),
      tone.base,
    );
  }
  if (flare >= 2) {
    for (let angle = 0; angle <= 180; angle += 6) {
      const radians = (angle * Math.PI) / 180;
      canvas.plot(
        at.x - Math.round(Math.cos(radians) * (radius - 1)),
        at.y + 6 - Math.round(Math.sin(radians) * (radius - 1)),
        tone.shade,
      );
    }
  }
};

const drawDoor: Drawer = (canvas, variant, at) => {
  const tone = ramp(variant);
  panel(canvas, at.x - 14, at.y - 3, 30, 7, variant);
  // A shut line and a handle: two marks, and the flank stops being a slab.
  canvas.vLine(at.x + 1, at.y - 3, 7, tone.shade);
  canvas.hLine(at.x - 6, at.y - 1, 3, tone.light);
};

const drawWindow: Drawer = (canvas, variant, at) => {
  const glass =
    variant === 'tinted' ? 'ink_02' : variant === 'polycarbonate' ? 'glass_04' : 'glass_02';
  canvas.fillRect(at.x - 12, at.y - 2, 26, 4, glass);
  canvas.hLine(at.x - 12, at.y - 2, 26, 'glass_03');
  // The B-pillar, so the greenhouse reads as two windows rather than one long slot.
  canvas.vLine(at.x + 1, at.y - 2, 4, 'ink_02');
};

const drawHeadlight: Drawer = (canvas, variant, at) => {
  const lens = variant === 'led' ? 'light_head_03' : variant === 'projector' ? 'white_02' : 'light_head_02';
  canvas.fillRect(at.x, at.y, 5, 2, lens);
  if (variant === 'projector') canvas.plot(at.x + 2, at.y, 'light_head_03');
};

const drawTaillight: Drawer = (canvas, variant, at) => {
  const lens = variant === 'smoked' ? 'light_tail_01' : variant === 'led' ? 'light_tail_03' : 'light_tail_02';
  canvas.fillRect(at.x, at.y, 6, 2, lens);
};

const drawMirror: Drawer = (canvas, variant, at) => {
  const tone = ramp(variant);
  const width = variant === 'stock' ? 3 : 2;
  canvas.fillRect(at.x, at.y, width, 2, tone.base);
  canvas.plot(at.x - 1, at.y + 1, tone.shade);
};

const drawSpoiler: Drawer = (canvas, variant, at) => {
  const tone = ramp(variant);
  const height = variant === 'lip' ? 1 : variant === 'ducktail' ? 2 : 5;
  const width = variant === 'lip' ? 8 : variant === 'ducktail' ? 9 : 12;
  if (height <= 2) {
    canvas.fillRect(at.x - 2, at.y - height, width, height, tone.base);
    return;
  }
  // A wing: two stanchions and a blade, which is the whole silhouette at this size.
  canvas.vLine(at.x, at.y - height, height, tone.shade);
  canvas.vLine(at.x + width - 3, at.y - height, height, tone.shade);
  canvas.fillRect(at.x - 2, at.y - height - 1, width, 2, tone.base);
  canvas.hLine(at.x - 2, at.y - height - 1, width, tone.light);
};

const drawSplitter: Drawer = (canvas, variant, at) => {
  const tone = ramp(variant);
  const reach = 1 + aggression(variant);
  canvas.fillRect(at.x - 6, at.y, 6 + reach, 1, tone.base);
  canvas.hLine(at.x - 6, at.y + 1, 4, tone.shade);
};

const drawDiffuser: Drawer = (canvas, variant, at) => {
  const tone = ramp(variant);
  const reach = 1 + aggression(variant);
  canvas.fillRect(at.x - reach, at.y, 8 + reach, 1, tone.base);
  // Strakes: three ticks under the tail, which is what says "diffuser" and not "valance".
  for (let i = 0; i < 3; i++) canvas.plot(at.x + 1 + i * 3, at.y + 1, tone.shade);
};

const drawExhaust: Drawer = (canvas, variant, at) => {
  const tip = variant === 'titanium' ? 'metal_04' : 'chrome_02';
  const width = variant === 'straight_through' || variant === 'titanium' ? 4 : 3;
  canvas.fillRect(at.x - width + 1, at.y, width, 2, tip);
  canvas.plot(at.x - width + 1, at.y, 'chrome_00');
};

const drawBrakes: Drawer = (canvas, variant, at) => {
  // A disc inside the rim: only an oversized rotor is visible at this scale, which is
  // why the factory brakes have no artwork at all.
  const colour = variant === 'carbon_ceramic' ? 'ink_02' : 'metal_02';
  canvas.strokeCircle(at.x, at.y, 3, colour);
  if (variant === 'big_brake') canvas.strokeCircle(at.x, at.y, 4, colour);
};

const CALIPER_COLOUR: Readonly<Record<string, string>> = Object.freeze({
  red: 'alert_00',
  gold: 'light_amber_02',
  blue: 'accent_blue_02',
  black: 'ink_02',
});

const drawCaliper: Drawer = (canvas, variant, at) => {
  const colour = CALIPER_COLOUR[variant] ?? 'alert_00';
  canvas.fillRect(at.x - 1, at.y - 3, 2, 3, colour);
};

const drawNeon: Drawer = (canvas, variant, at) => {
  const colour =
    variant === 'red'
      ? 'alert_00'
      : variant === 'green'
        ? 'alert_02'
        : variant === 'amber'
          ? 'light_amber_02'
          : 'accent_blue_02';
  // A pool under the sills, brightest at the centre. Drawn behind the body, so what the
  // player sees is the spill either side of the car rather than a stripe along it.
  canvas.hLine(LEFT + 6, at.y, RIGHT - LEFT - 11, colour);
  canvas.hLine(LEFT + 12, at.y + 1, RIGHT - LEFT - 23, colour);
};

const drawDecal: Drawer = (canvas, variant, at) => {
  if (variant === 'stripes') {
    canvas.hLine(LEFT + 6, at.y - 6, RIGHT - LEFT - 11, 'white_01');
    canvas.hLine(LEFT + 6, at.y - 4, RIGHT - LEFT - 11, 'white_01');
    return;
  }
  if (variant === 'racing_numbers') {
    canvas.fillRect(at.x - 4, at.y - 4, 7, 7, 'white_01');
    canvas.fillRect(at.x - 2, at.y - 2, 3, 3, 'ink_01');
    return;
  }
  if (variant === 'flames') {
    for (let i = 0; i < 10; i++) {
      canvas.plot(at.x - 12 + i * 2, at.y - (i % 3), 'fx_warm_02');
      canvas.plot(at.x - 12 + i * 2, at.y + 1 - (i % 3), 'fx_warm_03');
    }
    return;
  }
  if (variant === 'sponsor') {
    for (let i = 0; i < 5; i++) canvas.fillRect(at.x - 12 + i * 6, at.y - 1, 4, 3, 'white_01');
    return;
  }
  // Tribal: a single sweeping stroke, which is all the resolution allows.
  canvas.line(LEFT + 8, at.y + 2, at.x + 14, at.y - 5, 'ink_00');
  canvas.line(LEFT + 8, at.y + 3, at.x + 14, at.y - 4, 'ink_01');
};

const drawAccessory: Drawer = (canvas, variant, at) => {
  if (variant === 'roll_cage') {
    // Seen through the glass: a hoop and a diagonal.
    canvas.line(at.x - 8, at.y + 8, at.x - 2, at.y + 2, 'metal_04');
    canvas.line(at.x - 2, at.y + 2, at.x + 8, at.y + 2, 'metal_04');
    canvas.line(at.x + 8, at.y + 2, at.x + 12, at.y + 8, 'metal_04');
    return;
  }
  if (variant === 'roof_rack') {
    canvas.hLine(at.x - 10, at.y - 1, 24, 'metal_03');
    for (let i = 0; i < 4; i++) canvas.plot(at.x - 8 + i * 7, at.y, 'metal_01');
    return;
  }
  if (variant === 'bumper_guard') {
    canvas.vLine(RIGHT + 1, GROUND - 12, 9, 'metal_03');
    canvas.hLine(RIGHT - 2, GROUND - 12, 4, 'metal_04');
    canvas.hLine(RIGHT - 2, GROUND - 6, 4, 'metal_04');
    return;
  }
  // Tow hook, poking out of the nose.
  canvas.fillRect(RIGHT - 1, GROUND - 8, 4, 2, 'alert_00');
};

const drawForcedInduction: Drawer = (canvas, _variant, at) => {
  // A blower scoop coming through the bonnet: a stack and a mouth, nothing more.
  canvas.fillRect(at.x - 4, at.y - 3, 9, 3, 'metal_02');
  canvas.hLine(at.x - 4, at.y - 4, 9, 'metal_04');
  canvas.fillRect(at.x - 2, at.y - 6, 5, 2, 'ink_02');
};

const drawBodyKit: Drawer = (canvas, variant, at) => {
  const tone = ramp(variant);
  // A kit is the skirt line plus a lip at each end, over whatever panels are underneath.
  canvas.fillRect(LEFT + 10, at.y + 4, RIGHT - LEFT - 19, 2, tone.base);
  canvas.hLine(LEFT + 4, at.y + 5, 8, tone.shade);
  canvas.hLine(RIGHT - 11, at.y + 5, 8, tone.shade);
  if (aggression(variant) >= 3) {
    canvas.hLine(LEFT + 2, at.y + 6, 10, tone.base);
    canvas.hLine(RIGHT - 11, at.y + 6, 10, tone.base);
  }
};

/**
 * What a slot with no drawer of its own gets.
 *
 * Deliberately crude and deliberately *present*: a block at the attachment point, sized
 * from the variant's aggression and toned from its name. A part somebody has just
 * authored shows up on the car immediately, which is the difference between a data-driven
 * catalogue and a data-driven catalogue you can actually work in.
 */
const drawFallback: Drawer = (canvas, variant, at) => {
  const size = 3 + aggression(variant);
  panel(canvas, at.x - Math.floor(size / 2), at.y - Math.floor(size / 2), size, size, variant);
};

const DRAWERS: Readonly<Partial<Record<PartSlot, Drawer>>> = Object.freeze({
  front_bumper: drawFrontBumper,
  rear_bumper: drawRearBumper,
  side_skirt: drawSideSkirt,
  hood: drawHood,
  roof: drawRoof,
  fender: drawFender,
  door: drawDoor,
  window: drawWindow,
  headlight: drawHeadlight,
  taillight: drawTaillight,
  mirror: drawMirror,
  spoiler: drawSpoiler,
  front_splitter: drawSplitter,
  rear_diffuser: drawDiffuser,
  exhaust: drawExhaust,
  brakes: drawBrakes,
  brake_caliper: drawCaliper,
  neon: drawNeon,
  decal: drawDecal,
  accessory: drawAccessory,
  forced_induction: drawForcedInduction,
  body_kit: drawBodyKit,
});

// ---------------------------------------------------------------------------
// Wheels
// ---------------------------------------------------------------------------

/** Rim styles, as spoke count and rim tone. `steel` is the body's own baked wheel. */
const RIM_STYLES: Readonly<Record<string, { spokes: number; rim: string; face: string }>> =
  Object.freeze({
    alloy: { spokes: 5, rim: 'metal_04', face: 'metal_02' },
    lightweight: { spokes: 7, rim: 'metal_05', face: 'metal_02' },
    forged: { spokes: 5, rim: 'chrome_03', face: 'metal_03' },
    magnesium: { spokes: 8, rim: 'light_amber_01', face: 'metal_02' },
  });

/**
 * One frame of a non-standard rim.
 *
 * Frames span a *quarter* turn, exactly as the factory wheel does, so a rim whose spoke
 * count is not a multiple of four will visibly stutter. Every style here is therefore
 * drawn with four-fold symmetry regardless of how many spokes it claims — the count
 * changes the look, not the period, and `wheelFrameFor` stays correct for all of them.
 */
function forgeRim(style: string, frame: number): PixelCanvas {
  const canvas = sheet();
  const spec = RIM_STYLES[style];
  if (spec === undefined) return forgeSedanWheel(frame);

  const centre = model.sprite.wheelCentres[0] as PixelPoint;
  const radius = 5;
  const turns = (frame % WHEEL_FRAME_COUNT) / (WHEEL_FRAME_COUNT * 4);
  const radians = turns * Math.PI * 2;

  canvas.fillCircle(centre.x, centre.y, radius, 'rubber_01');
  canvas.strokeCircle(centre.x, centre.y, radius, 'rubber_00');
  canvas.fillCircle(centre.x, centre.y, radius - 2, spec.face);
  canvas.strokeCircle(centre.x, centre.y, radius - 2, spec.rim);

  // Four-fold, always. See the note above.
  const spokeRadius = (radius - 3) * Math.SQRT2;
  for (let quarter = 0; quarter < 4; quarter++) {
    const angle = radians + Math.PI / 4 + (quarter * Math.PI) / 2;
    canvas.plot(
      centre.x + Math.round(Math.cos(angle) * spokeRadius),
      centre.y + Math.round(Math.sin(angle) * spokeRadius),
      spec.rim,
    );
  }
  for (let quarter = 0; quarter < 4; quarter++) {
    const angle = radians + (quarter * Math.PI) / 2;
    canvas.plot(
      centre.x + Math.round(Math.cos(angle) * radius),
      centre.y + Math.round(Math.sin(angle) * radius),
      'rubber_02',
    );
  }
  canvas.plot(centre.x, centre.y, spec.rim);
  return canvas;
}

// ---------------------------------------------------------------------------
// The manifest
// ---------------------------------------------------------------------------

/** Whether a catalogue part is one this vehicle can wear. */
function fitsThisSedan(part: PartDefinition): boolean {
  if (part.sprite === null) return false;
  const classes = part.compatibility.sizeClasses;
  if (classes !== undefined && !classes.includes('sedan')) return false;
  const models = part.compatibility.modelIds;
  if (models !== undefined && !models.includes(model.id)) return false;
  return model.sprite.attachmentPoints[part.slot] !== undefined;
}

/**
 * Every part sprite for this vehicle, keyed by path under the vehicle directory.
 *
 * Paths are `sprites/components/<slot>/<variant>.png`, which is what the validator
 * derives `vehicle_sedan_001_<slot>_<variant>` from and what the client's asset resolver
 * rebuilds. The three have to agree exactly, and they agree because all three are
 * spelled from the same `PartSlot` vocabulary rather than from three separate guesses
 * about where the underscores fall.
 */
export function forgeSedanParts(): Map<string, PixelCanvas> {
  const sprites = new Map<string, PixelCanvas>();

  for (const part of PART_CATALOGUE) {
    if (!fitsThisSedan(part)) continue;
    const spec = part.sprite;
    if (spec === null) continue;
    const at = model.sprite.attachmentPoints[part.slot];
    if (at === undefined) continue;

    if (part.slot === 'wheel') {
      for (let frame = 0; frame < WHEEL_FRAME_COUNT; frame++) {
        sprites.set(
          `sprites/components/wheel/${spec.variant}_0${frame + 1}.png`,
          forgeRim(spec.variant, frame),
        );
      }
      continue;
    }

    const canvas = sheet();
    (DRAWERS[part.slot] ?? drawFallback)(canvas, spec.variant, at);
    sprites.set(`sprites/components/${part.slot}/${spec.variant}.png`, canvas);
  }

  return sprites;
}
