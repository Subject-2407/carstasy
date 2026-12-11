/**
 * Shared drawing shapes, reusable across generators.
 *
 * Before this file, every generator hand-rolled its own local composition helpers on
 * top of `PixelCanvas` with nothing shared beyond the canvas itself — `building-kit.ts`
 * had its own `window()`, `losangeles-parallax.ts` its own `drawTower()`, and neither
 * could see the other's. That was fine while there were three interchangeable building
 * styles and one skyline; it stops being fine the moment a building needs to look like
 * a specific landmark rather than a generic wall. This is where shape logic that more
 * than one generator wants to draw belongs from now on.
 */

import { PIXELS_PER_METER, getRamp, rampColour, rampToneId, rgbToHex } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from './canvas.js';

/**
 * Backs `defaultPaneGrid` for a `window()` call that supplies neither `panes` nor
 * `rng` — every generator that draws windows has a seeded stream of its own in hand
 * and passes it, so this only exists to keep the parameter optional rather than
 * required, and nothing in the kit currently relies on it.
 */
const FALLBACK_RNG = createRng('carstasy.shapes.window.fallback');

/**
 * Metres to whole native pixels.
 *
 * Here for the same reason the road set and the building kit have one: every shape below
 * was written with its offsets typed in against a 32 px/m world, so when the scale
 * doubled a four-pixel column stayed four pixels and became six centimetres of stone.
 */
const m = (metres: number): number => Math.round(metres * PIXELS_PER_METER);

/** How a window's glass is divided into panes: columns and rows of them. */
export interface WindowPaneGrid {
  cols: number;
  rows: number;
}

/**
 * What is behind the glass.
 *
 * A window is a hole into a room, and the thing that makes a facade read as inhabited
 * rather than printed is that no two rooms have the same thing behind their glass. Each
 * of these is drawn in `glass`-ramp steps only — never in a wall tone — because the
 * companion lights a window by mapping those steps onto `glass_lit`
 * (`GLASS_TO_LIT`), so whatever is drawn here is automatically *also* the shape of the
 * light at night. A curtain's folds are dark bands by day and dark bands across the
 * glow after dark, without either being drawn twice.
 */
type PaneDressing = 'clear' | 'curtain' | 'blind' | 'shine';

/**
 * The mix a window draws its dressing from, weighted by repetition.
 *
 * Plain glass is the commonest thing to see and a diagonal reflection the rarest;
 * curtains are close behind plain because on a real street after dark they are most of
 * what is lit.
 */
const PANE_DRESSINGS: readonly PaneDressing[] = Object.freeze([
  'clear',
  'clear',
  'clear',
  'curtain',
  'curtain',
  'curtain',
  'blind',
  'blind',
  'shine',
]);

/**
 * Smallest pane with room for anything behind it but a gradient: 25 cm.
 *
 * A curtain needs a few folds to read as fabric and a blind needs a few slats to read
 * as a blind; drawn into a fanlight either one is three stray dark pixels.
 *
 * A length rather than a pixel count, like every other threshold in this block. They
 * were all typed in against a 32 px/m world, so when the scale doubled a "small pane"
 * silently became a 9 cm one — which is why the kit's windows came out divided into a
 * dozen 19 cm panes each, a grid far finer than any real glazing.
 */
const DRESSING_MIN_PX = Math.round(0.25 * PIXELS_PER_METER);

/**
 * What a window frame is painted, and it is always something dark.
 *
 * Dark because a window frame is the one edge in a facade that has to survive both
 * states: by day it separates glass from wall, and by night it is the only thing
 * keeping a lit window from reading as a plain glowing rectangle. The wall's own ramp
 * cannot be relied on for that — `stucco` and `sand` bottom out at a mid brown, which
 * against their own mid tones is barely an edge at all — so these are drawn from the
 * dark end of the neutral ramps instead, and varied so a terrace is not all one joinery.
 */
const FRAME_TONES: readonly string[] = Object.freeze(['ink_04', 'ink_03', 'wood_00', 'metal_01']);

/**
 * Below this, in either dimension, a pane grid does not divide that axis at all.
 *
 * A muntin and a pane both need somewhere to be legible, and a fanlight or a porthole
 * is not it: subdividing an eight-pixel ribbon window would leave two-pixel slivers
 * either side of the mullion, which reads as damage rather than as glazing bars.
 */
const PANE_DIVIDE_THRESHOLD_PX = Math.round(0.7 * PIXELS_PER_METER);

/** The pane size a divided window is aiming for: 55 cm, an ordinary sheet of glass. */
const PANE_TARGET_PX = Math.round(0.55 * PIXELS_PER_METER);

/**
 * How thick a window's frame and its glazing bars are: 4 cm.
 *
 * A joinery section is a real piece of timber or steel, so it is a length. At one pixel
 * it was a hairline — 1.5 cm at this scale — and a hairline is exactly what disappears
 * when a window is lit: the frame is the only thing keeping a glowing window from
 * reading as a plain bright rectangle, and it cannot do that job one pixel wide.
 */
const JOINERY_PX = Math.max(1, Math.round(0.04 * PIXELS_PER_METER));

/**
 * Which pane layouts a window of this size could plausibly get, left to its own
 * devices, and which one a particular window actually gets.
 *
 * Every call site that does not care what its glass looks like — a fanlight, a lattice
 * cell, a porthole, a plain shopfront — gets one of these for free; the handful that do
 * (a sash's double-hung rail) pass their own `WindowPaneGrid` and neither this nor the
 * `rng` argument below is ever consulted for them.
 *
 * **A random pick among the eligible shapes, not the biggest one that fits.** The first
 * version always divided a large-enough window as finely as `PANE_TARGET_PX` allowed,
 * which meant every office wall and every shopfront in the kit carried the exact same
 * cross-mullioned grid — visibly *more* consistent than a real street, where plenty of
 * windows are a single plain pane and plenty more are only divided one way. Picking
 * among plain, a single column split, a single row split, and a full cross grid is what
 * a block of buildings that do not all match actually looks like. Below
 * `PANE_DIVIDE_THRESHOLD_PX` an axis is never a candidate for splitting at all, because
 * that is the whole reason it needs a grid in the first place: a fanlight ten pixels
 * wide has nowhere to put a second pane that would not read as clutter.
 */
function defaultPaneGrid(width: number, height: number, rng: Rng): WindowPaneGrid {
  const dividedCols = Math.max(2, Math.round(width / PANE_TARGET_PX));
  const dividedRows = Math.max(2, Math.round(height / PANE_TARGET_PX));
  const canDivideCols = width >= PANE_DIVIDE_THRESHOLD_PX;
  const canDivideRows = height >= PANE_DIVIDE_THRESHOLD_PX;

  const candidates: WindowPaneGrid[] = [{ cols: 1, rows: 1 }];
  if (canDivideCols) candidates.push({ cols: dividedCols, rows: 1 });
  if (canDivideRows) candidates.push({ cols: 1, rows: dividedRows });
  if (canDivideCols && canDivideRows) candidates.push({ cols: dividedCols, rows: dividedRows });

  return rng.pick(candidates);
}

/** Evenly spaced boundaries across a span, `count + 1` of them, `0` to `span`. */
function paneBoundaries(span: number, count: number): readonly number[] {
  const bounds: number[] = [];
  for (let i = 0; i <= count; i++) bounds.push(Math.round((span * i) / count));
  return bounds;
}

