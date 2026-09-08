/**
 * Hollywood's own parallax set (P2A content pass, `docs/regions/losangeles.md` §3.2).
 *
 * Hollywood reused DTLA's downtown skyline verbatim until now — the same towers behind
 * every area in the ring. That is wrong for the one area the design doc gives its own
 * background: a hillside with the Hollywood Sign on it [bg, never reachable], not a
 * cluster of office towers.
 *
 * The set was rebuilt in the environment pass. What it was: one 512 px hillside panel
 * and a re-roll of DTLA's low-rise generator behind it, under a flat single-colour sky.
 * Three things were wrong with that, and they are the three this file now answers.
 *
 * **Depth.** A background needs more than one plane or it reads as a painted flat.
 * There are four now, at four different parallax factors: a drifting cloud bank, a pale
 * hazy range with the sign's own ridge in front of it, a nearer canyon shoulder with
 * houses and cypresses on it, and the boulevard's low-rise sprawl. Each tier is paler
 * and flatter than the one in front of it — atmospheric haze is the only depth cue a
 * side view gets, so it does all the work.
 *
 * **Texture.** The old panels were flat rectangles with a scatter of window pixels.
 * Everything here has its own material: chaparral stipple and rock outcrops on the
 * hills, a fire road switchbacking up to the sign, water tanks and roof plant and
 * blade signs and fire escapes on the low-rise, catenary wires strung between poles.
 *
 * **The hills are green.** They were drawn in the `neutral` grey ramp on the theory
 * that haze desaturates a distant hillside, which is true of a mountain range forty
 * miles off and false of the Hollywood Hills, which start about two kilometres from the
 * boulevard and are covered in chaparral. They are drawn in `foliage` and `dry_grass`
 * now, dark and saturated on the near shoulder and paler further back, with the haze
 * pass in `neutral` mixing grey *into* the green rather than replacing it — which is
 * what atmospheric perspective actually does to a colour.
 *
 * **Loop length.** A 512 px panel at factor 0.3 comes round every 107 m of driving —
 * roughly seven seconds, near enough to read as repeating wallpaper, which is exactly
 * what it looked like. The panels are 1024-2048 px now and, more importantly, the
 * tiers' repeat *periods* are deliberately not multiples of one another (1600 m,
 * 960 m, 444 m and 427 m of camera travel). Layers whose periods are close but unequal
 * only realign after their least common multiple, so the composite background
 * effectively never repeats even though every layer in it does.
 *
 * Same neutral-base, no-baked-lighting discipline as the rest of the parallax set
 * (CLAUDE.md invariant 7): the sign is drawn in the `white` ramp, which reads as
 * sun-bleached paint in daylight and desaturates like everything else at dusk, never a
 * lit/unlit pair of assets. There is no sky asset here at all — the sky is a runtime
 * gradient over `palette.json`'s own sky ramps (`packages/game-data/src/sky-gradient.ts`),
 * because a baked sky would mean a dawn copy, a noon copy and a dusk copy of it.
 *
 * Every panel tiles, and the tiling is honest rather than clever. The ridge profiles
 * are sums of sines whose periods divide the panel width exactly, so the height at
 * `x = 0` and at `x = width` is the same number by construction; the block-based panel
 * places matching heights and kinds at both ends; and anything scattered on top that
 * crosses an edge is drawn again, wrapped, rather than clipped.
 */

import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import { drawGlyph, drawStarDecal, forgeEmissiveFrom, glyphWordWidth } from '../shapes.js';

const HOLLYWOOD_SEED = 'carstasy.hollywood.parallax.v1';

function streamFor(label: string): Rng {
  return createRng(HOLLYWOOD_SEED).fork(label);
}

// ---------------------------------------------------------------------------
// Panel geometry
// ---------------------------------------------------------------------------

/**
 * Panel widths, chosen from how long each layer takes to come round.
 *
 * A panel `W` px wide on a layer of factor `f` repeats after `W / f` pixels of camera
 * travel, which at 16 px/m is `W / (16 f)` metres. The four widths below work out to
 * 1600 m, 960 m, 444 m and 427 m, and no two of them are a multiple of another.
 *
 * They are also all at or below 2048 px, which is the texture width a WebGL
 * implementation is *required* to support. A 4096 px panel would loop even less often
 * and would be a black rectangle on the hardware that cannot hold it.
 *
 * The *heights* are a budget, not a preference, and it took two passes to get right.
 * Everything here is bottomed out on the facade row (178 of 360), so a panel's height
 * is exactly how far up the screen it can reach, and the four of them have to leave
 * room for each other and for the sky.
 *
 * The first cut made the far panel 176 px and the range inside it 138 px tall, which
 * put hills across five-sixths of the frame and left the new sky gradient as a 20-row
 * strip along the top. Halving everything fixed the sky and broke the hills instead:
 * all three hill tiers ended up inside the same 20 rows the rooflines occupy, so the
 * fire road, the houses, the cypresses and most of the sign were behind buildings and
 * the only thing visible of the hillside was a thin speckled band. Every layer was
 * individually correct in both cuts; only the composite was wrong, which is exactly
 * what `preview-frame.ts` exists to catch.
 *
 * The budget now stacks the four silhouettes in separate bands, tallest and furthest
 * first: sky clear to row ~52, the pale range's crests at 52-78, the sign's ridge at
 * 79-101 with its letters above at 63-79, the canyon shoulder at 91-119, and the
 * boulevard's roofs at 112-162. Nothing is hidden behind anything else.
 */
export const CLOUD_PX = 1024;
export const CLOUD_HEIGHT_PX = 88;

/*
 * The two hill layers are **wider than the area**, and that is the whole point of these
 * numbers rather than an art decision.
 *
 * A tiled panel repeats, and hills that repeat are the one thing a player reads as fake
 * immediately — the Hollywood sign coming round again is not a mountain, it is
 * wallpaper. So each is sized to cover the entire drive at its own parallax factor:
 * a layer at factor `f` over an area `A` pixels wide needs `A * f + NATIVE_WIDTH` of
 * panel, and past that the tile sprite's wrap is simply never reached.
 *
 * Hollywood is 5,120 m — 81,920 px, plus a chunk of overscan at each end — so at 0.005
 * the ridge needs about 1,060 px and at 0.045 the canyon about 4,390. The margin above
 * those is deliberate slack for a camera that overshoots at an area link.
 *
 * The ridge is the *further* of the two and therefore the slower and the narrower, which
 * is the relationship worth keeping if these numbers are ever retuned: a nearer layer
 * needs a wider panel, not a narrower one.
 *
 * `RIDGE_FAR_PX` and the ridge's own factor are one decision, not two, and the ridge's
 * is set by what the sign is *for* — see the note on `HOLLYWOOD_LAYOUT`'s `skyline_far`
 * factor in the region source. At 0.005 the window slides only about 420 px along this
 * panel across the entire drive, which is what keeps one landmark in frame from one end
 * of the boulevard to the other, and it is also why the panel is small enough to sit
 * comfortably under the 2,048 px texture width WebGL guarantees everywhere.
 */
export const RIDGE_FAR_PX = 1280;
export const RIDGE_FAR_HEIGHT_PX = 128;

export const CANYON_PX = 4480;
export const CANYON_HEIGHT_PX = 96;

export const LOWRISE_PX = 2048;
export const LOWRISE_HEIGHT_PX = 88;

/**
 * Drift rate for the cloud bank, native pixels per second on its own layer.
 *
 * Negative: the clouds slide left, so a parked car still has weather happening behind
 * it. Deliberately slow — at three pixels a second a cloud crosses the viewport in
 * about three and a half minutes, which is the difference between "the sky is alive"
 * and "the sky is scrolling". The renderer snaps the accumulated offset to whole
 * pixels, so this steps rather than smears (CLAUDE.md invariant 8).
 */
export const CLOUD_DRIFT_PX_PER_SECOND = -3;

// ---------------------------------------------------------------------------
// Shared panel helpers
// ---------------------------------------------------------------------------

/** Wrap an x into the panel, so anything drawn across a seam completes on the far side. */
function wrapX(x: number, width: number): number {
  return ((x % width) + width) % width;
}

/**
 * Haze along the bottom of a distance panel.
 *
 * Distance in a side-view city is carried almost entirely by this: without it every
 * panel sits on the road like a cut-out. The probability rises toward the bottom row,
 * so the band fades in rather than starting at a line.
 */
function hazeFoot(canvas: PixelCanvas, rng: Rng, depthPx: number, colourId: string): void {
  const from = canvas.height - depthPx;
  for (let y = from; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (rng.chance((y - from) / depthPx)) canvas.plot(x, y, colourId);
    }
  }
}

