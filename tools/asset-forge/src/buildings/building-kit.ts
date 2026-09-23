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

import {
  BUILDING_FLOOR_M,
  BUILDING_FLOOR_PX,
  BUILDING_GLOW_MODULES,
  BUILDING_GLOW_ROLLS,
  BUILDING_MODULE_M,
  BUILDING_MODULE_PX,
  BUILDING_ROOF_PX,
  PIXELS_PER_METER,
  buildingGlowAssetId,
  rampToneId,
} from '@carstasy/game-data';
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
  porthole,
  window,
} from '../shapes.js';
import type { WindowFrame, WindowPaneGrid } from '../shapes.js';

/**
 * The kit's geometry, re-exported from `@carstasy/game-data`.
 *
 * It used to be declared here, and the client and the forge's preview frame each had a
 * copy of the same three numbers typed in as 32, 48 and 16 — the pixel sizes of a
 * 32 px/m world. Only this file's were derived from `PIXELS_PER_METER`, so when the
 * scale doubled only this file's moved, and every frontage in the game became the top
 * quarter of a storey repeated up the wall. See `BUILDING_MODULE_M` there.
 */
export const MODULE_M = BUILDING_MODULE_M;
/** Module width in native pixels: 128. */
export const MODULE_PX = BUILDING_MODULE_PX;
/** Storey height in metres. */
export const FLOOR_M = BUILDING_FLOOR_M;
/** Storey height in native pixels: 192. */
export const FLOOR_PX = BUILDING_FLOOR_PX;
/** Height of a roof cap, native pixels: 64. */
export const ROOF_PX = BUILDING_ROOF_PX;

/**
 * Metres to whole native pixels.
 *
 * Every coordinate below goes through this, for the reason the road set's does: the kit
 * was written with its pixel offsets typed in against a 32 px module and a 48 px storey,
 * and when those became 128 and 192 the drawings stayed where they were. A sash window
 * was 8 px wide, which in a two-metre module is twelve centimetres of glass — so the
 * frontages came out as blank walls with slivers in them.
 */
