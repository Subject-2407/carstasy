/**
 * The Touya Seiran's artwork.
 *
 * ## A car is its panels, and the panels are cut, not drawn
 *
 * This file used to *draw* a saloon: a silhouette from a handful of proportions, a
 * beltline, a crease, some shading, and then eleven panels sliced out of it. It drew a
 * car that looked like a generated car.
 *
 * What it does now is read a **cut**. `seiran-bake.ts` holds, for every pixel of the
 * shared canvas, which palette entry it is and which part owns it — the result of
 * reducing `docs/references/touya_seiran.jpg` onto this grid and slicing it along the
 * red lines on `touya_seiran_splitted.jpg` and the blue ones on
 * `touya_seiran_window_splits.png`. None of those three files is in the repository, and
 * none of them needs to be: what landed is the answer, not the question.
 *
 * The guarantee the panel model rests on survives the trip. Stamping every part back
 * onto a blank canvas reproduces the master pixel for pixel — it is asserted in the
 * prototype every run, and `assembleSedanBody` here is the same stamp, so a seam or a
 * gap cannot appear between the bake and the PNGs.
 *
 * ## Three sprites that are not parts
 *
 * - **The shadow** lives on the ground's canvas, not the car's, so a car that leaves
 *   the road does not take its shadow up with it.
 * - **The backdrop** is an almost-black block under the whole stack. The wheel openings
 *   are *holes* in the bodywork rather than dark drawn into a panel, and this is what
 *   shows through them. Six earlier versions drew the dark into a panel and every one
 *   left a few pixels where a straight edge met a round one and the street showed
 *   through the car.
 * - **The cabin** rides on the backdrop, under the glass. The window is a translucent
 *   sheet, so something has to be behind it; compositing the two returns the drawing
 *   exactly.
 */

import { PixelCanvas } from '../canvas.js';
import {
  BODY_COLOURS,
  BODY_ALPHAS,
  BODY_PARTS,
  BODY_RUNS,
  BACKDROP_COLOURS,
  BACKDROP_RUNS,
  WHEEL_COLOURS,
  WHEEL_ALPHAS,
  WHEEL_RUNS,
  SHADOW_COLOURS,
  SHADOW_ALPHAS,
  SHADOW_RUNS,
} from './seiran-bake.js';
import {
  PART_CATALOGUE,
  SEDAN_001_STOCK_PARTS,
  VEHICLE_SEDAN_001,
  VEHICLE_SHADOW_CONTRACT,
  getPart,
  getVehicleSpriteContract,
} from '@carstasy/game-data';
import type { PartSlot } from '@carstasy/shared-types';

const CONTRACT = getVehicleSpriteContract('sedan');

/**
 * The shadow's canvas, re-exported for the tests that measure against it.
 *
 * It lives in `game-data` with the rest of the sprite contract because the validator has
 * to check the same rectangle the forge draws, and a number two programs must agree
 * about is a contract, not a local constant.
 */
export { VEHICLE_SHADOW_CONTRACT as SHADOW_CANVAS } from '@carstasy/game-data';

/**
 * What the bake calls a part, and what the game calls the slot it fills.
 *
 * Only three disagree, and all three for the same reason: the prototype named things
 * after what they are on the car and the slot vocabulary names them after what you buy.
 */
const SLOT_FOR_BAKED_PART: Readonly<Record<string, PartSlot>> = Object.freeze({
  front_bumper: 'front_bumper',
  grille: 'grille',
  headlight: 'headlight',
  hood: 'hood',
  widebody: 'widebody',
  roof: 'roof',
  pillar: 'pillar',
  window: 'window',
  mirror: 'mirror',
  door: 'door',
  side_skirt: 'side_skirt',
  /** The wedge above the tail lamp is the boot lid's lip: a factory spoiler. */
  wing: 'spoiler',
  taillight: 'taillight',
  rear_bumper: 'rear_bumper',
  /** The black moulding under the rear bumper. */
  diffuser: 'rear_diffuser',
});