/**
 * Scatter clumps of colour over whatever is already drawn — chaparral on a hillside,
 * which grows in patches rather than evenly.
 *
 * Clumps rather than single pixels: uncorrelated speckle reads as film grain, and a
 * hillside's scrub only reads as *texture* once neighbouring pixels agree with each
 * other.
 */
function scrub(
  canvas: PixelCanvas,
  rng: Rng,
  options: { colourIds: readonly string[]; density: number; spreadPx: number },
): void {
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (!canvas.isOpaque(x, y)) continue;
      if (!rng.chance(options.density)) continue;
      const colour = rng.pick(options.colourIds);
      const size = rng.int(1, options.spreadPx);
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          if (!rng.chance(0.6)) continue;
          canvas.plot(wrapX(x + dx, canvas.width), y + dy, colour);
        }
      }
    }
  }
}

/**
 * A ridge profile: a sum of sines whose periods all divide the panel exactly.
 *
 * That divisibility *is* the tiling contract for a hill. `t` runs one full period
 * across the panel and every harmonic is an integer multiple of it, so the height at
 * `x = 0` and at `x = width` is the same number and a repeat joins with no step —
 * which matters far more in motion than in a screenshot, where a one-pixel step is
 * invisible standing still and a flicker down the whole ridge while driving.
 */
function ridgeProfile(
  width: number,
  harmonics: readonly { period: number; amplitude: number; phase: number }[],
  baseHeight: number,
  minHeight: number,
): (x: number) => number {
  return (x: number): number => {
    const t = (x / width) * Math.PI * 2;
    let height = baseHeight;
    for (const harmonic of harmonics) {
      height += harmonic.amplitude * Math.sin(t * harmonic.period + harmonic.phase);
    }
    return Math.max(minHeight, Math.round(height));
  };
}

/** Fill under a ridge profile and light its crest. */
function drawRidge(
  canvas: PixelCanvas,
  heightAt: (x: number) => number,
  tones: { body: string; crest: string; rim: string },
): void {
  const groundY = canvas.height;
  canvas.fillProfile(
    0,
    canvas.width - 1,
    (x) => groundY - heightAt(x),
    () => groundY - 1,
    tones.body,
  );
  for (let x = 0; x < canvas.width; x++) {
    const top = groundY - heightAt(x);
    canvas.plot(x, top, tones.rim);
    canvas.plot(x, top + 1, tones.crest);
  }
}

// ---------------------------------------------------------------------------
// Clouds
// ---------------------------------------------------------------------------

/**
 * Tones for a cloud, by depth band.
 *
 * Neutral and white only. Cloud *colour* is a runtime tint driven by the region clock
 * (`cloudTintFor` in `@carstasy/game-data`), because a cloud is white at midday, orange
 * at either end of the day and lit from beneath by the city at night — four assets if
 * it were baked, one asset and a tint if it is not (invariant 7, SRS §43.1). The
 * shading *within* the cloud is what has to be baked, and that is all this is.
 */
const CLOUD_TONES: readonly { body: string; lit: string; shade: string }[] = [
  { body: 'neutral_05', lit: 'neutral_06', shade: 'neutral_04' },
  { body: 'neutral_06', lit: 'white_00', shade: 'neutral_05' },
  { body: 'white_01', lit: 'white_02', shade: 'neutral_06' },
];

/** Cloud form. The three shapes a sky actually has, rather than one shape at three sizes. */
type CloudKind = 'cirrus' | 'cumulus' | 'stratus';

interface CloudOptions {
  x: number;
  y: number;
  width: number;
  height: number;
  tone: 0 | 1 | 2;
}

/**
 * A cumulus: several overlapping lobes on one flat base.
 *
 * The first version drew a single dome with per-row jitter and the result was a
 * lozenge — a pill shape, the same silhouette every time, which is what "the clouds
 * look like flat pills" is. A cumulus is *lumpy*: three to five lobes of different
 * radius and height sharing a base, which is why the silhouette here is built from a
 * height map rather than from row widths. Columns no lobe reaches stay transparent, so
 * the ends are ragged instead of tapering symmetrically.
 *
 * The flat base is most of what makes it a cloud rather than a blob, and the lit crown
 * follows the lumps rather than running straight across.
 */
function drawCumulus(canvas: PixelCanvas, rng: Rng, options: CloudOptions): void {
  const { x, y, width, height } = options;
  const tones = CLOUD_TONES[options.tone] as (typeof CLOUD_TONES)[number];
  const plot = (px: number, py: number, colourId: string): void => {
    canvas.plot(wrapX(px, canvas.width), py, colourId);
  };

  // Height above the base for each column, as a row index within the cloud's box.
  const top: number[] = new Array<number>(width).fill(height);
  const lobes = rng.int(3, 5);
  for (let lobe = 0; lobe < lobes; lobe++) {
    const centre = Math.round(((lobe + 0.5) / lobes) * width) + rng.int(-4, 4);
    const radius = Math.max(3, Math.round((width / lobes) * rng.range(0.6, 1.05)));
    const lobeHeight = Math.max(2, Math.round(height * rng.range(0.45, 1)));
    for (let dx = -radius; dx <= radius; dx++) {
      const column = centre + dx;
      if (column < 0 || column >= width) continue;
      const through = dx / radius;
      // A circular cap, so lobes read as round rather than as triangles.
      const rise = Math.round(lobeHeight * Math.sqrt(Math.max(0, 1 - through * through)));
      top[column] = Math.min(top[column] as number, height - rise);
    }
  }

  /*
   * A base slab across the cloud's whole span, two rows deep. Without it a gap between
   * two lobes cuts the cloud in half, because a lobe's cap can fall short of its
   * neighbour's — and a cumulus is one cloud sitting on one shelf of air, not a row of
   * separate puffs.
   */
  let first = width;
  let last = -1;
  for (let column = 0; column < width; column++) {
    if ((top[column] as number) < height) {
      first = Math.min(first, column);
      last = Math.max(last, column);
    }
  }
  for (let column = first; column <= last; column++) {
    top[column] = Math.min(top[column] as number, height - 2);
  }

  for (let column = first; column <= last; column++) {
    const from = top[column] as number;
    for (let row = from; row < height; row++) plot(x + column, y + row, tones.body);
    plot(x + column, y + from, tones.lit);
    plot(x + column, y + height - 1, tones.shade);
  }
}

/**
 * A stratus bank: broad, shallow, flat-bottomed, with a ragged top edge.
 *
 * What most of a Los Angeles sky is actually made of — the marine layer. Wide and only
 * a few rows deep, so it reads as a sheet seen edge-on rather than as a puff.
 */
function drawStratus(canvas: PixelCanvas, rng: Rng, options: CloudOptions): void {
  const { x, y, width, height } = options;
  const tones = CLOUD_TONES[options.tone] as (typeof CLOUD_TONES)[number];
  const plot = (px: number, py: number, colourId: string): void => {
    canvas.plot(wrapX(px, canvas.width), py, colourId);
  };

  for (let row = 0; row < height; row++) {
    // Tapered ends, so the sheet fades out sideways instead of stopping square.
    const inset = Math.round(((height - 1 - row) / Math.max(1, height - 1)) * width * 0.18);
    for (let column = inset; column < width - inset; column++) {
      // The top row is broken up, which is the whole read of a ragged cloud edge.
      if (row === 0 && !rng.chance(0.65)) continue;
      const colourId = row === 0 ? tones.lit : row === height - 1 ? tones.shade : tones.body;
      plot(x + column, y + row, colourId);
    }
  }
}

/**
 * Cirrus: high thin strands, feathered at both ends.
 *
 * A couple of pixels deep and mostly gaps. Drawn with a probability that peaks in the
 * middle of the strand, so the ends dissolve rather than being cut — which is the only
 * way to feather anything under a binary-alpha contract.
 */
function drawCirrus(canvas: PixelCanvas, rng: Rng, options: CloudOptions): void {
  const { x, y, width } = options;
  const tones = CLOUD_TONES[options.tone] as (typeof CLOUD_TONES)[number];
  const plot = (px: number, py: number, colourId: string): void => {
    canvas.plot(wrapX(px, canvas.width), py, colourId);
  };

  const strands = rng.int(2, 4);
  for (let strand = 0; strand < strands; strand++) {
    const strandY = y + strand * rng.int(1, 3);
    const strandX = x + rng.int(0, 14);
    const length = Math.max(8, Math.round(width * rng.range(0.5, 1)));
    // A shallow drift across the strand's length, so it is not a ruled line.
    const bow = rng.int(0, 2);
    for (let step = 0; step < length; step++) {
      const through = step / length;
      if (!rng.chance(0.25 + Math.sin(through * Math.PI) * 0.7)) continue;
      const row = strandY + Math.round(Math.sin(through * Math.PI) * bow);
      plot(strandX + step, row, rng.chance(0.7) ? tones.lit : tones.body);
    }
  }
}