const m = (metres: number): number => Math.round(metres * PIXELS_PER_METER);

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
    /*
     * A stretcher bond at something like real brick: a 25 cm course including its bed
     * joint, laid in 9.4 cm lifts, alternate courses offset by half a brick. Both periods
     * divide their module (128 by 16, 192 by 6), which is what keeps the bond running
     * unbroken across every seam — a course width that did not divide the module is the
     * usual reason a brick wall develops a vertical scar every few metres.
     *
     * Three tones rather than one, and that is the whole difference between brickwork and
     * a dotted grid: the bed joint is the darkest line, the brick above it catches light
     * along its top arris, and the brick itself varies course by course. At 32 px/m this
     * was a 4 px course drawn in a single dark tone, which at 64 is a stipple.
     */
    const course = m(0.094);
    const brick = m(0.25);
    for (let y = 0; y < canvas.height; y += course) {
      canvas.hLine(0, y, canvas.width, tone(ramp, 'darkest'));
      canvas.hLine(0, y + 1, canvas.width, tone(ramp, 'light'));
      const offset = (y / course) % 2 === 0 ? 0 : brick / 2;
      for (let x = offset; x < canvas.width; x += brick) {
        canvas.vLine(x, y, course, tone(ramp, 'darkest'));
        canvas.vLine(x + 1, y + 2, course - 2, tone(ramp, 'shadow'));
      }
      // One brick in six a shade off, so the wall is masonry rather than a pattern.
      for (let x = offset; x < canvas.width; x += brick) {
        if (!rng.chance(0.16)) continue;
        canvas.fillRect(x + 2, y + 2, brick - 3, course - 2, tone(ramp, rng.chance(0.5) ? 'shadow' : 'light'));
      }
    }
  } else if (style === 'office') {
    // A concrete frame: pilasters on the module edges, lit on one side and shadowed on
    // the other so a run of modules reads as a structural bay rather than a flat slab.
    const pier = m(0.1);
    canvas.fillRect(0, 0, pier, canvas.height, tone(ramp, 'light'));
    canvas.fillRect(canvas.width - pier, 0, pier, canvas.height, tone(ramp, 'shadow'));
    canvas.vLine(0, 0, canvas.height, tone(ramp, 'highlight'));
    canvas.vLine(canvas.width - 1, 0, canvas.height, tone(ramp, 'darkest'));
    // The spandrel band at the floor line, which is what an office frame actually shows.
    canvas.fillRect(0, canvas.height - m(0.35), canvas.width, m(0.35), tone(ramp, 'shadow'));
    canvas.hLine(0, canvas.height - m(0.35), canvas.width, tone(ramp, 'light'));
  } else if (style === 'moderne') {
    // Fluted piers: alternating light and shadow pinstripes at 12 cm, the Streamline
    // Moderne signature. A wall of them reads as fluted stone.
    const flute = m(0.12);
    for (let x = 0; x < canvas.width; x += flute) {
      canvas.fillRect(x, 0, Math.max(1, flute >> 1), canvas.height, tone(ramp, 'shadow'));
      canvas.vLine(x + (flute >> 1), 0, canvas.height, tone(ramp, 'highlight'));
      canvas.vLine(x, 0, canvas.height, tone(ramp, 'darkest'));
    }
  } else if (style === 'capitol_records') {
    // Cylinder shading: light down the centre, dark at both edges, so a flat rectangle
    // reads as something round.
    for (let x = 0; x < canvas.width; x++) {
      const distanceFromCentre = Math.abs(x - canvas.width / 2) / (canvas.width / 2);
      const t = 0.85 - distanceFromCentre * 0.6;
      canvas.vLine(x, 0, canvas.height, rampToneId(ramp, Math.max(0.1, t)));
    }
  } else {
    /*
     * Stucco. Not left as the flat base fill it used to be: at four times the area, an
     * unbroken rectangle of one tone is the single most artificial surface in the kit.
     * Render is a *trowelled* finish, so it gets broad soft patches rather than grain —
     * the mottle a wall picks up from the hand that floated it.
     */
    for (let i = 0; i < 14; i++) {
      const cx = rng.int(0, canvas.width - 1);
      const cy = rng.int(0, canvas.height - 1);
      const radius = rng.int(m(0.12), m(0.4));
      const patch = rng.chance(0.5) ? 'light' : 'shadow';
      for (let y = cy - radius; y <= cy + radius; y++) {
        for (let x = cx - radius; x <= cx + radius; x++) {
          const dx = x - cx;
          const dy = y - cy;
          if (dx * dx + dy * dy > radius * radius) continue;
          if (!rng.chance(0.3)) continue;
          // Wrapped in x, so a patch on the seam continues into the next module.
          canvas.plot(((x % canvas.width) + canvas.width) % canvas.width, y, tone(ramp, patch));
        }
      }
    }
  }

  grain(canvas, rng, ramp, style === 'office' || style === 'capitol_records' ? 0.03 : 0.05);
}

// ---------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------

/**
 * A drawn piece, plus every window in it — `window()`'s own returned bounds, collected
 * so the emissive pass below can light each one as a single whole: all of its panes and
 * its frame together, rather than each pane rolling its own coin.
 *
 * Every window, not only the cross-mullioned ones. A two-column window with one half
 * lit and one half dark is a thing real buildings do and it did not survive the move to
 * two-metre modules — at eight bays to a strip it read as noise rather than as
 * occupancy. A window lights as a window.
 */
interface DrawnPiece {
  canvas: PixelCanvas;
  windows: readonly WindowFrame[];
}

/**
 * Where a storey's glazing sits, in metres above the floor below it.
 *
 * Named rather than repeated, because "the windows line up between storeys" is the thing
 * a facade most obviously fails at when each piece picks its own numbers — and the kit
 * draws four generic styles that all have to stack on each other.
 */
const SILL_M = 0.95;
const HEAD_M = 2.55;