/** Every slot this car's body is cut into, in no particular order. */
export const SEDAN_PANEL_SLOTS: readonly PartSlot[] = Object.freeze(
  BODY_PARTS.map((name) => {
    const slot = SLOT_FOR_BAKED_PART[name];
    if (slot === undefined) throw new Error(`seiran-bake: no slot for baked part "${name}"`);
    return slot;
  }),
);

/** One decoded pixel of the bake. */
interface Run {
  count: number;
  colour: number;
  part: number;
  alpha: number;
}

/**
 * Walk a run-length stream, calling back once per pixel that is not transparent.
 *
 * Row-major, so `index` divides by the width into (y, x). Runs are four numbers each;
 * anything else is a corrupt table and worth throwing over, because the failure mode
 * otherwise is artwork that is subtly wrong rather than absent.
 */
function eachPixel(
  runs: readonly number[],
  width: number,
  height: number,
  visit: (x: number, y: number, run: Run) => void,
): void {
  if (runs.length % 4 !== 0) throw new Error('seiran-bake: run stream is not a multiple of four');
  let index = 0;
  for (let i = 0; i < runs.length; i += 4) {
    const run: Run = {
      count: runs[i] as number,
      colour: runs[i + 1] as number,
      part: runs[i + 2] as number,
      alpha: runs[i + 3] as number,
    };
    for (let n = 0; n < run.count; n++, index++) {
      if (run.colour === 0) continue;
      visit(index % width, Math.floor(index / width), run);
    }
  }
  if (index !== width * height) {
    throw new Error(`seiran-bake: stream covers ${index} px, expected ${width * height}`);
  }
}

/**
 * The whole car on one canvas: the master the parts were cut from.
 *
 * Kept as an export because it is the thing worth *looking* at — the previews draw it,
 * and a regression in the bake shows up here before it shows up in fifteen separate
 * PNGs.
 */
export function forgeSedanBodyDrawing(): PixelCanvas {
  const canvas = new PixelCanvas(CONTRACT.canvasWidth, CONTRACT.canvasHeight);
  eachPixel(BODY_RUNS, CONTRACT.canvasWidth, CONTRACT.canvasHeight, (x, y, run) => {
    canvas.plot(x, y, BODY_COLOURS[run.colour] as string);
  });
  return canvas;
}

/**
 * One canvas per panel, cut from the master.
 *
 * Every panel is on the full shared canvas at the shared origin, so composing them needs
 * no offsets and a replacement panel cannot land half a pixel out.
 */
export function forgeSedanPanels(): Map<PartSlot, PixelCanvas> {
  const panels = new Map<PartSlot, PixelCanvas>();
  for (const slot of SEDAN_PANEL_SLOTS) {
    panels.set(slot, new PixelCanvas(CONTRACT.canvasWidth, CONTRACT.canvasHeight));
  }
  eachPixel(BODY_RUNS, CONTRACT.canvasWidth, CONTRACT.canvasHeight, (x, y, run) => {
    if (run.part === 0) return;
    const name = BODY_PARTS[run.part - 1] as string;
    const slot = SLOT_FOR_BAKED_PART[name] as PartSlot;
    (panels.get(slot) as PixelCanvas).plot(x, y, BODY_COLOURS[run.colour] as string);
  });
  return panels;
}

/**
 * Stamp every panel back onto a blank canvas.
 *
 * This is the panel model's one invariant, and it is checked rather than asserted: if
 * the parts do not reproduce the master exactly then a seam or a gap has appeared, and
 * no amount of care in the renderer will hide it. Called by the forge's own tests.
 */
export function assembleSedanBody(panels: Map<PartSlot, PixelCanvas>): PixelCanvas {
  const canvas = new PixelCanvas(CONTRACT.canvasWidth, CONTRACT.canvasHeight);
  for (const panel of panels.values()) {
    for (let y = 0; y < canvas.height; y++) {
      for (let x = 0; x < canvas.width; x++) {
        if (panel.isOpaque(x, y)) canvas.copyFrom(x, y, panel, x, y);
      }
    }
  }
  return canvas;
}