function drawCloud(canvas: PixelCanvas, rng: Rng, kind: CloudKind, options: CloudOptions): void {
  if (kind === 'cirrus') drawCirrus(canvas, rng, options);
  else if (kind === 'stratus') drawStratus(canvas, rng, options);
  else drawCumulus(canvas, rng, options);
}

/**
 * The cloud bank: three depth bands over an otherwise empty panel.
 *
 * Mostly empty on purpose — the sky gradient behind it is the point, and a panel packed
 * with cloud would replace one flat field with another. Positions come from marching a
 * cursor with a gap after each cloud rather than from rolling coordinates, so no two
 * clouds land on top of each other and the spacing still varies.
 *
 * Each band mixes forms rather than repeating one. The highest is cirrus with the
 * occasional small cumulus, the middle is mostly cumulus, and the lowest mixes cumulus
 * with the wide stratus sheets that the ridge in front then cuts into — which is what
 * puts the hills *in front of* weather rather than pasted over a backdrop.
 */
function forgeClouds(): PixelCanvas {
  const canvas = new PixelCanvas(CLOUD_PX, CLOUD_HEIGHT_PX);

  const bands: readonly {
    tone: 0 | 1 | 2;
    y: number;
    kinds: readonly CloudKind[];
    height: readonly [number, number];
    width: readonly [number, number];
    gap: readonly [number, number];
  }[] = [
    { tone: 0, y: 4, kinds: ['cirrus', 'cirrus', 'cumulus'], height: [4, 8], width: [50, 130], gap: [70, 170] },
    { tone: 1, y: 24, kinds: ['cumulus', 'cumulus', 'stratus'], height: [9, 17], width: [70, 160], gap: [90, 220] },
    { tone: 2, y: 50, kinds: ['cumulus', 'stratus', 'stratus'], height: [10, 22], width: [120, 260], gap: [120, 280] },
  ];

  for (const [index, band] of bands.entries()) {
    const rng = streamFor(`cloud_band_${index}`);
    let cursor = rng.int(0, 120);
    while (cursor < CLOUD_PX) {
      const kind = rng.pick(band.kinds);
      const width = rng.int(band.width[0], band.width[1]);
      // A stratus sheet is wider and shallower than a cumulus of the same slot.
      const height =
        kind === 'stratus'
          ? Math.max(3, Math.round(rng.int(band.height[0], band.height[1]) * 0.55))
          : rng.int(band.height[0], band.height[1]);
      drawCloud(canvas, rng, kind, {
        x: cursor,
        y: band.y + rng.int(-3, 3),
        width: kind === 'stratus' ? Math.round(width * 1.5) : width,
        height,
        tone: band.tone,
      });
      cursor += width + rng.int(band.gap[0], band.gap[1]);
    }
  }

  return canvas;
}

// ---------------------------------------------------------------------------
// The hillside: three tiers and the sign
// ---------------------------------------------------------------------------

/*
 * The ridge profiles, hoisted to module scope.
 *
 * They used to be built inside the function that drew each tier, which was fine while
 * one function drew each. The emissive night panel has to put the lit sign on exactly
 * the crest the base panel put the unlit sign on, and the mast lamp on exactly the
 * summit — so the profile has to be one shared object rather than two identical
 * constructions that could drift apart by a pixel and only show it after dark.
 *
 * They are pure functions of x with no random source, which is what makes sharing them
 * safe: neither panel's noise can shift the other's geometry.
 */

/** The pale range on the horizon. Base 102 and not higher because the *mast* has to
 *  fit above the summit — at 113 the crest reached row 2 of a 128 px panel and the one
 *  piece of detail on the summit was the part that got clipped. */
const FAR_RANGE_HEIGHT_AT = ridgeProfile(
  RIDGE_FAR_PX,
  [
    { period: 1, amplitude: 6, phase: 0.4 },
    { period: 3, amplitude: 3, phase: 1.9 },
    { period: 7, amplitude: 2, phase: 0.2 },
  ],
  102,
  88,
);

/** The sign's own ridge. Amplitudes kept small enough that this tier's tallest crest
 *  stays below the pale range's shallowest one: two ridges in one panel that can cross
 *  each other stop reading as two distances and start reading as one lumpy hill. */
const SIGN_RIDGE_HEIGHT_AT = ridgeProfile(
  RIDGE_FAR_PX,
  [
    { period: 2, amplitude: 5, phase: 0.6 },
    { period: 5, amplitude: 3, phase: 1.3 },
    { period: 9, amplitude: 2, phase: 0 },
  ],
  78,
  64,
);

/** The nearer canyon shoulder. Same headroom rule: houses and cypresses stand on it. */
const CANYON_HEIGHT_AT = ridgeProfile(
  CANYON_PX,
  [
    { period: 1, amplitude: 8, phase: 1.1 },
    { period: 3, amplitude: 4, phase: 2.7 },
    { period: 8, amplitude: 2, phase: 0.5 },
  ],
  62,
  48,
);

/** The word on the hillside, and the scale it is drawn at. */
const SIGN_WORD = 'HOLLYWOOD';

/**
 * 2x. The real sign's letters are 45 ft tall and stand about four kilometres from the
 * boulevard, which works out at roughly ten native pixels in a 640 px frame showing
 * 40 m of world — so 1x was under half its true angular size, and legible only if you
 * already knew it was there.
 */
const SIGN_SCALE = 2;

interface SignLayout {
  /** Column the sign is centred on: the highest crest near where it belongs. */
  signX: number;
  /** Row of that crest, within the far panel. */
  crestY: number;
  /** Row the letters start on. */
  signTop: number;
  left: number;
  wordWidth: number;
}

/**
 * The columns the sign may stand in, and why it is a band rather than a position.
 *
 * A background tile has no metres in it on its own, but the parallax arithmetic gives it
 * one: the camera's 640 px window sits over panel columns
 * `[camera * factor, camera * factor + 640)`. At `skyline_far`'s `factor = 0.005` that
 * window slides only about 420 px along this panel across the entire 5.12 km drive — so
 * every window the player will ever see **overlaps in one narrow band of columns**, and
 * anything drawn outside it leaves the frame somewhere along the boulevard.
 *
 * For the sign that is not a nicety. It is the one landmark that has to be visible from
 * the theatre district and from the Strip approach and from everywhere between, the way
 * the real one is visible from most of Los Angeles. Solving the two ends against each
 * other — the landmark's left edge must clear the *last* window's left, its right edge
 * must fit inside the *first* window's right, with a chunk of streamer overscan at each
 * end — leaves roughly columns 453 to 579 for the sign's centre. This is the middle of
 * that, with ±40 px to hunt a crest in, which lands the margins at about 23 px on both
 * sides.
 *
 * A test in the region builder checks the whole relationship against the *authored*
 * factor, because that number lives in the region source and this file cannot see it.
 */
const SIGN_BAND_CENTRE_PX = 516;
const SIGN_BAND_REACH_PX = 40;

/**
 * Where the sign goes. Pure, so the base panel and the emissive panel agree exactly.
 *
 * The crest is searched for rather than hardcoded, so the sign keeps standing on the
 * highest ground however the harmonics above are retuned — but only *within* the band,
 * and that ordering is the point: the band is a constraint and the crest is a
 * preference. The search used to be an unbounded hill-climb (the loop's own bound moved
 * with `signX` as it updated, so it walked as far as the ridge kept rising) and it
 * happily walked the sign a pixel outside the band, which put the transmitter's mast
 * over the right edge of the frame for the first few hundred metres of the drive.
 */
function signLayout(): SignLayout {
  const wordWidth = glyphWordWidth(SIGN_WORD, SIGN_SCALE);
  const from = SIGN_BAND_CENTRE_PX - SIGN_BAND_REACH_PX;
  const to = SIGN_BAND_CENTRE_PX + SIGN_BAND_REACH_PX;
  let signX = SIGN_BAND_CENTRE_PX;
  for (let x = from; x <= to; x += 4) {
    const at = wrapX(x, RIDGE_FAR_PX);
    if (SIGN_RIDGE_HEIGHT_AT(at) > SIGN_RIDGE_HEIGHT_AT(signX)) signX = at;
  }
  const crestY = RIDGE_FAR_HEIGHT_PX - SIGN_RIDGE_HEIGHT_AT(signX);
  const signTop = crestY - 5 * SIGN_SCALE - 3;
  return { signX, crestY, signTop, left: signX - Math.floor(wordWidth / 2), wordWidth };
}

