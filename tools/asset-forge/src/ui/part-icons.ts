/**
 * Inventory and shop icons for every part and item (Vehicle Feature Design §2, label **I**).
 *
 * One 24 × 24 icon per catalogue entry, generated from the catalogue itself rather than
 * from a list kept here — so a part somebody authors tomorrow has an icon on the next
 * forge run without this file being opened. That is the same rule the part sprites
 * follow, and for the same reason: a content pipeline that needs a code edit per entry
 * is not a content pipeline.
 *
 * ## Why they are readable at all
 *
 * Twenty-four pixels is not enough room for a picture of a turbocharger. What it is
 * enough for is a **silhouette plus a tier**: a shape that says which family the part
 * belongs to, and a row of pips that says how far up the family it sits. A player
 * scanning a bag full of parts is answering "which of these is the gearbox" and "which
 * of these is the good one", and those are exactly the two questions this answers.
 *
 * Colour carries the tier as well as the pips, because SRS §54 requires that no warning
 * or ranking is carried by colour alone — the pip count is the redundant cue.
 *
 * ## Paths
 *
 * `UI/part/<slot>/<variant>.png` and `UI/item/<name>.png`, which the validator derives
 * `ui_part_<slot>_<variant>` and `ui_item_<name>` from. Those are exactly the
 * `iconAssetId` values the catalogue declares, and the agreement is checked by a test
 * rather than hoped for.
 */

import { CONSUMABLE_ITEMS, PART_CATALOGUE, getPartSlotInfo } from '@carstasy/game-data';
import type { PartDefinition, PartSlot, PartTier } from '@carstasy/shared-types';
import { PixelCanvas } from '../canvas.js';

/** Icons are their own contract: square, small, and nothing to do with the world scale. */
const SIZE = 24;

/** Tier colour, dark to hot. Paired with the pip count so colour is never the only cue. */
const TIER_COLOUR: Readonly<Record<PartTier, string>> = Object.freeze({
  1: 'neutral_03',
  2: 'accent_blue_02',
  3: 'alert_02',
  4: 'light_amber_02',
  5: 'alert_00',
});

/**
 * The shape drawn for each slot.
 *
 * Grouped by what the part *is* rather than by which menu it lives in, because that is
 * how a player recognises it in a list: everything round is rotating, everything
 * rectangular is a panel, everything with a stem plugs into something.
 */
const SLOT_GLYPH: Readonly<Record<string, 'block' | 'disc' | 'pipe' | 'panel' | 'wing' | 'drop' | 'bolt' | 'swatch'>> =
  Object.freeze({
    engine: 'block',
    engine_internals: 'block',
    chassis: 'panel',
    intake: 'pipe',
    exhaust: 'pipe',
    headers: 'pipe',
    ecu: 'bolt',
    forced_induction: 'disc',
    intercooler: 'panel',
    fuel_system: 'drop',
    nitrous: 'drop',
    clutch: 'disc',
    gearbox: 'block',
    differential: 'disc',
    drivetrain: 'bolt',
    suspension: 'bolt',
    brakes: 'disc',
    brake_caliper: 'block',
    tyre: 'disc',
    wheel: 'disc',
    spoiler: 'wing',
    front_splitter: 'wing',
    rear_diffuser: 'wing',
    front_bumper: 'panel',
    rear_bumper: 'panel',
    side_skirt: 'panel',
    hood: 'panel',
    roof: 'panel',
    fender: 'panel',
    door: 'panel',
    body_kit: 'panel',
    mirror: 'block',
    seat: 'block',
    window: 'panel',
    headlight: 'drop',
    taillight: 'drop',
    decal: 'wing',
    neon: 'drop',
    accessory: 'bolt',
    interior_gutting: 'block',
    paint: 'drop',
    paint_colour: 'swatch',
    window_tint: 'swatch',
  });

function frame(canvas: PixelCanvas): void {
  // A one-pixel border on a slightly lifted ground, so an icon reads as an item in a
  // list rather than as a shape floating on whatever is behind it.
  canvas.fillRect(1, 1, SIZE - 2, SIZE - 2, 'ui_01');
  canvas.hLine(0, 0, SIZE, 'ui_02');
  canvas.hLine(0, SIZE - 1, SIZE, 'ui_02');
  canvas.vLine(0, 0, SIZE, 'ui_02');
  canvas.vLine(SIZE - 1, 0, SIZE, 'ui_02');
}