/**
 * The almost-black block under the whole stack, with the cabin on it.
 *
 * Baked rather than re-derived. Its silhouette is a morphological closing of what the
 * panels actually cover, and a closing written twice is a closing that differs by a
 * pixel somewhere — which here would be a pixel of street showing through the car. It is
 * asserted at bake time to fill nothing outside the silhouette.
 */
export function forgeSedanBackdrop(): PixelCanvas {
  const canvas = new PixelCanvas(CONTRACT.canvasWidth, CONTRACT.canvasHeight);
  /*
   * With a hole wherever there is glass. The backdrop used to fill the windows too, as a
   * flat dark cabin, which made the glass a grey sheet over a black one: nobody inside,
   * nothing beyond. Cut out, the glass shows whatever is behind it — the cabin sprite, the
   * people in the seats, and past them the street on the far side of the car.
   */
  const glass = glassMask();
  eachPixel(BACKDROP_RUNS, CONTRACT.canvasWidth, CONTRACT.canvasHeight, (x, y, run) => {
    if (glass.isOpaque(x, y)) return;
    canvas.plot(x, y, BACKDROP_COLOURS[run.colour] as string);
  });
  return canvas;
}

/** Every pixel the stock glass covers. */
function glassMask(): PixelCanvas {
  const window = forgeSedanPanels().get('window');
  if (window === undefined) throw new Error('seiran: the cut has no window panel');
  return window;
}

/**
 * What is inside the car, seen through the glass: the seats, the steering wheel, the top
 * of the dash.
 *
 * Sparse on purpose. A cabin drawn solid would put the old black sheet straight back; this
 * is the handful of shapes that say "inside of a car" and nothing between them, so the far
 * windows and the street beyond them still show. Everything is placed from the vehicle's
 * own seat points, and only what lands under the glass can be seen — the rest is behind
 * the bodywork, which is drawn over it.
 */
export function forgeSedanCabin(): PixelCanvas {
  const canvas = new PixelCanvas(CONTRACT.canvasWidth, CONTRACT.canvasHeight);
  const seats = VEHICLE_SEDAN_001.sprite.seatPoints ?? {};
  const seatBack = (hip: { x: number; y: number }): void => {
    // A seat back reclined like the occupant who sits in it: from behind the hip, up and
    // back, with a headrest standing on it.
    for (let row = 0; row <= 38; row++) {
      const y = hip.y - 4 - row;
      const x0 = Math.round(hip.x - 6 - row * 0.29);
      for (let dx = 0; dx < 7; dx++) {
        const edge = dx === 0 || dx === 6;
        canvas.plot(x0 + dx, y, edge ? 'cloth_charcoal_00' : dx < 3 ? 'cloth_charcoal_02' : 'cloth_charcoal_01');
      }
    }
    const headX = Math.round(hip.x - 6 - 38 * 0.29) - 1;
    const headY = hip.y - 4 - 38 - 9;
    for (let y = 0; y < 9; y++) {
      for (let x = 0; x < 8; x++) {
        const corner = (y === 0 || y === 8) && (x === 0 || x === 7);
        if (corner) continue;
        const edge = y === 0 || y === 8 || x === 0 || x === 7;
        canvas.plot(headX + x, headY + y, edge ? 'cloth_charcoal_00' : y < 3 ? 'cloth_charcoal_02' : 'cloth_charcoal_01');
      }
    }
  };
  if (seats.driver !== undefined) seatBack(seats.driver);
  if (seats.passenger !== undefined) seatBack(seats.passenger);

  if (seats.driver !== undefined) {
    // The wheel, edge-on: a thin rim tilted back towards the driver, on its column. Fixed
    // to the car, not to the seat: sliding the seat back leaves the wheel where it is.
    const wheel = { x: 299, y: 164 };
    canvas.line(wheel.x + 3, wheel.y + 8, wheel.x - 3, wheel.y - 8, 'ink_02');
    canvas.line(wheel.x + 4, wheel.y + 8, wheel.x - 2, wheel.y - 8, 'ink_03');
    canvas.plot(wheel.x - 2, wheel.y - 7, 'neutral_01');
    canvas.line(wheel.x + 3, wheel.y + 2, wheel.x + 13, wheel.y + 6, 'ink_02');
    // The top of the dash, under the windscreen.
    canvas.line(wheel.x + 2, wheel.y - 1, wheel.x + 24, wheel.y - 4, 'ink_03');
    canvas.line(wheel.x + 2, wheel.y, wheel.x + 24, wheel.y - 3, 'ink_02');
  }
  return canvas;
}