/** How tall the Mt Lee transmitter stands above the ridge it is bolted to, and how wide
 *  at the base. Small on purpose: the real tower dwarfs the sign, but a mast drawn to
 *  that ratio on a 128 px panel is a pole up the middle of the sky. Twice the sign's
 *  letter height reads as "much taller than the sign" without becoming the subject. */
const TOWER_HEIGHT_PX = 20;
const TOWER_BASE_HALF_PX = 2;

/**
 * Where the Mt Lee transmitter stands: on the far range, just up-right of the sign.
 *
 * Not the far range's global summit, which is where the old mast went and could be
 * anywhere in the panel — usually nowhere near the sign, which left a lone lit dot on an
 * empty hilltop that read as a streetlamp floating in the sky rather than as a landmark.
 * The real tower is on Mount Lee directly behind and above the sign, and putting it
 * there gives the two of them one silhouette to share.
 *
 * The crest is searched for in a window to the right of the sign, so the tower stands on
 * high ground rather than halfway down a slope however the harmonics are retuned. Pure,
 * so the base panel and the emissive panel agree exactly.
 */
function towerLayout(): { towerX: number; baseY: number } {
  const { signX, wordWidth } = signLayout();
  /*
   * Clear of the letters, not merely near them. The search starts past the sign's own
   * right edge — an earlier window started from the sign's centre and put the mast
   * directly above the last two letters, which reads as one cluttered object rather than
   * as a tower on the ridge behind a sign.
   */
  const from = Math.round(wordWidth / 2) + 14;
  let towerX = wrapX(signX + from, RIDGE_FAR_PX);
  for (let offset = from; offset <= from + 60; offset += 2) {
    const at = wrapX(signX + offset, RIDGE_FAR_PX);
    if (FAR_RANGE_HEIGHT_AT(at) > FAR_RANGE_HEIGHT_AT(towerX)) towerX = at;
  }
  return { towerX, baseY: RIDGE_FAR_HEIGHT_PX - FAR_RANGE_HEIGHT_AT(towerX) };
}

/**
 * The transmitter's banding, top to bottom: the aviation red-and-white a tall mast
 * carries by law, in bands of three rows.
 *
 * `light_tail` rather than `alert` for the red. The alert ramp is a UI colour — it is
 * what a warning label is drawn in — and at this size its brighter, oranger red drew the
 * eye straight off the sign next to it. The tail-lamp red is darker and sits back into
 * the haze the way a painted steel structure four kilometres away actually does.
 */
const TOWER_BAND_PX = 3;
const TOWER_RED = 'light_tail_02';
const TOWER_WHITE = 'white_00';

/** Paint one column of the mast, banded, from `topY` down to `baseY`. */
function towerColumn(canvas: PixelCanvas, x: number, topY: number, baseY: number): void {
  for (let y = topY; y <= baseY; y++) {
    const band = Math.floor((y - topY) / TOWER_BAND_PX);
    canvas.plot(wrapX(x, RIDGE_FAR_PX), y, band % 2 === 0 ? TOWER_RED : TOWER_WHITE);
  }
}

/**
 * The Mt Lee transmitter: a banded lattice mast with a warning beacon on top.
 *
 * A centre column full height, two legs splaying to the base, and a cross brace every
 * band — which is all a lattice is at this scale, and enough that the silhouette reads
 * as a structure rather than as the plain grey pole it replaced. The beacon is drawn in
 * the *unlit* end of the tail ramp and lit at runtime by the emissive panel, the same
 * arrangement every other light in the region uses (invariant 7).
 */
function drawTransmitter(canvas: PixelCanvas): void {
  const { towerX, baseY } = towerLayout();
  const topY = baseY - TOWER_HEIGHT_PX;

  towerColumn(canvas, towerX, topY, baseY);

  /*
   * The legs, splaying from the mast's top third out to the base. Drawn as a column per
   * side stepped outward rather than as a diagonal line, so both stay banded in step
   * with the centre and the whole mast reads as one striped object.
   */
  for (const side of [-1, 1] as const) {
    for (let step = 1; step <= TOWER_BASE_HALF_PX; step++) {
      const legTop = baseY - Math.round((TOWER_HEIGHT_PX * (TOWER_BASE_HALF_PX - step + 1)) / (TOWER_BASE_HALF_PX + 1));
      towerColumn(canvas, towerX + side * step, legTop, baseY);
    }
  }

  // A cross brace on every other band line, tying the legs to the mast.
  for (let y = topY + TOWER_BAND_PX * 2; y < baseY; y += TOWER_BAND_PX * 2) {
    const reach = Math.max(1, Math.round((TOWER_BASE_HALF_PX * (y - topY)) / TOWER_HEIGHT_PX));
    for (let dx = -reach; dx <= reach; dx++) {
      canvas.plot(wrapX(towerX + dx, RIDGE_FAR_PX), y, TOWER_WHITE);
    }
  }

  // The beacon, unlit. Lit red after dark by `forgeRidgeFarGlow`.
  canvas.plot(wrapX(towerX, RIDGE_FAR_PX), topY - 1, 'light_tail_00');
}

/** The pale range on the horizon, with the Mt Lee transmitter standing over the sign. */
function drawFarRange(canvas: PixelCanvas, rng: Rng): void {
  const heightAt = FAR_RANGE_HEIGHT_AT;
  /*
   * The palest and least saturated of the three tiers. The first green cut drew this and
   * the sign's ridge two steps apart on the same ramp, and the two merged into one green
   * mass — tonal separation is what made them read as two distances when they were grey,
   * and going green does not excuse losing it.
   */
  drawRidge(canvas, heightAt, { body: 'foliage_04', crest: 'foliage_05', rim: 'foliage_05' });

  /*
   * Sun-bleached patches, heavily weighted to dry grass. These are the Hollywood Hills
   * in August: chaparral, which is olive and tan and only green in the gullies — not
   * the lawn the first green cut produced. The haze grey keeps the tier receding.
   */
  scrub(canvas, rng, {
    colourIds: ['dry_grass_02', 'dry_grass_03', 'sand_00', 'neutral_04'],
    density: 0.09,
    spreadPx: 3,
  });
}

/**
 * The sign's own ridge — the middle tier, and the one carrying every landmark.
 *
 * The sign, the graded shelf it stands on, the fire road that switchbacks up to it and
 * the rock outcrops all live on this one tier rather than being spread across three,
 * because they all have to read at the *same* distance: a fire road one tier back from
 * the sign it serves is a fire road going somewhere else.
 */
function drawSignRidge(canvas: PixelCanvas, rng: Rng): void {
  const heightAt = SIGN_RIDGE_HEIGHT_AT;
  drawRidge(canvas, heightAt, { body: 'foliage_02', crest: 'foliage_03', rim: 'foliage_04' });

  /*
   * Rock outcrops on the steeper stretches, where a hillside actually shows its bones.
   * Steepness is the profile's own local gradient, so the outcrops move with the hill
   * instead of being scattered over flat ground where nothing would be exposed.
   */
  for (let x = 2; x < RIDGE_FAR_PX - 2; x++) {
    const slope = Math.abs(heightAt(x + 2) - heightAt(x - 2));
    if (slope < 2 || !rng.chance(0.025)) continue;
    const top = canvas.height - heightAt(x) + rng.int(2, 10);
    const size = rng.int(2, 5);
    for (let dy = 0; dy < size; dy++) {
      for (let dx = 0; dx < size; dx++) {
        if (!rng.chance(0.7)) continue;
        if (!canvas.isOpaque(wrapX(x + dx, RIDGE_FAR_PX), top + dy)) continue;
        canvas.plot(wrapX(x + dx, RIDGE_FAR_PX), top + dy, rng.chance(0.5) ? 'neutral_01' : 'neutral_00');
      }
    }
  }

  /*
   * Scrub on the far tiers is drawn in *neighbouring* tones rather than in true foliage
   * green. At this distance haze has taken the colour out of a hillside, and dropping
   * saturated green onto pale grey does not read as chaparral — it reads as confetti,
   * which is precisely what the first cut of this panel looked like.
   */
  scrub(canvas, rng, {
    colourIds: ['dry_grass_01', 'dry_grass_02', 'foliage_01', 'foliage_03'],
    density: 0.08,
    spreadPx: 2,
  });

  /*
   * The sign itself, on the highest crest within reach of where the old version put it
   * — searched rather than hardcoded, for the same reason as the mast. Small, the way
   * the real one reads from the boulevard: legible, never dominant. The support posts
   * under the letters and the scraped-bare shelf behind them are what stop nine white
   * glyphs reading as a caption printed over the artwork.
   */
  const { signX, crestY, signTop, left, wordWidth } = signLayout();

  for (let x = left - 5; x < left + wordWidth + 5; x++) {
    const at = wrapX(x, RIDGE_FAR_PX);
    const top = canvas.height - heightAt(at);
    for (let y = top; y < top + 6; y++) {
      if (canvas.isOpaque(at, y)) canvas.plot(at, y, 'sand_01');
    }
  }

  let cursor = left;
  for (const letter of SIGN_WORD) {
    // Posts first, so the letter faces sit over them.
    for (const postX of [cursor + 1, cursor + 4]) {
      canvas.vLine(wrapX(postX, RIDGE_FAR_PX), signTop + 5 * SIGN_SCALE, 4, 'neutral_00');
    }
    drawGlyph(canvas, letter, cursor, signTop, 'white_02', SIGN_SCALE);
    cursor += 4 * SIGN_SCALE;
  }

  // Three switchback legs of fire road, each a light line with a shadow under it.
  for (let leg = 0; leg < 3; leg++) {
    const fromX = signX + (leg % 2 === 0 ? -48 : 48) - leg * 5;
    const toX = signX + (leg % 2 === 0 ? 26 : -26);
    const y = crestY + 8 + leg * 7;
    const steps = Math.abs(toX - fromX);
    const direction = Math.sign(toX - fromX);
    for (let step = 0; step <= steps; step++) {
      const at = wrapX(fromX + direction * step, RIDGE_FAR_PX);
      const row = y - Math.round((step / Math.max(1, steps)) * 6);
      if (!canvas.isOpaque(at, row)) continue;
      canvas.plot(at, row, 'sand_02');
      canvas.plot(at, row + 1, 'neutral_01');
    }
  }
}