/**
 * A window: a grid of `glass` panes, muntins between them, and a frame around the lot.
 *
 * **Panes, not a flat block, and that is the difference between a window and a hole
 * painted blue.** A single flat rectangle is what read as "random yellow dots
 * scattered everywhere" once it was lit — the whole pane was one thing, so lighting it
 * had to be either a solid block or a per-pixel dice roll, and the roll is what a real
 * pane of glass never looks like. Dividing the glass into panes first is what lets the
 * companion light *panes* (`forgeEmissiveFrom`'s `mode: 'panes'`) instead of pixels: a
 * building at night has some rooms lit and some dark, not a wall dithered at random.
 *
 * Every pane checkers between two steps of the `glass` ramp rather than one flat fill,
 * which is the daytime half of "reads as glass" — two adjacent panes of real glazing
 * are never quite the same tone. Still flat *within* a pane: the runtime lights a
 * window by remapping `glass` onto `glass_lit`, so a pane shaded with wall tones along
 * one edge would light everything except that edge, which reads as a hole.
 */
/**
 * What one pane of glass has behind it.
 *
 * Every pane starts with the same vertical gradient — brighter along the top where a
 * room's ceiling is, falling away toward the floor — because a flat fill is the thing
 * that reads as a painted rectangle rather than as a hole with air behind it. The
 * dressing then goes over that.
 *
 * The ramp steps are chosen for what they become when the window lights up, not only
 * for how they look by day (`GLASS_TO_LIT`): `glass_00` is the step that lets no light
 * through at all, so it is what every *shadow* here is drawn in — a curtain's folds, a
 * blind's slats. `glass_04` is the brightest and is kept for a reflection. That is why
 * a curtain drawn once shows as fabric by day and as banded light after dark.
 */
function drawPaneInterior(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  dressing: PaneDressing,
  rng: Rng,
): void {
  for (let row = 0; row < height; row++) {
    const through = height <= 1 ? 0 : row / (height - 1);
    canvas.hLine(x, y + row, width, through < 0.2 ? 'glass_03' : through > 0.8 ? 'glass_01' : 'glass_02');
  }

  if (width < DRESSING_MIN_PX || height < DRESSING_MIN_PX) return;

  if (dressing === 'curtain') {
    /*
     * Vertical folds, each a shadow down one side and a lit face beside it, at widths
     * that vary along the run so the fabric does not come out as a comb. The hem stops
     * short of the sill about as often as not — a curtain that always reached exactly
     * the bottom of its own pane would be the tell that these are generated.
     */
    const hem = height - rng.int(0, Math.min(Math.round(height / 6), Math.max(0, height - 4)));
    // A fold is about 8 cm of fabric. At one or two pixels it was a comb, not a curtain.
    const foldMin = Math.max(2, Math.round(0.08 * PIXELS_PER_METER));
    let col = 0;
    while (col < width) {
      const fold = rng.int(Math.max(2, foldMin), Math.max(3, foldMin * 2));
      canvas.vLine(x + col, y, hem, 'glass_00');
      if (col + 1 < width) canvas.vLine(x + col + 1, y, hem, 'glass_03');
      for (let i = 2; i < fold && col + i < width; i++) canvas.vLine(x + col + i, y, hem, 'glass_02');
      col += fold;
    }
    return;
  }

  if (dressing === 'blind') {
    // Slats, and usually only pulled part of the way down: the drop is what stops a row
    // of blinds down a frontage looking like one texture stamped repeatedly.
    const drop = height - rng.int(0, Math.floor(height / 3));
    // Slats every 5 cm, each its own thickness: at a fixed two-pixel period they were a
    // 3 cm venetian blind, which at any distance is a flat dark block.
    const slat = Math.max(1, Math.round(0.025 * PIXELS_PER_METER));
    for (let row = 0; row < drop; row += slat * 2) {
      canvas.fillRect(x, y + row, width, slat, 'glass_00');
    }
    return;
  }

  if (dressing === 'shine') {
    // A reflection raking across the glass. Glass reflects whether or not the room
    // behind it is lit, which is why this is drawn into the pane rather than into the
    // companion — it belongs to both states.
    const slope = rng.chance(0.5) ? 1 : -1;
    const start = rng.int(0, width - 1);
    const thickness = Math.max(1, Math.round(width / 18));
    for (let row = 0; row < height; row++) {
      const streakX = start + Math.round(row * 0.7) * slope;
      for (let i = 0; i < thickness; i++) {
        if (streakX + i < 0 || streakX + i >= width) continue;
        canvas.plot(x + streakX + i, y + row, 'glass_04');
      }
    }
  }
}

/**
 * A window's outer bounds, frame ring included — what `window()` hands back so the
 * caller can offer it to `forgeEmissiveFrom` as a single lightable whole.
 *
 * A window lights as *a window*: every pane of it at once, plus its own frame, rather
 * than each pane rolling separately. Half a sash lit and half dark is a thing real
 * buildings do, but at two metres per module and eight modules to a strip it read as
 * noise rather than as occupancy — and "light the whole frame" is what makes a divided
 * window still look like one window after dark.
 */
export interface WindowFrame {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A window: a grid of `glass` panes, muntins between them, and a frame around the lot.
 *
 * **Panes, not a flat block, and that is the difference between a window and a hole
 * painted blue.** A single flat rectangle is what read as "random yellow dots
 * scattered everywhere" once it was lit — the whole pane was one thing, so lighting it
 * had to be either a solid block or a per-pixel dice roll, and the roll is what a real
 * pane of glass never looks like. Dividing the glass into panes first is what lets the
 * companion light *panes* (`forgeEmissiveFrom`'s `mode: 'panes'`) instead of pixels: a
 * building at night has some rooms lit and some dark, not a wall dithered at random.
 *
 * Every pane checkers between two steps of the `glass` ramp rather than one flat fill,
 * which is the daytime half of "reads as glass" — two adjacent panes of real glazing
 * are never quite the same tone. Still flat *within* a pane: the runtime lights a
 * window by remapping `glass` onto `glass_lit`, so a pane shaded with wall tones along
 * one edge would light everything except that edge, which reads as a hole.
 *
 * Pass `rng` so the grid, the joinery colour and what is behind the glass are all
 * *picked* rather than computed — see `defaultPaneGrid` and `PANE_DRESSINGS` — or pass
 * `panes` for a grid this particular window insists on regardless of size (a sash's
 * double-hung rail, say). Returns the window's own `WindowFrame` so the caller can
 * offer it to `forgeEmissiveFrom` as one whole light.
 */
export function window(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  frameRamp: string,
  panes?: WindowPaneGrid,
  rng?: Rng,
): WindowFrame {
  const stream = rng ?? FALLBACK_RNG;
  const grid = panes ?? defaultPaneGrid(width, height, stream);
  const frameTone = stream.pick(FRAME_TONES);
  const dressing = stream.pick(PANE_DRESSINGS);

  const bar = JOINERY_PX;
  canvas.fillRect(x - bar, y - bar, width + bar * 2, height + bar * 2, frameTone);

  const colBounds = paneBoundaries(width, grid.cols);
  const rowBounds = paneBoundaries(height, grid.rows);
  for (let row = 0; row < grid.rows; row++) {
    const paneY = y + (rowBounds[row] as number);
    const paneHeight = (rowBounds[row + 1] as number) - (rowBounds[row] as number);
    for (let col = 0; col < grid.cols; col++) {
      const paneX = x + (colBounds[col] as number);
      const paneWidth = (colBounds[col + 1] as number) - (colBounds[col] as number);
      /*
       * One dressing for the whole window — a room has one set of curtains, not one per
       * pane — but redrawn per pane, so the folds and the slat drop land differently in
       * each one. Identical panes side by side is the other way a generated facade
       * gives itself away.
       */
      drawPaneInterior(canvas, paneX, paneY, paneWidth, paneHeight, dressing, stream);
    }
  }

  // Muntins: the bars that make a grid of panes read as one window rather than several.
  for (let col = 1; col < grid.cols; col++) {
    canvas.fillRect(x + (colBounds[col] as number) - (bar >> 1), y, bar, height, frameTone);
  }
  for (let row = 1; row < grid.rows; row++) {
    canvas.fillRect(x, y + (rowBounds[row] as number) - (bar >> 1), width, bar, frameTone);
  }

  /*
   * The sill: the wall's brightest step along the top of it and its own shadow below, so
   * the window reads as set *into* the wall. One bright line on its own is a highlight
   * with nothing casting it, which at this size reads as a seam rather than as a ledge.
   */
  const sill = Math.max(1, Math.round(bar * 1.5));
  canvas.fillRect(x - bar * 2, y + height + bar, width + bar * 4, sill, rampToneId(frameRamp, 1));
  canvas.hLine(x - bar * 2, y + height + bar + sill, width + bar * 4, rampToneId(frameRamp, 0));

  // A reveal down each side and a lintel shadow above: the three edges that put a window
  // in a thick wall rather than on it.
  canvas.fillRect(x - bar * 2, y - bar * 2, width + bar * 4, bar, rampToneId(frameRamp, 0));
  canvas.fillRect(x - bar * 2, y - bar, bar, height + bar * 2, rampToneId(frameRamp, 0.25));
  canvas.fillRect(x + width + bar, y - bar, bar, height + bar * 2, rampToneId(frameRamp, 1));

  return { x: x - bar, y: y - bar, width: width + bar * 2, height: height + bar * 2 };
}

/**
 * A round window: the same graded glass a rectangular pane gets, in a circle.
 *
 * Exists so a porthole is not the one window in the kit still drawn as a flat disc of
 * a single tone. It has no muntins to divide and no frame rectangle to declare — the
 * companion finds it by flood fill like any other blob of glass — but it wants the
 * gradient for exactly the reason every other pane does: it is what the remap onto
 * `glass_lit` turns into the shape of the light (`GLASS_TO_LIT_STEP`), so a flat disc
 * lights as a flat disc.
 *
 * The fill matches `PixelCanvas.fillCircle`'s own rasterisation rather than deriving
 * its own, so the ring drawn around it afterwards still lands exactly on the edge.
 */
export function porthole(
  canvas: PixelCanvas,
  centreX: number,
  centreY: number,
  radius: number,
  ringTone: string,
): void {
  const limit = radius * radius + radius;
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      if (x * x + y * y > limit) continue;
      const through = (y + radius) / Math.max(1, radius * 2);
      canvas.plot(
        centreX + x,
        centreY + y,
        through < 0.3 ? 'glass_03' : through > 0.75 ? 'glass_01' : 'glass_02',
      );
    }
  }
  canvas.strokeCircle(centreX, centreY, radius, ringTone);
}

