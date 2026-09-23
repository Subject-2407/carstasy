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

import { AUTHORED_ART_SCALE, PIXELS_PER_METER, SIGNAL_HEAD_PX } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { grain } from '../shapes.js';
import { forgePalmCanvas } from './palm.js';

/**
 * Metres to whole native pixels.
 *
 * Street furniture is measured in centimetres in the real world — a bench seat is 45 cm
 * off the pavement, a hydrant bonnet is 80 — so every size below is a length. They used
 * to be pixel counts chosen by eye against a 32 px/m world, drawn onto a canvas with
 * `AUTHORED_ART_SCALE` so the *sizes* came out right and the detail stayed at half the
 * resolution of everything around it. That bridge is gone for everything drawn here:
 * these are drawn at `PIXELS_PER_METER`, which is twice the linear detail and is why a
 * bin is now made of wire rather than of a two-pixel lattice.
 */
const m = (metres: number): number => Math.round(metres * PIXELS_PER_METER);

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
  width: 96,
  height: 304,
  /** Centre column: the post. */
  postX: 48,
  /** Row the acorn lantern's centre sits on. */
  crownY: 40,
  /** Rows and columns of the two bracket globes. */
  globeY: 96,
  globeOffsetX: 30,
  /** Radius of a bracket globe and of the acorn's glass. */
  globeRadius: 10,
});

/**
 * The Hollywood Boulevard streetlight: a fluted cast-iron post, two scrolled brackets
 * with globe lanterns, and an acorn lantern on top. Four and three-quarter metres to the
 * finial, which is what a period pedestrian-scale standard actually stands.
 *
 * Deliberately nothing like `roads/road-set.ts`'s `street_01`, which is a plain post with
 * an arm reaching out over the carriageway — a galvanised cobra head, right for an
 * ordinary street and wrong for this one. The differences that carry the character are
 * the ones worth the pixels: a *stepped plinth* rather than a flat flange, *flutes* down
 * the shaft, brackets that curl instead of jutting, and warm globes at head height rather
 * than one cold lens pointed at the road.
 *
 * Drawn at `PIXELS_PER_METER` rather than through `AUTHORED_ART_SCALE`, and the flutes
 * are the reason. A flute is a groove about two centimetres across; at the authored scale
 * that was one drawing pixel, rasterised as a two-pixel block — so the shaft came out as
 * a ladder of hard stripes rather than as a fluted column. At this resolution a flute is
 * a shadow line with a lit edge beside it, which is what it is.
 *
 * The lantern glass is in the unlit end of the `light_head` ramp, exactly as the generic
 * fitting's lens is, so both light by the same runtime mechanism (invariant 7).
 */