/** An upper storey. */
function forgeFloor(style: BuildingStyle, variant: number): DrawnPiece {
  const canvas = new PixelCanvas(MODULE_PX, FLOOR_PX);
  const rng = streamFor(`${style}_floor_${variant}`);
  wall(canvas, style, rng);
  const ramp = WALL_RAMP[style];
  const windows: WindowFrame[] = [];

  const sillY = FLOOR_PX - m(SILL_M);
  const headY = FLOOR_PX - m(HEAD_M);
  const openingH = sillY - headY;

  if (style === 'office') {
    // A curtain wall: glass from pier to pier, which is the whole point of a frame
    // building. 1.7 m of it, floor to spandrel.
    windows.push(window(canvas, m(0.15), m(0.2), MODULE_PX - m(0.3), FLOOR_PX - m(0.75), ramp, undefined, rng));
  } else if (style === 'moderne') {
    // Tall narrow ribbon windows either side of the centre flute, a chrome mullion
    // between them. Narrow enough that they never divide on the column axis, so they
    // never come back as a cross — only ever plain or split into horizontal lights.
    const ribbon = m(0.42);
    windows.push(window(canvas, m(0.3), headY, ribbon, openingH, ramp, undefined, rng));
    windows.push(window(canvas, MODULE_PX - m(0.3) - ribbon, headY, ribbon, openingH, ramp, undefined, rng));
    canvas.fillRect(Math.floor(MODULE_PX / 2) - m(0.03), headY, m(0.06), openingH, 'chrome_01');
  } else if (style === 'capitol_records') {
    // Round portholes — the building's real windows are circular. Half a metre across.
    porthole(canvas, m(0.55), m(1.5), m(0.26), tone(ramp, 'highlight'));
    porthole(canvas, m(1.45), m(1.5), m(0.26), tone(ramp, 'highlight'));
  } else if (style === 'chinese_theatre') {
    // A lattice window: a 2x2 grid of small panes behind a gold grid.
    const cell = m(0.42);
    for (let row = 0; row < 2; row++) {
      for (let col = 0; col < 2; col++) {
        windows.push(
          window(canvas, m(0.42) + col * m(0.66), headY + row * m(0.7), cell, m(0.55), ramp, undefined, rng),
        );
      }
    }
    canvas.fillRect(MODULE_PX / 2 - m(0.03), headY, m(0.06), m(1.4), 'light_amber_02');
    canvas.fillRect(m(0.35), headY + m(0.66), MODULE_PX - m(0.7), m(0.06), 'light_amber_02');
  } else if (style === 'marquee') {
    // A plain-ish upper storey — the marquee's whole identity is at street level.
    windows.push(window(canvas, m(0.35), headY, MODULE_PX - m(0.7), openingH, ramp, undefined, rng));
  } else if (variant === 1) {
    /*
     * Two double-hung sash windows, the ordinary case: 75 cm of glass apiece with a
     * centre rail, between a 95 cm sill and a 2.55 m head. They were 8 px wide here,
     * which in a two-metre module is twelve centimetres — a letterbox, not a window.
     */
    const sash: WindowPaneGrid = { cols: 1, rows: 2 };
    const wide = m(0.75);
    windows.push(window(canvas, m(0.22), headY, wide, openingH, ramp, sash, rng));
    windows.push(window(canvas, MODULE_PX - m(0.22) - wide, headY, wide, openingH, ramp, sash, rng));
  } else {
    // A wider opening — French doors — with a balcony rail across it.
    windows.push(window(canvas, m(0.3), headY, MODULE_PX - m(0.6), openingH + m(0.5), ramp, undefined, rng));

    const railY = FLOOR_PX - m(0.6);
    const railH = m(0.55);
    canvas.fillRect(m(0.16), railY, MODULE_PX - m(0.32), m(0.05), 'metal_03');
    canvas.hLine(m(0.16), railY, MODULE_PX - m(0.32), 'metal_05');
    for (let x = m(0.22); x < MODULE_PX - m(0.2); x += m(0.13)) {
      canvas.fillRect(x, railY, m(0.03), railH, 'metal_02');
    }
    canvas.fillRect(m(0.16), railY + railH, MODULE_PX - m(0.32), m(0.05), 'metal_01');
  }

  return { canvas, windows };
}