/**
 * The far layer: two hillside tiers with a haze band between them.
 *
 * The haze pass is what makes one panel read as two distances rather than as two shades
 * of grey — the range is drawn, then partly washed out from its foot upward, then the
 * sign's ridge is drawn crisply over it.
 *
 * There is no third tier in here. An earlier cut had a dark near spur below the sign's
 * ridge, and once the canyon shoulder existed on its own layer the spur was entirely
 * hidden behind it — two objects drawing the same silhouette, one of them wasted. The
 * near hill is the canyon panel, which has the better claim to it: at factor 0.18 it
 * actually moves at a different rate from the range behind it, and a tier that shares
 * its neighbour's factor is a shade, not a distance.
 */
function forgeRidgeFar(): PixelCanvas {
  const canvas = new PixelCanvas(RIDGE_FAR_PX, RIDGE_FAR_HEIGHT_PX);

  drawFarRange(canvas, streamFor('ridge_far_range'));
  hazeFoot(canvas, streamFor('ridge_far_haze_back'), 20, 'neutral_04');
  drawSignRidge(canvas, streamFor('ridge_far_sign'));
  /*
   * The transmitter goes on last, after both ridges and the haze between them.
   *
   * It stands on the far range, so the obvious place for it is inside `drawFarRange` —
   * and that is where it was, until the sign ridge's own scrub pass, which speckles
   * every opaque pixel it passes over, put dry grass through the middle of a steel mast
   * twenty rows up in the sky. A structure is not terrain and nothing after it should be
   * weathering it, which is easiest to guarantee by drawing it after everything that
   * weathers. It sits above both crests, so there is nothing left for it to occlude.
   */
  drawTransmitter(canvas);
  hazeFoot(canvas, streamFor('ridge_far_haze_front'), 8, 'neutral_03');

  return canvas;
}

/**
 * The far layer's two emissive companions: the sign's core, and the halo around it.
 *
 * Split rather than one combined panel because the client now breathes the sign
 * (`signGlowPulse`) by fading the halo in and out over a *steady* core, and an overlay
 * that never changes cannot be the thing that changes. The core alone is the floor of
 * the breath, smaller than the sign has ever read before this; core-plus-halo at full
 * strength is exactly the sign this pair replaces, pixel for pixel — the ceiling of the
 * breath is the old fixed glow and nothing more than it.
 *
 * Both on the same canvas size and origin as the base panel, so each is drawn at the
 * identical position and only its own alpha and blend mode differ (CLAUDE.md invariant
 * 7) — and the reason the sign's position is computed by `signLayout` rather than
 * repeated here is that a glow one pixel off its letters would only be visible after
 * dark, which is the worst possible time to find out.
 */
function forgeRidgeFarGlowCore(): PixelCanvas {
  const canvas = new PixelCanvas(RIDGE_FAR_PX, RIDGE_FAR_HEIGHT_PX);
  const { signTop, left } = signLayout();

  // Undithered, one step down the ramp from the brightest - the core carries the read
  // whether or not the halo around it is showing.
  let cursor = left;
  for (const letter of SIGN_WORD) {
    drawGlyph(canvas, letter, cursor, signTop, 'glass_lit_01', SIGN_SCALE);
    cursor += 4 * SIGN_SCALE;
  }

  return canvas;
}

/**
 * The one-pixel dilation halo around the sign's core, with the core's own pixels
 * subtracted out of it.
 *
 * The same glyphs, drawn four times offset by one pixel each way. The first version
 * drew a halo as a glyph one scale step *larger* (3 instead of 2), which is not a halo
 * - a 3x glyph is 9x15 against the letter's 6x10, so it overhung by three pixels to the
 * right and five below, and at the sign's 8 px letter pitch neighbouring halos ran into
 * each other, producing a solid bar of light roughly half again the size of the sign it
 * was supposed to be lighting. Dilation keeps the glow the shape of the thing glowing.
 *
 * **Subtracting `core` is not tidying, it is the whole reason this is a separate
 * function from a flat dilation pass.** Two additive layers, drawn independently and
 * composited on screen, do not overwrite each other the way two drawing calls onto one
 * shared canvas do - a dilated pixel that happens to land back on a letter's own shape
 * (real for a concave glyph) would, left in, add a second copy of that pixel's light on
 * top of the core's, every frame, at both ends of the breath. Removing it here is what
 * lets `core` and `halo` sum back into exactly the original combined glow at full
 * strength, with nothing double-counted.
 */
function forgeRidgeFarGlowHalo(core: PixelCanvas): PixelCanvas {
  const canvas = new PixelCanvas(RIDGE_FAR_PX, RIDGE_FAR_HEIGHT_PX);
  const { signTop, left } = signLayout();

  const dilation: readonly [number, number][] = [
    [-1, 0],
    [1, 0],
    [0, -1],
    [0, 1],
  ];
  for (const [dx, dy] of dilation) {
    let cursor = left;
    for (const letter of SIGN_WORD) {
      drawGlyph(canvas, letter, cursor + dx, signTop + dy, 'glass_lit_00', SIGN_SCALE);
      cursor += 4 * SIGN_SCALE;
    }
  }

  /*
   * Half the halo, checkerboarded away.
   *
   * A solid one-pixel ring was still too much: the overlay is composited additively, so
   * every halo pixel blooms, and a ring right around a six-by-ten letter is a fifth of
   * the sign's area glowing at full strength. Dropping every other pixel is the pixel-art
   * way to halve a glow's weight without going to a soft edge, which binary alpha cannot
   * express anyway. Positional rather than random, so it stays a texture and not noise.
   */
  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if ((x + y) % 2 === 0) continue;
      if (canvas.get(x, y) === null) continue;
      canvas.clear(x, y);
    }
  }

  for (let y = 0; y < canvas.height; y++) {
    for (let x = 0; x < canvas.width; x++) {
      if (core.isOpaque(x, y) && canvas.isOpaque(x, y)) canvas.clear(x, y);
    }
  }

  return canvas;
}

/**
 * The transmitter's warning beacon, lit — on its own panel rather than the sign's.
 *
 * It used to be the last thing drawn onto `forgeRidgeFarGlow`, which was correct for
 * how it looked and wrong for how it behaved: composited there, it could only ever be
 * on exactly when the sign's floodlighting was, and an obstruction beacon does not
 * glow steadily, it flashes. Giving it a separate panel — the same canvas size, so it
 * tiles in the same lockstep as the sign's own glow and the day panel underneath both —
 * is what lets the client drive its alpha on a blink cycle (`beaconLit`) independently
 * of every other light in the frame.
 *
 * **Red, which is the one colour on either far-panel glow that is not from the warm
 * ramps.** Every other light on this hillside is a window or a streetlamp and belongs
 * to the sodium-and-tungsten family the rest of the night is drawn in; an obstruction
 * beacon is red by aviation rule everywhere, and drawing it amber to match the
 * palette's habit would make the one landmark light in the sky read as another lit
 * window. Halo first so the core lands on top of it.
 */
