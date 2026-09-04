/**
 * The modular building kit (P2-T10, extended for Hollywood — see
 * `docs/regions/losangeles.md` §3.2 and the user's own "non-generic buildings" ask).
 *
 * A building is *composed*, not drawn: a roof cap, some number of upper floors, and a
 * ground floor that is either a shopfront or an entrance — each 2 m wide, repeated as
 * far along the street as the region says the building runs. Adding a style is a new
 * set of five pieces, not a new set of buildings.
 *
 * That is the whole reason for the kit. A region with sixty buildings in it must not be
 * sixty drawings, or every new street costs an artist a week and no building can ever
 * be resized. Here a building's size is data — `widthM` and `heightM` on the region's
 * `Building` — and the art follows it.
 *
 * **Windows are drawn in the `glass` ramp and lit by a runtime remap onto `glass_lit`.**
 * No lit copies, no emissive mask files: the same mechanism that repaints a car in any
 * colour lights a window at dusk (CLAUDE.md invariant 7 and 10, SRS §20.1, §43.1). It
 * is worth being explicit that this is *why* every window in the kit is a flat block of
 * one ramp — a window shaded with concrete tones on its sill would light its sill too.
 *
 * **Landmark styles are authored-anchor-only.** `capitol_records`, `chinese_theatre`
 * and `marquee` exist so a hand-placed building can look like the specific place it is
 * (CLAUDE.md invariant 15 by construction, not by a runtime check): they must never
 * appear in a `GenerationProfile.building.styleWeights` — the generator can pick among
 * the four *generic* styles (`stucco`/`brick`/`office`/`moderne`) and nothing else. See
 * `packages/game-data/src/generation-profiles.ts`.
 *
 * Every piece stays exactly `MODULE_PX` wide and `FLOOR_PX`/`ROOF_PX` tall regardless of
 * style (asserted in `test/building-kit.test.ts`), because a wider building tiles the
 * same piece across its modules — a landmark's shape has to read within that one
 * repeating slice, which is why `capitol_records` and `chinese_theatre` are authored at
 * a handful of modules wide in `tools/region-builder/src/regions/losangeles/areas/
 * hollywood.ts` rather than a whole block: a cylinder or a pagoda tiled twenty times
 * across a wide frontage would stop reading as either.
 */

import { BUILDING_GLOW_ROLLS, PIXELS_PER_METER, buildingGlowAssetId, rampToneId } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import {
  drawColonnade,
  drawDiscStackCap,
  drawMarqueeCanopy,
  drawPagodaCap,
  forgeEmissiveFrom,
  grain,
  window,
} from '../shapes.js';

/** Module width in metres, matching the road tile so a facade lines up with a kerb. */
export const MODULE_M = 2;
/** Module width in native pixels: 32. */
export const MODULE_PX = MODULE_M * PIXELS_PER_METER;
/** Storey height in metres. */
export const FLOOR_M = 3;
/** Storey height in native pixels: 48. */
export const FLOOR_PX = FLOOR_M * PIXELS_PER_METER;
/** Height of a roof cap, native pixels. */
export const ROOF_PX = 16;

const BUILDING_SEED = 'carstasy.buildings.v1';

function streamFor(label: string): Rng {
  return createRng(BUILDING_SEED).fork(label);
}

/**
 * The kit's styles. The first four are generic — any area's generation profile may
 * weight among them. The last three are landmarks and must never appear in a profile
 * (see the file doc comment).
 */
export type BuildingStyle =
  | 'stucco'
  | 'brick'
  | 'office'
  | 'moderne'
  | 'capitol_records'
  | 'chinese_theatre'
  | 'marquee';

/** The four styles generation is allowed to pick among. */
export const GENERIC_STYLES: readonly BuildingStyle[] = ['stucco', 'brick', 'office', 'moderne'];
/** The three landmark styles — authored anchors only, never generated. */
export const LANDMARK_STYLES: readonly BuildingStyle[] = ['capitol_records', 'chinese_theatre', 'marquee'];

/** Wall ramp for a style. */
const WALL_RAMP: Readonly<Record<BuildingStyle, string>> = {
  stucco: 'stucco',
  brick: 'brick',
  office: 'concrete',
  moderne: 'sand',
  capitol_records: 'concrete',
  chinese_theatre: 'brick',
  marquee: 'stucco',
};

/**
 * A named tone, as a fraction along whatever ramp the style uses.
 *
 * The kit draws the same shapes in stucco, brick and concrete, and those ramps have
 * five, five and six steps. Asking for "the light one" by fraction rather than by
 * index is what lets one drawing routine serve all three — a hardcoded step five is a
 * crash on the two ramps that do not have one.
 */