/**
 * A roof cap shaped like a stack of discs, narrowing as it rises, with a thin spike
 * antenna on top.
 *
 * Capitol Records' whole identity is being a stack of records with a needle through
 * it — nothing else in the kit needs this shape, which is why it lives here rather
 * than as a generic "roof profile" option nothing else would ever pick.
 */
export function drawDiscStackCap(canvas: PixelCanvas, width: number, ramp: string): void {
  const centre = Math.floor(width / 2);
  // Three discs, each a little narrower than the one below — the "stack" read. Sized in
  // metres off the bottom of the cap, so the silhouette survives the cap changing height.
  const bands: readonly { y: number; height: number; inset: number }[] = [
    { y: canvas.height - m(0.38), height: m(0.38), inset: 0 },
    { y: canvas.height - m(0.68), height: m(0.3), inset: m(0.12) },
    { y: canvas.height - m(0.92), height: m(0.24), inset: m(0.25) },
  ];
  for (const band of bands) {
    const bandWidth = width - band.inset * 2;
    canvas.fillRect(band.inset, band.y, bandWidth, band.height, rampToneId(ramp, 0.5));
    canvas.fillRect(band.inset, band.y, bandWidth, m(0.05), rampToneId(ramp, 0.85));
    canvas.fillRect(band.inset, band.y, m(0.05), band.height, rampToneId(ramp, 0.7));
    canvas.fillRect(band.inset + bandWidth - m(0.05), band.y, m(0.05), band.height, rampToneId(ramp, 0.3));
    // The shadow each disc throws on the one under it, which is what makes them stack.
    canvas.hLine(band.inset, band.y + band.height, bandWidth, rampToneId(ramp, 0.15));
  }
  // The needle spike, rising clear of the discs.
  canvas.fillRect(centre - m(0.03), canvas.height - m(1), m(0.06), m(0.34), 'metal_04');
  canvas.fillCircle(centre, canvas.height - m(1), m(0.05), 'light_amber_00');
}

/**
 * A pagoda roof cap: two tiers, each flaring wider at its own base than at its top,
 * the way an upturned eave does — the shape Chinese Theatre's forecourt is known by.
 */
export function drawPagodaCap(canvas: PixelCanvas, width: number): void {
  const tier = (topY: number, height: number, baseWidth: number): void => {
    const topWidth = Math.max(m(0.1), baseWidth - m(0.45));
    const baseInset = Math.floor((width - baseWidth) / 2);
    const topInset = Math.floor((width - topWidth) / 2);
    for (let row = 0; row < height; row++) {
      const through = row / Math.max(1, height - 1);
      /*
       * Eased rather than linear. An upturned eave is a *curve* — a straight taper is a
       * trapezium, which reads as a tent. At four pixels a tier the difference was
       * invisible; at twenty it is the whole silhouette.
       */
      const eased = Math.sin((through * Math.PI) / 2);
      const rowWidth = Math.round(baseWidth + (topWidth - baseWidth) * eased);
      const inset = Math.round(baseInset + (topInset - baseInset) * eased);
      canvas.hLine(inset, topY + row, rowWidth, through < 0.35 ? 'foliage_03' : 'foliage_02');
    }
    // The ridge under the tier, and the upturned eave tips flicked up at each end.
    canvas.fillRect(baseInset - m(0.06), topY + height - m(0.06), baseWidth + m(0.12), m(0.06), 'foliage_00');
    for (const x of [baseInset - m(0.06), baseInset + baseWidth]) {
      canvas.fillRect(x, topY + height - m(0.16), m(0.06), m(0.12), 'light_amber_02');
      canvas.plot(x, topY + height - m(0.2), 'light_amber_03');
    }
  };

  tier(canvas.height - m(0.42), m(0.42), width);
  tier(canvas.height - m(0.74), m(0.34), width - m(0.45));
  // A gold finial where the tiers meet the sky.
  canvas.fillRect(Math.floor(width / 2) - m(0.03), canvas.height - m(0.92), m(0.06), m(0.2), 'light_amber_03');
  canvas.fillCircle(Math.floor(width / 2), canvas.height - m(0.95), m(0.06), 'light_amber_03');
}

/**
 * A row of round columns along the base of a wall — a forecourt colonnade.
 *
 * Unlike a single unbroken landmark shape, a colonnade is architecturally *meant* to
 * repeat, which is exactly what a building wider than one module needs from a piece
 * that tiles.
 */
