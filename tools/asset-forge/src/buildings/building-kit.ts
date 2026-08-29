/**
 * The modular building kit (P2-T10).
 *
 * A building is *composed*, not drawn: a roof cap, some number of upper floors, and a
 * ground floor that is either a shopfront or an entrance — each 2 m wide, repeated as
 * far along the street as the region says the building runs. Three styles cover Los
 * Angeles between them, and adding a fourth is a new set of five pieces rather than a
 * new set of buildings.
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
 */

import { PIXELS_PER_METER, rampToneId } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';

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

/** The three styles the LA kit ships with. */
export type BuildingStyle = 'stucco' | 'brick' | 'office';

/** Wall ramp for a style. */
const WALL_RAMP: Readonly<Record<BuildingStyle, string>> = {
  stucco: 'stucco',
  brick: 'brick',
  office: 'concrete',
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

/** Speckle a wall so a flat fill does not read as plastic. */
function grain(canvas: PixelCanvas, rng: Rng, ramp: string, density = 0.05): void {
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (!rng.chance(density)) continue;
      canvas.plot(x, y, rng.chance(0.5) ? tone(ramp, 'shadow') : tone(ramp, 'light'));
    }
  }
}

/**
 * Fill a module with its wall material.
 *
 * Brick gets coursing on an 8 by 4 grid — a period that divides the 32 px module, so a
 * run of them keeps its bond across every seam. A course width that did not divide the
 * module is the usual reason a brick wall develops a vertical scar every few metres.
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
  }

  grain(canvas, rng, ramp, style === 'office' ? 0.03 : 0.06);
}

/**
 * A window: a flat block of the `glass` ramp with a frame around it.
 *
 * Flat on purpose. The runtime lights a window by remapping `glass` onto `glass_lit`,
 * so any pixel drawn in another ramp stays dark — and a window shaded with wall tones
 * along its sill would light everything except its sill, which reads as a hole.
 */
function window(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  height: number,
  frameRamp: string,
): void {
  canvas.fillRect(x - 1, y - 1, width + 2, height + 2, tone(frameRamp, 'light'));
  canvas.fillRect(x, y, width, height, 'glass_01');
  // A single lighter row across the top of the pane reads as sky reflected in it.
  canvas.hLine(x, y, width, 'glass_03');
  // The sill catches the light.
  canvas.hLine(x - 1, y + height, width + 2, tone(frameRamp, 'highlight'));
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

  window(canvas, 4, 14, MODULE_PX - 8, FLOOR_PX - 24, ramp);

  if (style !== 'office') {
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

  // The handle, and a step up off the pavement.
  canvas.fillRect(doorX + doorWidth - 4, doorTop + 14, 2, 2, 'chrome_02');
  canvas.fillRect(doorX - 3, FLOOR_PX - 3, doorWidth + 6, 3, tone(ramp, 'light'));

  return canvas;
}

/** The cap: parapet, coping and whatever sits on the roof. */
function forgeRoof(style: BuildingStyle): PixelCanvas {
  const canvas = new PixelCanvas(MODULE_PX, ROOF_PX);
  const rng = streamFor(`${style}_roof`);
  const ramp = WALL_RAMP[style];

  if (style === 'brick') {
    // A stepped cornice. Older commercial frontages are read by their cornice line.
    canvas.fillRect(0, 6, MODULE_PX, ROOF_PX - 6, tone(ramp, 'base'));
    canvas.fillRect(0, 4, MODULE_PX, 2, tone(ramp, 'light'));
    canvas.fillRect(1, 2, MODULE_PX - 2, 2, tone(ramp, 'light'));
    canvas.hLine(0, 6, MODULE_PX, tone(ramp, 'darkest'));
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

const STYLES: readonly BuildingStyle[] = ['stucco', 'brick', 'office'];

/** Everything this generator produces, keyed by path under `assets/buildings/`. */
export function forgeBuildingKit(): Map<string, PixelCanvas> {
  const pieces = new Map<string, PixelCanvas>();
  for (const style of STYLES) {
    pieces.set(`${style}/ground_01.png`, forgeGround(style));
    pieces.set(`${style}/door_01.png`, forgeDoor(style));
    pieces.set(`${style}/floor_01.png`, forgeFloor(style, 1));
    pieces.set(`${style}/floor_02.png`, forgeFloor(style, 2));
    pieces.set(`${style}/roof_01.png`, forgeRoof(style));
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