/**
 * The wheel, on its own square canvas with the axle at the centre.
 *
 * The one part the runtime transforms on its own — it turns — and a sprite rotates about
 * its own origin, so a wheel drawn at its axle position on the shared canvas would orbit
 * the car instead of spinning.
 */
export function forgeSedanWheel(): PixelCanvas {
  const n = CONTRACT.wheelCanvas;
  const canvas = new PixelCanvas(n, n);
  eachPixel(WHEEL_RUNS, n, n, (x, y, run) => {
    canvas.plot(x, y, WHEEL_COLOURS[run.colour] as string);
  });
  return canvas;
}

/** One ellipse on the ground, anchored so its bottom edge is the contact line. */
export function forgeSedanShadow(): PixelCanvas {
  const canvas = new PixelCanvas(VEHICLE_SHADOW_CONTRACT.width, VEHICLE_SHADOW_CONTRACT.height);
  eachPixel(SHADOW_RUNS, VEHICLE_SHADOW_CONTRACT.width, VEHICLE_SHADOW_CONTRACT.height, (x, y, run) => {
    canvas.plot(x, y, SHADOW_COLOURS[run.colour] as string);
  });
  return canvas;
}

// ---------------------------------------------------------------------------
// Fittings: the performance parts that are visible
// ---------------------------------------------------------------------------

/**
 * Not every part is a panel.
 *
 * An exhaust tip, a brake rotor and a blower snout are *additions* — they sit over the
 * bodywork rather than replacing a piece of it, so they are drawn here rather than cut
 * out of the master. They are also the only sprites in the one group this car will
 * accept a change to: `modifiableGroups: ['performance']` shuts the bodywork and leaves
 * the mechanicals open, and a fittable part with no artwork is a green square where the
 * exhaust should be.
 *
 * Each is drawn on the full shared canvas at the shared origin, like every panel, and
 * positioned from the vehicle's own attachment point — so the numbers here are offsets
 * from the part's anchor and nothing else.
 */
const ANCHORS = VEHICLE_SEDAN_001.sprite.attachmentPoints;

/** A blank sprite on the shared canvas. */
function bodyCanvas(): PixelCanvas {
  return new PixelCanvas(CONTRACT.canvasWidth, CONTRACT.canvasHeight);
}

/**
 * Where the car's own edge is, across a span of columns.
 *
 * A fitting has to touch the bodywork or it reads as floating, and the attachment point
 * alone cannot say where the bodywork *is*: it is the centroid of a part, several pixels
 * clear of the skin. So the edge is read out of the master drawing — the same cut the
 * panels come from — which means a fitting re-seats itself if the car is ever recut, and
 * the two cannot drift apart.
 */
function edgeRow(from: number, to: number, side: 'top' | 'bottom'): number {
  const master = forgeSedanBodyDrawing();
  let best: number | null = null;
  for (let x = Math.max(0, from); x <= Math.min(master.width - 1, to); x++) {
    for (let y = 0; y < master.height; y++) {
      const row = side === 'top' ? y : master.height - 1 - y;
      if (!master.isOpaque(x, row)) continue;
      if (best === null || (side === 'top' ? row < best : row > best)) best = row;
      break;
    }
  }
  return best ?? (side === 'top' ? 0 : master.height - 1);
}

/**
 * An exhaust tip under the rear valance.
 *
 * Drawn as a bore rather than a block: a bright upper lip, a dark mouth and a shaded
 * lower edge is what reads as a *pipe* at this size, where a filled rectangle reads as a
 * sticker. It is seated against the valance's own lower edge and overlaps it, so the
 * pipe comes *out* of the car rather than hovering a few pixels beneath it.
 */