export function drawColonnade(canvas: PixelCanvas, width: number, baseY: number, height: number): void {
  // A real column: 35 cm through, on a 90 cm centre. At 4 px on a 10 px pitch it was a
  // picket fence rather than a colonnade.
  const columnWidth = m(0.35);
  const spacing = m(0.9);
  const capital = m(0.12);

  for (let x = m(0.12); x + columnWidth <= width; x += spacing) {
    // The shaft, shaded across its width so it reads as round rather than as a plank.
    for (let i = 0; i < columnWidth; i++) {
      const across = i / (columnWidth - 1);
      const shade = across < 0.25 ? 'brick_03' : across < 0.7 ? 'brick_02' : 'brick_00';
      canvas.vLine(x + i, baseY - height, height, shade);
    }
    // Fluting: three shadow lines down the lit face, which is what carries "column" at
    // this size more than the shading does.
    for (let i = 1; i < 4; i++) {
      canvas.vLine(x + Math.round((columnWidth * i) / 4), baseY - height + capital, height - capital * 2, 'brick_01');
    }
    // A gold capital and base ring, each oversailing the shaft as a real one does.
    for (const y of [baseY - height, baseY - capital]) {
      canvas.fillRect(x - m(0.05), y, columnWidth + m(0.1), capital, 'light_amber_02');
      canvas.hLine(x - m(0.05), y, columnWidth + m(0.1), 'light_amber_03');
    }
  }
}

/**
 * A marquee: a lamp-studded canopy strip with a vertical blade sign rising above it.
 *
 * No lettering — the shape reads as "cinema marquee" on its own, and baking text into
 * pixel art this small is illegible at best and a maintenance trap at worst (a new
 * feature would need a new file rather than new data). The bulbs are drawn in the
 * unlit step of `light_amber`, lit at runtime the same way a headlight is.
 */
export function drawMarqueeCanopy(canvas: PixelCanvas, width: number, canopyY: number): void {
  const fascia = m(0.45);
  canvas.fillRect(0, canopyY, width, fascia, 'ui_accent_00');
  canvas.hLine(0, canopyY, width, 'ui_accent_02');
  canvas.fillRect(0, canopyY + fascia - m(0.06), width, m(0.06), 'ui_00');

  // Bulbs along the canopy's leading edge: a real marquee's are a hand apart, and they
  // are what the whole thing is recognised by after dark.
  for (let x = m(0.1); x < width - m(0.05); x += m(0.22)) {
    canvas.fillCircle(x, canopyY + fascia + m(0.04), m(0.04), 'light_amber_00');
  }
  // A second row across the fascia itself, which is where the letters would sit.
  for (let x = m(0.16); x < width - m(0.1); x += m(0.3)) {
    canvas.fillRect(x, canopyY + m(0.14), m(0.06), m(0.16), 'light_amber_00');
  }

  /*
   * The blade sign: a narrow vertical panel centred on the module, rising above roof
   * height so it reads over the building next to it.
   */
  const bladeWidth = m(0.45);
  const bladeX = Math.floor((width - bladeWidth) / 2);
  canvas.fillRect(bladeX, 0, bladeWidth, canopyY, 'ui_accent_01');
  canvas.fillRect(bladeX, 0, m(0.06), canopyY, 'ui_accent_03');
  canvas.fillRect(bladeX + bladeWidth - m(0.06), 0, m(0.06), canopyY, 'ui_accent_00');
  for (let y = m(0.1); y < canopyY; y += m(0.22)) {
    canvas.fillCircle(bladeX - m(0.04), y, m(0.035), 'light_amber_00');
    canvas.fillCircle(bladeX + bladeWidth + m(0.04), y, m(0.035), 'light_amber_00');
  }
}

/**
 * A terrazzo star: the Hollywood Walk of Fame's sidewalk decal.
 *
 * Flat, small, and meant to be scattered by the generator along a pavement
 * (`packages/region-schema/src/generation.ts`) rather than placed by hand — one asset,
 * stamped many times, the same discipline as every other reusable prop.
 */
export function drawStarDecal(): PixelCanvas {
  // A Walk of Fame star is about 60 cm across. It used to be a 12 px square, which at
  // 64 px/m is a coin lying in the pavement.
  const size = m(0.62);
  const canvas = new PixelCanvas(size, size);
  const centre = (size - 1) / 2;
  const radius = size / 2 - 1;

  canvas.fillCircle(Math.round(centre), Math.round(centre), radius, 'ink_04');
  canvas.strokeCircle(Math.round(centre), Math.round(centre), radius, 'light_amber_02');
  canvas.strokeCircle(Math.round(centre), Math.round(centre), radius - 1, 'light_amber_01');

  /*
   * The star itself, filled rather than plotted point by point. Ten points around the
   * circle, each triangle from the centre to two neighbours — which is what makes it a
   * star at this size, where the five single pixels the original set would be lost.
   */
  const points = 5;
  const outer = radius - m(0.06);
  const inner = outer * 0.42;
  const vertex = (i: number): { x: number; y: number } => {
    const angle = (Math.PI / points) * i - Math.PI / 2;
    const r = i % 2 === 0 ? outer : inner;
    return { x: centre + Math.cos(angle) * r, y: centre + Math.sin(angle) * r };
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let inside = false;
      for (let i = 0; i < points * 2; i++) {
        const a = vertex(i);
        const b = vertex((i + 1) % (points * 2));
        // Point-in-triangle against (centre, a, b), which tiles the whole star.
        const d1 = (x - a.x) * (centre - a.y) - (centre - a.x) * (y - a.y);
        const d2 = (x - b.x) * (a.y - b.y) - (a.x - b.x) * (y - b.y);
        const d3 = (x - centre) * (b.y - centre) - (b.x - centre) * (y - centre);
        const negative = d1 < 0 || d2 < 0 || d3 < 0;
        const positive = d1 > 0 || d2 > 0 || d3 > 0;
        if (!(negative && positive)) {
          inside = true;
          break;
        }
      }
      if (!inside) continue;
      // Lit from the top-left like everything else, so it is a cast bronze star rather
      // than a flat sticker.
      canvas.plot(x, y, y - centre < (x - centre) * 0.4 ? 'chrome_03' : 'chrome_01');
    }
  }
  return canvas;
}

/**
 * The Hollywood Sign's letterforms, drawn as shapes rather than encoded as a bitmap.
 *
 * ## Why this is not a glyph table any more
 *
 * It was a 3 x 5 table, block-scaled by two. That was an honest answer at 32 px/m, where
 * a letter was six pixels wide and there was nothing in it to be faithful *to* — but a
 * block-scaled bitmap has no diagonals in it, so the `W` was a rectangle with a notch
 * and the `Y` was a `T` with a foot, and the `O`s were square. The real sign is nine
 * plain sans-serif capitals with genuinely round bowls and genuinely raked diagonals,
 * and at 64 px/m there are enough pixels for all three of those to read.
 *
 * So the letters are *constructed*: bars, raked strokes and elliptical rings, rasterised
 * at whatever size they are asked for. That also means they cannot go stale the way the
 * table did — it had to be re-encoded every time the world's scale changed, and the last
 * time it did not get re-encoded it was simply scaled, which is how the sign came to be
 * a row of blocks twice as coarse as everything around it.
 *
 * Only the letters landmark signage needs: HOLLYWOOD, and Venice's VENICE, MUSCLE BEACH
 * and HOSTEL. Landmark lettering is part of what the landmark *is*, so it is drawn; any
 * other legible text in this world is a runtime font (`ui/pixel-font.ts`), not baked
 * pixels.
 */
export interface SignLetterMetrics {
  /** Cell width. */
  readonly width: number;
  /** Cell height. */
  readonly height: number;
  /** Stroke thickness. A seventh of the height is about right for a sans capital. */
  readonly stroke: number;
  /** Space between two cells. */
  readonly gap: number;
}

/** A square brush, so a raked stroke has the same weight as an upright one. */
function stamp(canvas: PixelCanvas, x: number, y: number, size: number, colourId: string): void {
  const half = (size - 1) / 2;
  canvas.fillRect(Math.round(x - half), Math.round(y - half), size, size, colourId);
}