function forgeStreetlight(): PixelCanvas {
  const { width, height, postX, crownY, globeY, globeOffsetX, globeRadius } = STREETLIGHT_PX;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('streetlight');

  // Stepped plinth: three courses, each narrower and shorter than the one below it.
  const plinth: readonly [number, number][] = [
    [m(0.52), m(0.16)],
    [m(0.4), m(0.14)],
    [m(0.3), m(0.2)],
  ];
  let plinthY = height;
  for (const [plinthWidth, plinthHeight] of plinth) {
    plinthY -= plinthHeight;
    const left = postX - Math.floor(plinthWidth / 2);
    for (let i = 0; i < plinthWidth; i++) {
      const across = i / (plinthWidth - 1);
      canvas.fillRect(left + i, plinthY, 1, plinthHeight, across < 0.3 ? 'metal_03' : across < 0.72 ? 'metal_02' : 'metal_00');
    }
    // The top arris of each course, and the shadow the course above throws on it.
    canvas.hLine(left, plinthY, plinthWidth, 'metal_04');
    canvas.hLine(left, plinthY + 1, plinthWidth, 'metal_02');
  }

  /*
   * The shaft, fluted. Eight flutes around a tapering column: each is a shadow groove
   * with a lit arris on its left, and the whole set is shaded across the shaft so the
   * flutes on the dark side fall away. This is what a two-pixel-wide post could only
   * gesture at.
   */
  const shaftTop = crownY + m(0.35);
  const shaftBase = m(0.22);
  const shaftHead = m(0.15);
  for (let y = shaftTop; y < plinthY; y++) {
    const through = (y - shaftTop) / (plinthY - shaftTop);
    const thickness = Math.round(shaftHead + (shaftBase - shaftHead) * through);
    const left = postX - Math.floor(thickness / 2);
    for (let i = 0; i < thickness; i++) {
      const across = i / (thickness - 1);
      const body = across < 0.2 ? 'metal_01' : across < 0.5 ? 'metal_03' : across < 0.82 ? 'metal_02' : 'metal_00';
      // Eight flutes: a groove wherever the phase crosses, darkened a step.
      const flute = Math.round(across * 8) !== Math.round((across - 0.06) * 8);
      canvas.plot(left + i, y, flute ? 'metal_00' : body);
    }
  }

  // Collar rings where a real post's castings join: a torus with a lit top and a shadow.
  for (const collarY of [plinthY - m(0.7), plinthY - m(1.55)]) {
    const collar = m(0.3);
    canvas.fillRect(postX - collar / 2, collarY, collar, m(0.09), 'metal_03');
    canvas.hLine(postX - collar / 2, collarY, collar, 'metal_05');
    canvas.hLine(postX - collar / 2, collarY + m(0.09), collar, 'metal_00');
  }

  /*
   * The brackets. Each is a quarter-circle of iron curling up and out from the shaft to a
   * globe — an arc rather than a straight arm, because the curl is the whole difference
   * between this and the generic fitting. Three pixels through, with its own lit edge.
   */
  for (const side of [-1, 1] as const) {
    const steps = m(0.7);
    for (let step = 0; step <= steps; step++) {
      const through = step / steps;
      const x = postX + side * Math.round(through * globeOffsetX);
      const y = globeY + m(0.42) - Math.round(Math.sin(through * Math.PI * 0.5) * m(0.42));
      canvas.fillRect(x, y, 1, m(0.07), 'metal_02');
      canvas.plot(x, y, 'metal_04');
      canvas.plot(x, y + m(0.07), 'metal_00');
    }
    // A scroll curl under the bracket's outer end — now a curl rather than two pixels.
    for (let step = 0; step <= m(0.22); step++) {
      const t = step / m(0.22);
      const angle = t * Math.PI * 1.5;
      const r = m(0.13) * (1 - t * 0.55);
      canvas.plot(
        postX + side * (globeOffsetX - m(0.16)) + Math.round(Math.cos(angle) * r) * side,
        globeY + m(0.3) + Math.round(Math.sin(angle) * r),
        'metal_03',
      );
    }

    // The globe: a lantern in the unlit warm ramp, on a small collar, with a highlight
    // where the glass catches the sky.
    const globeX = postX + side * globeOffsetX;
    canvas.fillCircle(globeX, globeY, globeRadius, 'light_head_00');
    canvas.strokeCircle(globeX, globeY, globeRadius, 'metal_04');
    canvas.fillCircle(globeX - m(0.05), globeY - m(0.06), m(0.05), 'metal_03');
    canvas.fillRect(globeX - m(0.1), globeY + globeRadius - 1, m(0.2), m(0.08), 'metal_03');
    canvas.fillRect(globeX - m(0.05), globeY - globeRadius - m(0.07), m(0.1), m(0.08), 'metal_04');
  }

  /*
   * The acorn lantern on top: a tapered glass body under a finial cap, with the ribs a
   * cast lantern has. Drawn as a profile so the silhouette is a dome rather than a box.
   */
  const acornTop = crownY - m(0.2);
  const acornDepth = m(0.5);
  for (let row = 0; row < acornDepth; row++) {
    const through = row / (acornDepth - 1);
    // Wide at the shoulder, tapering below and tucked in at the very top.
    const half = Math.round(Math.sin((0.25 + through * 0.65) * Math.PI) * m(0.17));
    canvas.fillRect(acornTopX(postX, half), acornTop + row, half * 2 + 1, 1, 'light_head_00');
    if (row % m(0.09) === 0) canvas.fillRect(acornTopX(postX, half), acornTop + row, half * 2 + 1, 1, 'metal_02');
  }
  // Ribs down the glass, the cage a period lantern actually has.
  for (const offset of [-m(0.11), 0, m(0.11)]) {
    canvas.fillRect(postX + offset, acornTop + m(0.06), 1, acornDepth - m(0.1), 'metal_03');
  }
  // The gallery under it and the cap and finial over it.
  canvas.fillRect(postX - m(0.22), acornTop + acornDepth, m(0.44), m(0.07), 'metal_03');
  canvas.hLine(postX - m(0.22), acornTop + acornDepth, m(0.44), 'metal_05');
  for (let row = 0; row < m(0.14); row++) {
    const half = m(0.19) - Math.round((row / m(0.14)) * m(0.12));
    canvas.fillRect(postX - half, acornTop - m(0.14) + row, half * 2 + 1, 1, 'metal_03');
  }
  canvas.fillRect(postX - 1, acornTop - m(0.24), 3, m(0.11), 'metal_04');
  canvas.fillCircle(postX, acornTop - m(0.26), m(0.04), 'metal_05');

  grain(canvas, rng, 'metal', 0.02);
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Left edge of an acorn row of half-width `half`, centred on the post. */
function acornTopX(postX: number, half: number): number {
  return postX - half;
}

/**
 * The streetlight's emissive overlay: the three lamps and nothing else.
 *
 * Same canvas, same origin, so the client draws it over the fitting at the identical
 * position and only has to decide its alpha. Drawn in the *lit* end of the same ramp the
 * fitting's glass uses, brightest at each lamp's centre and falling off in discrete steps
 * — a hard-edged halo, because a soft one would need partial alpha and partial alpha is
 * what the pixel contract forbids (invariant 8).
 */
function forgeStreetlightGlow(): PixelCanvas {
  const { width, height, postX, crownY, globeY, globeOffsetX, globeRadius } = STREETLIGHT_PX;
  const canvas = new PixelCanvas(width, height);

  const halo = (cx: number, cy: number, radius: number): void => {
    canvas.fillCircle(cx, cy, radius + m(0.14), 'light_head_01');
    canvas.fillCircle(cx, cy, radius + m(0.06), 'light_head_02');
    canvas.fillCircle(cx, cy, radius, 'light_head_03');
  };

  halo(postX + globeOffsetX, globeY, globeRadius);
  halo(postX - globeOffsetX, globeY, globeRadius);
  halo(postX, crownY, m(0.15));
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
  const canvas = new PixelCanvas(width, height, AUTHORED_ART_SCALE);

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
  const canvas = new PixelCanvas(width, height, AUTHORED_ART_SCALE);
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
 * The poster on a roadside billboard, and why it is abstract.
 *
 * A board is about four and a half metres across at this scale, which is 288 pixels —
 * plenty of room for a picture, and not nearly enough for *lettering*. Legible type at
 * this size is not legible; it is a smear that the eye reads as damage. So a poster here
 * is a composition rather than an advertisement: a field, a large form over it, an
 * accent, and a block of bars where the copy would be.
 *
 * The bars are the part that does the work. Nothing else in the frame is a stack of
 * short horizontal rules, so the eye files it as text without ever trying to read it —
 * the same reason a distant building's windows read as windows at four pixels each.
 *
 * It also has to be *designed*, not random. Three colours pulled at random from the
 * palette look like a fault; an advertisement's colours agree with each other, which is
 * what the scheme table is for.
 */
interface PosterScheme {
  /** The ground the whole poster sits on. */
  field: string;
  /** The large form over it. */
  block: string;
  /** A small, louder shape — the thing the poster is actually shouting. */
  accent: string;
  /** What the copy is set in. Has to hold against `field` *and* `block`. */
  type: string;
}

const POSTER_SCHEMES: readonly PosterScheme[] = Object.freeze([
  { field: 'paint_red_01', block: 'white_01', accent: 'paint_amber_03', type: 'ink_01' },
  { field: 'paint_blue_01', block: 'paint_amber_03', accent: 'white_02', type: 'ink_00' },
  { field: 'white_01', block: 'paint_red_02', accent: 'ink_02', type: 'ink_01' },
  { field: 'paint_violet_01', block: 'paint_amber_02', accent: 'white_01', type: 'ink_00' },
  { field: 'ink_02', block: 'paint_amber_03', accent: 'paint_red_02', type: 'white_01' },
  { field: 'paint_green_01', block: 'white_00', accent: 'paint_amber_03', type: 'ink_01' },
  { field: 'paint_exotic_02', block: 'white_01', accent: 'paint_violet_02', type: 'ink_00' },
  { field: 'paint_earth_03', block: 'paint_red_01', accent: 'paint_amber_03', type: 'ink_01' },
]);

/** The four layouts a poster may be built on. */
type PosterKind = 'split' | 'diagonal' | 'bands' | 'rings';

/**
 * A block of "copy": a headline rule and two shorter lines under it.
 *
 * Drawn in the scheme's own `type` colour rather than in a neutral, because the one
 * thing that makes a poster look like a mock-up is copy that does not belong to the
 * design around it.
 */
function drawPosterType(
  canvas: PixelCanvas,
  x: number,
  y: number,
  width: number,
  colourId: string,
): void {
  const headline = Math.max(3, Math.round(width * 0.1));
  canvas.fillRect(x, y, width, headline, colourId);
  const rule = Math.max(2, Math.round(headline * 0.4));
  canvas.fillRect(x, y + headline + rule, Math.round(width * 0.72), rule, colourId);
  canvas.fillRect(x, y + headline + rule * 3, Math.round(width * 0.48), rule, colourId);
}

/**
 * One poster, filling the plate it is given.
 *
 * Everything is a fraction of the plate, so the same four layouts serve a board of any
 * size — which is the point of drawing them rather than encoding them, and what stops
 * this needing a redraw the next time a board changes size.
 */
function drawPoster(
  canvas: PixelCanvas,
  bounds: { x: number; y: number; width: number; height: number },
  scheme: PosterScheme,
  kind: PosterKind,
): void {
  const { x, y, width: w, height: h } = bounds;
  canvas.fillRect(x, y, w, h, scheme.field);

  switch (kind) {
    case 'split': {
      // A field split two to one, with a disc straddling the seam.
      const seam = Math.round(w * 0.58);
      canvas.fillRect(x + seam, y, w - seam, h, scheme.block);
      canvas.fillCircle(x + seam, y + Math.round(h * 0.46), Math.round(h * 0.33), scheme.accent);
      drawPosterType(canvas, x + Math.round(w * 0.06), y + Math.round(h * 0.52), Math.round(w * 0.4), scheme.type);
      return;
    }

    case 'diagonal': {
      // A raked band corner to corner — the one layout with any movement in it.
      const thickness = Math.round(h * 0.34);
      for (let step = 0; step <= w; step++) {
        const top = Math.round(h * 0.78 - (step / w) * h * 0.62);
        canvas.fillRect(x + step, y + top, 1, thickness, scheme.block);
      }
      canvas.fillRect(x, y, w, Math.max(2, Math.round(h * 0.1)), scheme.accent);
      drawPosterType(canvas, x + Math.round(w * 0.55), y + Math.round(h * 0.56), Math.round(w * 0.38), scheme.type);
      return;
    }

    case 'bands': {
      // Vertical bands of unequal width, with one block laid across them.
      const widths = [0.08, 0.14, 0.06, 0.2, 0.1, 0.16];
      let cursor = x;
      widths.forEach((fraction, index) => {
        const band = Math.round(w * fraction);
        if (index % 2 === 0) canvas.fillRect(cursor, y, band, h, scheme.block);
        cursor += band;
      });
      canvas.fillRect(
        x + Math.round(w * 0.46),
        y + Math.round(h * 0.18),
        Math.round(w * 0.46),
        Math.round(h * 0.28),
        scheme.accent,
      );
      drawPosterType(canvas, x + Math.round(w * 0.46), y + Math.round(h * 0.56), Math.round(w * 0.42), scheme.type);
      return;
    }

    case 'rings': {
      // Concentric discs, off to one side. Reads as a sun, a target or a record,
      // depending on the colours, which is exactly as specific as it should be.
      const centreX = x + Math.round(w * 0.71);
      const centreY = y + Math.round(h * 0.5);
      const radius = Math.round(h * 0.42);
      canvas.fillCircle(centreX, centreY, radius, scheme.block);
      canvas.fillCircle(centreX, centreY, Math.round(radius * 0.66), scheme.field);
      canvas.fillCircle(centreX, centreY, Math.round(radius * 0.34), scheme.accent);
      drawPosterType(canvas, x + Math.round(w * 0.07), y + Math.round(h * 0.34), Math.round(w * 0.36), scheme.type);
      return;
    }
  }
}

/**
 * A roadside billboard: a poster on a lattice column, with the lamps that light it.
 *
 * ## Taller, and drawn at 64 px/m
 *
 * It was 2.75 m by 4.25 — a plate the size of a garage door on a post, which is why it
 * never read as a billboard from the street. A board is now 4.5 m across, on a mast that
 * stands the top of its surround 7 m up, which is a real junior bulletin and stands clear
 * of the shopfronts — the poster sits above the first-floor windows rather than
 * alongside them, which is most of the difference between a billboard and a shop sign.
 *
 * The plate grew with the post rather than the post alone, the first time this was drawn
 * taller. A taller mast under the same 2.2 m plate is not a bigger billboard, it is a
 * lamppost with a poster near the top.
 *
 * ## The mast has run out of the margin that bought it, twice over now
 *
 * A prop on the far pavement is drawn *upward* from a ground row measured off the bottom
 * HUD, so a tall one simply leaves the screen — and this one now does, in one specific
 * case. At 5.4 m the poster's top edge landed about four rows inside an ordinary
 * maximised **windowed** browser (not fullscreen; call it 1920 x 950 of usable page),
 * which was already the board standing as tall as that frame allowed. Two requests for a
 * taller mast since then have taken the total to 7 m — 5.4 -> 6 -> 7 — with nowhere left
 * to put the extra height each time, so the top of the sign now crops noticeably (close
 * to a fifth of it) in that specific, narrow case: a windowed browser sized close to its
 * practical minimum. Fullscreen, or any window taller than about 1100 px of usable page,
 * still shows the whole thing; only the tightest ordinary window pays for the taller
 * mast, and it keeps paying more each time this grows. If that turns out to matter, the
 * fix is to spend some of the 2.45 m plate back rather than the mast, since the plate is
 * what actually used up the margin the first time this changed — the mast has been
 * spending a balance it does not have ever since.
 *
 * ## And it has something on it
 *
 * The plate used to be blank — a neutral rectangle, on the reasoning that the poster is
 * a decal chosen per region and per event and one board should serve every campaign
 * (SRS §43.1). That is the right *architecture* and it was the wrong thing to ship,
 * because no decal system exists yet and what the player actually saw was a blank grey
 * board on every corner. Four boards with four designed posters is a data-shaped answer
 * to the same problem: the scatter picks between them, and a decal system can still
 * replace the face later without touching the structure.
 */
const BILLBOARD_PX = Object.freeze({
  width: m(4.5),
  height: m(7),
  /** The poster plate, inside its surround. */
  boardHeight: m(2.45),
});

function forgeBillboard(variant: number): PixelCanvas {
  const { width, height, boardHeight } = BILLBOARD_PX;
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor(`billboard_${variant}`);
  const centreX = Math.floor(width / 2);

  const surround = m(0.08);
  const boardBottom = boardHeight;

  // The surround: a moulded frame, which is what dates a board to this boulevard rather
  // than to a motorway.
  canvas.fillRect(0, 0, width, boardHeight, 'ui_02');
  canvas.hLine(0, 0, width, 'ui_04');
  canvas.hLine(0, boardHeight - 1, width, 'ui_00');
  for (let x = 0; x < width; x += m(0.14)) canvas.vLine(x, 0, surround, 'ui_04');

  drawPoster(
    canvas,
    {
      x: surround,
      y: surround,
      width: width - surround * 2,
      height: boardHeight - surround * 2,
    },
    POSTER_SCHEMES[variant % POSTER_SCHEMES.length] as PosterScheme,
    (['split', 'diagonal', 'bands', 'rings'] as const)[variant % 4] as PosterKind,
  );

  /*
   * One central monopole, rather than two legs. It is how a bulletin of this size is
   * actually carried, and the outriggers below are what stop a 4.5 m plate on a 0.3 m
   * post reading as a lollipop.
   */
  const columnWidth = m(0.3);
  const columnX = centreX - Math.floor(columnWidth / 2);
  for (let i = 0; i < columnWidth; i++) {
    const across = i / (columnWidth - 1);
    canvas.fillRect(
      columnX + i,
      boardBottom,
      1,
      height - boardBottom,
      across < 0.2 ? 'metal_04' : across < 0.6 ? 'metal_02' : 'metal_00',
    );
  }
  // Flange joints up the pole — a monopole is shipped in sections and bolted together,
  // and the joints are the only thing that gives a plain tube its height.
  for (let y = boardBottom + m(1.2); y < height - m(0.4); y += m(1.6)) {
    canvas.fillRect(columnX - m(0.03), y, columnWidth + m(0.06), m(0.06), 'metal_03');
    canvas.hLine(columnX - m(0.03), y, columnWidth + m(0.06), 'metal_04');
  }
  canvas.fillRect(centreX - m(0.32), height - m(0.12), m(0.64), m(0.12), 'concrete_02');
  canvas.hLine(centreX - m(0.32), height - m(0.12), m(0.64), 'concrete_04');

  // Outriggers from the column out to the board's ends, so the plate is carried rather
  // than balanced.
  for (const side of [-1, 1] as const) {
    canvas.line(
      centreX + side * Math.floor(columnWidth / 2),
      boardBottom + m(0.7),
      centreX + side * (centreX - m(0.2)),
      boardBottom,
      'metal_01',
    );
  }

  // The lamps that light the face at night — fittings only, lit at runtime (invariant 7).
  for (let lampX = m(0.35); lampX < width - m(0.35); lampX += m(1.1)) {
    canvas.fillRect(lampX, boardBottom + m(0.03), m(0.22), m(0.07), 'metal_03');
    canvas.hLine(lampX + m(0.02), boardBottom - m(0.02), m(0.18), 'light_head_00');
    // The little gooseneck arm each one hangs off.
    canvas.vLine(lampX + m(0.1), boardBottom + m(0.1), m(0.14), 'metal_02');
  }

  /*
   * No `grain` pass. Every other panel in this file gets one, and this is the one that
   * must not: `grain` speckles every opaque pixel it finds with tones from one ramp, and
   * run over a finished poster it puts grey-blue flecks across a flat red field. A
   * printed billboard is freshly pasted vinyl; the structure carrying it is what ages,
   * and that is drawn in its own tones above.
   */
  void rng;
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
  /*
   * Sized in metres now that `palm.ts` draws at `PIXELS_PER_METER` rather than at the
   * authored 32. The numbers here were 72 x 248 px, which *was* about 2.2 m by 7.8 m
   * while the canvas rasterised at twice its drawing space — and became 1.1 m by 3.9 m
   * the moment it stopped. A boulevard Washingtonia is nine metres to the crown.
   */
  return forgePalmCanvas(streamFor(`palm_${variant}`), {
    widthPx: m(5),
    heightPx: leaning ? m(8.6) : m(9.2),
    crownYPx: leaning ? m(1.1) : m(0.95),
    // Opposite leans, so a row of alternating variants reads as a boulevard rather
    // than as a comb of identical trees.
    leanPx: leaning ? -m(0.7) : m(0.55),
    frondCount: 11,
    reachPx: m(2.2),
    swayPx,
  });
}

/** A clipped hedge: the residential district's boundary of choice. 1.5 m by 90 cm. */
function forgeHedge(): PixelCanvas {
  const width = m(1.5);
  const height = m(0.9);
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('hedge');

  /*
   * A flat clipped top and a ragged face. The body is built out of overlapping tufts
   * rather than a fill with noise over it — at 96 px across, a rectangle speckled with
   * two greens is a rectangle, and what makes privet read as privet is that its surface
   * is made of small round masses catching light on top and going dark underneath.
   */
  const crown = m(0.12);
  canvas.fillRect(0, crown, width, height - crown, 'foliage_01');
  for (let i = 0; i < 90; i++) {
    const cx = rng.int(0, width - 1);
    const cy = rng.int(crown, height - 1);
    const radius = rng.int(m(0.04), m(0.1));
    const lit = cy < height * 0.45;
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        const top = dy < -radius * 0.2;
        canvas.plot(x, y, top ? (lit ? 'foliage_04' : 'foliage_03') : lit ? 'foliage_02' : 'foliage_00');
      }
    }
  }
  // The clipped line across the top, and the few shoots that have grown past it.
  canvas.hLine(0, crown, width, 'foliage_04');
  canvas.hLine(0, crown + 1, width, 'foliage_03');
  for (let x = 0; x < width; x++) {
    if (!rng.chance(0.14)) continue;
    const shoot = rng.int(1, m(0.09));
    canvas.fillRect(x, crown - shoot, 1, shoot, 'foliage_03');
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Bougainvillea: a mound of foliage with flower clusters through it. 1.25 m by 1.45. */
function forgeBougainvillea(): PixelCanvas {
  const width = m(1.25);
  const height = m(1.45);
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('bougainvillea');
  const centreX = Math.floor(width / 2);
  const top = m(0.14);

  // A mound: rows widening toward the base, with a ragged edge rather than a clean arc.
  for (let y = top; y < height; y++) {
    const through = (y - top) / (height - top - 1);
    const half = Math.round(Math.sin(Math.pow(through, 0.5) * Math.PI * 0.5) * (width / 2 - 1));
    for (let x = centreX - half; x <= centreX + half; x++) {
      if (rng.chance(0.06)) continue;
      // Lit on the upper left, in shadow on the lower right: the mass needs a light
      // direction or it is a green blob whatever the noise does.
      const lit = (y - top) / height + Math.abs(x - centreX) / width < 0.55;
      canvas.plot(x, y, lit ? (rng.chance(0.4) ? 'foliage_04' : 'foliage_03') : rng.chance(0.4) ? 'foliage_01' : 'foliage_00');
    }
  }

  /*
   * Flower clusters, in the warm accent ramp — the one plant in Los Angeles that is
   * genuinely magenta, and the reason this is a separate prop from the hedge. Drawn as
   * *clusters* of four to nine bracts rather than single pixels: scattered pixels read as
   * noise over the leaves, and bougainvillea flowers in clumps.
   */
  for (let attempt = 0; attempt < 26; attempt++) {
    const cx = rng.int(m(0.06), width - m(0.06));
    const cy = rng.int(top + m(0.06), height - m(0.1));
    if (!canvas.isOpaque(cx, cy)) continue;
    const spread = rng.int(m(0.05), m(0.12));
    for (let i = 0; i < rng.int(5, 12); i++) {
      const x = cx + rng.int(-spread, spread);
      const y = cy + rng.int(-spread, spread);
      if (!canvas.isOpaque(x, y)) continue;
      canvas.plot(x, y, rng.chance(0.55) ? 'ui_accent_01' : 'ui_accent_02');
      if (rng.chance(0.4)) canvas.plot(x + 1, y, 'ui_accent_00');
      if (rng.chance(0.3)) canvas.plot(x, y + 1, 'ui_accent_03');
    }
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Dry canyon brush: sparse, low, and the colour of a Los Angeles summer. */
function forgeScrub(): PixelCanvas {
  const width = m(1.05);
  const height = m(0.62);
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('scrub');

  for (let clump = 0; clump < 7; clump++) {
    const cx = rng.int(m(0.1), width - m(0.1));
    const clumpHeight = rng.int(m(0.2), height - m(0.06));
    // Individual stems fanning from a base, rather than a speckled triangle. At this
    // resolution a stem is a line a pixel wide and two dozen of them are a bush.
    for (let stem = 0; stem < rng.int(7, 14); stem++) {
      const lean = rng.int(-m(0.12), m(0.12));
      const stemHeight = Math.round(clumpHeight * (0.5 + rng.nextFloat() * 0.5));
      for (let i = 0; i < stemHeight; i++) {
        const t = i / Math.max(1, stemHeight - 1);
        const x = cx + Math.round(lean * t * t);
        const y = height - 1 - i;
        canvas.plot(x, y, t > 0.7 ? 'dry_grass_02' : t > 0.35 ? 'dry_grass_01' : 'foliage_01');
        if (rng.chance(0.25)) canvas.plot(x + rng.int(-1, 1), y, 'dry_grass_01');
      }
    }
  }
  return canvas;
}

/** A concrete street planter with a small tree in it. 1.2 m by 1.4. */
function forgePlanter(): PixelCanvas {
  const width = m(1.2);
  const height = m(1.4);
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('planter');
  const centreX = Math.floor(width / 2);

  const boxDepth = m(0.45);
  const boxTop = height - boxDepth;
  // The box, shaded across its width so it is a solid rather than a rectangle.
  for (let x = m(0.04); x < width - m(0.04); x++) {
    const across = (x - m(0.04)) / (width - m(0.08));
    canvas.fillRect(x, boxTop, 1, boxDepth, across < 0.12 ? 'concrete_04' : across < 0.7 ? 'concrete_02' : 'concrete_01');
  }
  // A coping that oversails the box, which is what stops it reading as a crate.
  canvas.fillRect(0, boxTop, width, m(0.07), 'concrete_03');
  canvas.hLine(0, boxTop, width, 'concrete_05');
  canvas.hLine(0, boxTop + m(0.07), width, 'concrete_00');
  // A recessed panel on the face, and the plinth under it.
  canvas.fillRect(m(0.16), boxTop + m(0.16), width - m(0.32), m(0.18), 'concrete_01');
  canvas.hLine(m(0.16), boxTop + m(0.16), width - m(0.32), 'concrete_00');
  canvas.hLine(m(0.16), boxTop + m(0.34), width - m(0.32), 'concrete_04');
  canvas.fillRect(m(0.02), height - m(0.06), width - m(0.04), m(0.06), 'concrete_01');

  // Soil, and the trunk standing in it.
  canvas.fillRect(m(0.1), boxTop + m(0.07), width - m(0.2), m(0.06), 'dirt_01');
  const trunkTop = boxTop - m(0.42);
  for (let y = trunkTop; y < boxTop + m(0.08); y++) {
    const t = (y - trunkTop) / (boxTop + m(0.08) - trunkTop);
    const thickness = Math.max(2, Math.round(m(0.05) + t * m(0.04)));
    canvas.fillRect(centreX - (thickness >> 1), y, thickness, 1, 'wood_02');
    canvas.plot(centreX - (thickness >> 1), y, 'wood_03');
    canvas.plot(centreX - (thickness >> 1) + thickness - 1, y, 'wood_00');
  }

  /*
   * A small round crown, built from overlapping leaf masses like the hedge. A filled
   * ellipse speckled with two greens is a green ellipse; what makes a canopy is a dozen
   * small clumps, each lit on its own top edge.
   */
  const crownY = trunkTop - m(0.1);
  for (let i = 0; i < 40; i++) {
    const angle = rng.nextFloat() * Math.PI * 2;
    const spread = rng.nextFloat();
    const cx = centreX + Math.round(Math.cos(angle) * spread * m(0.5));
    const cy = crownY - Math.round(Math.sin(angle) * spread * m(0.34)) - m(0.1);
    const radius = rng.int(m(0.05), m(0.12));
    for (let y = cy - radius; y <= cy + radius; y++) {
      for (let x = cx - radius; x <= cx + radius; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > radius * radius) continue;
        canvas.plot(x, y, dy < -radius * 0.25 ? 'foliage_04' : dy < radius * 0.4 ? 'foliage_03' : 'foliage_01');
      }
    }
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

// ---------------------------------------------------------------------------
// Street furniture
// ---------------------------------------------------------------------------

/**
 * A bus shelter: glazed sides, an advertising panel and a bench under a flat roof.
 * 3.6 m by 2.5 — head height plus a roof, rather than the 1.8 m it used to be.
 */
function forgeBusShelter(): PixelCanvas {
  const width = m(3.6);
  const height = m(2.5);
  const canvas = new PixelCanvas(width, height);

  // Roof, cantilevered past the frame at both ends, with a fascia under its front edge.
  const roof = m(0.14);
  canvas.fillRect(0, 0, width, roof, 'metal_02');
  canvas.hLine(0, 0, width, 'metal_04');
  canvas.fillRect(0, roof, width, m(0.05), 'metal_00');

  // Uprights, round-section: lit edge, body, shadow edge.
  const post = m(0.09);
  for (const x of [m(0.12), width - m(0.12) - post]) {
    canvas.fillRect(x, roof, post, height - roof, 'metal_02');
    canvas.vLine(x, roof, height - roof, 'metal_04');
    canvas.vLine(x + post - 1, roof, height - roof, 'metal_00');
  }

  /*
   * Glazing between them. Two panes with a frame rail between, and a raking reflection
   * across the upper one — the reflection is what stops a big rectangle of `glass_01`
   * reading as a painted panel, and it is the same trick the building kit's panes use.
   */
  const glassX = m(0.24);
  const glassW = width - m(0.48);
  canvas.fillRect(glassX, roof + m(0.08), glassW, height - roof - m(0.2), 'glass_01');
  for (let i = 0; i < glassW; i += 3) {
    const y = roof + m(0.1) + Math.round(i * 0.55);
    if (y > height - m(0.2)) continue;
    canvas.fillRect(glassX + i, y, 2, m(0.5), 'glass_03');
  }
  canvas.hLine(glassX, roof + m(0.08), glassW, 'glass_04');
  canvas.fillRect(glassX, Math.floor(height * 0.52), glassW, m(0.06), 'metal_03');

  // The advertising panel at the near end — blank, tinted or decalled per campaign.
  const panelW = m(1);
  canvas.fillRect(width - m(0.3) - panelW, roof + m(0.08), panelW, height - roof - m(0.3), 'ui_02');
  canvas.fillRect(width - m(0.26) - panelW, roof + m(0.12), panelW - m(0.08), height - roof - m(0.38), 'ui_03');
  canvas.hLine(width - m(0.3) - panelW, roof + m(0.08), panelW, 'ui_04');

  // The bench inside: slats on a cantilevered frame, at seat height.
  const seatY = height - m(0.55);
  const benchW = width - m(1.9);
  for (let i = 0; i < 3; i++) {
    canvas.fillRect(m(0.35), seatY + i * m(0.09), benchW, m(0.06), 'wood_02');
    canvas.hLine(m(0.35), seatY + i * m(0.09), benchW, 'wood_03');
  }
  for (const legX of [m(0.45), m(0.45) + benchW - m(0.08)]) {
    canvas.fillRect(legX, seatY + m(0.2), m(0.05), height - seatY - m(0.24), 'metal_01');
  }
  // The slab it stands on.
  canvas.fillRect(0, height - m(0.05), width, m(0.05), 'concrete_02');

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A ticket and souvenir kiosk with a striped awning — the theatre district's own. */
function forgeKiosk(): PixelCanvas {
  const width = m(2.2);
  const height = m(2.5);
  const canvas = new PixelCanvas(width, height);

  const bodyTop = m(0.66);
  // The body, boarded: vertical planks with a shadow line between each pair.
  canvas.fillRect(m(0.1), bodyTop, width - m(0.2), height - bodyTop, 'wood_02');
  for (let x = m(0.1); x < width - m(0.2); x += m(0.16)) {
    canvas.fillRect(x, bodyTop, 1, height - bodyTop, 'wood_00');
    canvas.fillRect(x + 1, bodyTop, 1, height - bodyTop, 'wood_03');
  }
  canvas.hLine(m(0.1), bodyTop, width - m(0.2), 'wood_03');
  canvas.fillRect(m(0.1), bodyTop, m(0.04), height - bodyTop, 'wood_03');
  canvas.fillRect(width - m(0.14), bodyTop, m(0.04), height - bodyTop, 'wood_00');

  // The serving window and its counter shelf.
  const sill = bodyTop + m(0.75);
  canvas.fillRect(m(0.28), bodyTop + m(0.22), width - m(0.56), m(0.53), 'glass_01');
  canvas.hLine(m(0.28), bodyTop + m(0.22), width - m(0.56), 'glass_03');
  for (let i = 0; i < width; i += 3) {
    const y = bodyTop + m(0.24) + Math.round(i * 0.5);
    if (y > sill - 2) continue;
    canvas.fillRect(m(0.28) + i, y, 2, m(0.2), 'glass_03');
  }
  canvas.fillRect(m(0.2), sill, width - m(0.4), m(0.08), 'wood_03');
  canvas.hLine(m(0.2), sill, width - m(0.4), 'wood_04');

  // Postcard racks below the counter.
  for (let x = m(0.3); x < width - m(0.35); x += m(0.26)) {
    canvas.fillRect(x, sill + m(0.16), m(0.19), m(0.32), 'ui_03');
    canvas.hLine(x, sill + m(0.16), m(0.19), 'ui_accent_02');
    canvas.fillRect(x + m(0.03), sill + m(0.2), m(0.13), m(0.1), 'ui_accent_01');
  }

  /*
   * A scalloped, striped awning. Stripes are the strongest single "kiosk" cue there is,
   * and at this resolution the scallop can be an arc per bay rather than a stepped inset.
   */
  const awningTop = m(0.26);
  const drop = m(0.4);
  for (let row = 0; row < drop; row++) {
    const t = row / (drop - 1);
    const inset = Math.round((1 - t) * m(0.1));
    for (let x = inset; x < width - inset; x++) {
      const stripe = Math.floor(x / m(0.16)) % 2 === 0;
      canvas.plot(x, awningTop + row, stripe ? (t < 0.4 ? 'ui_accent_02' : 'ui_accent_01') : t < 0.4 ? 'white_02' : 'white_01');
    }
  }
  const scallop = m(0.32);
  for (let x = 0; x < width; x += scallop) {
    for (let i = 0; i < scallop; i++) {
      const t = i / (scallop - 1);
      const dip = Math.round(Math.sin(t * Math.PI) * m(0.08));
      const stripe = Math.floor((x + i) / m(0.16)) % 2 === 0;
      canvas.fillRect(x + i, awningTop + drop, 1, dip, stripe ? 'ui_accent_01' : 'white_01');
      canvas.plot(x + i, awningTop + drop + dip, 'ui_accent_00');
    }
  }
  canvas.fillRect(0, awningTop - m(0.06), width, m(0.06), 'metal_03');
  canvas.hLine(0, awningTop - m(0.06), width, 'metal_05');

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A slatted street bench. 1.5 m long, 85 cm to the top of the back. */
function forgeBench(): PixelCanvas {
  const width = m(1.5);
  const height = m(0.85);
  const canvas = new PixelCanvas(width, height);

  const seatY = m(0.42);
  // Back slats, then seat slats, then the frame — nearer parts drawn last.
  for (let i = 0; i < 3; i++) {
    canvas.fillRect(m(0.14), m(0.06) + i * m(0.11), width - m(0.28), m(0.07), 'wood_02');
    canvas.hLine(m(0.14), m(0.06) + i * m(0.11), width - m(0.28), 'wood_03');
    canvas.hLine(m(0.14), m(0.06) + i * m(0.11) + m(0.07), width - m(0.28), 'wood_00');
  }
  for (let i = 0; i < 2; i++) {
    canvas.fillRect(m(0.06), seatY + i * m(0.1), width - m(0.12), m(0.07), 'wood_03');
    canvas.hLine(m(0.06), seatY + i * m(0.1), width - m(0.12), 'wood_04');
    canvas.hLine(m(0.06), seatY + i * m(0.1) + m(0.07), width - m(0.12), 'wood_01');
  }

  /*
   * The cast-iron ends. An arm that curls over into a scroll and a splayed foot, rather
   * than the two-pixel bar and single highlight the 32 px/m version had room for — the
   * ends are the only part of a bench that is not slats, so they carry its whole period.
   */
  for (const side of [0, 1] as const) {
    const legX = side === 0 ? m(0.1) : width - m(0.16);
    canvas.fillRect(legX, m(0.04), m(0.06), height - m(0.07), 'metal_02');
    canvas.vLine(legX, m(0.04), height - m(0.07), 'metal_04');
    // Splayed foot.
    canvas.fillRect(legX - m(0.07), height - m(0.07), m(0.2), m(0.07), 'metal_01');
    canvas.hLine(legX - m(0.07), height - m(0.07), m(0.2), 'metal_03');
    // The armrest: a bar out to the seat's front edge, curling down into a scroll.
    canvas.fillRect(legX, seatY - m(0.14), m(0.2), m(0.05), 'metal_03');
    for (let step = 0; step <= m(0.16); step++) {
      const t = step / m(0.16);
      const angle = t * Math.PI * 1.4;
      const r = m(0.07) * (1 - t * 0.5);
      canvas.plot(
        legX + m(0.18) + Math.round(Math.cos(angle) * r),
        seatY - m(0.06) + Math.round(Math.sin(angle) * r),
        'metal_03',
      );
    }
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A mesh litter bin. 55 cm across, 95 tall. */
function forgeBin(): PixelCanvas {
  const width = m(0.55);
  const height = m(0.95);
  const canvas = new PixelCanvas(width, height);

  const bodyTop = m(0.14);
  // The drum, tapering slightly, shaded across so it reads as round.
  for (let y = bodyTop; y < height - m(0.05); y++) {
    const t = (y - bodyTop) / (height - bodyTop);
    const half = Math.round((width / 2 - m(0.04)) * (1 - t * 0.12));
    for (let x = -half; x <= half; x++) {
      const across = (x + half) / (half * 2);
      canvas.plot(width / 2 + x, y, across < 0.2 ? 'metal_02' : across < 0.7 ? 'metal_01' : 'metal_00');
    }
  }
  // Mesh: an open lattice with the dark behind it showing through, which is what wire is.
  for (let y = bodyTop + m(0.04); y < height - m(0.1); y += m(0.05)) {
    canvas.hLine(m(0.05), y, width - m(0.1), 'metal_04');
    canvas.hLine(m(0.05), y + 1, width - m(0.1), 'ink_02');
  }
  for (let x = m(0.07); x < width - m(0.06); x += m(0.05)) {
    canvas.vLine(x, bodyTop + m(0.03), height - bodyTop - m(0.14), 'metal_03');
  }
  // The hoop rim and the foot ring.
  canvas.fillRect(m(0.02), bodyTop - m(0.06), width - m(0.04), m(0.08), 'metal_03');
  canvas.hLine(m(0.02), bodyTop - m(0.06), width - m(0.04), 'metal_05');
  canvas.hLine(m(0.02), bodyTop + m(0.02), width - m(0.04), 'metal_00');
  canvas.fillRect(m(0.06), height - m(0.06), width - m(0.12), m(0.06), 'metal_01');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A fire hydrant. 42 cm across the outlets, 78 tall. */
function forgeHydrant(): PixelCanvas {
  const width = m(0.42);
  const height = m(0.78);
  const canvas = new PixelCanvas(width, height);
  const centreX = Math.floor(width / 2);

  const barrel = m(0.17);
  const barrelTop = m(0.18);
  // Barrel, shaded across its width — a hydrant is a casting, not a red rectangle.
  for (let x = -Math.floor(barrel / 2); x <= Math.floor(barrel / 2); x++) {
    const across = (x + barrel / 2) / barrel;
    canvas.fillRect(
      centreX + x,
      barrelTop,
      1,
      height - barrelTop - m(0.06),
      across < 0.25 ? 'ui_accent_02' : across < 0.7 ? 'alert_00' : 'ui_00',
    );
  }
  // Bonnet: a dome with a nut on top, rather than a flat cap.
  for (let row = 0; row < m(0.12); row++) {
    const t = row / m(0.12);
    const half = Math.round((barrel / 2 + m(0.03)) * Math.sin((0.35 + t * 0.65) * Math.PI));
    canvas.fillRect(centreX - half, barrelTop - m(0.12) + row, half * 2 + 1, 1, t < 0.4 ? 'ui_accent_03' : 'alert_00');
  }
  canvas.fillRect(centreX - m(0.03), barrelTop - m(0.17), m(0.06), m(0.05), 'chrome_01');
  // The collar under the bonnet, the side outlets, and the base flange.
  canvas.fillRect(centreX - barrel / 2 - m(0.02), barrelTop, barrel + m(0.04), m(0.04), 'ui_accent_02');
  for (const side of [-1, 1] as const) {
    const x = centreX + side * (barrel / 2 + m(0.02)) - (side < 0 ? m(0.05) : 0);
    canvas.fillRect(x, m(0.34), m(0.05), m(0.09), 'chrome_00');
    canvas.fillRect(x, m(0.34), m(0.05), m(0.02), 'chrome_02');
  }
  canvas.fillRect(centreX - m(0.16), height - m(0.09), m(0.32), m(0.09), 'alert_00');
  canvas.hLine(centreX - m(0.16), height - m(0.09), m(0.32), 'ui_accent_02');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A parking meter. 1.3 m to the top of the head. */
function forgeParkingMeter(): PixelCanvas {
  const width = m(0.34);
  const height = m(1.3);
  const canvas = new PixelCanvas(width, height);
  const centreX = Math.floor(width / 2);

  // The post, round, on a base plate.
  const postW = m(0.07);
  canvas.fillRect(centreX - postW / 2, m(0.42), postW, height - m(0.46), 'metal_01');
  canvas.vLine(centreX - postW / 2, m(0.42), height - m(0.46), 'metal_03');
  canvas.vLine(centreX + postW / 2 - 1, m(0.42), height - m(0.46), 'metal_00');
  canvas.fillRect(centreX - m(0.08), height - m(0.05), m(0.16), m(0.05), 'metal_02');
  canvas.hLine(centreX - m(0.08), height - m(0.05), m(0.16), 'metal_04');

  // The head: a rounded case with a display window and a coin slot.
  const headW = m(0.22);
  const headH = m(0.36);
  for (let row = 0; row < headH; row++) {
    const t = row / (headH - 1);
    const shrink = t < 0.12 ? Math.round((0.12 - t) * m(0.5)) : 0;
    canvas.fillRect(centreX - headW / 2 + shrink, m(0.05) + row, headW - shrink * 2, 1, 'metal_02');
  }
  canvas.fillRect(centreX - headW / 2, m(0.05), m(0.04), headH, 'metal_04');
  canvas.fillRect(centreX + headW / 2 - m(0.04), m(0.05), m(0.04), headH, 'metal_00');
  canvas.fillRect(centreX - m(0.07), m(0.11), m(0.14), m(0.14), 'glass_02');
  canvas.hLine(centreX - m(0.07), m(0.11), m(0.14), 'glass_04');
  canvas.fillRect(centreX - m(0.05), m(0.13), m(0.05), m(0.04), 'glass_04');
  canvas.fillRect(centreX - m(0.04), m(0.29), m(0.08), m(0.03), 'chrome_02');
  canvas.fillRect(centreX - m(0.1), m(0.41), m(0.2), m(0.04), 'metal_03');
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A rank of newspaper vending boxes. */
function forgeNewsBoxes(): PixelCanvas {
  const width = m(1.3);
  const height = m(1.15);
  const canvas = new PixelCanvas(width, height);
  const rng = streamFor('news_boxes');

  // Three boxes side by side, each a different colour from the accent ramps — which is
  // exactly what a rank of them looks like.
  const tints = ['ui_accent_01', 'accent_blue_01', 'alert_00'] as const;
  const boxW = m(0.4);
  for (const [index, tint] of tints.entries()) {
    const x = m(0.03) + index * m(0.42);
    const top = m(0.16) + rng.int(0, m(0.06));
    canvas.fillRect(x, top, boxW, height - top, tint);
    // A sloped hood over the window, which is the shape a news box actually has.
    for (let row = 0; row < m(0.1); row++) {
      const inset = Math.round((1 - row / m(0.1)) * m(0.04));
      canvas.fillRect(x + inset, top - m(0.1) + row, boxW - inset * 2, 1, tint);
    }
    canvas.hLine(x, top - m(0.1), boxW, 'white_00');
    canvas.fillRect(x, top - m(0.1), m(0.03), height - top + m(0.1), 'white_00');
    canvas.fillRect(x + boxW - m(0.03), top - m(0.1), m(0.03), height - top + m(0.1), 'ink_02');
    // The window with the front page behind it: headline bars rather than a plain pane.
    canvas.fillRect(x + m(0.06), top - m(0.03), boxW - m(0.12), m(0.36), 'glass_02');
    canvas.hLine(x + m(0.06), top - m(0.03), boxW - m(0.12), 'white_01');
    canvas.fillRect(x + m(0.09), top + m(0.02), boxW - m(0.2), m(0.05), 'ink_03');
    for (let line = 0; line < 4; line++) {
      canvas.fillRect(x + m(0.09), top + m(0.11) + line * m(0.05), boxW - m(0.18), m(0.02), 'neutral_04');
    }
    // The coin mechanism and the kick plate.
    canvas.fillRect(x + m(0.15), top + m(0.42), m(0.1), m(0.04), 'metal_03');
    canvas.fillRect(x + m(0.06), height - m(0.1), boxW - m(0.12), m(0.06), 'ink_01');
    // The legs it stands on.
    for (const legX of [x + m(0.06), x + boxW - m(0.1)]) {
      canvas.fillRect(legX, height - m(0.04), m(0.04), m(0.04), 'metal_01');
    }
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** A pillar letter box. */
function forgeMailbox(): PixelCanvas {
  const width = m(0.7);
  const height = m(1.25);
  const canvas = new PixelCanvas(width, height);

  const bodyTop = m(0.42);
  // The body, shaded across its width so it is a drum rather than a slab.
  for (let x = m(0.06); x < width - m(0.06); x++) {
    const across = (x - m(0.06)) / (width - m(0.12));
    canvas.fillRect(
      x,
      bodyTop,
      1,
      height - bodyTop - m(0.08),
      across < 0.18 ? 'accent_blue_02' : across < 0.68 ? 'accent_blue_01' : 'accent_blue_00',
    );
  }
  // The domed lid: a proper half-ellipse, not a five-step stair.
  const domeDepth = m(0.34);
  for (let row = 0; row < domeDepth; row++) {
    const t = row / (domeDepth - 1);
    const half = Math.round((width / 2 - m(0.06)) * Math.sin(Math.acos(1 - t)));
    for (let x = -half; x <= half; x++) {
      const across = (x + half) / Math.max(1, half * 2);
      canvas.plot(
        width / 2 + x,
        bodyTop - domeDepth + row,
        across < 0.25 ? 'accent_blue_03' : across < 0.7 ? 'accent_blue_02' : 'accent_blue_01',
      );
    }
  }
  // The posting flap, its hood, and the legs.
  canvas.fillRect(m(0.16), bodyTop + m(0.12), width - m(0.32), m(0.12), 'accent_blue_00');
  canvas.hLine(m(0.16), bodyTop + m(0.12), width - m(0.32), 'accent_blue_03');
  canvas.fillRect(m(0.13), bodyTop + m(0.06), width - m(0.26), m(0.05), 'accent_blue_02');
  canvas.fillRect(m(0.2), bodyTop + m(0.42), width - m(0.4), m(0.03), 'accent_blue_03');
  for (const legX of [m(0.12), width - m(0.2)]) {
    canvas.fillRect(legX, height - m(0.08), m(0.08), m(0.08), 'metal_01');
  }
  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/**
 * The traffic signal: a mast, a curved arm, a three-aspect head on a backplate, and a
 * pedestrian countdown under it.
 *
 * ## Why it was floating
 *
 * Every coordinate came from `SIGNAL_HEAD_PX`, which is right, and then the canvas was
 * built at `AUTHORED_ART_SCALE`, which was not — so the numbers were applied at twice
 * the size the contract described. The image was 352 x 400; the client positioned the
 * mast, the lit lenses and the countdown as though it were 176 x 200. The lamps landed
 * a metre from their housings and the timer a metre and a half below its recess, which
 * is exactly what "floating lights and a timer" looks like.
 *
 * It is drawn at 1:1 now, and every length below is a real one: a 300 mm lens, a 1.3 m
 * three-aspect head, a three-metre mast arm, a 5.75 m pole.
 *
 * ## What the redraw adds
 *
 * A signal at 32 px/m could only be a dark box with three dots in it. At this scale the
 * things that make one recognisable will actually fit, and each is doing a job:
 *
 * - A **backplate** with a retroreflective border. This is the single most
 *   Californian detail on the whole street, and it is also what stops a dark head
 *   disappearing against a dark building at dusk.
 * - **Visors** over each lens, drawn as hoods that project toward the road rather than
 *   as a line above the lamp. The visor is why a signal reads as three separate lamps
 *   instead of one striped panel.
 * - A **tapered pole** with a hand hole and a bolted base plate, so it is planted in
 *   the pavement rather than resting on it.
 * - The arm **tapers** along its run and carries the head on a proper bracket, because
 *   a constant-thickness bar with a box hanging off it reads as scaffolding.
 *
 * Everything here is dark. Three lens overlays light it, three blooms spread it after
 * dark, and ten digits fill the countdown — because a lit copy and an unlit copy of the
 * same head is exactly the duplication invariant 7 forbids.
 */
function forgeTrafficSignal(): PixelCanvas {
  const { width, height, postX, lensX, lensY, lensRadius, digitX, digitY, digitWidth, digitHeight, digitGap } =
    SIGNAL_HEAD_PX;
  const canvas = new PixelCanvas(width, height);

  /** The row the mast arm leaves the pole at. */
  const armY = m(0.42);

  /*
   * The pole: tapered, and shaded across its width so it reads as a tube. Four tones
   * with the lit edge one step in from the silhouette, the same treatment the street
   * light's column gets — they are the same object in different clothes and looking
   * like two different materials would be the tell.
   */
  const poleHead = m(0.16);
  const poleBase = m(0.26);
  for (let y = armY - m(0.2); y < height; y++) {
    const through = (y - armY) / (height - armY);
    const thickness = Math.round(poleHead + (poleBase - poleHead) * Math.max(0, through));
    const left = postX - Math.floor(thickness / 2);
    for (let i = 0; i < thickness; i++) {
      const across = thickness === 1 ? 0.5 : i / (thickness - 1);
      canvas.plot(
        left + i,
        y,
        across < 0.18 ? 'metal_01' : across < 0.46 ? 'metal_04' : across < 0.8 ? 'metal_02' : 'metal_00',
      );
    }
  }
  // The domed cap on top, so the pole ends rather than being cut off by the canvas.
  for (let i = 0; i < m(0.1); i++) {
    const inset = Math.round((i / m(0.1)) * m(0.06));
    canvas.hLine(postX - Math.floor(poleHead / 2) + inset, armY - m(0.2) - m(0.1) + i, poleHead - inset * 2, 'metal_03');
  }

  // The hand hole, and the bolted base plate it stands on.
  const handHoleY = height - m(1.2);
  canvas.fillRect(postX - m(0.04), handHoleY, m(0.09), m(0.4), 'metal_00');
  canvas.hLine(postX - m(0.04), handHoleY, m(0.09), 'metal_04');

  const basePlate = m(0.44);
  canvas.fillRect(postX - basePlate / 2, height - m(0.12), basePlate, m(0.12), 'metal_02');
  canvas.hLine(postX - basePlate / 2, height - m(0.12), basePlate, 'metal_04');
  for (const boltX of [postX - basePlate / 2 + m(0.06), postX + basePlate / 2 - m(0.11)]) {
    canvas.fillRect(boltX, height - m(0.17), m(0.05), m(0.05), 'metal_04');
  }
  canvas.fillRect(postX - basePlate / 2 - m(0.06), height - m(0.04), basePlate + m(0.12), m(0.04), 'concrete_02');

  /*
   * The mast arm. A shallow rise out of the pole and then a long straight run, tapering
   * from a quarter of a metre at the pole to a hundred and fifty millimetres at the tip
   * — which is how a real one is built, and what stops a three-metre span looking like
   * it would sag.
   */
  const rise = m(0.9);
  const armFrom = lensX;
  for (let x = armFrom; x <= postX; x++) {
    const outward = (postX - x) / (postX - armFrom);
    const thickness = Math.round(m(0.14) + (1 - outward) * m(0.1));
    /*
     * The curve lives in the last stretch by the pole rather than being spread over the
     * whole arm. A span that curves all the way along reads as a bow; a real mast arm
     * is a short elbow and then a straight.
     */
    const inElbow = postX - x < rise ? 1 - (postX - x) / rise : 0;
    const y = armY - Math.round(Math.sin((inElbow * Math.PI) / 2) * m(0.28));
    canvas.fillRect(x, y, 1, thickness, 'metal_02');
    canvas.plot(x, y, 'metal_04');
    canvas.plot(x, y + thickness - 1, 'metal_00');
  }
  // The gusset where the arm is bolted to the pole.
  for (let i = 0; i < m(0.4); i++) {
    const depth = Math.round((1 - i / m(0.4)) * m(0.35));
    canvas.fillRect(postX - m(0.5) + i, armY, 1, depth, 'metal_01');
  }

  /*
   * **No backplate.** A California signal normally carries one — a dark panel a little
   * larger than the head with a retroreflective yellow border round it — and this drew
   * one until somebody looked at it and asked what the black square with the yellow
   * border behind the lights was.
   *
   * That is the answer on its own. A backplate is a *contrast* device: it works because
   * the real thing is seen against a bright sky from two hundred metres away, and it is
   * the one part of a signal that is deliberately not shaped like anything. In a side
   * view at ten metres it has no job to do and nothing to be read as, so it reads as a
   * rectangle. The visors and the housing carry the signal's shape without it.
   */
  const headWidth = m(0.5);
  // Named, because `lensY` is a readonly tuple and every use of it below would otherwise
  // need its own non-null assertion.
  const [redY, amberY, greenY] = lensY as readonly [number, number, number];
  const headTop = redY - lensRadius - m(0.18);
  const headBottom = greenY + lensRadius + m(0.18);

  /*
   * The housing. Three sections with a joint between them, because a three-aspect head
   * is three castings bolted together and the joints are what give it its scale.
   */
  const headX = lensX - headWidth / 2;
  for (let y = headTop; y < headBottom; y++) {
    for (let i = 0; i < headWidth; i++) {
      const across = i / (headWidth - 1);
      canvas.plot(
        headX + i,
        y,
        across < 0.14 ? 'metal_03' : across < 0.5 ? 'metal_02' : across < 0.84 ? 'metal_01' : 'metal_00',
      );
    }
  }
  for (const jointY of [(redY + amberY) / 2, (amberY + greenY) / 2]) {
    canvas.hLine(headX, Math.round(jointY), headWidth, 'metal_00');
    canvas.hLine(headX, Math.round(jointY) + 1, headWidth, 'metal_03');
  }
  /*
   * A lid and a floor on the housing, with a lit arris on each. Without the plate behind
   * it the head has to carry its own silhouette, and a box that just stops at its top row
   * reads as cut off — these are the castings' own end caps, which is what a real head
   * ends with.
   */
  for (const [capY, capHeight] of [
    [headTop - m(0.06), m(0.06)],
    [headBottom, m(0.06)],
  ] as const) {
    canvas.fillRect(headX - m(0.03), capY, headWidth + m(0.06), capHeight, 'metal_02');
    canvas.hLine(headX - m(0.03), capY, headWidth + m(0.06), 'metal_04');
  }

  /*
   * The lenses, in their *unlit* ramp ends. A dark red lens is still recognisably red,
   * which matters: the aspect has to be readable from the shape of the head before any
   * glow is composited over it.
   */
  const unlit = ['light_tail_00', 'light_amber_00', 'foliage_00'] as const;
  lensY.forEach((centreY, index) => {
    canvas.fillCircle(lensX, centreY, lensRadius, unlit[index] as string);
    // The rim the lens is seated in, a step lighter than the housing behind it.
    canvas.strokeCircle(lensX, centreY, lensRadius + 1, 'metal_03');

    /*
     * The visor: a hood over the top of the lens that projects toward the road. Drawn
     * as a curve that reaches furthest at the top and tucks back in at the sides, which
     * is the shape of a tunnel visor seen almost edge-on — and the reason the sun
     * cannot be mistaken for a green.
     */
    for (let step = 0; step <= lensRadius + 2; step++) {
      const through = step / (lensRadius + 2);
      const reach = Math.round(m(0.22) * Math.cos((through * Math.PI) / 2));
      const y = centreY - lensRadius - 2 + step;
      if (reach <= 0) continue;
      canvas.fillRect(headX - reach, y, reach + 1, 1, step < 2 ? 'metal_03' : 'metal_01');
      canvas.plot(headX - reach, y, 'metal_00');
    }
  });

  /*
   * The countdown box, hung under the head on its own short bracket. A recess in the
   * face rather than a panel stuck to it, so the digits sit *in* something.
   */
  const boxX = digitX - m(0.09);
  const boxWidth = digitWidth * 2 + digitGap + m(0.18);
  const boxTop = digitY - m(0.09);
  const boxHeight = digitHeight + m(0.18);
  canvas.fillRect(lensX - m(0.03), headBottom, m(0.07), boxTop - headBottom, 'metal_01');
  canvas.fillRect(boxX - 2, boxTop - 2, boxWidth + 4, boxHeight + 4, 'metal_02');
  canvas.hLine(boxX - 2, boxTop - 2, boxWidth + 4, 'metal_04');
  canvas.hLine(boxX - 2, boxTop + boxHeight + 1, boxWidth + 4, 'metal_00');
  canvas.fillRect(boxX, boxTop, boxWidth, boxHeight, 'ink_00');
  canvas.hLine(boxX, boxTop, boxWidth, 'ink_02');

  canvas.outline('ink', { skipContactRow: true });
  return canvas;
}

/** Which palette step each aspect's lens burns at, brightest first. */
const LENS_COLOURS = Object.freeze({
  lit: ['alert_00', 'alert_01', 'alert_02'] as const,
  core: ['light_brake_02', 'light_amber_03', 'alert_02'] as const,
});

/**
 * One lit lens, as an additive overlay on the head's own canvas.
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

  canvas.fillCircle(lensX, centreY, lensRadius, LENS_COLOURS.lit[index] as string);
  /*
   * A hot centre rather than a single plotted pixel. At a ten-pixel radius one pixel is
   * invisible; a lamp is brightest at its middle and falls off toward the rim, and two
   * steps is as much of that as binary alpha can carry.
   */
  canvas.fillCircle(lensX, centreY, Math.round(lensRadius * 0.45), LENS_COLOURS.core[index] as string);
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
  const reach = lensRadius + m(0.18);

  for (let dy = -reach; dy <= reach; dy++) {
    for (let dx = -reach; dx <= reach; dx++) {
      const distance = dx * dx + dy * dy;
      // Outside the lens itself — that is the lens overlay's job — and inside the spill.
      if (distance <= lensRadius * lensRadius) continue;
      if (distance > reach * reach) continue;
      const x = lensX + dx;
      const y = centreY + dy;
      // Thinning outward: every other pixel near the lamp, every fourth at the edge.
      const near = distance <= (lensRadius + 3) * (lensRadius + 3);
      if (near ? (x + y) % 2 === 0 : (x + y) % 4 !== 0) continue;
      canvas.plot(x, y, LENS_COLOURS.lit[index] as string);
    }
  }
  return canvas;
}

/** A run of chain-link fence on posts. The freeway district's boundary. *//** A run of chain-link fence on posts. The freeway district's boundary. */
function forgeChainlink(): PixelCanvas {
  const width = 64;
  const height = 44;
  const canvas = new PixelCanvas(width, height, AUTHORED_ART_SCALE);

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
  const canvas = new PixelCanvas(width, height, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(22, 12, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(26, 14, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(34, 8, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(26, 12, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(20, 12, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(20, 10, AUTHORED_ART_SCALE);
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
  const canvas = new PixelCanvas(26, 12, AUTHORED_ART_SCALE);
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
    ['hollywood/billboard_01.png', forgeBillboard(0)],
    ['hollywood/billboard_02.png', forgeBillboard(1)],
    ['hollywood/billboard_03.png', forgeBillboard(2)],
    ['hollywood/billboard_04.png', forgeBillboard(3)],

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