function forgeRidgeFarBeacon(): PixelCanvas {
  const canvas = new PixelCanvas(RIDGE_FAR_PX, RIDGE_FAR_HEIGHT_PX);
  const { towerX, baseY } = towerLayout();
  const beaconY = baseY - TOWER_HEIGHT_PX - 1;
  for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
    canvas.plot(wrapX(towerX + dx, RIDGE_FAR_PX), beaconY + dy, 'light_tail_02');
  }
  canvas.plot(wrapX(towerX, RIDGE_FAR_PX), beaconY, 'light_brake_01');
  return canvas;
}

// ---------------------------------------------------------------------------
// The canyon shoulder: hillside houses, cypresses, a road with a guardrail
// ---------------------------------------------------------------------------

/**
 * A hillside house: a box on stilts with a roof and a window or two.
 *
 * The stilts are the whole point. A Hollywood Hills house sitting flat on the ground
 * reads as a shed in a field; the posts under its downhill half are what say "built on
 * a slope steeper than it should be", which is the character of the place.
 */
function drawHillsideHouse(
  canvas: PixelCanvas,
  rng: Rng,
  options: { x: number; groundY: number; width: number; height: number },
): void {
  const { x, groundY, width, height } = options;
  const top = groundY - height;

  for (let postX = x + Math.floor(width / 2); postX < x + width; postX += 4) {
    canvas.vLine(postX, top, height + 6, 'wood_01');
  }

  canvas.fillRect(x, top, width, height, 'sand_01');
  canvas.hLine(x, top, width, 'sand_03');
  canvas.vLine(x, top, height, 'sand_02');
  canvas.vLine(x + width - 1, top, height, 'neutral_00');

  // A shallow pitch or a flat roof with a parapet — both are common up there.
  if (rng.chance(0.55)) {
    for (let step = 0; step < 3; step++) {
      canvas.hLine(x + step, top - 1 - step, width - step * 2, 'brick_01');
    }
  } else {
    canvas.hLine(x - 1, top - 1, width + 2, 'concrete_02');
  }

  // Windows in the `glass` ramp, so the runtime lights them by remap the way every
  // other window in the game does rather than by a second asset (invariant 7).
  for (let wx = x + 2; wx < x + width - 2; wx += 4) {
    if (!rng.chance(0.7)) continue;
    canvas.fillRect(wx, top + 2, 2, 2, rng.chance(0.35) ? 'glass_03' : 'glass_01');
  }
}

/** A cypress: a narrow flame-shaped silhouette. The other tree in those canyons. */
function drawCypress(canvas: PixelCanvas, rng: Rng, x: number, groundY: number, height: number): void {
  for (let row = 0; row < height; row++) {
    const through = row / Math.max(1, height - 1);
    // Widest a third of the way up, tapering to a point at the top.
    const halfWidth = Math.max(0, Math.round(Math.sin(Math.pow(through, 0.55) * Math.PI) * 3));
    const y = groundY - height + row;
    for (let dx = -halfWidth; dx <= halfWidth; dx++) {
      canvas.plot(x + dx, y, dx < 0 ? 'foliage_02' : 'foliage_01');
    }
    if (halfWidth > 0 && rng.chance(0.3)) canvas.plot(x - halfWidth, y, 'foliage_03');
  }
  canvas.vLine(x, groundY - 3, 3, 'wood_01');
}

/** The nearer canyon shoulder, and what people have built on it. */
function forgeCanyon(): PixelCanvas {
  const canvas = new PixelCanvas(CANYON_PX, CANYON_HEIGHT_PX);
  const rng = streamFor('canyon');
  const heightAt = CANYON_HEIGHT_AT;
  drawRidge(canvas, heightAt, { body: 'foliage_01', crest: 'foliage_02', rim: 'foliage_03' });
  // The nearest tier, so the least hazed and the darkest: a hillside in its own shadow.
  scrub(canvas, rng, {
    colourIds: ['foliage_00', 'foliage_02', 'dry_grass_00', 'dry_grass_01'],
    density: 0.09,
    spreadPx: 2,
  });

  /*
   * The canyon road: a pale line a little way down from the crest, following the slope,
   * with guardrail posts on its downhill side. It is the strongest single cue that the
   * hill is a *place* rather than scenery, and it costs three rows.
   */
  for (let x = 0; x < CANYON_PX; x++) {
    const road =
      canvas.height - heightAt(x) + 16 + Math.round(Math.sin((x / CANYON_PX) * Math.PI * 6) * 4);
    if (!canvas.isOpaque(x, road)) continue;
    canvas.plot(x, road, 'asphalt_04');
    canvas.plot(x, road + 1, 'asphalt_02');
    canvas.plot(x, road - 1, 'concrete_04');
    if (x % 6 === 0) canvas.plot(x, road + 2, 'metal_04');
  }

  // Retaining walls where the slope is steepest — the only way anything gets built there.
  for (let x = 4; x < CANYON_PX - 24; x++) {
    if (Math.abs(heightAt(x + 3) - heightAt(x - 3)) < 2 || !rng.chance(0.02)) continue;
    const width = rng.int(10, 22);
    const top = canvas.height - heightAt(x) + rng.int(22, 40);
    canvas.fillRect(x, top, width, 3, 'concrete_02');
    canvas.hLine(x, top, width, 'concrete_04');
  }

  let cursor = rng.int(10, 60);
  while (cursor < CANYON_PX - 30) {
    const width = rng.int(12, 26);
    drawHillsideHouse(canvas, rng, {
      x: cursor,
      groundY: canvas.height - heightAt(cursor) + rng.int(3, 9),
      width,
      height: rng.int(7, 12),
    });
    cursor += width + rng.int(30, 110);
  }

  cursor = rng.int(4, 40);
  while (cursor < CANYON_PX - 8) {
    drawCypress(canvas, rng, cursor, canvas.height - heightAt(cursor) + rng.int(2, 7), rng.int(9, 17));
    cursor += rng.int(18, 70);
  }

  hazeFoot(canvas, streamFor('canyon_haze'), 10, 'neutral_03');
  return canvas;
}

// ---------------------------------------------------------------------------
// The boulevard's low-rise sprawl
// ---------------------------------------------------------------------------

/**
 * What a block on the mid layer is.
 *
 * The thing that makes a city read as Los Angeles is how far the low-rise runs before
 * anything tall happens — so this panel is deliberately flat in silhouette, and its
 * interest comes from blocks being different *kinds* of building rather than different
 * heights. A run of identical boxes at random heights is what the old panel was, and it
 * read as a bar chart.
 */
type BlockKind = 'shopfront' | 'deco' | 'warehouse' | 'theatre' | 'parking';

const BLOCK_KINDS: readonly BlockKind[] = ['shopfront', 'deco', 'warehouse', 'theatre', 'parking'];

/**
 * Wall tones per kind, and the reason this layer is not drawn in the `neutral` ramp.
 *
 * Every other distance layer here is neutral grey, because haze desaturates whatever it
 * is looking at and a distant hill genuinely has no colour left. This layer is at factor
 * 0.3 — the near background, a block or two away rather than a mile — and at that
 * distance a stucco shopfront is still warm and a brick warehouse is still red. Drawing
 * it neutral like the hills was what made the first cut read as a wall of identical
 * grey towers: the silhouette was varied and nothing else was.
 *
 * Still low in each ramp, so it stays behind the street rather than competing with it,
 * and still neutral in the invariant-7 sense — these are the materials' own base tones,
 * with no lighting baked into any of them.
 */
const BLOCK_TONES: Readonly<Record<BlockKind, { body: string; edge: string; shadow: string }>> = {
  shopfront: { body: 'stucco_01', edge: 'stucco_02', shadow: 'stucco_00' },
  deco: { body: 'sand_01', edge: 'sand_02', shadow: 'sand_00' },
  warehouse: { body: 'brick_01', edge: 'brick_02', shadow: 'brick_00' },
  theatre: { body: 'brick_02', edge: 'brick_03', shadow: 'brick_00' },
  parking: { body: 'concrete_01', edge: 'concrete_03', shadow: 'concrete_00' },
};

function drawBlockBody(
  canvas: PixelCanvas,
  kind: BlockKind,
  x: number,
  top: number,
  width: number,
  height: number,
): void {
  const tones = BLOCK_TONES[kind];
  canvas.fillRect(x, top, width, height, tones.body);
  // Brick gets coursing. It is the one material whose texture is legible at this
  // distance, and it is most of why a warehouse reads as a warehouse.
  if (kind === 'warehouse' || kind === 'theatre') {
    for (let y = top + 2; y < top + height; y += 3) canvas.hLine(x, y, width, tones.shadow);
  }
  canvas.hLine(x, top, width, tones.edge);
  canvas.vLine(x, top, height, tones.edge);
  // A dark column down the far side of every block, so a run of them reads as separate
  // buildings with gaps of shadow between rather than as one continuous facade.
  canvas.vLine(x + width - 1, top, height, tones.shadow);
}