/**
 * A straight stroke of a given thickness between two points.
 *
 * Stepped along its own longer axis so the brush lands on every row or column it
 * crosses — a line drawn by stepping x on a near-vertical stroke leaves gaps, which on
 * a `W` shows up as a dotted diagonal.
 */
function rakedStroke(
  canvas: PixelCanvas,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  thickness: number,
  colourId: string,
): void {
  const steps = Math.max(1, Math.round(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0))));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    stamp(canvas, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, thickness, colourId);
  }
}

/**
 * An elliptical ring, optionally only one side of it.
 *
 * Tested per pixel against two normalised radii rather than traced as a curve, because a
 * traced ring of thickness `t` has to decide what "thickness" means on a curve and gets
 * it wrong at the ends of the major axis. Two ellipses and the region between them is
 * the shape a letter's bowl actually is.
 */
function ellipticalRing(
  canvas: PixelCanvas,
  centreX: number,
  centreY: number,
  radiusX: number,
  radiusY: number,
  thickness: number,
  colourId: string,
  side: 'both' | 'right' | 'lower' | 'open_right' | 'upper_s' | 'lower_s' = 'both',
): void {
  const innerX = Math.max(0.5, radiusX - thickness);
  const innerY = Math.max(0.5, radiusY - thickness);
  for (let y = Math.round(centreY - radiusY); y <= Math.round(centreY + radiusY); y++) {
    for (let x = Math.round(centreX - radiusX); x <= Math.round(centreX + radiusX); x++) {
      if (side === 'right' && x < centreX) continue;
      if (side === 'lower' && y < centreY) continue;
      // A `C`'s mouth: everything within about forty degrees of due right.
      if (side === 'open_right' && x > centreX && Math.abs(y - centreY) < (x - centreX) * (radiusY / radiusX) * 0.9) continue;
      // An `S`: the top bowl loses its lower right, the bottom bowl its upper left.
      if (side === 'upper_s' && x > centreX && y > centreY - radiusY * 0.2) continue;
      if (side === 'lower_s' && x < centreX && y < centreY + radiusY * 0.2) continue;
      const nx = (x - centreX) / radiusX;
      const ny = (y - centreY) / radiusY;
      if (nx * nx + ny * ny > 1) continue;
      const ix = (x - centreX) / innerX;
      const iy = (y - centreY) / innerY;
      if (ix * ix + iy * iy <= 1) continue;
      canvas.plot(x, y, colourId);
    }
  }
}

/**
 * Draw one letter of the sign with its top-left corner at `(x, y)`.
 *
 * Each is built the way a signwriter would set it out: uprights on the cell edges,
 * bowls on the cell's own ellipse, diagonals struck corner to corner. The proportions
 * are the real sign's — letters half again as tall as they are wide, with a stroke about
 * a seventh of the height.
 */
export function drawSignLetter(
  canvas: PixelCanvas,
  letter: string,
  x: number,
  y: number,
  metrics: SignLetterMetrics,
  colourId: string,
): void {
  const { width: w, height: h, stroke: t } = metrics;
  const right = x + w - t;
  const bottom = y + h - t;
  const centreX = x + (w - 1) / 2;
  const centreY = y + (h - 1) / 2;

  switch (letter) {
    case 'H':
      canvas.fillRect(x, y, t, h, colourId);
      canvas.fillRect(right, y, t, h, colourId);
      canvas.fillRect(x, Math.round(centreY - (t - 1) / 2), w, t, colourId);
      return;

    case 'O':
      ellipticalRing(canvas, centreX, centreY, w / 2, h / 2, t, colourId);
      return;

    case 'L':
      canvas.fillRect(x, y, t, h, colourId);
      canvas.fillRect(x, bottom, w, t, colourId);
      return;

    case 'Y': {
      /*
       * The arms meet a little above the middle and the stem falls from there. A `Y`
       * whose junction is at the midline reads as a `V` with a tail; the real sign's is
       * high, which is what makes the letter recognisable at a distance.
       */
      const junction = y + Math.round(h * 0.46);
      rakedStroke(canvas, x + (t - 1) / 2, y + (t - 1) / 2, centreX, junction, t, colourId);
      rakedStroke(canvas, x + w - 1 - (t - 1) / 2, y + (t - 1) / 2, centreX, junction, t, colourId);
      canvas.fillRect(Math.round(centreX - (t - 1) / 2), junction, t, y + h - junction, colourId);
      return;
    }

    case 'W': {
      /*
       * Four strokes, the inner apex stopping short of the cap line so the middle of the
       * letter does not close up into a solid triangle.
       *
       * This only works because the `W` is given a **wider cell** than the rest of the
       * word (see `signLetterWidth`). Four diagonals and three counters in the cell an
       * `O` uses for a single ring is not a spacing preference, it is arithmetic: a
       * diagonal whose run is shorter than its stroke is a vertical bar, so in a narrow
       * cell all three counters close and the letter becomes a white block with a nick
       * in the top of it. Widening the cell is also what the real sign does, and for the
       * same reason.
       */
      const apex = y + Math.round(h * 0.24);
      const footLeft = x + Math.round(w * 0.3);
      const footRight = x + Math.round(w * 0.7);
      const top = y + (t - 1) / 2;
      const foot = y + h - 1 - (t - 1) / 2;
      rakedStroke(canvas, x + (t - 1) / 2, top, footLeft, foot, t, colourId);
      rakedStroke(canvas, footLeft, foot, centreX, apex, t, colourId);
      rakedStroke(canvas, centreX, apex, footRight, foot, t, colourId);
      rakedStroke(canvas, footRight, foot, x + w - 1 - (t - 1) / 2, top, t, colourId);
      return;
    }

    case 'D': {
      canvas.fillRect(x, y, t, h, colourId);
      // The bowl, and the two bars that carry it back to the stem. Drawn on an ellipse
      // centred a little left of the cell so the curve leaves the stem square.
      const bowlCentreX = x + t - 1;
      ellipticalRing(canvas, bowlCentreX, centreY, w - t, h / 2, t, colourId, 'right');
      canvas.fillRect(x, y, Math.round(w * 0.45), t, colourId);
      canvas.fillRect(x, bottom, Math.round(w * 0.45), t, colourId);
      return;
    }

    case 'V': {
      const foot = y + h - 1 - (t - 1) / 2;
      rakedStroke(canvas, x + (t - 1) / 2, y + (t - 1) / 2, centreX, foot, t, colourId);
      rakedStroke(canvas, x + w - 1 - (t - 1) / 2, y + (t - 1) / 2, centreX, foot, t, colourId);
      return;
    }

    case 'A': {
      // The mirror of a `V`, with its bar a little below the middle.
      const apex = y + (t - 1) / 2;
      rakedStroke(canvas, x + (t - 1) / 2, y + h - 1 - (t - 1) / 2, centreX, apex, t, colourId);
      rakedStroke(canvas, x + w - 1 - (t - 1) / 2, y + h - 1 - (t - 1) / 2, centreX, apex, t, colourId);
      canvas.fillRect(x + Math.round(w * 0.22), y + Math.round(h * 0.6), Math.round(w * 0.56), t, colourId);
      return;
    }

    case 'E': {
      canvas.fillRect(x, y, t, h, colourId);
      canvas.fillRect(x, y, w, t, colourId);
      canvas.fillRect(x, Math.round(centreY - (t - 1) / 2), Math.round(w * 0.82), t, colourId);
      canvas.fillRect(x, bottom, w, t, colourId);
      return;
    }

    case 'T':
      canvas.fillRect(x, y, w, t, colourId);
      canvas.fillRect(Math.round(centreX - (t - 1) / 2), y, t, h, colourId);
      return;

    case 'I':
      // Its cell is only a stroke and a little wide (`signLetterWidth`).
      canvas.fillRect(Math.round(centreX - (t - 1) / 2), y, t, h, colourId);
      return;

    case 'N':
      canvas.fillRect(x, y, t, h, colourId);
      canvas.fillRect(right, y, t, h, colourId);
      rakedStroke(canvas, x + (t - 1) / 2, y + (t - 1) / 2, right + (t - 1) / 2, y + h - 1 - (t - 1) / 2, t, colourId);
      return;

    case 'M': {
      // Uprights, and a V between them whose point stops a little over half way down.
      const valley = y + Math.round(h * 0.62);
      canvas.fillRect(x, y, t, h, colourId);
      canvas.fillRect(right, y, t, h, colourId);
      rakedStroke(canvas, x + (t - 1) / 2, y + (t - 1) / 2, centreX, valley, t, colourId);
      rakedStroke(canvas, right + (t - 1) / 2, y + (t - 1) / 2, centreX, valley, t, colourId);
      return;
    }

    case 'U': {
      // Straight uprights down to where the bowl takes over, then half an ellipse.
      const turn = y + Math.round(h * 0.55);
      canvas.fillRect(x, y, t, turn - y, colourId);
      canvas.fillRect(right, y, t, turn - y, colourId);
      ellipticalRing(canvas, centreX, turn, w / 2, y + h - turn, t, colourId, 'lower');
      return;
    }

    case 'C':
      ellipticalRing(canvas, centreX, centreY, w / 2, h / 2, t, colourId, 'open_right');
      return;

    case 'S': {
      /*
       * Two stacked bowls, each cut open on the side the other one continues from. The
       * upper is a touch smaller than the lower, which is what every sans `S` does and
       * what stops it reading as a `5` or a `2` at a distance.
       */
      const split = y + Math.round(h * 0.47);
      const upperR = (split - y + t) / 2;
      const lowerR = (y + h - split + t / 2) / 2;
      ellipticalRing(canvas, centreX, y + upperR - 0.5, w / 2, upperR, t, colourId, 'upper_s');
      ellipticalRing(canvas, centreX, y + h - lowerR - 0.5, w / 2, lowerR, t, colourId, 'lower_s');
      return;
    }

    case 'B': {
      const split = y + Math.round(h * 0.47);
      canvas.fillRect(x, y, t, h, colourId);
      const upperR = (split - y + t) / 2;
      const lowerR = (y + h - split + t / 2) / 2;
      ellipticalRing(canvas, x + t - 1, y + upperR - 0.5, (w - t) * 0.92, upperR, t, colourId, 'right');
      ellipticalRing(canvas, x + t - 1, y + h - lowerR - 0.5, w - t, lowerR, t, colourId, 'right');
      return;
    }

    case ' ':
      return;

    default:
      throw new Error(`drawSignLetter: no letterform for "${letter}"`);
  }
}