/** A ground floor shopfront. */
function forgeGround(style: BuildingStyle): DrawnPiece {
  const canvas = new PixelCanvas(MODULE_PX, FLOOR_PX);
  const rng = streamFor(`${style}_ground`);
  wall(canvas, style, rng);
  const ramp = WALL_RAMP[style];

  // A plinth, because a facade that runs straight into the pavement looks unfinished.
  const plinth = m(0.3);
  canvas.fillRect(0, FLOOR_PX - plinth, MODULE_PX, plinth, tone(ramp, 'shadow'));
  canvas.hLine(0, FLOOR_PX - plinth, MODULE_PX, tone(ramp, 'light'));
  canvas.hLine(0, FLOOR_PX - 1, MODULE_PX, tone(ramp, 'darkest'));

  if (style === 'capitol_records') {
    porthole(canvas, m(0.55), m(1.5), m(0.26), tone(ramp, 'highlight'));
    porthole(canvas, m(1.45), m(1.5), m(0.26), tone(ramp, 'highlight'));
    // Portholes are drawn as circles rather than through `window()`, so they have no
    // frame to declare — the emissive pass finds them by flood fill instead.
    return { canvas, windows: [] };
  }

  if (style === 'chinese_theatre') {
    const lattice = window(canvas, m(0.7), m(0.7), m(0.6), m(0.8), ramp, undefined, rng);
    drawColonnade(canvas, MODULE_PX, FLOOR_PX - plinth, m(1.7));
    // A hanging lantern either side of the window.
    canvas.fillCircle(m(0.28), m(0.55), m(0.13), 'light_amber_01');
    canvas.fillCircle(MODULE_PX - m(0.28), m(0.55), m(0.13), 'light_amber_01');
    return { canvas, windows: [lattice] };
  }

  if (style === 'marquee') {
    const frame = window(canvas, m(0.3), m(1.3), MODULE_PX - m(0.6), FLOOR_PX - m(1.6), ramp, undefined, rng);
    drawMarqueeCanopy(canvas, MODULE_PX, m(0.85));
    return { canvas, windows: [frame] };
  }

  /*
   * A shopfront: the kit's biggest single pane and the one a player sees closest and most
   * often. A real one is glass from a 40 cm stallriser up to a fascia at about 2.6 m, so
   * that is what it is — it used to be 24 px of glass in a 48 px storey, which came out a
   * third of the height it should have been once the world doubled.
   */
  const stall = m(0.4);
  const glassTop = m(0.85);
  const frame = window(
    canvas,
    m(0.18),
    glassTop,
    MODULE_PX - m(0.36),
    FLOOR_PX - plinth - stall - glassTop,
    ramp,
    undefined,
    rng,
  );

  if (style === 'moderne') {
    // Streamline speed-lines across the fascia, the other Moderne signature.
    for (let i = 0; i < 3; i++) {
      canvas.fillRect(m(0.1), m(0.2) + i * m(0.14), MODULE_PX - m(0.2), m(0.05), `chrome_0${2 - i}`);
    }
  } else if (style !== 'office') {
    /*
     * A fabric awning: the single strongest cue that a ground floor is a shop rather than
     * a wall with a big window. At 64 px/m it can be a *shape* — a valance that projects,
     * scalloped along its leading edge and striped across it — rather than the four flat
     * rows of one colour it used to be.
     */
    const awningY = m(0.5);
    const drop = m(0.34);
    for (let row = 0; row < drop; row++) {
      const t = row / (drop - 1);
      const inset = Math.round((1 - t) * m(0.1));
      canvas.hLine(inset, awningY + row, MODULE_PX - inset * 2, t < 0.45 ? 'ui_accent_01' : 'ui_accent_00');
    }
    const scallop = m(0.33);
    for (let x = 0; x < MODULE_PX; x += scallop) {
      for (let i = 0; i < scallop; i++) {
        const t = i / (scallop - 1);
        const dip = Math.round(Math.sin(t * Math.PI) * m(0.07));
        canvas.fillRect(x + i, awningY + drop, 1, dip, 'ui_accent_00');
        canvas.plot(x + i, awningY + drop + dip, 'ui_accent_02');
      }
    }
    for (let x = m(0.08); x < MODULE_PX; x += m(0.22)) {
      canvas.fillRect(x, awningY + m(0.06), m(0.08), drop, 'ui_accent_02');
    }
  } else {
    canvas.fillRect(0, m(0.4), MODULE_PX, m(0.12), tone(ramp, 'light'));
  }

  return { canvas, windows: [frame] };
}