function glyph(canvas: PixelCanvas, kind: string, colour: string): void {
  const cx = SIZE / 2;
  const cy = SIZE / 2 - 1;

  switch (kind) {
    case 'disc':
      canvas.fillCircle(cx, cy, 6, colour);
      canvas.fillCircle(cx, cy, 3, 'ui_01');
      canvas.strokeCircle(cx, cy, 6, 'ui_03');
      return;
    case 'pipe':
      canvas.fillRect(3, cy - 2, SIZE - 6, 4, colour);
      canvas.fillRect(SIZE - 7, cy - 3, 4, 6, 'ui_03');
      return;
    case 'panel':
      canvas.fillRect(4, cy - 4, SIZE - 8, 9, colour);
      canvas.hLine(4, cy - 4, SIZE - 8, 'ui_04');
      return;
    case 'wing':
      canvas.fillRect(3, cy - 3, SIZE - 6, 2, colour);
      canvas.vLine(6, cy - 1, 5, 'ui_03');
      canvas.vLine(SIZE - 7, cy - 1, 5, 'ui_03');
      return;
    case 'drop':
      canvas.fillCircle(cx, cy + 1, 5, colour);
      canvas.fillRect(cx - 1, cy - 6, 2, 5, colour);
      return;
    case 'bolt':
      canvas.fillRect(cx - 1, cy - 7, 3, 14, colour);
      canvas.fillRect(cx - 4, cy - 7, 9, 3, colour);
      return;
    case 'swatch':
      /*
       * The one glyph drawn in the part's *own* colour rather than in its tier's, and
       * the only one that could be: a paint chip whose whole job is to be the colour is
       * useless drawn in tier orange. `colour` is the palette id the part tints with,
       * passed through by `forgePartIcon`.
       */
      canvas.fillRect(3, cy - 6, SIZE - 6, 13, colour);
      canvas.hLine(3, cy - 6, SIZE - 6, 'ui_00');
      canvas.hLine(3, cy + 6, SIZE - 6, 'ui_00');
      canvas.vLine(3, cy - 6, 13, 'ui_00');
      canvas.vLine(SIZE - 4, cy - 6, 13, 'ui_00');
      // A corner turned back, so a swatch reads as a sample of something rather than as
      // a coloured rectangle that happens to be in a list of parts.
      canvas.fillRect(SIZE - 9, cy - 5, 5, 4, 'ui_01');
      return;
    default:
      // block
      canvas.fillRect(5, cy - 5, SIZE - 10, 11, colour);
      canvas.hLine(5, cy - 5, SIZE - 10, 'ui_04');
      canvas.fillRect(8, cy - 8, 3, 3, 'ui_03');
      return;
  }
}

/** Tier pips along the bottom edge. The colour-independent half of the ranking cue. */
function pips(canvas: PixelCanvas, tier: PartTier, colour: string): void {
  for (let i = 0; i < tier; i++) canvas.fillRect(3 + i * 4, SIZE - 4, 3, 2, colour);
}

function forgePartIcon(part: PartDefinition): PixelCanvas {
  const canvas = new PixelCanvas(SIZE, SIZE);
  const tierColour = TIER_COLOUR[part.tier] ?? 'neutral_03';
  const kind = SLOT_GLYPH[part.slot] ?? 'block';
  /*
   * A part that recolours the car is drawn *in* that colour. Everything else is drawn in
   * its tier's colour, which is the ranking cue — but a paint chip has one job, and a
   * bag full of thirty-two identically orange drops would not do it. The pips underneath
   * still carry the tier, so nothing is lost by spending the glyph on the colour.
   */
  const glyphColour = part.tint === undefined ? tierColour : part.tint.paletteId;
  frame(canvas);
  glyph(canvas, kind, glyphColour);
  pips(canvas, part.tier, tierColour);
  return canvas;
}

/** The variant half of a `part_<slot>_<variant>` id, which is the icon's filename. */
function variantOf(part: PartDefinition): string {
  const prefix = `part_${part.slot}_`;
  return part.id.startsWith(prefix) ? part.id.slice(prefix.length) : part.id;
}

/**
 * Every icon, keyed by path under `assets/UI/`.
 *
 * Parts and consumables together, because from the bag's point of view they are the
 * same thing: a line with a picture, a name and a weight. `getPartSlotInfo` is called
 * for its side effect of throwing on an unknown slot — an icon for a slot the game does
 * not have is a catalogue bug worth failing the forge over.
 */
export function forgePartIcons(): Map<string, PixelCanvas> {
  const icons = new Map<string, PixelCanvas>();

  for (const part of PART_CATALOGUE) {
    if (part.iconAssetId === null) continue;
    getPartSlotInfo(part.slot as PartSlot);
    icons.set(`part/${part.slot}/${variantOf(part)}.png`, forgePartIcon(part));
  }

  for (const item of CONSUMABLE_ITEMS) {
    if (item.iconAssetId === null) continue;
    const canvas = new PixelCanvas(SIZE, SIZE);
    frame(canvas);
    /*
     * Consumables all draw as a drop, in the accent rather than in a tier colour. They
     * have no tier and pretending otherwise — with a single pip, say — would put them in
     * a ranking they are not part of.
     */
    glyph(canvas, item.kind === 'tool' ? 'bolt' : 'drop', 'ui_accent_02');
    icons.set(`item/${item.id.replace(/^item_/, '')}.png`, canvas);
  }

  return icons;
}