/** Windows, which are most of what distinguishes one kind of block from another. */
function drawBlockWindows(
  canvas: PixelCanvas,
  rng: Rng,
  kind: BlockKind,
  x: number,
  top: number,
  width: number,
  groundY: number,
): void {
  switch (kind) {
    case 'deco': {
      // Vertical ribbons running the full height: the Art Deco signature.
      for (let wx = x + 4; wx < x + width - 4; wx += 7) {
        for (let wy = top + 4; wy < groundY - 8; wy++) {
          canvas.plot(wx, wy, 'glass_01');
          canvas.plot(wx + 1, wy, rng.chance(0.2) ? 'glass_03' : 'glass_02');
        }
      }
      break;
    }
    case 'warehouse': {
      // Clerestory glazing high up, and a roller door below it.
      for (let wx = x + 2; wx < x + width - 2; wx += 6) canvas.fillRect(wx, top + 2, 4, 3, 'glass_01');
      const doorWidth = Math.floor(width / 3);
      const doorX = x + doorWidth;
      canvas.fillRect(doorX, groundY - 8, doorWidth, 7, 'metal_02');
      for (let wy = groundY - 8; wy < groundY - 1; wy += 2) canvas.hLine(doorX, wy, doorWidth, 'metal_03');
      break;
    }
    case 'parking': {
      // Open decks: a dark band per level with a pale spandrel between them.
      for (let wy = top + 3; wy < groundY - 3; wy += 5) {
        canvas.fillRect(x + 2, wy, width - 4, 3, 'ink_02');
        canvas.hLine(x + 2, wy + 3, width - 4, 'concrete_03');
      }
      break;
    }
    case 'theatre': {
      // A blank upper wall — a theatre's whole face is its marquee — with an arched
      // window either side of centre.
      for (const wx of [x + 3, x + width - 7]) {
        canvas.fillRect(wx, top + 4, 4, 6, 'glass_01');
        canvas.plot(wx + 1, top + 3, 'glass_02');
        canvas.plot(wx + 2, top + 3, 'glass_02');
      }
      break;
    }
    default: {
      // Ordinary punched sash windows on an irregular grid.
      for (let wy = top + 5; wy < groundY - 6; wy += 5) {
        for (let wx = x + 3; wx < x + width - 3; wx += 5) {
          if (!rng.chance(0.5)) continue;
          canvas.plot(wx, wy, 'glass_01');
          canvas.plot(wx + 1, wy, rng.chance(0.25) ? 'glass_03' : 'glass_02');
        }
      }
      break;
    }
  }
}

/**
 * Roof furniture, which is where a Los Angeles roofline's whole character lives:
 * water tanks, billboards, sign frames, plant and aerials.
 *
 * One item per block, chosen by weight. Two would be clutter at this distance, and
 * none is what made the old panel a row of empty parapets.
 */
function drawRoofFurniture(
  canvas: PixelCanvas,
  rng: Rng,
  kind: BlockKind,
  x: number,
  top: number,
  width: number,
): void {
  if (width < 14) return;
  const roll = rng.range(0, 1);

  if (roll < 0.22) {
    // A water tank on a frame — the one silhouette everybody reads as "roof".
    const tankWidth = rng.int(6, 9);
    const tankX = x + rng.int(2, Math.max(3, width - tankWidth - 2));
    canvas.fillRect(tankX, top - 9, tankWidth, 6, 'wood_02');
    for (let ty = top - 9; ty < top - 3; ty += 2) canvas.hLine(tankX, ty, tankWidth, 'wood_01');
    canvas.hLine(tankX - 1, top - 10, tankWidth + 2, 'metal_02');
    for (const legX of [tankX + 1, tankX + tankWidth - 2]) canvas.vLine(legX, top - 3, 3, 'wood_01');
  } else if (roll < 0.44) {
    // A billboard on legs, with the lamps that light its face from below at night.
    const boardWidth = Math.min(width - 4, rng.int(14, 26));
    const boardX = x + rng.int(1, Math.max(2, width - boardWidth - 1));
    canvas.fillRect(boardX, top - 12, boardWidth, 9, 'ui_02');
    canvas.fillRect(boardX + 1, top - 11, boardWidth - 2, 7, 'ui_03');
    canvas.hLine(boardX, top - 12, boardWidth, 'ui_04');
    for (const legX of [boardX + 2, boardX + boardWidth - 3]) canvas.vLine(legX, top - 3, 3, 'metal_02');
    for (let lampX = boardX + 2; lampX < boardX + boardWidth - 2; lampX += 6) {
      canvas.plot(lampX, top - 2, 'light_head_00');
    }
  } else if (roll < 0.6) {
    /*
     * A rooftop sign: uprights on a lattice, and no glyphs. Legible text four pixels
     * tall is not legible, and baking a word in would need a new file per word rather
     * than new data (SRS §43.1).
     */
    const signWidth = Math.min(width - 6, rng.int(12, 22));
    const signX = x + rng.int(2, Math.max(3, width - signWidth - 2));
    canvas.hLine(signX, top - 11, signWidth, 'metal_03');
    canvas.hLine(signX, top - 4, signWidth, 'metal_02');
    for (let ux = signX; ux < signX + signWidth; ux += 3) {
      canvas.vLine(ux, top - 11, 8, rng.chance(0.5) ? 'ui_accent_01' : 'metal_03');
      if (rng.chance(0.5)) canvas.plot(ux, top - 12, 'light_amber_00');
    }
  } else if (roll < 0.78) {
    // Plant: an air handler and a vent stack, which is what most roofs actually carry.
    const boxWidth = rng.int(5, 10);
    const boxX = x + rng.int(2, Math.max(3, width - boxWidth - 2));
    canvas.fillRect(boxX, top - 4, boxWidth, 4, 'metal_02');
    canvas.hLine(boxX, top - 4, boxWidth, 'metal_04');
    canvas.vLine(boxX + boxWidth + 2, top - 7, 7, 'metal_01');
    canvas.plot(boxX + boxWidth + 2, top - 8, 'metal_03');
  } else if (kind !== 'parking') {
    // An aerial array. Cheap, and it breaks up a run of flat parapets.
    const mastX = x + rng.int(3, Math.max(4, width - 4));
    const mastHeight = rng.int(6, 13);
    canvas.vLine(mastX, top - mastHeight, mastHeight, 'metal_03');
    for (let armY = top - mastHeight + 2; armY < top - 2; armY += 3) {
      canvas.hLine(mastX - 2, armY, 5, 'metal_02');
    }
  }
}

/** A fire escape zigzagging down a facade. Half of Hollywood Boulevard has one. */
function drawFireEscape(canvas: PixelCanvas, x: number, top: number, groundY: number): void {
  let flip = false;
  for (let y = top + 6; y < groundY - 6; y += 6) {
    canvas.hLine(x, y, 7, 'metal_02');
    canvas.hLine(x, y + 1, 7, 'metal_01');
    canvas.line(flip ? x : x + 6, y + 1, flip ? x + 6 : x, y + 5, 'metal_03');
    flip = !flip;
  }
  canvas.vLine(x, top + 6, Math.max(0, groundY - top - 12), 'metal_03');
  canvas.vLine(x + 6, top + 6, Math.max(0, groundY - top - 12), 'metal_03');
}

/**
 * The mid-distance band: Hollywood Boulevard's low-rise sprawl.
 *
 * Widths are laid out first so the run adds up to exactly the panel and the last block
 * is a whole one — growing blocks until the edge and clipping the last leaves a sliver,
 * and a sliver at the seam is precisely where a tiled panel gets noticed. The first and
 * last blocks are then forced to the same height *and* the same kind, which is the rest
 * of the tiling contract: a repeat joins without a step and without the material
 * changing across it.
 */