function forgeExhaust(variant: string): PixelCanvas {
  const canvas = bodyCanvas();
  const at = ANCHORS.exhaust;
  if (at === undefined) return canvas;
  const twin = variant === 'straight_through' || variant === 'titanium';
  const bore = variant === 'cat_back' ? 6 : twin ? 7 : 8;
  const body = variant === 'titanium' ? 'metal_04' : 'chrome_01';
  const lip = variant === 'titanium' ? 'metal_05' : 'chrome_03';
  const left = at.x + 2;
  const span = twin ? bore * 2 + 2 : bore;
  // Two thirds buried in the valance, a third of it proud: a tip, not a drainpipe.
  const top = edgeRow(left, left + span - 1, 'bottom') - 4;

  const tip = (x: number): void => {
    canvas.fillRect(x, top, bore, 5, body);
    canvas.hLine(x, top, bore, lip);
    // The mouth. Never the full width, so the pipe keeps a wall on both sides.
    canvas.fillRect(x + 1, top + 1, bore - 2, 3, 'ink_01');
    canvas.hLine(x, top + 5, bore, 'ink_02');
  };

  tip(left);
  // Twin pipes sit side by side under one corner, not one at each end of the car.
  if (twin) tip(left + bore + 2);
  return canvas;
}

/**
 * A rotor inside the rim.
 *
 * Only an *oversized* disc is visible past a wheel, which is why the factory brakes have
 * no artwork at all and only the upgrades are drawn. It draws over the wheel
 * (`spriteLayer` 43 against the wheel's 42), so it is an **annulus** — the edge of a disc
 * that is nearly as wide as the rim — rather than a filled circle: a solid face would
 * paint out the spokes it is supposed to be seen through.
 *
 * Filled by distance rather than by stacked `strokeCircle` calls. Three circles of
 * consecutive radii do not tile: they leave gaps at the diagonals, and the bright rim
 * showing through them turned the disc into a ring of dots.
 */
function forgeBrakes(variant: string): PixelCanvas {
  const canvas = bodyCanvas();
  const at = ANCHORS.brakes;
  if (at === undefined) return canvas;
  /*
   * Inside the spoke faces, not over the rim's edge.
   *
   * A ring at the rim's own radius simply ate the outer band of the wheel and made it
   * look like a smaller wheel. A disc seen *through* the spokes sits well inside them,
   * and two pixels of it is enough: the wheel turns and the rotor does not, so whatever
   * is drawn here has to be radially symmetric or it will visibly stand still.
   */
  const radius = variant === 'big_brake' ? 15 : 13;
  const band = 2;
  const face = variant === 'carbon_ceramic' ? 'metal_02' : 'ink_04';

  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d > radius + 0.5 || d < radius - band) continue;
      /*
       * No drilling, no slots, no cross-hatch. Four of them were drawn here first and
       * the disc came out looking like a cog: two pixels of band is not enough to hold
       * a mark *and* still read as a circle. What separates the three discs is what
       * survives at this size — how big they are and what they are made of.
       */
      canvas.plot(at.x + dx, at.y + dy, d > radius - 0.5 ? 'ink_02' : face);
    }
  }
  return canvas;
}

/**
 * A blower scoop through the bonnet: a stack and a mouth, nothing more.
 *
 * It is the one part on the car that breaks the silhouette on purpose, so it is seated
 * on the bonnet's own top edge and drawn upwards from there — a scoop that floated above
 * the panel it is supposed to be bolted through would read as a box in the sky.
 */
function forgeForcedInduction(): PixelCanvas {
  const canvas = bodyCanvas();
  const at = ANCHORS.forced_induction;
  if (at === undefined) return canvas;
  const left = at.x - 9;
  const width = 19;
  // One pixel into the bonnet, so the stack and the panel share an edge.
  const base = edgeRow(left, left + width - 1, 'top') + 2;
  canvas.fillRect(left, base - 7, width, 7, 'metal_03');
  canvas.hLine(left, base - 8, width, 'metal_05');
  canvas.vLine(left, base - 7, 7, 'metal_01');
  // The mouth, facing the windscreen.
  canvas.fillRect(left + 4, base - 12, 11, 4, 'ink_02');
  canvas.hLine(left + 4, base - 12, 11, 'metal_04');
  return canvas;
}