/** Total width of a word set with `drawSignLetter`, including the gaps between letters. */
export function signWordWidth(word: string, metrics: SignLetterMetrics): number {
  const cells = [...word].reduce((sum, letter) => sum + signLetterWidth(letter, metrics), 0);
  return cells + (word.length - 1) * metrics.gap;
}

/**
 * How wide one letter's cell is. Every letter but `W` takes the word's nominal width.
 *
 * Not a typographic nicety — a `W` fits four diagonals and three counters where an `O`
 * fits one ring, so it is the first letter to run out of room as the stroke gets heavier,
 * and it runs out completely rather than gracefully: a diagonal whose horizontal run is
 * shorter than its own stroke is just a vertical bar, and three of those side by side are
 * a solid block. The real sign's `W` is visibly wider than its neighbours for exactly this
 * reason, so widening the cell is the faithful answer as well as the legible one.
 *
 * Half again, which is what it takes at a quarter-height stroke. Everything that lays the
 * word out goes through here, so the word's width, the letters' positions and both glow
 * passes all agree without any of them knowing why.
 */
export function signLetterWidth(letter: string, metrics: SignLetterMetrics): number {
  if (letter === 'W') return Math.round(metrics.width * 1.5);
  // An `M` has two diagonals and two uprights in it; an `I` has one upright.
  if (letter === 'M') return Math.round(metrics.width * 1.2);
  if (letter === 'I') return Math.max(metrics.stroke, Math.round(metrics.stroke * 1.6));
  // A space is a gap, not a letter: the width of a narrow cell.
  if (letter === ' ') return Math.round(metrics.width * 0.6);
  return metrics.width;
}

/** `metrics` as the given letter wants them — the same object unless the cell differs. */
export function signLetterMetrics(letter: string, metrics: SignLetterMetrics): SignLetterMetrics {
  const width = signLetterWidth(letter, metrics);
  return width === metrics.width ? metrics : Object.freeze({ ...metrics, width });
}

/**
 * A speckle pass so a flat fill does not read as plastic.
 *
 * Shared because both the building kit and the skyline generator want the same
 * "grain a wall" step and previously each had its own copy.
 */
export function grain(canvas: PixelCanvas, rng: Rng, ramp: string, density = 0.05): void {
  /*
   * Device space, so grain is grain at whatever scale the canvas rasterises at. Plotted
   * in drawing space it came out as 2x2 blocks on any canvas using the authored-scale
   * bridge — and a 2x2 block of an off-tone is not grain, it is a speck of damage. The
   * density is divided by the area of one drawing pixel so the *proportion* of the
   * surface that is grained stays what the caller asked for.
   */
  const k = canvas.scale;
  const perPixel = density / (k * k);
  for (let y = 0; y < canvas.pixelHeight; y++) {
    for (let x = 0; x < canvas.pixelWidth; x++) {
      if (!canvas.isOpaqueDevice(x, y)) continue;
      if (!rng.chance(perPixel)) continue;
      canvas.plotDevice(x, y, rng.chance(0.5) ? rampToneId(ramp, 0.25) : rampToneId(ramp, 0.75));
    }
  }
}

// ---------------------------------------------------------------------------
// Emissive companions
// ---------------------------------------------------------------------------

/**
 * Turn a finished panel into its emissive companion by lighting the pixels that are
 * *already* the lit-able parts of it.
 *
 * The obvious way to build a night panel is to run the generator again in a "glow mode"
 * that draws only the bright bits. That requires every random draw in the generator to
 * happen identically in both modes, so a lit window lands on a window rather than on a
 * wall — which couples the two passes through the RNG stream and breaks quietly the
 * next time anyone adds a `chance` call.
 *
 * This reads the base panel instead. A window is drawn in the `glass` ramp and a lamp in
 * the unlit end of `light_head`/`light_amber`, throughout the whole asset pipeline and
 * by convention rather than by accident (it is the same convention that lets the
 * building kit light a window by ramp remap). So the emissive panel is a *recolour of
 * those pixels*: perfectly registered by construction, with no shared stream at all.
 *
 * The result is drawn additively over the base at an alpha the region clock drives, so
 * there is still exactly one hillside asset and one city asset — no day/night pair of
 * either (invariant 7).
 */
/**
 * Tones a lit window is drawn in, picked uniformly.
 *
 * Repeats are the weighting: two thirds `glass_lit_01` to one third `glass_lit_02`
 * keeps a scatter of brighter panes among the rest without any of them being the same
 * flat colour.
 */
const DEFAULT_WINDOW_TONES: readonly string[] = Object.freeze([
  'glass_lit_01',
  'glass_lit_01',
  'glass_lit_02',
]);

/**
 * One connected blob of `glass`-ramp pixels in a base drawing, and everything
 * `forgeEmissiveFrom`'s `panes` mode needs to light it as a unit rather than a pixel.
 */
