/**
 * Hollywood's street furniture and surface decals (P2A content pass).
 *
 * The area's own objects, as distinct from the region's. `losangeles-parallax.ts` holds
 * what every Los Angeles area shares — a palm, a utility pole, a blank billboard — and
 * DTLA, Beverly Hills, Santa Monica and Venice all draw from it; nothing in this file
 * is used by any of them, and nothing in this file changes anything they see.
 *
 * Two things it exists to answer.
 *
 * **Hollywood's furniture is not generic.** Its streetlight is not the plain
 * galvanised cobra-head in `roads/road-set.ts` that lines every other street in the
 * ring; Hollywood Boulevard has ornate cast-iron posts with acorn lanterns on scrolled
 * brackets, and that single object does more to place the street than a building style
 * does. The generic one is untouched and every other area still uses it.
 *
 * **A 64 km area needs a library, not a kit of three.** The boulevard runs through
 * eight districts (`packages/game-data/src/generation-profiles.ts`), and a district's
 * character is mostly *which props* it scatters: ticket kiosks and bus shelters and
 * terrazzo outside the theatres, chain-link and tar seams under the freeway, hedges and
 * bougainvillea in the residential stretch, dry scrub and retaining walls up the
 * canyon. Every one of them is a position and a picture and nothing else — a `Prop`
 * carries no semantics, because generation may produce volume and never meaning
 * (CLAUDE.md invariant 15).
 *
 * **Everything is neutral and unlit.** A lamp is the *fitting*; the glow is a separate
 * additive overlay on the same canvas at the same origin, drawn over the fitting at
 * runtime with stepped alpha. Two files rather than a lit copy and an unlit copy of
 * every lamp: the overlay is composed onto whatever the lighting system decides, and
 * there are no day and night duplicates of anything (invariant 7, SRS §20.1, §43.2).
 *
 * **Origins.** Standing props are bottom-centre — `StreetView` draws them with origin
 * `(0.5, 1)` at the position the generator gave them, so the bottom row of the canvas
 * is the ground contact line and the object must be horizontally centred on it. Decals
 * are centre-centre and lie flat in the pavement.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { SIGNAL_HEAD_PX } from '@carstasy/game-data';
import { PixelCanvas } from '../canvas.js';
import { grain } from '../shapes.js';
import { forgePalmCanvas } from './palm.js';

const PROPS_SEED = 'carstasy.hollywood.props.v1';

function streamFor(label: string): Rng {
  return createRng(PROPS_SEED).fork(label);
}

// ---------------------------------------------------------------------------
// Lighting
// ---------------------------------------------------------------------------

/**
 * Where the Hollywood streetlight's lamps sit on its canvas.
 *
 * Shared between the fitting and its glow overlay so the two cannot drift apart. A
 * glow one pixel off its lamp is the sort of thing that reads as a rendering bug rather
 * than as an art error, and it would only appear at night.
 */
const STREETLIGHT_PX = Object.freeze({
  width: 40,
  height: 96,
  /** Centre column: the post. */
  postX: 20,
  /** Row the acorn lantern's centre sits on. */
  crownY: 12,
  /** Rows and columns of the two bracket globes. */
  globeY: 30,
  globeOffsetX: 12,
});

/**
 * The Hollywood Boulevard streetlight: a fluted cast-iron post, two scrolled brackets
 * with globe lanterns, and an acorn lantern on top.
 *
 * Deliberately nothing like `roads/road-set.ts`'s `street_01`, which is a plain post
 * with an arm reaching out over the carriageway — a 1960s galvanised cobra head, right
 * for an ordinary street and wrong for this one. The differences that carry the
 * character are the ones worth the pixels: a *stepped plinth* rather than a flat
 * flange, *flutes* down the shaft, brackets that curl instead of jutting, and warm
 * globes at head height rather than one cold lens pointed at the road. The lantern
 * glass is in the unlit end of the `light_head` ramp, exactly as the generic one's lens
 * is, so both light by the same runtime mechanism.
 */