/**
 * Every fitting, keyed by its file path.
 *
 * Driven by the catalogue rather than by a list here: a part whose sprite this file
 * cannot draw is simply absent, and a part that gains a drawer appears the next time the
 * forge runs.
 */
function forgeSedanFittings(): Map<string, PixelCanvas> {
  const files = new Map<string, PixelCanvas>();
  for (const part of PART_CATALOGUE) {
    if (part.sprite === null) continue;
    if (SEDAN_001_STOCK_PARTS[part.slot] === part.id) continue;
    const variant = part.sprite.variant;
    const canvas =
      part.slot === 'exhaust'
        ? forgeExhaust(variant)
        : part.slot === 'brakes'
          ? forgeBrakes(variant)
          : part.slot === 'forced_induction'
            ? forgeForcedInduction()
            : null;
    if (canvas === null) continue;
    files.set(`sprites/components/${part.slot}/${variant}.png`, canvas);
  }
  return files;
}

/**
 * Every file this vehicle owns, keyed by its path under the model's asset root.
 *
 * Aftermarket bodywork is absent, and that is deliberate rather than unfinished: the
 * Seiran's panels are cut from one drawing, so a replacement panel has to fill the same
 * region of the same silhouette, and none has been drawn for this cut. The model
 * declares `modifiableGroups: ['performance']` to match, so nothing can be fitted that
 * has no artwork.
 */
export function forgeSedanSprites(): Map<string, PixelCanvas> {
  const files = new Map<string, PixelCanvas>();
  files.set('sprites/base/shadow.png', forgeSedanShadow());
  files.set('sprites/base/backdrop.png', forgeSedanBackdrop());
  files.set('sprites/base/cabin.png', forgeSedanCabin());
  for (const [slot, canvas] of forgeSedanPanels()) {
    files.set(`sprites/components/${slot}/${stockVariant(slot)}.png`, canvas);
  }
  files.set(`sprites/components/wheel/${stockVariant('wheel')}.png`, forgeSedanWheel());
  for (const [path, canvas] of forgeSedanFittings()) files.set(path, canvas);
  return files;
}

/**
 * The file name the factory part for a slot expects, from the loadout itself.
 *
 * Every panel's stock part is the `stock` variant and it is tempting to write that
 * name here — but the factory *wheel* is `steel`, because a rim is named after what it
 * is made of and there was never a rim called "stock". Hardcoding `stock.png` is how
 * the client came to ask for `wheel/steel.png`, find nothing and draw Phaser's missing
 * texture: a green square where each wheel should be.
 *
 * Reading the variant out of the loadout means the artwork is named by the same data
 * the renderer resolves its texture key from, so the two cannot disagree again.
 */
function stockVariant(slot: PartSlot): string {
  const id = SEDAN_001_STOCK_PARTS[slot];
  const sprite = id === undefined ? null : getPart(id).sprite;
  if (sprite === null) {
    throw new Error(`forgeSedanSprites: no stock sprite part for slot "${slot}"`);
  }
  return sprite.variant;
}

/**
 * Where the car sits on its canvas, in native pixels.
 *
 * Measured off the cut rather than chosen, and duplicated nowhere: the vehicle model's
 * `sprite` block carries the same axle positions, and the validator checks the artwork
 * against it.
 */
export const SEDAN_GEOMETRY = Object.freeze({
  canvasWidth: CONTRACT.canvasWidth,
  canvasHeight: CONTRACT.canvasHeight,
  originX: CONTRACT.originX,
  originY: CONTRACT.originY,
  /** Columns the car spans, inclusive. 312 px of car: 4.88 m at 64 px/m. */
  bodyLeft: 100,
  bodyRight: 411,
  /** The roofline, and the body's own lower edge — not the contact line. */
  bodyTop: 130,
  bodyBottom: 213,
  /** 180 px apart: the 2.82 m wheelbase. */
  wheelCentres: Object.freeze([
    Object.freeze({ x: 348, y: 203 }),
    Object.freeze({ x: 168, y: 203 }),
  ]),
  tyreRadius: 21,
});