const TONES = Object.freeze({
  darkest: 0,
  shadow: 0.25,
  base: 0.5,
  light: 0.75,
  highlight: 1,
});

const tone = (ramp: string, level: keyof typeof TONES): string => rampToneId(ramp, TONES[level]);

/**
 * Fill a module with its wall material.
 *
 * Brick gets coursing on an 8 by 4 grid — a period that divides the 32 px module, so a
 * run of them keeps its bond across every seam. A course width that did not divide the
 * module is the usual reason a brick wall develops a vertical scar every few metres.
 * Moderne gets fluted piers instead of coursing; the two landmark styles that reuse
 * brick/concrete (`chinese_theatre`, `capitol_records`) get their own treatment further
 * down rather than inheriting brick's coursing or office's pilasters, which would read
 * as "brick building" and "office building" rather than as themselves.
 */
function wall(canvas: PixelCanvas, style: BuildingStyle, rng: Rng): void {
  const ramp = WALL_RAMP[style];
  canvas.fillRect(0, 0, canvas.width, canvas.height, tone(ramp, 'base'));

  if (style === 'brick') {
    for (let y = 0; y < canvas.height; y += 4) {
      canvas.hLine(0, y, canvas.width, tone(ramp, 'darkest'));
      const offset = (y / 4) % 2 === 0 ? 0 : 4;
      for (let x = offset; x < canvas.width; x += 8) canvas.vLine(x, y, 4, tone(ramp, 'darkest'));
    }
  } else if (style === 'office') {
    // A concrete frame: pilasters on the module edges and a band at each floor line.
    canvas.vLine(0, 0, canvas.height, tone(ramp, 'light'));
    canvas.vLine(canvas.width - 1, 0, canvas.height, tone(ramp, 'shadow'));
  } else if (style === 'moderne') {
    // Fluted piers: thin alternating light/shadow pinstripes, the Streamline Moderne
    // signature — a wall of them reads as fluted stone even at this size.
    for (let x = 0; x < canvas.width; x += 4) {
      canvas.vLine(x, 0, canvas.height, tone(ramp, 'shadow'));
      canvas.vLine(x + 1, 0, canvas.height, tone(ramp, 'light'));
    }
  } else if (style === 'capitol_records') {
    // Cylinder shading: light down the centre, dark at both edges, so a flat rectangle
    // reads as something round.
    for (let x = 0; x < canvas.width; x++) {
      const distanceFromCentre = Math.abs(x - canvas.width / 2) / (canvas.width / 2);
      const t = 0.85 - distanceFromCentre * 0.6;
      canvas.vLine(x, 0, canvas.height, rampToneId(ramp, Math.max(0.1, t)));
    }
  }

  grain(canvas, rng, ramp, style === 'office' || style === 'capitol_records' ? 0.03 : 0.06);
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/** An upper storey. */
function forgeFloor(style: BuildingStyle, variant: number): PixelCanvas {
  const canvas = new PixelCanvas(MODULE_PX, FLOOR_PX);
  const rng = streamFor(`${style}_floor_${variant}`);
  wall(canvas, style, rng);
  const ramp = WALL_RAMP[style];

  if (style === 'office') {
    // A curtain wall: one big pane with a mullion down it.
    window(canvas, 3, 6, MODULE_PX - 6, FLOOR_PX - 14, ramp);
    canvas.vLine(Math.floor(MODULE_PX / 2), 6, FLOOR_PX - 14, tone(ramp, 'light'));
  } else if (style === 'moderne') {
    // Tall narrow ribbon windows either side of the centre flute, a chrome mullion
    // between them.
    window(canvas, 6, 6, 8, FLOOR_PX - 16, ramp);
    window(canvas, MODULE_PX - 14, 6, 8, FLOOR_PX - 16, ramp);
    canvas.vLine(Math.floor(MODULE_PX / 2), 6, FLOOR_PX - 16, 'chrome_01');
  } else if (style === 'capitol_records') {
    // Round portholes — the building's real windows are circular.
    canvas.fillCircle(10, 16, 4, 'glass_01');
    canvas.strokeCircle(10, 16, 4, tone(ramp, 'highlight'));
    canvas.fillCircle(22, 16, 4, 'glass_01');
    canvas.strokeCircle(22, 16, 4, tone(ramp, 'highlight'));
  } else if (style === 'chinese_theatre') {
    // A lattice window: a 2x2 grid of small panes behind a gold grid.
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        window(canvas, 6 + col * 12, 8 + row * 16, 8, 12, ramp);
      }
    }
    canvas.vLine(MODULE_PX / 2, 6, FLOOR_PX - 12, 'light_amber_02');
    canvas.hLine(4, FLOOR_PX / 2, MODULE_PX - 8, 'light_amber_02');
  } else if (style === 'marquee') {
    // A plain upper storey — the marquee's whole identity is at street level.
    window(canvas, 6, 10, MODULE_PX - 12, 16, ramp);
  } else if (variant === 1) {
    // Two square sash windows, the ordinary case.
    window(canvas, 5, 10, 8, 14, ramp);
    window(canvas, 19, 10, 8, 14, ramp);
  } else {
    // A wider opening with a balcony rail under it.
    window(canvas, 6, 8, MODULE_PX - 12, 16, ramp);
    canvas.hLine(4, 26, MODULE_PX - 8, 'metal_03');
    for (let x = 5; x < MODULE_PX - 4; x += 4) canvas.vLine(x, 26, 5, 'metal_02');
    canvas.hLine(4, 30, MODULE_PX - 8, 'metal_01');
  }

  return canvas;
}