interface GlassComponent {
  pixels: readonly { x: number; y: number }[];
}

/**
 * Group a drawing's `glass` pixels into the panes a real window would actually have.
 *
 * A window drawn by `window()` is already a grid of panes with a muntin between every
 * two of them - a 1px bar in the wall's own ramp, never the glass ramp - so a
 * four-connected flood fill over glass pixels rediscovers exactly that grid without
 * being told it is there. It rediscovers a lattice's four separate frames, a curtain
 * wall's two mullioned halves and a porthole's single circle the same way, because all
 * three are already "a blob of glass pixels bounded by non-glass ones" and nothing here
 * needs to know which shape produced any of them.
 *
 * Run once per base drawing rather than once per module: every module in a companion's
 * strip is a byte-identical copy of the same base, so the component shapes are
 * identical too and only which ones roll lit needs to differ per copy.
 */
function glassComponents(
  base: PixelCanvas,
  glassHexes: ReadonlySet<string>,
  wholeFrames: readonly WindowFrame[] = [],
): readonly GlassComponent[] {
  const visited = new Uint8Array(base.width * base.height);
  const isGlass = (x: number, y: number): boolean => {
    const pixel = base.get(x, y);
    return pixel !== null && glassHexes.has(rgbToHex(pixel));
  };
  /*
   * A `+`-cross window's own frame ring and muntins sit inside its `WindowFrame`, and
   * they must not be picked up by an ordinary flood fill: they are not glass pixels, so
   * `isGlass` already excludes them, but a *neighbouring* pane just outside the frame
   * could otherwise walk straight past the fill's boundary and annex glass that belongs
   * to a different window entirely. In practice no two windows in the kit sit that
   * close together, but the check is one comparison and the alternative is a bug that
   * only shows up the day someone places two windows closer than that.
   */
  const inWholeFrame = (x: number, y: number): boolean =>
    wholeFrames.some(
      (frame) => x >= frame.x && x < frame.x + frame.width && y >= frame.y && y < frame.y + frame.height,
    );

  const components: GlassComponent[] = [];
  for (let y = 0; y < base.height; y++) {
    for (let x = 0; x < base.width; x++) {
      const index = y * base.width + x;
      if (visited[index] !== 0 || inWholeFrame(x, y) || !isGlass(x, y)) continue;

      const pixels: { x: number; y: number }[] = [];
      const stack: [number, number][] = [[x, y]];
      visited[index] = 1;
      while (stack.length > 0) {
        const [cx, cy] = stack.pop() as [number, number];
        pixels.push({ x: cx, y: cy });
        for (const [nx, ny] of [
          [cx - 1, cy],
          [cx + 1, cy],
          [cx, cy - 1],
          [cx, cy + 1],
        ] as const) {
          if (nx < 0 || ny < 0 || nx >= base.width || ny >= base.height) continue;
          const nIndex = ny * base.width + nx;
          if (visited[nIndex] !== 0 || inWholeFrame(nx, ny) || !isGlass(nx, ny)) continue;
          visited[nIndex] = 1;
          stack.push([nx, ny]);
        }
      }
      components.push({ pixels });
    }
  }

  /*
   * One component per whole-frame window, covering every pixel `window()` actually
   * painted there — frame ring, muntins and panes alike. This is the mechanism behind
   * "make all pixels of the frame have light": a `+`-cross window does not light pane
   * by pane, it lights as the single piece of glass it visually reads as.
   */
  for (const frame of wholeFrames) {
    const pixels: { x: number; y: number }[] = [];
    for (let y = frame.y; y < frame.y + frame.height; y++) {
      for (let x = frame.x; x < frame.x + frame.width; x++) {
        if (x < 0 || y < 0 || x >= base.width || y >= base.height || !base.isOpaque(x, y)) continue;
        pixels.push({ x, y });
      }
    }
    if (pixels.length > 0) components.push({ pixels });
  }

  return components;
}

/**
 * Which step of `glass_lit` each step of `glass` lights up as, darkest first. `null`
 * means no light gets through at all.
 *
 * **This is the whole "windows are drawn in `glass` and lit by a remap onto
 * `glass_lit`" mechanism, finally doing the thing it was named after.** Whatever is
 * drawn into a pane in glass tones becomes the shape of that pane's light: a curtain's
 * folds, a blind's slats, the gradient down the glass, a reflection across it. Nothing
 * is drawn twice and the two states cannot drift apart, because there is only one
 * drawing.
 *
 * `glass_00` mapping to nothing is what makes the darkest step the most useful of the
 * five: it is the tone for anything a room's light does not get through. A slat drawn
 * in it is a dark bar across a glowing window rather than a slightly dimmer one, which
 * is what a real venetian blind looks like from the street.
 *
 * The bright end is deliberately narrow. `glass_lit_01` and `_02` are close enough to
 * white (`#f0dc9c`, `#fff4c4`) that a whole pane of either clips both channels of the
 * additive composite — the "windows turn white" failure — so only the top two glass
 * steps reach them, and those steps are used for highlights and reflections rather than
 * for filling anything.
 */
const GLASS_TO_LIT_STEP: readonly (number | null)[] = Object.freeze([null, 0, 0, 1, 2]);

/**
 * How much brighter or dimmer than its neighbours one lit room is.
 *
 * Rolled per region per module, so the same window in the eighth bay of a frontage is
 * not the same brightness as in the first. Weighted toward "normal", with dim commoner
 * than bright: a street at night has plenty of half-lit rooms and few blazing ones.
 */
const ROOM_BRIGHTNESS: readonly number[] = Object.freeze([-1, -1, -1, 0, 0, 0, 0, 0, 0, 1]);

/**
 * What a lit window's frame does, as opposed to its glass.
 *
 * Not nothing, and not what the glass does either. A frame is solid — no light comes
 * *through* a mullion — but the face of one directly beside a lit pane catches enough
 * to sit a shade above the dark wall around it. `light_amber_00` is the dimmest warm
 * tone on the palette and lands almost exactly there: every pixel of the frame carries
 * light, and the frame still reads as the dark bars holding the glass rather than
 * dissolving into it.
 */
const FRAME_GLOW_TONE = 'light_amber_00';

/**
 * Which copies of a module in a strip have this particular window lit.
 *
 * Independent coin flips, except that a strip which came out all-lit or all-dark is
 * re-rolled into neither. That is not cosmetic tidying: the strip exists *only* to stop
 * a frontage repeating every two metres, and eight identical bays is precisely the
 * outcome it is there to prevent — paid for in eight times the texture. At two in three
 * lit it happens about once in every thirty-five single-window pieces on its own, which
 * over a kit this size is not rare at all.
 *
 * Flipping one entry rather than re-rolling the lot keeps the distribution honest: the
 * strip still averages the chance it was asked for, give or take one bay.
 */
function stratifiedLit(rng: Rng, count: number, chance: number): readonly boolean[] {
  const lit = Array.from({ length: count }, () => rng.chance(chance));
  if (count > 1 && lit.every((on) => on === lit[0])) lit[rng.int(0, count - 1)] = !lit[0];
  return lit;
}

/**
 * Fill one lit region — a whole window, frame included, or a lone blob of glass.
 *
 * The region's own drawing decides its shape (`GLASS_TO_LIT_STEP`); this decides only
 * how bright the room behind it is and where its lamp stands. The lamp is the one thing
 * that cannot come from the base drawing: it has to differ between the eight copies of
 * a module in a strip, or every bay of a frontage lights identically.
 */