function forgeStreetlight(): PixelCanvas {
  const { width, height, postX, crownY, globeY, globeOffsetX } = STREETLIGHT_PX;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('streetlight');

  // Stepped plinth: three courses, each narrower than the one below it.
  const plinth: readonly [number, number][] = [
    [7, 4],
    [5, 4],
    [4, 5],
  ];
  let plinthY = height;
  for (const [plinthWidth, plinthHeight] of plinth) {
    plinthY -= plinthHeight;
    canvas.fillRect(postX - Math.floor(plinthWidth / 2), plinthY, plinthWidth, plinthHeight, 'metal_02');
    canvas.hLine(postX - Math.floor(plinthWidth / 2), plinthY, plinthWidth, 'metal_04');
    canvas.vLine(postX + Math.ceil(plinthWidth / 2) - 1, plinthY, plinthHeight, 'metal_00');
  }

  // The shaft, fluted: a lit column, a dark one and a mid one, repeating. Three
  // one-pixel columns is enough to read as a round fluted post at this width, and it
  // is the cheapest possible way to say "cast iron" rather than "scaffold pole".
  const shaftTop = crownY + 6;
  canvas.fillRect(postX - 2, shaftTop, 5, plinthY - shaftTop, 'metal_02');
  canvas.vLine(postX - 2, shaftTop, plinthY - shaftTop, 'metal_00');
  canvas.vLine(postX - 1, shaftTop, plinthY - shaftTop, 'metal_04');
  canvas.vLine(postX + 1, shaftTop, plinthY - shaftTop, 'metal_03');
  canvas.vLine(postX + 2, shaftTop, plinthY - shaftTop, 'metal_00');
  // Two collar rings up the shaft, where a real post's sections join.
  for (const collarY of [plinthY - 26, plinthY - 52]) {
    canvas.fillRect(postX - 3, collarY, 7, 2, 'metal_03');
    canvas.hLine(postX - 3, collarY, 7, 'metal_05');
  }

  /*
   * The brackets. Each is a quarter-circle of iron curling up and out from the shaft to
   * a globe — drawn as an arc of plotted pixels rather than a straight arm, because the
   * curl is the whole difference between this and the generic fitting.
   */
  for (const side of [-1, 1] as const) {
    for (let step = 0; step <= 12; step++) {
      const through = step / 12;
      const x = postX + side * Math.round(through * globeOffsetX);
      const y = globeY + 10 - Math.round(Math.sin(through * Math.PI * 0.5) * 10);
      canvas.plot(x, y, 'metal_03');
      canvas.plot(x, y + 1, 'metal_01');
    }
    // A scroll curl under the bracket's outer end: two pixels, all it takes.
    canvas.plot(postX + side * (globeOffsetX - 3), globeY + 3, 'metal_03');
    canvas.plot(postX + side * (globeOffsetX - 4), globeY + 4, 'metal_02');

    // The globe: a lantern in the unlit warm ramp, on a small collar.
    const globeX = postX + side * globeOffsetX;
    canvas.fillCircle(globeX, globeY, 3, 'light_head_00');
    canvas.strokeCircle(globeX, globeY, 3, 'metal_04');
    canvas.fillRect(globeX - 2, globeY + 3, 5, 2, 'metal_03');
    canvas.plot(globeX, globeY - 4, 'metal_05');
  }

  /*
   * The acorn lantern on top: a tapered glass body under a finial cap. Tapered by
   * drawing rows of decreasing width, so the silhouette is a dome rather than a box —
   * which is what makes it read as period ironwork instead of as a floodlight.
   */
  for (let row = 0; row < 9; row++) {
    const through = row / 8;
    const half = Math.max(1, 3 - Math.round(through * 2));
    canvas.fillRect(postX - half, crownY - 4 + row, half * 2 + 1, 1, 'light_head_00');
  }
  canvas.hLine(postX - 4, crownY + 5, 9, 'metal_03');
  canvas.hLine(postX - 3, crownY - 5, 7, 'metal_04');
  canvas.fillRect(postX - 1, crownY - 8, 3, 3, 'metal_03');
  canvas.plot(postX, crownY - 9, 'metal_05');

  grain(canvas, rng, 'metal', 0.03);
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/**
 * The streetlight's emissive overlay: the three lamps and nothing else.
 *
 * Same canvas, same origin, so the client draws it over the fitting at the identical
 * position and only has to decide its alpha. Drawn in the *lit* end of the same ramp
 * the fitting's glass uses, brightest at each lamp's centre and falling off in two
 * discrete steps — a hard-edged halo, because a soft one would need partial alpha and
 * partial alpha is what the pixel contract forbids (invariant 8).
 */
function forgeStreetlightGlow(): PixelCanvas {
  const { width, height, postX, crownY, globeY, globeOffsetX } = STREETLIGHT_PX;
  const canvas = new PixelCanvas(width, height);

  const halo = (cx: number, cy: number, radius: number): void => {
    canvas.fillCircle(cx, cy, radius + 2, 'light_head_01');
    canvas.fillCircle(cx, cy, radius + 1, 'light_head_02');
    canvas.fillCircle(cx, cy, radius, 'light_head_03');
  };

  halo(postX + globeOffsetX, globeY, 3);
  halo(postX - globeOffsetX, globeY, 3);
  halo(postX, crownY, 3);
  return canvas;
}

// ---------------------------------------------------------------------------
// Signage
// ---------------------------------------------------------------------------

const MARQUEE_SIGN_PX = Object.freeze({ width: 40, height: 112, postX: 20, bladeTop: 6, bladeBottom: 74 });

/**
 * A freestanding neon blade sign on a pole — the vertical theatre sign that hangs off
 * every block of the boulevard, here as a prop the generator can stand on a pavement
 * rather than as part of a building.
 *
 * No lettering, for the same reason the building kit's marquee has none: legible text
 * at this size is not legible, and baking a word in would mean a new *file* per word
 * instead of new data (SRS §43.1). The shape reads as "neon blade sign" on its own —
 * a tall narrow panel, a chase of bulbs down both edges, and a starburst at the top.
 */
function forgeMarqueeSign(): PixelCanvas {
  const { width, height, postX, bladeTop, bladeBottom } = MARQUEE_SIGN_PX;
  const canvas = new PixelCanvas(width, height);

  // The pole and its base.
  canvas.fillRect(postX - 1, bladeBottom, 3, height - bladeBottom, 'metal_01');
  canvas.vLine(postX - 1, bladeBottom, height - bladeBottom, 'metal_03');
  canvas.fillRect(postX - 3, height - 3, 7, 3, 'metal_02');

  // The blade: a panel with a bevelled edge each side.
  const bladeWidth = 13;
  const bladeX = postX - Math.floor(bladeWidth / 2);
  canvas.fillRect(bladeX, bladeTop, bladeWidth, bladeBottom - bladeTop, 'ui_accent_00');
  canvas.vLine(bladeX, bladeTop, bladeBottom - bladeTop, 'ui_accent_02');
  canvas.vLine(bladeX + bladeWidth - 1, bladeTop, bladeBottom - bladeTop, 'ui_00');
  canvas.hLine(bladeX, bladeTop, bladeWidth, 'ui_accent_02');

  // Horizontal neon bands across the face, which is what a blade sign's back looks
  // like from an angle and reads as tubing rather than as a painted board.
  for (let y = bladeTop + 4; y < bladeBottom - 4; y += 6) {
    canvas.hLine(bladeX + 2, y, bladeWidth - 4, 'light_amber_01');
    canvas.hLine(bladeX + 2, y + 1, bladeWidth - 4, 'ui_accent_01');
  }

  // The bulb chase down both edges.
  for (let y = bladeTop + 2; y < bladeBottom - 1; y += 3) {
    canvas.plot(bladeX - 1, y, 'light_amber_00');
    canvas.plot(bladeX + bladeWidth, y, 'light_amber_00');
  }

  // A starburst finial: eight rays from a hub above the blade.
  const hubY = bladeTop - 3;
  canvas.fillCircle(postX, hubY, 2, 'light_amber_01');
  for (const [dx, dy] of [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
  ] as const) {
    for (let step = 3; step <= 5; step++) {
      canvas.plot(postX + dx * step, hubY + dy * step, 'light_amber_00');
    }
  }

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** The blade sign's emissive overlay: its tubing, bulbs and starburst, lit. */
function forgeMarqueeSignGlow(): PixelCanvas {
  const { width, height, postX, bladeTop, bladeBottom } = MARQUEE_SIGN_PX;
  const canvas = new PixelCanvas(width, height);
  const bladeWidth = 13;
  const bladeX = postX - Math.floor(bladeWidth / 2);

  for (let y = bladeTop + 4; y < bladeBottom - 4; y += 6) {
    canvas.hLine(bladeX + 1, y, bladeWidth - 2, 'light_amber_02');
    canvas.hLine(bladeX + 2, y, bladeWidth - 4, 'light_amber_03');
  }
  for (let y = bladeTop + 2; y < bladeBottom - 1; y += 3) {
    for (const x of [bladeX - 1, bladeX + bladeWidth]) {
      canvas.fillCircle(x, y, 1, 'light_amber_02');
      canvas.plot(x, y, 'light_amber_03');
    }
  }
  const hubY = bladeTop - 3;
  canvas.fillCircle(postX, hubY, 3, 'light_amber_02');
  canvas.fillCircle(postX, hubY, 1, 'light_amber_03');
  for (const [dx, dy] of [
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
    [-1, 0],
    [-1, -1],
  ] as const) {
    for (let step = 3; step <= 5; step++) {
      canvas.plot(postX + dx * step, hubY + dy * step, 'light_amber_03');
    }
  }
  return canvas;
}

/**
 * A Hollywood billboard: taller than the region's generic one and set on a single
 * braced column, the way the ones over Sunset actually stand.
 *
 * The plate is blank and in the neutral UI ramp, because the advertisement on it is a
 * decal chosen per region and per event — one board serves every campaign rather than
 * needing a file per poster (SRS §43.1).
 */
function forgeBillboard(): PixelCanvas {
  const width = 88;
  const height = 136;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('billboard');
  const centreX = Math.floor(width / 2);

  const boardHeight = 46;
  canvas.fillRect(0, 4, width, boardHeight, 'ui_02');
  canvas.fillRect(2, 6, width - 4, boardHeight - 4, 'ui_03');
  canvas.hLine(0, 4, width, 'ui_04');
  canvas.hLine(0, boardHeight + 3, width, 'ui_00');
  // A moulded surround, which is what dates a board to this boulevard rather than to a
  // motorway.
  canvas.hLine(0, 2, width, 'ui_04');
  canvas.hLine(0, 0, width, 'ui_02');
  for (let x = 0; x < width; x += 6) canvas.vLine(x, 0, 3, 'ui_04');

  // One central column with a lattice of braces, rather than the region board's two legs.
  canvas.fillRect(centreX - 3, boardHeight + 4, 7, height - boardHeight - 4, 'metal_02');
  canvas.vLine(centreX - 3, boardHeight + 4, height - boardHeight - 4, 'metal_04');
  canvas.vLine(centreX + 3, boardHeight + 4, height - boardHeight - 4, 'metal_00');
  for (let y = boardHeight + 10; y < height - 8; y += 12) {
    canvas.line(centreX - 3, y, centreX + 3, y + 6, 'metal_01');
    canvas.line(centreX + 3, y, centreX - 3, y + 6, 'metal_01');
  }
  canvas.fillRect(centreX - 6, height - 4, 13, 4, 'concrete_02');

  // Outriggers from the column to the board's ends, or a 88 px plate on a 7 px post
  // reads as a lollipop.
  for (const side of [-1, 1] as const) {
    canvas.line(centreX + side * 3, boardHeight + 12, centreX + side * (centreX - 4), boardHeight + 4, 'metal_01');
  }

  // The lamps that light the face at night — fittings only, lit at runtime.
  for (let lampX = 8; lampX < width - 8; lampX += 18) {
    canvas.fillRect(lampX, boardHeight + 5, 6, 3, 'metal_03');
    canvas.hLine(lampX + 1, boardHeight + 4, 4, 'light_head_00');
  }

  grain(canvas, rng, 'ui', 0.03);
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

// ---------------------------------------------------------------------------
// Vegetation
// ---------------------------------------------------------------------------

/**
 * Hollywood's boulevard palm: taller and far more swept than the region's own.
 *
 * The region set's palm (`losangeles-parallax.ts`) is a street palm — 200 px, upright
 * or a slight lean, thirteen fronds. A boulevard palm is the ceremonial kind: it runs
 * off the top of the screen, it leans hard because it has grown toward the light over
 * a wide street, and its crown is denser. The *technique* is the region set's, shared
 * through `palm.ts` — only the numbers differ, which is the whole point of having
 * extracted it.
 *
 * `sway` bakes the frame: the tips travel a whole number of pixels and the trunk does
 * not. Three frames, cycled 0 -> +1 -> 0 -> -1 by the client, which is a four-step
 * sway out of three files.
 */
function forgeHollywoodPalm(variant: 1 | 2, swayPx: number): PixelCanvas {
  const leaning = variant === 2;
  return forgePalmCanvas(streamFor(`palm_${variant}`), {
    widthPx: 72,
    heightPx: leaning ? 232 : 248,
    crownYPx: leaning ? 30 : 26,
    // Opposite leans, so a row of alternating variants reads as a boulevard rather
    // than as a comb of identical trees.
    leanPx: leaning ? -9 : 7,
    frondCount: 15,
    reachPx: 22,
    swayPx,
  });
}

/** A clipped hedge: the residential district's boundary of choice. */
function forgeHedge(): PixelCanvas {
  const width = 48;
  const height = 28;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('hedge');

  // A flat top and a slightly ragged face, which is what clipped privet looks like.
  canvas.fillRect(0, 4, width, height - 4, 'foliage_01');
  canvas.hLine(0, 4, width, 'foliage_03');
  canvas.hLine(0, 5, width, 'foliage_02');
  for (let x = 0; x < width; x++) {
    if (rng.chance(0.35)) canvas.plot(x, 3, 'foliage_02');
  }
  for (let y = 6; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!rng.chance(0.22)) continue;
      canvas.plot(x, y, rng.chance(0.5) ? 'foliage_00' : 'foliage_03');
    }
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Bougainvillea: a mound of foliage with flower clusters through it. */
function forgeBougainvillea(): PixelCanvas {
  const width = 40;
  const height = 46;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('bougainvillea');
  const centreX = Math.floor(width / 2);

  // A mound: rows widening toward the base.
  for (let y = 6; y < height; y++) {
    const through = (y - 6) / (height - 7);
    const half = Math.round(Math.sin(Math.pow(through, 0.5) * Math.PI * 0.5) * (width / 2 - 1));
    for (let x = centreX - half; x <= centreX + half; x++) {
      if (rng.chance(0.08)) continue;
      canvas.plot(x, y, rng.chance(0.4) ? 'foliage_02' : 'foliage_01');
    }
  }
  // Flower clusters, in the warm accent ramp — the one plant in Los Angeles that is
  // genuinely magenta, and the reason this is a separate prop from the hedge.
  for (let attempt = 0; attempt < 70; attempt++) {
    const x = rng.int(2, width - 3);
    const y = rng.int(8, height - 4);
    if (!canvas.isOpaque(x, y)) continue;
    canvas.plot(x, y, rng.chance(0.5) ? 'ui_accent_01' : 'ui_accent_02');
    if (rng.chance(0.5)) canvas.plot(x + 1, y, 'ui_accent_00');
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Dry canyon brush: sparse, low, and the colour of a Los Angeles summer. */
function forgeScrub(): PixelCanvas {
  const width = 34;
  const height = 20;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('scrub');

  for (let clump = 0; clump < 5; clump++) {
    const cx = rng.int(4, width - 5);
    const clumpHeight = rng.int(7, height - 4);
    for (let y = height - 1; y > height - clumpHeight; y--) {
      const spread = Math.round(((height - y) / clumpHeight) * 4);
      for (let x = cx - spread; x <= cx + spread; x++) {
        if (!rng.chance(0.45)) continue;
        canvas.plot(x, y, rng.pick(['dry_grass_01', 'dry_grass_02', 'foliage_01']));
      }
    }
  }
  return canvas;
}

/** A concrete street planter with a small tree in it. */
function forgePlanter(): PixelCanvas {
  const width = 38;
  const height = 44;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('planter');
  const centreX = Math.floor(width / 2);

  const boxTop = height - 14;
  canvas.fillRect(2, boxTop, width - 4, 14, 'concrete_02');
  canvas.hLine(1, boxTop, width - 2, 'concrete_04');
  canvas.hLine(1, boxTop + 1, width - 2, 'concrete_03');
  canvas.vLine(width - 3, boxTop, 14, 'concrete_00');
  // A recessed panel on the face, the one detail that says "planter" not "crate".
  canvas.fillRect(6, boxTop + 5, width - 12, 6, 'concrete_01');

  canvas.fillRect(4, boxTop + 2, width - 8, 2, 'dirt_01');
  canvas.fillRect(centreX - 1, boxTop - 10, 2, 12, 'wood_02');

  // A small round crown.
  for (let y = boxTop - 22; y < boxTop - 6; y++) {
    const through = (y - (boxTop - 22)) / 16;
    const half = Math.round(Math.sin(through * Math.PI) * 9);
    for (let x = centreX - half; x <= centreX + half; x++) {
      if (rng.chance(0.12)) continue;
      canvas.plot(x, y, rng.chance(0.35) ? 'foliage_03' : 'foliage_02');
    }
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

// ---------------------------------------------------------------------------
// Street furniture
// ---------------------------------------------------------------------------

/** A bus shelter: glazed sides, an advertising panel and a bench under a flat roof. */
function forgeBusShelter(): PixelCanvas {
  const width = 96;
  const height = 58;
  const canvas = new PixelCanvas(width, height);

  // Roof, cantilevered a little past the frame at both ends.
  canvas.fillRect(0, 0, width, 5, 'metal_02');
  canvas.hLine(0, 0, width, 'metal_04');
  canvas.hLine(0, 4, width, 'metal_00');

  // Uprights.
  for (const x of [3, width - 6]) {
    canvas.fillRect(x, 5, 3, height - 5, 'metal_02');
    canvas.vLine(x, 5, height - 5, 'metal_04');
  }

  // Glazing between them, with a horizontal rail so it reads as glass in a frame.
  canvas.fillRect(6, 7, width - 12, height - 12, 'glass_01');
  canvas.hLine(6, 7, width - 12, 'glass_03');
  canvas.hLine(6, Math.floor(height / 2), width - 12, 'metal_03');

  // The advertising panel at the near end — blank, tinted or decalled per campaign.
  canvas.fillRect(width - 30, 7, 22, height - 14, 'ui_02');
  canvas.fillRect(width - 28, 9, 18, height - 18, 'ui_03');
  canvas.hLine(width - 30, 7, 22, 'ui_04');

  // The bench inside, and the kerb the whole thing stands on.
  canvas.fillRect(10, height - 16, width - 44, 3, 'wood_02');
  canvas.hLine(10, height - 16, width - 44, 'wood_03');
  for (const legX of [13, width - 40]) canvas.fillRect(legX, height - 13, 2, 12, 'metal_01');
  canvas.fillRect(0, height - 2, width, 2, 'concrete_02');

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A ticket and souvenir kiosk with a striped awning — the theatre district's own. */
function forgeKiosk(): PixelCanvas {
  const width = 64;
  const height = 52;
  const canvas = new PixelCanvas(width, height);

  const bodyTop = 14;
  canvas.fillRect(4, bodyTop, width - 8, height - bodyTop, 'wood_02');
  canvas.hLine(4, bodyTop, width - 8, 'wood_03');
  canvas.vLine(4, bodyTop, height - bodyTop, 'wood_03');
  canvas.vLine(width - 5, bodyTop, height - bodyTop, 'wood_00');

  // The serving window and its counter shelf.
  canvas.fillRect(10, bodyTop + 6, width - 20, 14, 'glass_01');
  canvas.hLine(10, bodyTop + 6, width - 20, 'glass_03');
  canvas.fillRect(8, bodyTop + 20, width - 16, 2, 'wood_03');

  // Postcard racks below the counter.
  for (let x = 12; x < width - 12; x += 7) {
    canvas.fillRect(x, bodyTop + 26, 5, 8, 'ui_03');
    canvas.hLine(x, bodyTop + 26, 5, 'ui_accent_02');
  }

  // A scalloped, striped awning. Stripes are the strongest single "kiosk" cue there is.
  for (let row = 0; row < 8; row++) {
    const inset = Math.floor(row / 2);
    for (let x = inset; x < width - inset; x++) {
      const stripe = Math.floor(x / 5) % 2 === 0;
      canvas.plot(x, 6 + row, stripe ? 'ui_accent_01' : 'white_01');
    }
  }
  for (let x = 0; x < width; x += 5) canvas.plot(x, 14, 'ui_accent_00');
  canvas.hLine(0, 5, width, 'metal_03');

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A slatted street bench. */
function forgeBench(): PixelCanvas {
  const width = 42;
  const height = 22;
  const canvas = new PixelCanvas(width, height);

  // Back, seat, then legs — drawn in that order so the nearer parts overwrite.
  for (let y = 2; y < 10; y += 3) canvas.fillRect(4, y, width - 8, 2, 'wood_02');
  for (let y = 11; y < 15; y += 3) canvas.fillRect(2, y, width - 4, 2, 'wood_03');
  for (const legX of [4, width - 7]) {
    canvas.fillRect(legX, 2, 2, height - 3, 'metal_02');
    canvas.fillRect(legX - 2, height - 3, 6, 3, 'metal_01');
    // A cast armrest scroll.
    canvas.plot(legX + 2, 12, 'metal_04');
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A mesh litter bin. */
function forgeBin(): PixelCanvas {
  const width = 20;
  const height = 26;
  const canvas = new PixelCanvas(width, height);

  canvas.fillRect(3, 4, width - 6, height - 5, 'metal_01');
  // Mesh: a lattice rather than a fill, so it reads as open wire.
  for (let y = 6; y < height - 3; y += 2) canvas.hLine(4, y, width - 8, 'metal_03');
  for (let x = 5; x < width - 4; x += 3) canvas.vLine(x, 5, height - 8, 'metal_03');
  canvas.fillRect(2, 2, width - 4, 3, 'metal_03');
  canvas.hLine(2, 2, width - 4, 'metal_05');
  canvas.fillRect(4, height - 2, width - 8, 2, 'metal_00');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A fire hydrant. */
function forgeHydrant(): PixelCanvas {
  const width = 14;
  const height = 22;
  const canvas = new PixelCanvas(width, height);
  const centreX = Math.floor(width / 2);

  canvas.fillRect(centreX - 2, 4, 5, height - 6, 'alert_00');
  canvas.vLine(centreX - 2, 4, height - 6, 'ui_accent_02');
  canvas.vLine(centreX + 2, 4, height - 6, 'ui_00');
  // Bonnet, side outlets and base flange.
  canvas.fillRect(centreX - 3, 2, 7, 3, 'alert_00');
  canvas.hLine(centreX - 3, 2, 7, 'ui_accent_03');
  canvas.plot(centreX, 1, 'chrome_01');
  for (const side of [-1, 1] as const) {
    canvas.fillRect(centreX + side * 4 - (side < 0 ? 1 : 0), 8, 2, 3, 'chrome_00');
  }
  canvas.fillRect(centreX - 4, height - 3, 9, 3, 'alert_00');
  canvas.hLine(centreX - 4, height - 3, 9, 'ui_accent_02');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A parking meter. */
function forgeParkingMeter(): PixelCanvas {
  const width = 12;
  const height = 36;
  const canvas = new PixelCanvas(width, height);
  const centreX = Math.floor(width / 2);

  canvas.fillRect(centreX - 1, 10, 3, height - 11, 'metal_01');
  canvas.vLine(centreX - 1, 10, height - 11, 'metal_03');
  canvas.fillRect(centreX - 2, height - 2, 5, 2, 'metal_02');
  // Head with a display window.
  canvas.fillRect(centreX - 3, 2, 7, 9, 'metal_02');
  canvas.hLine(centreX - 3, 2, 7, 'metal_04');
  canvas.fillRect(centreX - 2, 4, 5, 4, 'glass_02');
  canvas.plot(centreX + 1, 5, 'glass_04');
  canvas.plot(centreX, 9, 'chrome_02');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A rank of newspaper vending boxes. */
function forgeNewsBoxes(): PixelCanvas {
  const width = 36;
  const height = 30;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('news_boxes');

  // Three boxes side by side, each a different colour from the accent ramps — which is
  // exactly what a rank of them looks like.
  const tints = ['ui_accent_01', 'accent_blue_01', 'alert_00'] as const;
  for (const [index, tint] of tints.entries()) {
    const x = 1 + index * 12;
    const top = 4 + rng.int(0, 2);
    canvas.fillRect(x, top, 11, height - top, tint);
    canvas.hLine(x, top, 11, 'white_00');
    canvas.vLine(x, top, height - top, 'white_00');
    canvas.vLine(x + 10, top, height - top, 'ink_02');
    // The window with the front page behind it, and the coin slot.
    canvas.fillRect(x + 2, top + 3, 7, 8, 'glass_02');
    canvas.hLine(x + 2, top + 3, 7, 'white_01');
    canvas.fillRect(x + 4, top + 14, 3, 2, 'metal_03');
    canvas.fillRect(x + 2, height - 3, 7, 2, 'ink_01');
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A pillar letter box. */
function forgeMailbox(): PixelCanvas {
  const width = 22;
  const height = 28;
  const canvas = new PixelCanvas(width, height);

  canvas.fillRect(3, 6, width - 6, height - 8, 'accent_blue_01');
  canvas.vLine(3, 6, height - 8, 'accent_blue_02');
  canvas.vLine(width - 4, 6, height - 8, 'accent_blue_00');
  // The domed lid and the posting flap.
  for (let row = 0; row < 5; row++) {
    const inset = 4 - row;
    canvas.hLine(3 + inset, 6 - row, width - 6 - inset * 2, 'accent_blue_02');
  }
  canvas.fillRect(6, 12, width - 12, 4, 'accent_blue_00');
  canvas.hLine(6, 12, width - 12, 'accent_blue_03');
  for (const legX of [5, width - 7]) canvas.fillRect(legX, height - 3, 3, 3, 'metal_01');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A traffic signal on a mast arm reaching out over the carriageway. */
/**
 * The traffic signal: a mast, a curved arm, two three-lens heads and a countdown.
 *
 * The original one, restored. It had been rebuilt as a single eighteen-pixel head on a
 * 72 x 128 canvas so a countdown would fit legibly, and at 640 x 360 that read as a
 * floodlight pylon rather than street furniture — the camera shows forty metres, and a
 * signal eight metres tall is a fifth of the frame. This is the 88 x 100 mast that was
 * there before, with a nine-pixel countdown panel added under the outer head.
 *
 * The geometry is a shared contract in `game-data` (`SIGNAL_HEAD_PX`) rather than
 * numbers agreed by eye, because the renderer has to composite a lit lens exactly over
 * an unlit one and drop a digit into a nine-pixel recess. A pixel out is a glow beside
 * its lamp, and it would only be visible at the moment the light changed.
 *
 * Everything here is dark. Three lens overlays light it, three blooms spread it after
 * dark, and ten digits fill the panel — because a lit copy and an unlit copy of the
 * same head is exactly the duplication invariant 7 forbids.
 */
function forgeTrafficSignal(): PixelCanvas {
  const { width, height, postX, lensX, lensY, lensRadius, digitX, digitY, digitWidth, digitGap } =
    SIGNAL_HEAD_PX;
  const canvas = new PixelCanvas(width, height);

  // Post and base.
  canvas.fillRect(postX - 2, 10, 5, height - 12, 'metal_02');
  canvas.vLine(postX - 2, 10, height - 12, 'metal_04');
  canvas.vLine(postX + 2, 10, height - 12, 'metal_00');
  canvas.fillRect(postX - 4, height - 4, 9, 4, 'metal_02');

  // The mast arm: a shallow curve out over the road, which is how they are actually
  // shaped — a straight arm reads as a gantry.
  const reach = postX - 14;
  for (let step = 0; step <= reach; step++) {
    const through = step / reach;
    const y = 10 + Math.round(Math.sin(through * Math.PI * 0.5) * 6);
    canvas.plot(postX - 2 - step, y, 'metal_03');
    canvas.plot(postX - 2 - step, y + 1, 'metal_01');
  }

  /*
   * Two heads hanging from it, lenses in their *unlit* ramp ends. A dark red lens is
   * still recognisably red, which matters: the aspect has to be readable from the shape
   * of the head before any glow is composited over it, and at two pixels a lens there
   * is not much shape to go on.
   */
  const unlit = ['light_tail_00', 'light_amber_00', 'foliage_00'] as const;
  for (const centreX of lensX) {
    const headX = centreX - 4;
    canvas.fillRect(headX, 18, 9, 24, 'metal_01');
    canvas.hLine(headX, 18, 9, 'metal_03');
    canvas.vLine(headX, 18, 24, 'metal_02');
    lensY.forEach((centreY, index) => {
      canvas.fillCircle(centreX, centreY, lensRadius, unlit[index] as string);
      // A visor hood over each lens, which is what stops the sun reading as a green.
      canvas.hLine(headX + 1, centreY - lensRadius - 1, 7, 'metal_00');
    });
  }

  /*
   * The countdown recess, under the outer head only. Both heads show the same aspect,
   * so a second counter would be the same number twice — and at three pixels a glyph,
   * clutter rather than redundancy.
   */
  const panelX = digitX - 2;
  const panelWidth = digitWidth * 2 + digitGap + 4;
  canvas.fillRect(panelX, digitY - 2, panelWidth, SIGNAL_HEAD_PX.digitHeight + 4, 'ink_01');
  canvas.hLine(panelX, digitY - 2, panelWidth, 'metal_02');
  canvas.hLine(panelX, digitY + SIGNAL_HEAD_PX.digitHeight + 1, panelWidth, 'metal_00');

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Which palette step each aspect's lens burns at, brightest first. */
const LENS_COLOURS = Object.freeze({
  lit: ['alert_00', 'alert_01', 'alert_02'] as const,
  core: ['light_brake_02', 'light_amber_03', 'alert_02'] as const,
});

/**
 * One lit lens, on both heads, as an additive overlay on the head's own canvas.
 *
 * Same canvas and same origin as the fitting, so the two cannot drift: the client draws
 * this straight over the head and whichever aspect the program says is showing is the
 * one it draws.
 *
 * **Never gated on the lighting state.** A traffic signal is lit at noon, and running
 * these through the same `lightsOn` visibility flip the streetlights use would leave
 * every junction in the region dark through the working day. The night *bloom* below is
 * the part that is gated.
 */
function forgeSignalLens(index: 0 | 1 | 2): PixelCanvas {
  const { width, height, lensX, lensY, lensRadius } = SIGNAL_HEAD_PX;
  const canvas = new PixelCanvas(width, height);
  const centreY = lensY[index] as number;

  for (const centreX of lensX) {
    canvas.fillCircle(centreX, centreY, lensRadius, LENS_COLOURS.lit[index] as string);
    canvas.plot(centreX, centreY, LENS_COLOURS.core[index] as string);
  }
  return canvas;
}

/**
 * The spill a lit lens throws once it is dark, as a second additive overlay.
 *
 * Separate from the lens rather than baked into it, because the two are on different
 * switches: the lens burns all day and the bloom only appears when the street lights
 * do. A lamp with a halo around it at noon looks like a rendering error; one with no
 * halo at midnight looks switched off.
 *
 * Checkerboarded, which is how pixel art halves a glow's weight without a soft edge —
 * binary alpha cannot express one anyway (invariant 8). Positional rather than random,
 * so it stays a texture instead of noise, and the same trick the Hollywood sign's halo
 * and the streetlight's use.
 */
function forgeSignalBloom(index: 0 | 1 | 2): PixelCanvas {
  const { width, height, lensX, lensY, lensRadius } = SIGNAL_HEAD_PX;
  const canvas = new PixelCanvas(width, height);
  const centreY = lensY[index] as number;
  const reach = lensRadius + 3;

  for (const centreX of lensX) {
    for (let dy = -reach; dy <= reach; dy++) {
      for (let dx = -reach; dx <= reach; dx++) {
        const distance = dx * dx + dy * dy;
        // Outside the lens itself — that is the lens overlay's job — and inside the
        // spill radius.
        if (distance <= lensRadius * lensRadius) continue;
        if (distance > reach * reach) continue;
        const x = centreX + dx;
        const y = centreY + dy;
        // Thinning outward: every other pixel near the lamp, every fourth at the edge.
        const near = distance <= (lensRadius + 1) * (lensRadius + 1);
        if (near ? (x + y) % 2 === 0 : (x + y) % 4 !== 0) continue;
        canvas.plot(x, y, LENS_COLOURS.lit[index] as string);
      }
    }
  }
  return canvas;
}

/** A run of chain-link fence on posts. The freeway district's boundary. *//** A run of chain-link fence on posts. The freeway district's boundary. */
function forgeChainlink(): PixelCanvas {
  const width = 64;
  const height = 44;
  const canvas = new PixelCanvas(width, height);

  // Top rail and posts.
  canvas.hLine(0, 2, width, 'metal_03');
  canvas.hLine(0, 3, width, 'metal_01');
  for (const x of [1, Math.floor(width / 2), width - 3]) {
    canvas.fillRect(x, 1, 2, height - 1, 'metal_02');
    canvas.vLine(x, 1, height - 1, 'metal_04');
  }

  /*
   * The mesh: two families of diagonals four pixels apart. Drawn as diagonals rather
   * than a grid because that is what chain link is, and a grid reads as a window.
   * Four is the smallest period where the diamonds are still legible at this scale.
   */
  for (let offset = -height; offset < width; offset += 4) {
    for (let step = 0; step < height; step++) {
      canvas.plot(offset + step, 4 + step, 'metal_03');
      canvas.plot(offset + height - step, 4 + step, 'metal_02');
    }
  }
  canvas.hLine(0, height - 1, width, 'metal_01');
  return canvas;
}

/** A section of concrete retaining wall — how anything gets built on a canyon slope. */
function forgeRetainingWall(): PixelCanvas {
  const width = 64;
  const height = 28;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('retaining_wall');

  canvas.fillRect(0, 2, width, height - 2, 'concrete_02');
  canvas.hLine(0, 2, width, 'concrete_04');
  canvas.hLine(0, 3, width, 'concrete_03');
  // Board-form marks and expansion joints: a poured wall's actual texture.
  for (let y = 6; y < height; y += 5) canvas.hLine(0, y, width, 'concrete_01');
  for (let x = 15; x < width; x += 16) canvas.vLine(x, 2, height - 2, 'concrete_00');
  // Weep holes, and staining below them.
  for (let x = 7; x < width; x += 16) {
    canvas.fillRect(x, height - 8, 2, 2, 'ink_02');
    for (let y = height - 6; y < height; y++) {
      if (rng.chance(0.5)) canvas.plot(x + rng.int(0, 1), y, 'concrete_01');
    }
  }
  grain(canvas, rng, 'concrete', 0.05);
  return canvas;
}

// ---------------------------------------------------------------------------
// Surface decals
// ---------------------------------------------------------------------------

/**
 * Ground-level wear, scattered over the surface rather than drawn into the surface
 * tiles.
 *
 * This is the doctrine `roads/road-set.ts` already established and is worth restating,
 * because it is what makes 64 km of road not look like 64 km of one tile: a 32 px
 * surface tile with a distinctive feature in it repeats that feature every two metres,
 * and a road of it reads as a dashed stripe of potholes. Wear as a *decal* scattered at
 * a district's own density is the only version where one stretch can be pristine and
 * the next ruined without new tiles.
 */
function forgeManhole(): PixelCanvas {
  const canvas = new PixelCanvas(22, 12);
  const rng = streamFor('manhole');
  // An ellipse, because a circular cover seen in a side-view's ground plane is one.
  for (let y = 0; y < 12; y++) {
    const half = Math.round(Math.sqrt(Math.max(0, 1 - Math.pow((y - 5.5) / 6, 2))) * 10);
    for (let x = 11 - half; x <= 11 + half; x++) canvas.plot(x, y, 'metal_01');
  }
  for (let y = 2; y < 10; y += 2) canvas.hLine(5, y, 12, 'metal_02');
  canvas.strokeCircle(11, 6, 5, 'metal_00');
  grain(canvas, rng, 'metal', 0.12);
  return canvas;
}

function forgeOilStain(): PixelCanvas {
  const canvas = new PixelCanvas(26, 14);
  const rng = streamFor('oil_stain');
  // Concentric irregular blobs: darkest at the centre, feathering out in the asphalt
  // ramp so the stain reads as soaked-in rather than painted on.
  for (const [radius, colour] of [
    [6, 'asphalt_01'],
    [4, 'asphalt_00'],
    [2, 'ink_02'],
  ] as const) {
    for (let y = 0; y < 14; y++) {
      for (let x = 0; x < 26; x++) {
        const dx = (x - 13) / radius;
        const dy = (y - 7) / (radius * 0.55);
        if (dx * dx + dy * dy > 1) continue;
        if (rng.chance(0.22)) continue;
        canvas.plot(x, y, colour);
      }
    }
  }
  return canvas;
}

function forgeTarSeam(): PixelCanvas {
  const canvas = new PixelCanvas(34, 8);
  const rng = streamFor('tar_seam');
  // A wandering ridge of crack sealant, which is most of what an LA road surface is.
  let y = 4;
  for (let x = 0; x < 34; x++) {
    if (rng.chance(0.3)) y = Math.max(1, Math.min(6, y + rng.int(-1, 1)));
    canvas.plot(x, y, 'ink_01');
    canvas.plot(x, y + 1, 'asphalt_00');
    if (rng.chance(0.4)) canvas.plot(x, y - 1, 'asphalt_01');
  }
  return canvas;
}

function forgeSidewalkCrack(): PixelCanvas {
  const canvas = new PixelCanvas(26, 12);
  const rng = streamFor('sidewalk_crack');
  // A crack with two branches. Branching is what distinguishes a crack from a scratch.
  let y = 6;
  for (let x = 0; x < 26; x++) {
    if (rng.chance(0.35)) y = Math.max(1, Math.min(10, y + rng.int(-1, 1)));
    canvas.plot(x, y, 'sand_00');
    if (rng.chance(0.25)) canvas.plot(x, y + 1, 'sand_01');
    if (x % 9 === 4) {
      for (let step = 1; step < 4; step++) {
        canvas.plot(x + step, y + step, 'sand_00');
      }
    }
  }
  return canvas;
}

function forgeGrate(): PixelCanvas {
  const canvas = new PixelCanvas(20, 12);
  /*
   * Inset by a pixel on every side, like every other decal in the set. That is the road
   * set's own rule — a decal is a thing *on* the road, not a thing that has to join
   * anything — and it is also what makes a grate read as *set into* the paving rather
   * than as a sticker laid on top of it: the pavement shows around the frame.
   */
  canvas.fillRect(1, 1, 18, 10, 'metal_01');
  canvas.hLine(1, 1, 18, 'metal_03');
  canvas.hLine(1, 10, 18, 'metal_00');
  canvas.vLine(1, 1, 10, 'metal_02');
  canvas.vLine(18, 1, 10, 'metal_00');
  // The bars, and the dark between them.
  for (let x = 3; x < 17; x += 3) canvas.fillRect(x, 3, 2, 6, 'ink_01');
  return canvas;
}

function forgeGumSpots(): PixelCanvas {
  const canvas = new PixelCanvas(20, 10);
  const rng = streamFor('gum_spots');
  // Small pale discs. Absurdly minor, and the thing that makes a pavement look walked on.
  for (let spot = 0; spot < 9; spot++) {
    const x = rng.int(1, 18);
    const y = rng.int(1, 8);
    canvas.plot(x, y, 'neutral_05');
    if (rng.chance(0.5)) canvas.plot(x + 1, y, 'neutral_04');
    if (rng.chance(0.3)) canvas.plot(x, y + 1, 'neutral_04');
  }
  return canvas;
}

function forgeLeafLitter(): PixelCanvas {
  const canvas = new PixelCanvas(26, 12);
  const rng = streamFor('leaf_litter');
  // Dead frond litter under a palm — one of the few things that genuinely accumulates
  // on a Los Angeles pavement.
  for (let leaf = 0; leaf < 12; leaf++) {
    const x = rng.int(1, 23);
    const y = rng.int(1, 10);
    const length = rng.int(2, 5);
    const colour = rng.pick(['dry_grass_01', 'dry_grass_02', 'wood_03']);
    for (let step = 0; step < length; step++) {
      canvas.plot(x + step, y + (rng.chance(0.3) ? 1 : 0), colour);
    }
  }
  return canvas;
}

// ---------------------------------------------------------------------------

/**
 * Everything this generator produces, keyed by path under `assets/environment/`.
 *
 * The palms come in three sway frames each. The base frame carries no suffix, so a
 * consumer that knows nothing about sway (the atlas builder, the validator, an area
 * that only wants a still palm) sees an ordinary asset and the frames are additive.
 */
export function forgeHollywoodProps(): Map<string, PixelCanvas> {
  const props = new Map<string, PixelCanvas>([
    ['hollywood/streetlight_01.png', forgeStreetlight()],
    ['hollywood/streetlight_glow_01.png', forgeStreetlightGlow()],
    ['hollywood/marquee_sign_01.png', forgeMarqueeSign()],
    ['hollywood/marquee_sign_glow_01.png', forgeMarqueeSignGlow()],
    ['hollywood/billboard_01.png', forgeBillboard()],

    ['hollywood/hedge_01.png', forgeHedge()],
    ['hollywood/bougainvillea_01.png', forgeBougainvillea()],
    ['hollywood/scrub_01.png', forgeScrub()],
    ['hollywood/planter_01.png', forgePlanter()],

    ['hollywood/bus_shelter_01.png', forgeBusShelter()],
    ['hollywood/kiosk_01.png', forgeKiosk()],
    ['hollywood/bench_01.png', forgeBench()],
    ['hollywood/bin_01.png', forgeBin()],
    ['hollywood/hydrant_01.png', forgeHydrant()],
    ['hollywood/parking_meter_01.png', forgeParkingMeter()],
    ['hollywood/news_boxes_01.png', forgeNewsBoxes()],
    ['hollywood/mailbox_01.png', forgeMailbox()],
    ['hollywood/traffic_signal_01.png', forgeTrafficSignal()],
    ['hollywood/traffic_signal_lens_red_01.png', forgeSignalLens(0)],
    ['hollywood/traffic_signal_lens_amber_01.png', forgeSignalLens(1)],
    ['hollywood/traffic_signal_lens_green_01.png', forgeSignalLens(2)],
    ['hollywood/traffic_signal_bloom_red_01.png', forgeSignalBloom(0)],
    ['hollywood/traffic_signal_bloom_amber_01.png', forgeSignalBloom(1)],
    ['hollywood/traffic_signal_bloom_green_01.png', forgeSignalBloom(2)],
    ['hollywood/chainlink_01.png', forgeChainlink()],
    ['hollywood/retaining_wall_01.png', forgeRetainingWall()],

    ['hollywood/manhole_01.png', forgeManhole()],
    ['hollywood/oil_stain_01.png', forgeOilStain()],
    ['hollywood/tar_seam_01.png', forgeTarSeam()],
    ['hollywood/sidewalk_crack_01.png', forgeSidewalkCrack()],
    ['hollywood/grate_01.png', forgeGrate()],
    ['hollywood/gum_spots_01.png', forgeGumSpots()],
    ['hollywood/leaf_litter_01.png', forgeLeafLitter()],
  ]);

  for (const variant of [1, 2] as const) {
    for (const [frame, swayPx] of PALM_SWAY_FRAMES.entries()) {
      const suffix = frame === 0 ? '' : `_sway_0${frame}`;
      props.set(`hollywood/palm_0${variant}${suffix}.png`, forgeHollywoodPalm(variant, swayPx));
    }
  }

  return props;
}

/**
 * Sway offsets, in native pixels, one per baked palm frame.
 *
 * Three frames, and the client cycles them `0, 1, 0, 2` — a four-step sway that
 * returns to rest twice per cycle, which is what a frond crown in a breeze actually
 * does. Frame 0 has zero offset and is the still palm, so an area that ignores sway
 * entirely gets the correct-looking tree.
 */
export const PALM_SWAY_FRAMES: readonly number[] = Object.freeze([0, 3, -3]);

/** Geometry the set is built on, exported so tests and the client agree. */
export const HOLLYWOOD_PROPS = Object.freeze({
  streetlight: STREETLIGHT_PX,
  signalHead: SIGNAL_HEAD_PX,
  marqueeSign: MARQUEE_SIGN_PX,
  palmSwayFrames: PALM_SWAY_FRAMES,
});