/** A ground floor shopfront. */
function forgeGround(style: BuildingStyle): PixelCanvas {
  const canvas = new PixelCanvas(MODULE_PX, FLOOR_PX);
  const rng = streamFor(`${style}_ground`);
  wall(canvas, style, rng);
  const ramp = WALL_RAMP[style];

  // A plinth, because a facade that runs straight into the pavement looks unfinished.
  canvas.fillRect(0, FLOOR_PX - 5, MODULE_PX, 5, tone(ramp, 'shadow'));
  canvas.hLine(0, FLOOR_PX - 5, MODULE_PX, tone(ramp, 'light'));

  if (style === 'capitol_records') {
    canvas.fillCircle(10, 16, 4, 'glass_01');
    canvas.strokeCircle(10, 16, 4, tone(ramp, 'highlight'));
    canvas.fillCircle(22, 16, 4, 'glass_01');
    canvas.strokeCircle(22, 16, 4, tone(ramp, 'highlight'));
    return canvas;
  }

  if (style === 'chinese_theatre') {
    window(canvas, 12, 12, 8, 12, ramp);
    drawColonnade(canvas, MODULE_PX, FLOOR_PX - 5, 18);
    // A hanging lantern either side of the window.
    canvas.fillCircle(5, 10, 2, 'light_amber_01');
    canvas.fillCircle(27, 10, 2, 'light_amber_01');
    return canvas;
  }

  if (style === 'marquee') {
    window(canvas, 5, 20, MODULE_PX - 10, FLOOR_PX - 30, ramp);
    drawMarqueeCanopy(canvas, MODULE_PX, 12);
    return canvas;
  }

  window(canvas, 4, 14, MODULE_PX - 8, FLOOR_PX - 24, ramp);

  if (style === 'moderne') {
    // Streamline speed-lines across the base, the other Moderne signature.
    canvas.hLine(2, FLOOR_PX - 8, MODULE_PX - 4, 'chrome_00');
    canvas.hLine(2, FLOOR_PX - 10, MODULE_PX - 4, 'chrome_01');
    canvas.hLine(2, FLOOR_PX - 12, MODULE_PX - 4, 'chrome_02');
  } else if (style !== 'office') {
    /*
     * A fabric awning. It is the single strongest cue that a ground floor is a shop
     * rather than a wall with a big window, and at this size it costs four rows.
     */
    for (let row = 0; row < 4; row++) {
      const inset = row;
      canvas.hLine(1 + inset, 9 + row, MODULE_PX - 2 - inset * 2, row < 2 ? 'ui_accent_01' : 'ui_accent_00');
    }
  } else {
    canvas.fillRect(0, 8, MODULE_PX, 3, tone(ramp, 'light'));
  }

  return canvas;
}