/** A ground floor with the way in. */
function forgeDoor(style: BuildingStyle): DrawnPiece {
  const canvas = new PixelCanvas(MODULE_PX, FLOOR_PX);
  const rng = streamFor(`${style}_door`);
  wall(canvas, style, rng);
  const ramp = WALL_RAMP[style];

  const plinth = m(0.3);
  canvas.fillRect(0, FLOOR_PX - plinth, MODULE_PX, plinth, tone(ramp, 'shadow'));
  canvas.hLine(0, FLOOR_PX - plinth, MODULE_PX, tone(ramp, 'light'));

  if (style === 'chinese_theatre') {
    // A round moon-gate opening rather than a rectangular door, with a small lattice
    // transom above it so this piece still has a window to light at dusk.
    const centreX = Math.floor(MODULE_PX / 2);
    const centreY = FLOOR_PX - m(0.85);
    const transom = window(canvas, centreX - m(0.32), m(0.2), m(0.64), m(0.45), ramp, undefined, rng);
    canvas.fillRect(centreX - m(0.03), m(0.2), m(0.06), m(0.45), 'light_amber_02');
    canvas.fillCircle(centreX, centreY, m(0.72), tone(ramp, 'darkest'));
    canvas.fillCircle(centreX, centreY, m(0.6), 'wood_02');
    canvas.strokeCircle(centreX, centreY, m(0.72), 'light_amber_02');
    canvas.fillRect(centreX - m(0.2), FLOOR_PX - m(0.12), m(0.4), m(0.12), tone(ramp, 'light'));
    return { canvas, windows: [transom] };
  }

  // A real doorway: 90 cm wide, 2.1 m to the head, set into a reveal.
  const doorWidth = m(0.9);
  const doorX = Math.floor((MODULE_PX - doorWidth) / 2);
  const doorTop = FLOOR_PX - plinth - m(2.1);
  const reveal = m(0.08);

  canvas.fillRect(doorX - reveal, doorTop - reveal, doorWidth + reveal * 2, FLOOR_PX - doorTop, tone(ramp, 'darkest'));
  canvas.fillRect(doorX, doorTop, doorWidth, FLOOR_PX - doorTop - plinth / 2, 'wood_02');
  canvas.fillRect(doorX, doorTop, m(0.04), FLOOR_PX - doorTop - plinth / 2, 'wood_03');
  canvas.fillRect(doorX + doorWidth - m(0.04), doorTop, m(0.04), FLOOR_PX - doorTop - plinth / 2, 'wood_01');

  /*
   * Two raised panels in the leaf. A flat slab of `wood_02` a metre wide is a plank; the
   * panels are what make it a door, and they cost two rectangles each.
   */
  for (const [top, height] of [
    [doorTop + m(0.22), m(0.62)],
    [doorTop + m(1.0), m(0.85)],
  ] as const) {
    canvas.fillRect(doorX + m(0.14), top, doorWidth - m(0.28), height, 'wood_01');
    canvas.fillRect(doorX + m(0.18), top + m(0.04), doorWidth - m(0.36), height - m(0.08), 'wood_02');
    canvas.hLine(doorX + m(0.14), top, doorWidth - m(0.28), 'wood_00');
    canvas.hLine(doorX + m(0.14), top + height, doorWidth - m(0.28), 'wood_03');
  }

  // A fanlight over the door, in the glass ramp so it lights with everything else.
  canvas.fillRect(doorX, doorTop - m(0.42), doorWidth, m(0.34), 'glass_01');
  canvas.hLine(doorX, doorTop - m(0.42), doorWidth, 'glass_03');
  canvas.fillRect(doorX + doorWidth / 2 - m(0.02), doorTop - m(0.42), m(0.04), m(0.34), 'wood_00');

  // Moderne and the marquee get a chrome surround instead of a plain one.
  if (style === 'moderne' || style === 'marquee') {
    canvas.fillRect(doorX - reveal, doorTop - m(0.5), doorWidth + reveal * 2, m(0.06), 'chrome_02');
    canvas.fillRect(doorX - reveal, doorTop - m(0.5), m(0.05), FLOOR_PX - doorTop + m(0.5), 'chrome_01');
    canvas.fillRect(doorX + doorWidth + reveal - m(0.05), doorTop - m(0.5), m(0.05), FLOOR_PX - doorTop + m(0.5), 'chrome_01');
  }

  // The handle, and a step up off the pavement.
  canvas.fillRect(doorX + doorWidth - m(0.18), doorTop + m(1.1), m(0.08), m(0.12), 'chrome_02');
  canvas.fillRect(doorX - m(0.16), FLOOR_PX - m(0.12), doorWidth + m(0.32), m(0.12), tone(ramp, 'light'));
  canvas.hLine(doorX - m(0.16), FLOOR_PX - m(0.12), doorWidth + m(0.32), tone(ramp, 'highlight'));

  // The fanlight is a bare rectangle of glass rather than a framed `window()`, so like
  // the portholes it declares nothing and is found by flood fill.
  return { canvas, windows: [] };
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
    /*
     * A bracketed cornice. Older commercial frontages are read by their cornice line, and
     * at a full metre of cap there is finally room for the thing that actually says
     * "cornice": modillion brackets under a projecting bed mould.
     */
    canvas.fillRect(0, m(0.45), MODULE_PX, ROOF_PX - m(0.45), tone(ramp, 'base'));
    for (let x = m(0.08); x < MODULE_PX; x += m(0.26)) {
      canvas.fillRect(x, m(0.5), m(0.12), m(0.35), tone(ramp, 'shadow'));
      canvas.vLine(x, m(0.5), m(0.35), tone(ramp, 'light'));
    }
    canvas.fillRect(0, m(0.3), MODULE_PX, m(0.2), tone(ramp, 'light'));
    canvas.hLine(0, m(0.3), MODULE_PX, tone(ramp, 'highlight'));
    canvas.fillRect(m(0.05), m(0.12), MODULE_PX - m(0.1), m(0.18), tone(ramp, 'base'));
    canvas.hLine(m(0.05), m(0.12), MODULE_PX - m(0.1), tone(ramp, 'highlight'));
    canvas.hLine(0, m(0.45), MODULE_PX, tone(ramp, 'darkest'));
  } else if (style === 'moderne') {
    // A three-step ziggurat crown, the Art Deco skyscraper silhouette in miniature.
    canvas.fillRect(0, m(0.6), MODULE_PX, ROOF_PX - m(0.6), tone(ramp, 'base'));
    canvas.fillRect(m(0.14), m(0.34), MODULE_PX - m(0.28), m(0.26), tone(ramp, 'light'));
    canvas.fillRect(m(0.34), m(0.1), MODULE_PX - m(0.68), m(0.24), tone(ramp, 'highlight'));
    canvas.fillRect(m(0.34), m(0.1), MODULE_PX - m(0.68), m(0.05), 'chrome_02');
    // A chrome fin at the centre, which is what a Moderne parapet does.
    canvas.fillRect(MODULE_PX / 2 - m(0.04), 0, m(0.08), m(0.34), 'chrome_01');
    canvas.vLine(MODULE_PX / 2 - m(0.04), 0, m(0.34), 'chrome_03');
  } else {
    /*
     * A flat parapet with a projecting coping. The coping is the part that matters: a
     * parapet is a low wall standing above the roof, and what reads as its thickness is
     * the stone cap oversailing it with a shadow underneath.
     */
    canvas.fillRect(0, m(0.28), MODULE_PX, ROOF_PX - m(0.28), tone(ramp, 'base'));
    canvas.fillRect(0, m(0.28), MODULE_PX, m(0.06), tone(ramp, 'darkest'));
    canvas.fillRect(0, m(0.12), MODULE_PX, m(0.16), tone(ramp, 'light'));
    canvas.hLine(0, m(0.12), MODULE_PX, tone(ramp, 'highlight'));
    // Weathering down the face: a parapet is the wettest part of a building.
    for (let x = 0; x < MODULE_PX; x += m(0.5)) {
      if (!rng.chance(0.4)) continue;
      canvas.fillRect(x + rng.int(0, m(0.3)), m(0.34), m(0.03), ROOF_PX - m(0.34), tone(ramp, 'shadow'));
    }
  }

  grain(canvas, rng, ramp, 0.04);

  if (style === 'office') {
    // Rooftop plant, offset from the module edges so a run of them is not a wall.
    canvas.fillRect(m(0.5), m(0.4), m(0.8), m(0.4), 'metal_02');
    canvas.hLine(m(0.5), m(0.4), m(0.8), 'metal_04');
    for (let x = m(0.56); x < m(1.3); x += m(0.1)) canvas.vLine(x, m(0.44), m(0.32), 'metal_01');
    // A vent stack beside it.
    canvas.fillRect(m(1.5), m(0.2), m(0.12), m(0.6), 'metal_03');
    canvas.fillRect(m(1.46), m(0.16), m(0.2), m(0.08), 'metal_04');
    canvas.outline('ink');
  }

  return canvas;
}