function paintLitRegion(
  canvas: PixelCanvas,
  base: PixelCanvas,
  offsetX: number,
  pixels: readonly { x: number; y: number }[],
  rng: Rng,
  glassStepByHex: ReadonlyMap<string, number>,
): void {
  if (pixels.length === 0) return;
  const brightness = rng.pick(ROOM_BRIGHTNESS);

  const glowing: { x: number; y: number }[] = [];
  for (const { x, y } of pixels) {
    const pixel = base.get(x, y);
    if (pixel === null) continue;
    const glassStep = glassStepByHex.get(rgbToHex(pixel));
    if (glassStep === undefined) {
      // Not glass: the frame ring, a muntin, the sill.
      canvas.plot(offsetX + x, y, FRAME_GLOW_TONE);
      continue;
    }
    const litStep = GLASS_TO_LIT_STEP[glassStep];
    // A fold, a slat, something opaque. No light gets through it.
    if (litStep === undefined || litStep === null) continue;
    const shifted = Math.max(0, Math.min(2, litStep + brightness));
    canvas.plot(offsetX + x, y, `glass_lit_0${shifted}`);
    glowing.push({ x, y });
  }

  // A lamp somewhere in the room, close enough to the glass to burn through it.
  if (glowing.length === 0) return;
  const lamp = glowing[rng.int(0, glowing.length - 1)] as { x: number; y: number };
  canvas.plot(offsetX + lamp.x, lamp.y, 'glass_lit_02');
  for (const [dx, dy] of [[1, 0], [0, 1]] as const) {
    const near = glowing.find((pixel) => pixel.x === lamp.x + dx && pixel.y === lamp.y + dy);
    if (near !== undefined) canvas.plot(offsetX + near.x, near.y, 'glass_lit_01');
  }
}

export function forgeEmissiveFrom(
  base: PixelCanvas,
  rng: Rng,
  options: {
    litWindowChance: number;
    /**
     * Tones a *dithered* lit pixel is drawn in. Meaningless under `mode: 'panes'`,
     * which takes its tones from the base drawing's own glass steps
     * (`GLASS_TO_LIT_STEP`) rather than from a flat colour.
     */
    windowTones?: readonly string[];
    modules?: number;
    /**
     * `'dither'` (the default) lights individual glass pixels independently - right for
     * a skyline panel, where one window *is* one pixel and a scatter of them across a
     * whole tower is the only thing "some offices still have their lights on" can look
     * like at that scale.
     *
     * `'panes'` lights whole panes instead, each pane a connected blob of glass pixels
     * (`glassComponents`) rolled and coloured as a unit. For anything drawn close
     * enough to see the window's own structure - every building-kit piece - that
     * structure is the light: a pane is either on or it is not, the way a room is.
     */
    mode?: 'dither' | 'panes';
    /**
     * Windows (`window()`'s own return value) that light as one whole — every pane and
     * the frame around them together — rather than pane by pane. Ignored outside
     * `mode: 'panes'`.
     */
    wholeFrames?: readonly WindowFrame[];
  },
): PixelCanvas {
  /*
   * How many copies of the base the companion covers, side by side.
   *
   * One, for a panel drawn once. More for a piece that is *tiled* — a building storey
   * repeats one 32 px module across a whole frontage, and a one-module companion lights
   * the identical windows in every one of those repeats, which is a row of the same
   * three glowing panes every two metres for the length of the block. Lighting a strip
   * of copies instead, each rolled separately, makes the repeat period the strip rather
   * than the module, and the windows down a terrace stop rhyming.
   *
   * Registration survives it because the renderer world-aligns a tile sprite's texture
   * (`tilePositionX` tracks its x), so texture column `n` always lands on world column
   * `n mod width` whatever the strip's width — and every copy in the strip has the base's
   * windows in the base's places.
   */
  const modules = Math.max(1, Math.round(options.modules ?? 1));
  const canvas = new PixelCanvas(base.width * modules, base.height);

  const GLASS = new Set(getRamp('glass').colours.map((colour) => colour.hex));
  const LAMPS = new Set([
    rampColour('light_head', 0).hex,
    rampColour('light_amber', 0).hex,
  ]);
  const components =
    options.mode === 'panes' ? glassComponents(base, GLASS, options.wholeFrames) : null;
  // Which step of the `glass` ramp a pixel was drawn in, which is what decides how
  // brightly it lights (`GLASS_TO_LIT_STEP`).
  const glassStepByHex = new Map(
    getRamp('glass').colours.map((colour, step) => [colour.hex, step] as const),
  );

  /*
   * Rolled once per region rather than once per pixel: this *is* the fix. A window gets
   * one coin flip and, if it lands lit, one room's worth of light across the whole of
   * itself, never a second roll partway across its own glass — which is what a dice
   * roll per pixel amounted to.
   *
   * Regions own their whole strip here, rather than being visited module by module, so
   * a window's eight bays can be decided together (`stratifiedLit`).
   */
  if (components !== null) {
    // Lamps first. A fitting is on whenever the lights are — the dither path below
    // handles them inline, and skipping them was what left the marquee's canopy bulbs
    // dark once the kit moved to panes.
    for (let module = 0; module < modules; module++) {
      const moduleOriginX = module * base.width;
      for (let y = 0; y < base.height; y++) {
        for (let x = 0; x < base.width; x++) {
          const pixel = base.get(x, y);
          if (pixel === null || !LAMPS.has(rgbToHex(pixel))) continue;
          canvas.plot(moduleOriginX + x, y, 'light_amber_03');
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            if (canvas.isOpaque(moduleOriginX + x + dx, y + dy)) continue;
            canvas.plot(moduleOriginX + x + dx, y + dy, 'light_amber_01');
          }
        }
      }
    }

    for (const component of components) {
      const lit = stratifiedLit(rng, modules, options.litWindowChance);
      for (let module = 0; module < modules; module++) {
        if (lit[module] !== true) continue;
        paintLitRegion(canvas, base, module * base.width, component.pixels, rng, glassStepByHex);
      }
    }
    return canvas;
  }

  for (let module = 0; module < modules; module++) {
    // Outermost, so a single-module call draws in exactly the order it always did and
    // the skyline panels that use one are byte-identical to before the strip existed.
    const moduleOriginX = module * base.width;

    for (let y = 0; y < base.height; y++) {
      for (let x = 0; x < base.width; x++) {
        const pixel = base.get(x, y);
        if (pixel === null) continue;
        const hex = rgbToHex(pixel);

        if (LAMPS.has(hex)) {
          // A lamp is on whenever the lights are on; no coin flip.
          canvas.plot(moduleOriginX + x, y, 'light_amber_03');
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            if (canvas.isOpaque(moduleOriginX + x + dx, y + dy)) continue;
            canvas.plot(moduleOriginX + x + dx, y + dy, 'light_amber_01');
          }
          continue;
        }

        if (!GLASS.has(hex)) continue;
        /*
         * Windows light sparsely. A building at nine in the evening is mostly dark, and
         * a fully lit grid reads as graph paper — the same reason the base panel
         * scatters its windows rather than drawing every one.
         *
         * Sparseness is also most of the control there is over *brightness*. The overlay
         * is composited additively, so a lit pixel pushes toward white whatever tone it
         * is drawn in; what decides how bright a window reads is how much of it is lit.
         * A pane dithered at 40% reads as a lit window with structure in it, and the
         * same pane at 72% reads as a solid rectangle — which is what a street frontage
         * looked like on the first pass, because its shopfront panes are twenty-four
         * pixels across where a distance panel's window is one.
         */
        if (!rng.chance(options.litWindowChance)) continue;
        canvas.plot(moduleOriginX + x, y, rng.pick(options.windowTones ?? DEFAULT_WINDOW_TONES));
      }
    }
  }

  return canvas;
}