/** A ground floor with the way in. */
function forgeDoor(style: BuildingStyle): PixelCanvas {
  const canvas = new PixelCanvas(MODULE_PX, FLOOR_PX);
  const rng = streamFor(`${style}_door`);
  wall(canvas, style, rng);
  const ramp = WALL_RAMP[style];

  canvas.fillRect(0, FLOOR_PX - 5, MODULE_PX, 5, tone(ramp, 'shadow'));
  canvas.hLine(0, FLOOR_PX - 5, MODULE_PX, tone(ramp, 'light'));

  if (style === 'chinese_theatre') {
    // A round moon-gate opening rather than a rectangular door, with a small lattice
    // transom above it so this piece still has a window to light at dusk like every
    // other one in the kit.
    const centreX = Math.floor(MODULE_PX / 2);
    const centreY = FLOOR_PX - 12;
    window(canvas, centreX - 5, 2, 10, 8, ramp);
    canvas.vLine(centreX, 2, 8, 'light_amber_02');
    canvas.fillCircle(centreX, centreY, 11, tone(ramp, 'darkest'));
    canvas.fillCircle(centreX, centreY, 9, 'wood_02');
    canvas.strokeCircle(centreX, centreY, 11, 'light_amber_02');
    canvas.fillRect(centreX - 3, FLOOR_PX - 3, 6, 3, tone(ramp, 'light'));
    return canvas;
  }

  const doorWidth = 12;
  const doorX = Math.floor((MODULE_PX - doorWidth) / 2);
  const doorTop = 18;

  // A recess, so the door reads as set into the wall rather than painted on it.
  canvas.fillRect(doorX - 2, doorTop - 2, doorWidth + 4, FLOOR_PX - doorTop, tone(ramp, 'darkest'));
  canvas.fillRect(doorX, doorTop, doorWidth, FLOOR_PX - doorTop - 3, 'wood_02');
  canvas.vLine(doorX, doorTop, FLOOR_PX - doorTop - 3, 'wood_03');
  canvas.vLine(doorX + doorWidth - 1, doorTop, FLOOR_PX - doorTop - 3, 'wood_01');

  // A fanlight over the door, in the glass ramp so it lights with everything else.
  canvas.fillRect(doorX + 1, doorTop + 2, doorWidth - 2, 5, 'glass_01');
  canvas.hLine(doorX + 1, doorTop + 2, doorWidth - 2, 'glass_03');

  // The handle, and a step up off the pavement. Moderne and the marquee get a chrome
  // surround instead of a plain one, matching their glossier street level.
  if (style === 'moderne' || style === 'marquee') {
    canvas.hLine(doorX - 2, doorTop - 2, doorWidth + 4, 'chrome_02');
    canvas.vLine(doorX - 2, doorTop - 2, FLOOR_PX - doorTop, 'chrome_01');
    canvas.vLine(doorX + doorWidth + 1, doorTop - 2, FLOOR_PX - doorTop, 'chrome_01');
  }
  canvas.fillRect(doorX + doorWidth - 4, doorTop + 14, 2, 2, 'chrome_02');
  canvas.fillRect(doorX - 3, FLOOR_PX - 3, doorWidth + 6, 3, tone(ramp, 'light'));

  return canvas;
}

/** The cap: parapet, coping and whatever sits on the roof. */
function forgeRoof(style: BuildingStyle): PixelCanvas {
  const canvas = new PixelCanvas(MODULE_PX, ROOF_PX);
  const rng = streamFor(`${style}_roof`);
  const ramp = WALL_RAMP[style];

  if (style === 'capitol_records') {
    drawDiscStackCap(canvas, MODULE_PX, ramp);
    return canvas;
  }
  if (style === 'chinese_theatre') {
    drawPagodaCap(canvas, MODULE_PX);
    return canvas;
  }

  if (style === 'brick') {
    // A stepped cornice. Older commercial frontages are read by their cornice line.
    canvas.fillRect(0, 6, MODULE_PX, ROOF_PX - 6, tone(ramp, 'base'));
    canvas.fillRect(0, 4, MODULE_PX, 2, tone(ramp, 'light'));
    canvas.fillRect(1, 2, MODULE_PX - 2, 2, tone(ramp, 'light'));
    canvas.hLine(0, 6, MODULE_PX, tone(ramp, 'darkest'));
  } else if (style === 'moderne') {
    // A three-step ziggurat crown, the Art Deco skyscraper silhouette in miniature.
    canvas.fillRect(0, 10, MODULE_PX, 6, tone(ramp, 'base'));
    canvas.fillRect(3, 6, MODULE_PX - 6, 4, tone(ramp, 'light'));
    canvas.fillRect(7, 2, MODULE_PX - 14, 4, tone(ramp, 'highlight'));
    canvas.hLine(7, 2, MODULE_PX - 14, 'chrome_02');
  } else {
    // A flat parapet with a lighter coping along the top.
    canvas.fillRect(0, 4, MODULE_PX, ROOF_PX - 4, tone(ramp, 'base'));
    canvas.hLine(0, 4, MODULE_PX, tone(ramp, 'highlight'));
    canvas.hLine(0, 5, MODULE_PX, tone(ramp, 'light'));
  }

  grain(canvas, rng, ramp, 0.05);

  if (style === 'office') {
    // A rooftop plant box, offset from the module edges so a run of them is not a wall.
    canvas.fillRect(10, 0, 12, 5, 'metal_02');
    canvas.hLine(10, 0, 12, 'metal_04');
    canvas.outline('ink');
  }

  return canvas;
}