function forgeLowRise(): PixelCanvas {
  const canvas = new PixelCanvas(LOWRISE_PX, LOWRISE_HEIGHT_PX);
  const rng = streamFor('lowrise');
  const groundY = LOWRISE_HEIGHT_PX;

  const widths: number[] = [];
  let laid = 0;
  while (LOWRISE_PX - laid > 46) {
    const width = rng.int(18, 44);
    widths.push(width);
    laid += width;
  }
  widths.push(LOWRISE_PX - laid);

  const EDGE_HEIGHT = 26;
  const EDGE_KIND: BlockKind = 'shopfront';

  const blocks: { x: number; width: number; height: number; kind: BlockKind }[] = [];
  let x = 0;
  let previousHeight = EDGE_HEIGHT;
  for (const [index, width] of widths.entries()) {
    const atEdge = index === 0 || index === widths.length - 1;
    /*
     * Heights walk from their neighbour rather than being rolled independently. An
     * independent roll per block gives a comb; a walk gives runs of similar height with
     * the occasional taller building standing out of them, which is what a real street
     * of mixed vintages looks like. The rare `+10..28` jump is that taller building.
     */
    const height = atEdge
      ? EDGE_HEIGHT
      : Math.max(
          16,
          Math.min(66, previousHeight + rng.int(-12, 12) + (rng.chance(0.1) ? rng.int(10, 26) : 0)),
        );
    const kind = atEdge ? EDGE_KIND : (rng.pick(BLOCK_KINDS) as BlockKind);
    blocks.push({ x, width, height, kind });
    previousHeight = height;
    x += width;
  }

  for (const block of blocks) {
    const top = groundY - block.height;
    drawBlockBody(canvas, block.kind, block.x, top, block.width, block.height);
    drawBlockWindows(canvas, rng, block.kind, block.x, top, block.width, groundY);
    drawRoofFurniture(canvas, rng, block.kind, block.x, top, block.width);
    if (block.kind === 'shopfront' && block.width > 26 && block.height > 34 && rng.chance(0.45)) {
      drawFireEscape(canvas, block.x + rng.int(3, block.width - 10), top, groundY);
    }
    // A cornice where the ground floor meets the storey above it — the horizontal that
    // makes a run of blocks read as a *street* rather than as a fence.
    if (block.height > 22) {
      canvas.hLine(block.x, groundY - 14, block.width, block.kind === 'warehouse' ? 'brick_03' : 'neutral_04');
    }
  }

  /*
   * Palm crowns rising between the roofs. Crowns only: the trunks belong to the
   * foreground layer, and a whole palm drawn here would be a palm at the wrong distance
   * standing in the middle of a building.
   */
  for (const block of blocks) {
    if (block.height > 34 || !rng.chance(0.28)) continue;
    const crownX = block.x + rng.int(2, Math.max(3, block.width - 3));
    const crownY = groundY - block.height - rng.int(4, 12);
    for (let frond = 0; frond < 7; frond++) {
      const spread = (frond / 6) * 2 - 1;
      for (let step = 0; step <= 6; step++) {
        const through = step / 6;
        canvas.plot(
          wrapX(crownX + Math.round(spread * 7 * through), LOWRISE_PX),
          crownY - Math.round(Math.sin(through * Math.PI * 0.7) * 3) + Math.round(3 * through * through),
          through < 0.7 ? 'foliage_02' : 'foliage_01',
        );
      }
    }
    canvas.vLine(crownX, crownY, Math.max(0, groundY - block.height - crownY + 2), 'wood_01');
  }

  /*
   * Power poles with catenary wires strung between them — the single most Los Angeles
   * thing on any street there. The sag is a half-sine between neighbours, and the last
   * span wraps past the seam to reach the first pole of the next repeat, so the wire
   * is continuous across the tile rather than stopping dead at both edges.
   */
  const poleXs: number[] = [];
  for (let poleX = 24; poleX < LOWRISE_PX; poleX += rng.int(120, 190)) poleXs.push(poleX);
  /*
   * `POLE_TOP_Y` clears the tallest ordinary roof (`groundY - 62`) by a few rows without
   * reaching the sign's ridge above. An earlier cut ran the poles to the very top of the
   * panel and strung the wires up there, which put them in mid-air above the buildings
   * instead of over the street in front of them.
   */
  const POLE_TOP_Y = groundY - 68;
  for (const poleX of poleXs) {
    canvas.vLine(poleX, POLE_TOP_Y, groundY - POLE_TOP_Y, 'wood_01');
    canvas.hLine(poleX - 4, POLE_TOP_Y + 4, 9, 'wood_02');
    canvas.hLine(poleX - 3, POLE_TOP_Y + 10, 7, 'wood_02');
  }
  for (const [index, poleX] of poleXs.entries()) {
    const nextX =
      index + 1 < poleXs.length ? (poleXs[index + 1] as number) : (poleXs[0] as number) + LOWRISE_PX;
    const span = nextX - poleX;
    if (span <= 0) continue;
    for (let step = 0; step <= span; step++) {
      const through = step / span;
      const sag = Math.round(Math.sin(through * Math.PI) * 5);
      const at = wrapX(poleX + step, LOWRISE_PX);
      canvas.plot(at, POLE_TOP_Y + 4 + sag, 'ink_03');
      if (step % 2 === 0) canvas.plot(at, POLE_TOP_Y + 10 + Math.round(sag * 0.7), 'ink_02');
    }
  }

  /*
   * No global grain pass on this layer. There was one, in the `neutral` ramp, left over
   * from when every block was neutral grey — and once the blocks became stucco and brick
   * it was scattering grey-blue speckle across brown walls, which read as dirt on the
   * screen rather than as texture on a building. Material texture belongs to the
   * material, and `drawBlockBody` does it per block in that block's own ramp.
   */
  hazeFoot(canvas, streamFor('lowrise_haze'), 6, 'neutral_03');
  return canvas;
}

// ---------------------------------------------------------------------------

/** Everything this generator produces, keyed by path under `assets/environment/`. */
export function forgeHollywoodParallax(): Map<string, PixelCanvas> {
  const canyon = forgeCanyon();
  const lowRise = forgeLowRise();
  const ridgeFarCore = forgeRidgeFarGlowCore();

  return new Map<string, PixelCanvas>([
    ['hollywood/cloud_01.png', forgeClouds()],
    ['hollywood/skyline_far_01.png', forgeRidgeFar()],
    ['hollywood/skyline_canyon_01.png', canyon],
    ['hollywood/skyline_mid_01.png', lowRise],
    ['hollywood/terrazzo_star_01.png', drawStarDecal()],

    /*
     * The emissive companions, named `<panel>_glow_01` so the client can derive the key
     * from the layer's own `assetId` rather than being told about them. Drawn additively
     * over their panel at an alpha the region clock drives.
     *
     * The hillside's is bespoke because the sign is painted in `white` — sun-bleached
     * paint, not glass — so the generic pass below would not see it, and the sign is
     * the one thing on that panel that has to be lit at night.
     */
    ['hollywood/skyline_far_beacon_01.png', forgeRidgeFarBeacon()],
    ['hollywood/skyline_far_core_01.png', ridgeFarCore],
    ['hollywood/skyline_far_halo_01.png', forgeRidgeFarGlowHalo(ridgeFarCore)],
    // Hillside houses: a handful of windows on, scattered up a dark canyon.
    ['hollywood/skyline_canyon_glow_01.png', forgeEmissiveFrom(canyon, streamFor('canyon_lit'), { litWindowChance: 0.55 })],
    // The boulevard's own buildings, and the lamps on their rooftop signage.
    ['hollywood/skyline_mid_glow_01.png', forgeEmissiveFrom(lowRise, streamFor('lowrise_lit'), { litWindowChance: 0.32 })],
  ]);
}

/**
 * Panel geometry, exported so the area definition's `yOffsetPx` values and the tests
 * read the same numbers this file drew against.
 *
 * A background panel is placed by subtracting its own height from the facade row, so a
 * panel whose height changed and whose offset did not would float above the street or
 * sink into it — which is why these are imported rather than written down twice.
 */
/**
 * The columns the sign and the transmitter together occupy on the far panel.
 *
 * Exported because the property that matters about them cannot be checked here: whether
 * the landmark stays inside the camera's window for the whole drive depends on the
 * `skyline_far` *factor*, which is authored in the region source. The region mirrors
 * these two numbers and a test there closes the loop — the same arrangement
 * `nonRepeatingPanelPx` already uses for the panel widths.
 */
function landmarkColumns(): { fromPx: number; toPx: number } {
  const { left, wordWidth } = signLayout();
  const { towerX } = towerLayout();
  // The beacon's halo reaches a pixel past the mast, and the mast a couple past centre.
  return { fromPx: left, toPx: towerX + TOWER_BASE_HALF_PX + 1 };
}

export const HOLLYWOOD_PARALLAX = Object.freeze({
  cloudPx: CLOUD_PX,
  cloudHeightPx: CLOUD_HEIGHT_PX,
  cloudDriftPxPerSecond: CLOUD_DRIFT_PX_PER_SECOND,
  ridgeFarPx: RIDGE_FAR_PX,
  ridgeFarHeightPx: RIDGE_FAR_HEIGHT_PX,
  canyonPx: CANYON_PX,
  canyonHeightPx: CANYON_HEIGHT_PX,
  lowRisePx: LOWRISE_PX,
  lowRiseHeightPx: LOWRISE_HEIGHT_PX,
  landmarkColumnsPx: Object.freeze(landmarkColumns()),
});