// ---------------------------------------------------------------------------

const STYLES: readonly BuildingStyle[] = [...GENERIC_STYLES, ...LANDMARK_STYLES];

/**
 * How many of a storey's windows are actually lit.
 *
 * Per window (`forgeEmissiveFrom`'s `mode: 'panes'`), not per pixel and no longer per
 * pane: a window lights as a window, all of its glass and its frame together, the way a
 * room's light does.
 *
 * Nearly two in three, which is higher than it first sounds like it should be and is
 * still short of what a real lit street does. The number that matters is not how many
 * rooms in a *building* are occupied, it is how much of a night frame reads as
 * inhabited — and at 0.4 a whole district came out mostly dark, because the windows
 * that are unlit are also the windows that vanish entirely against an unlit wall.
 * Brightness is no longer coupled to it either: a lit window now spends most of its
 * area on the dark step of `glass_lit` with the structure drawn into the glass itself
 * (`GLASS_TO_LIT_STEP`), so lighting more of them costs the frame far less than it did
 * when coverage was the only control over how bright a facade read.
 */
const LIT_WINDOW_CHANCE = 0.64;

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

    pieces.set(`${style}/ground_01.png`, ground.canvas);
    pieces.set(`${style}/door_01.png`, door.canvas);
    pieces.set(`${style}/floor_01.png`, floor1.canvas);
    pieces.set(`${style}/floor_02.png`, floor2.canvas);
    pieces.set(`${style}/roof_01.png`, forgeRoof(style));

    /*
     * Several lit rolls of each piece, and each roll a *strip* of module copies rather
     * than a single module.
     *
     * The two do different jobs and the kit needs both. A storey is drawn as a tile
     * sprite repeating one module across a whole frontage: the strip
     * (`BUILDING_GLOW_MODULES`) is what varies the windows *along* one frontage, because
     * it makes the repeat period eight bays instead of one; the rolls
     * (`BUILDING_GLOW_ROLLS`) are what stop two frontages side by side lighting the same
     * windows as each other. Rolls alone cannot fix the first problem — a roll is
     * chosen per span, so it only ever changes which single-bay pattern repeats.
     */
    const bases: readonly [string, DrawnPiece][] = [
      ['ground_01', ground],
      ['door_01', door],
      ['floor_01', floor1],
      ['floor_02', floor2],
    ];
    for (const [piece, drawn] of bases) {
      for (let roll = 1; roll <= BUILDING_GLOW_ROLLS; roll++) {
        pieces.set(
          `${style}/${buildingGlowAssetId(piece, roll)}.png`,
          forgeEmissiveFrom(drawn.canvas, streamFor(`${style}_${piece}_lit_${roll}`), {
            litWindowChance: LIT_WINDOW_CHANCE,
            /*
             * Whole panes now, not scattered pixels — a real window's glass lit as one
             * piece rather than a dice roll per pixel, which is what read as noise.
             */
            mode: 'panes',
            // Every window this piece drew lights as one whole rectangle — its panes,
            // its muntins and its frame together — rather than pane by pane.
            wholeFrames: drawn.windows,
            /*
             * No `windowTones` here, and that is the change worth noting: under
             * `mode: 'panes'` the tones come from the base drawing's own glass steps
             * rather than from a flat colour, so a curtain drawn in `glass_00` and
             * `glass_03` lights as banded glow with dark folds through it without this
             * file saying anything about either. The old flat `glass_lit_00` is still
             * what most of a pane ends up as; it is now the *result* of the mapping
             * rather than an instruction.
             */
            modules: BUILDING_GLOW_MODULES,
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