// ---------------------------------------------------------------------------

const STYLES: readonly BuildingStyle[] = [...GENERIC_STYLES, ...LANDMARK_STYLES];

/**
 * How much of a lit storey's glazing is actually on.
 *
 * Low, and lower than it first looks like it should be. These panes are big — a
 * shopfront window is twenty-four pixels across, where a window on a distance panel is
 * one or two — and the overlay is composited additively, so every lit pixel saturates
 * toward white regardless of the tone it is drawn in. Coverage is therefore the only
 * control over how bright a lit building reads, and at 0.72 the frontages came out as
 * solid yellow rectangles that swamped everything else in the frame. At 0.4 a pane
 * dithers into something that reads as a lit window with structure behind the glass.
 */
const LIT_WINDOW_CHANCE = 0.4;

/**
 * Everything this generator produces, keyed by path under `assets/buildings/`.
 *
 * Each piece with windows in it also gets an emissive companion, derived from the piece
 * itself by lighting the pixels that are already in the `glass` ramp
 * (`forgeEmissiveFrom`). Deriving rather than redrawing is what guarantees a lit window
 * lands on a window: the two are the same drawing, one of them recoloured.
 *
 * The roof cap has no companion — a parapet has nothing to light — which is also why
 * this is a list of the pieces that get one rather than a blanket pass over all five.
 */
export function forgeBuildingKit(): Map<string, PixelCanvas> {
  const pieces = new Map<string, PixelCanvas>();
  for (const style of STYLES) {
    const ground = forgeGround(style);
    const door = forgeDoor(style);
    const floor1 = forgeFloor(style, 1);
    const floor2 = forgeFloor(style, 2);

    pieces.set(`${style}/ground_01.png`, ground);
    pieces.set(`${style}/door_01.png`, door);
    pieces.set(`${style}/floor_01.png`, floor1);
    pieces.set(`${style}/floor_02.png`, floor2);
    pieces.set(`${style}/roof_01.png`, forgeRoof(style));

    /*
     * Three lit rolls of each piece, not one. A storey is drawn as a tile sprite
     * repeating one module across a whole frontage, so a single companion lights the
     * identical windows in every module of every building on the street. Three rolls,
     * chosen per building and per span of a storey, is what breaks that grid up — and
     * because each is an independent roll over the same piece, the *number* of lit
     * windows varies too, not just which ones.
     */
    const bases: readonly [string, PixelCanvas][] = [
      ['ground_01', ground],
      ['door_01', door],
      ['floor_01', floor1],
      ['floor_02', floor2],
    ];
    for (const [piece, base] of bases) {
      for (let roll = 1; roll <= BUILDING_GLOW_ROLLS; roll++) {
        pieces.set(
          `${style}/${buildingGlowAssetId(piece, roll)}.png`,
          forgeEmissiveFrom(base, streamFor(`${style}_${piece}_lit_${roll}`), {
            litWindowChance: LIT_WINDOW_CHANCE,
            /*
             * Dimmer than the distance panels' mix, weighted to the *bottom* of the
             * `glass_lit` ramp. Same reasoning as the coverage above: a street frontage
             * fills far more of the screen than a skyline does, so it has to contribute
             * less light per pixel to end up looking equally lit.
             */
            windowTones: ['glass_lit_00', 'glass_lit_00', 'glass_lit_01'],
          }),
        );
      }
    }
  }
  return pieces;
}

/** Geometry the kit is built on, exported so tests and the renderer agree. */
export const BUILDING_KIT = Object.freeze({
  modulePx: MODULE_PX,
  floorPx: FLOOR_PX,
  roofPx: ROOF_PX,
  styles: STYLES,
  /** Brick coursing period; must divide the module width. */
  brickCoursePx: 8,
});

/**
 * How many modules and storeys a building of a given size needs.
 *
 * The bridge between the region's metres and the kit's pieces. Rounding up on both
 * axes rather than down: a building a metre wider than its modules should overhang its
 * neighbour by a metre, not leave a metre of gap in the terrace.
 */
export function moduleLayout(widthM: number, heightM: number): { columns: number; storeys: number } {
  const columns = Math.max(1, Math.ceil(widthM / MODULE_M));
  // One storey is always the ground floor; the roof cap sits above the rest.
  const storeys = Math.max(1, Math.ceil((heightM - ROOF_PX / PIXELS_PER_METER) / FLOOR_M));
  return { columns, storeys };
}
