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

import { AUTHORED_ART_SCALE } from '@carstasy/game-data';
import { createRng } from '@carstasy/utilities';
import type { Rng } from '@carstasy/utilities';
import { PixelCanvas } from '../canvas.js';
import {
  drawSignLetter,
  drawStarDecal,
  forgeEmissiveFrom,
  signLetterMetrics,
  signWordWidth,
} from '../shapes.js';
import type { SignLetterMetrics } from '../shapes.js';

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
/*
 * 1,824 in drawing space, so 3,648 rasterised.
 *
 * Sized by the one property that matters about this layer: the ridge carries the sign,
 * and the sign must never come round twice. A layer at factor `f` over a drive of
 * `travel` pixels needs `travel * f + NATIVE_WIDTH` of panel, which at 64 px/m over
 * Hollywood's 5,120 m — plus a chunk of streamer overscan at each end — is 3,599. It was
 * 1,280 when the world was half this size and the sum came to 1,799.
 *
 * Still under the 2,048 a WebGL implementation must support, in drawing space, and under
 * 4,096 rasterised. The region source mirrors the number and a test there closes the
 * loop, because whether the panel is wide enough depends on the layer's *factor*, which
 * is authored over there.
 */
export const RIDGE_FAR_PX = 3648;
export const RIDGE_FAR_HEIGHT_PX = 368;

/*
 * 2,048 in drawing space, so 4,096 rasterised.
 *
 * It was 4,480, sized to cover the entire 5,120 m drive at factor 0.045 so the canyon
 * shoulder never came round twice. That was already over the 2,048 px texture width
 * WebGL *guarantees* — the test beside it has been failing on that count — and doubling
 * the render scale doubled the rasterised width with it, which would have put it at
 * 8,960 and past what any GPU will hold.
 *
 * So this layer repeats, and the number is chosen for how long it takes to: 4,096
 * rasterised pixels at factor 0.045 is 91,000 world pixels, which at 64 px/m is about
 * 1.4 km, or roughly forty seconds at boulevard speed. That is a long way short of never,
 * and it is what fits. The ridge above it, which carries the sign and is the layer a
 * player actually reads as a landmark, still never repeats.
 */
export const CANYON_PX = 4096;
export const CANYON_HEIGHT_PX = 256;

/*
 * The low-rise band, at full resolution.
 *
 * It was 2,048 x 88 in drawing space with the authored-scale bridge rasterising it to
 * 4,096 x 176 — the same image this produces, drawn twice as coarsely. It is the layer
 * that suffered most from that: unlike a hillside, it is made almost entirely of *small
 * rectangles* — window openings, cornices, fire-escape treads, roof plant — and a
 * rectangle at the authored scale can only be an even number of real pixels in each
 * direction. So a three-pixel window was six, a one-pixel sill was two, and the
 * proportions of everything on the panel were quantised to a grid twice as coarse as the
 * street in front of it.
 *
 * Same output size, same texture budget, twice the resolution to draw into.
 */
export const LOWRISE_PX = 4096;
export const LOWRISE_HEIGHT_PX = 176;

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
  /*
   * Dithered in *device* space. Haze is a dither, and a dither made of 2x2 blocks is a
   * checkerboard — the one pattern the eye picks out instantly, which is exactly what the
   * foot of these hills looked like. Every pixel of the written image gets its own coin
   * here, so the gradient reads as atmosphere rather than as tiling. The geometry it is
   * applied over is untouched; only the grain of it changes.
   */
  const k = canvas.scale;
  const from = (canvas.height - depthPx) * k;
  const depth = depthPx * k;
  for (let y = from; y < canvas.pixelHeight; y++) {
    for (let x = 0; x < canvas.pixelWidth; x++) {
      if (!canvas.isOpaqueDevice(x, y)) continue;
      if (rng.chance((y - from) / depth)) canvas.plotDevice(x, y, colourId);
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
  /*
   * Drawn in *device* space, which is what turns this from confetti into chaparral.
   *
   * A clump used to be plotted in drawing space, so at the authored scale every one of
   * its pixels came out as a 2x2 block: a "three-pixel clump" was a six-pixel square with
   * hard corners, and a hillside covered in them read as noise laid *over* the terrain
   * rather than as terrain. The clumps are now the same size in world terms and made of
   * four times as many, four times smaller pixels, so the texture has a grain finer than
   * its own features — which is the whole difference between a texture and a pattern.
   *
   * Each clump is also shaded rather than flat: its top rows take the lighter end of the
   * palette it was given and its lower rows the darker, so a patch of scrub is a small
   * lit mass instead of a coloured blot. Bushes have tops.
   */
  const k = canvas.scale;
  const spread = options.spreadPx * k;
  const density = options.density / (k * k);
  const light = options.colourIds[0] as string;
  const dark = options.colourIds[options.colourIds.length - 1] as string;

  for (let y = 0; y < canvas.pixelHeight; y++) {
    for (let x = 0; x < canvas.pixelWidth; x++) {
      if (!canvas.isOpaqueDevice(x, y)) continue;
      if (!rng.chance(density)) continue;
      const colour = rng.pick(options.colourIds);
      const size = rng.int(Math.max(1, k), spread);
      const radius = size / 2;
      for (let dy = 0; dy < size; dy++) {
        for (let dx = 0; dx < size; dx++) {
          // Round-ish rather than square: a square clump has corners, and nothing on a
          // hillside does.
          const ox = dx - radius;
          const oy = dy - radius;
          if (ox * ox + oy * oy > radius * radius + radius) continue;
          if (!rng.chance(0.72)) continue;
          const top = dy < size / 3;
          const bottom = dy > (size * 2) / 3;
          canvas.plotDevice(
            (x + dx) % canvas.pixelWidth,
            y + dy,
            top ? light : bottom ? dark : colour,
          );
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

/**
 * Tones for one tier of hillside.
 *
 * `band` is the vertical ramp through the body, **crest first**, and it is the part
 * that was missing. A hill filled with one colour and given a lit crest line is a
 * silhouette: form shading can carve flanks out of it, but nothing gives it the tonal
 * *range* a real hillside has between its sun-baked top and the gullies at its foot. So
 * the body is a gradient now, dithered between neighbouring steps so it reads as a
 * continuous fall rather than as contour bands (invariant 8 — there is no partial alpha
 * and no blending, so a dither is the only fade available).
 *
 * Each tier's band also carries its *distance*. The far range runs through sand and dry
 * grass, the sign's ridge through dry grass into green, and the canyon shoulder is green
 * throughout — so the three read as three distances before the haze between them is
 * applied at all, which is what tonal separation means and what the first green cut
 * lost when it drew all three two steps apart on one ramp.
 */
interface RidgeTones {
  /** Crest to foot. Two or more steps. */
  readonly band: readonly string[];
  /** The lit line just under the silhouette. */
  readonly crest: string;
  /** The silhouette row itself. */
  readonly rim: string;
  /** The shadowed flank, where the profile falls away from the light. */
  readonly shade?: string;
}

/**
 * The ordered dither the hillside's gradient is mixed with: a 4 x 4 Bayer matrix.
 *
 * A two-step checker (`(x + y) % 2`) was the first version and it has one level — a
 * fifty-fifty mix — so anywhere the gradient sat near the middle of a step it produced a
 * perfect checkerboard, which is the single pattern the eye picks out fastest. Across a
 * flank that is most of the hill's height, that is not a dither, it is a texture nobody
 * asked for. Sixteen levels over a 4 x 4 cell spreads the same mixes into something that
 * reads as tone, and it is the same reasoning (and the same family of matrix) that took
 * the sky's own banding out.
 */
const BAYER_4X4: readonly number[] = Object.freeze([
  0, 8, 2, 10,
  12, 4, 14, 6,
  3, 11, 1, 9,
  15, 7, 13, 5,
]);

function bayerThreshold(x: number, y: number): number {
  return ((BAYER_4X4[(y % 4) * 4 + (x % 4)] as number) + 0.5) / 16;
}

/** Fill under a ridge profile, graduate it, shade its flanks and light its crest. */
function drawRidge(canvas: PixelCanvas, heightAt: (x: number) => number, tones: RidgeTones): void {
  const groundY = canvas.height;
  /*
   * The shade tone is the band's own last step rather than a separate colour, and that
   * is the difference between shading and staining.
   *
   * It *was* a separate colour, plotted straight over whatever the body had put down.
   * That worked while the body was one flat tone a single step above it. Against a
   * graduated body it does not: the shadow reaches most of the way down a flank, so a
   * fixed tone painted over that much of the hill simply replaces the gradient with a
   * slab — which is what turned a range that runs from sun-bleached sand at the crest
   * into green gullies into a green wall with a sand line on top of it.
   *
   * A shaded pixel now moves *along* the ramp instead: it takes the colour it would have
   * had a good way further down the hill. The gradient survives, the flanks still read as
   * flanks, and the shadow is a relationship between two tones rather than one tone.
   */
  const band = [...tones.band, ...(tones.shade === undefined ? [] : [tones.shade])];
  const steps = band.length;
  /** How far down the ramp being in shadow moves a pixel. */
  const SHADE_STEPS = 1.15;

  /*
   * How deep the shadow reaches under the crest, per column, and zero where the slope
   * faces the light.
   *
   * Measured over a *wide* window, not over neighbouring columns. These profiles are a
   * sum of low harmonics across a panel thousands of pixels wide, so the gradient
   * between one column and the next is a fraction of a pixel — the first version of this
   * sampled three columns either side, got almost nothing, and shaded a hillside with a
   * two-pixel line. The window is a fortieth of the panel, which is the scale the hill's
   * *shapes* are at and therefore the scale its light is at.
   */
  const window = Math.max(4, Math.round(canvas.width / 40));
  const shadeDepth: number[] = [];
  for (let x = 0; x < canvas.width; x++) {
    if (tones.shade === undefined) {
      shadeDepth.push(0);
      continue;
    }
    const ahead = heightAt((x + window) % canvas.width);
    const behind = heightAt((x - window + canvas.width) % canvas.width);
    const slope = (ahead - behind) / (window * 2);
    /*
     * A slope falling away to the right is turned toward a sun on the left and keeps the
     * lit ramp; one falling to the left is in its own shadow. The light direction is the
     * same one the whole game is lit from.
     *
     * The depth is a fraction of the hill's *own* height here rather than a fixed number
     * of rows: a band of a few pixels is a line under the crest, and a band that is most
     * of the flank is the flank being in shadow, which is what a hill in raking light
     * actually looks like.
     */
    const steep = slope >= 0 ? 0 : Math.min(1, Math.abs(slope) * 12);
    /*
     * Proportional to the steepness with no floor under it, so the shadow fades *out* as
     * a slope levels off. A constant term (it was `0.15 + steep * 0.5`) meant a column
     * whose slope was a hair under zero still shaded a sixth of its height while the
     * column beside it, a hair over, shaded none — a hard vertical seam down the hillside
     * at every crest and every trough, which is a far more conspicuous artefact than the
     * shading it was there to strengthen.
     */
    shadeDepth.push(Math.round(heightAt(x) * steep * 0.62));
  }

  /*
   * The body, as a vertical gradient through `band`.
   *
   * Each column is graduated over its *own* height rather than over the panel's, so a
   * low saddle runs through the whole ramp just as a tall peak does — graduating over the
   * panel would leave the saddles entirely in the crest tone and make the ramp read as a
   * horizontal band lying across the hills rather than as their own shading.
   *
   * The dither is a two-step ordered one taken against the fractional part of the
   * position in the ramp: a column halfway between two steps comes out as a checker of
   * both, and one a quarter of the way comes out mostly the nearer. That is the only fade
   * available — there is no partial alpha and no blending (invariant 8).
   */
  for (let x = 0; x < canvas.width; x++) {
    const height = heightAt(x);
    const top = groundY - height;
    const depth = shadeDepth[x] as number;
    for (let y = top; y < groundY; y++) {
      const through = (y - top) / Math.max(1, height - 1);
      const into = y - top;
      /*
       * How much of the shade step applies here. Full inside the band and easing off over
       * its last quarter, so the shadow fades into the lit body instead of ending on a
       * hard line — which on a hillside reads as a second ridge.
       */
      const shading =
        depth === 0 || into >= depth
          ? 0
          : into > depth * 0.75
            ? 1 - (into - depth * 0.75) / (depth * 0.25)
            : 1;
      const position = Math.min(steps - 1, through * (steps - 1) + shading * SHADE_STEPS);
      const lower = Math.min(steps - 1, Math.floor(position));
      const upper = Math.min(steps - 1, lower + 1);
      const mix = position - lower;
      canvas.plot(x, y, (mix > bayerThreshold(x, y) ? band[upper] : band[lower]) as string);
    }
  }

  for (let x = 0; x < canvas.width; x++) {
    const top = groundY - heightAt(x);
    canvas.plot(x, top, tones.rim);
    canvas.plot(x, top + 1, tones.crest);
    canvas.plot(x, top + 2, tones.crest);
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
  const canvas = new PixelCanvas(CLOUD_PX, CLOUD_HEIGHT_PX, AUTHORED_ART_SCALE);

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

/**
 * The pale range on the horizon.
 *
 * ## Standing higher, by growing the panel rather than moving it
 *
 * The hills used to top out about a sixth of the way up the frame, which is low for a
 * city whose whole northern edge is a mountain wall. The obvious way to raise them is to
 * subtract more in the area's `yOffsetPx` — and it is the wrong way: a distance panel is
 * placed by bottoming it out on the facade line, so lifting it lifts its *bottom edge*
 * too and leaves a hard horizontal cut that shows through every gap between the
 * frontages. The low-rise band in front is only guaranteed opaque for its bottom 32
 * rows, so there is nowhere to hide it.
 *
 * So the panel is taller and the base height is higher inside it. The foot stays exactly
 * where it was, on the facade line, and the crest rises by the difference.
 *
 * Base 280 of 368 and not higher, because the *mast* has to fit above the summit: the
 * harmonics add up to 42, so the highest crest is at row 46, and the transmitter is 40
 * rows plus its beacon. At 300 the one piece of detail on the summit is the part that
 * gets clipped.
 */
const FAR_RANGE_HEIGHT_AT = ridgeProfile(
  RIDGE_FAR_PX,
  /*
   * Three times the relief it had. The amplitudes used to sum to eleven pixels across a
   * panel a hundred and twenty-eight tall, which is not a mountain range — it is a green
   * band with a wobble in it, and no amount of shading rescues a silhouette that has
   * nothing in it to shade. Twenty-one pixels of swing puts real peaks and saddles in the
   * skyline while still leaving the crest clear of the panel's top edge.
   */
  [
    { period: 1, amplitude: 24, phase: 0.4 },
    { period: 3, amplitude: 12, phase: 1.9 },
    { period: 7, amplitude: 6, phase: 0.2 },
  ],
  280,
  220,
);

/**
 * The sign's own ridge. Amplitudes kept small enough that this tier's tallest crest
 * stays below the pale range's shallowest one — two ridges in one panel that can cross
 * each other stop reading as two distances and start reading as one lumpy hill. The far
 * range's trough is 220 and this one's peak is 216, which is the margin to preserve if
 * either is ever retuned.
 */
const SIGN_RIDGE_HEIGHT_AT = ridgeProfile(
  RIDGE_FAR_PX,
  [
    { period: 2, amplitude: 14, phase: 0.6 },
    { period: 5, amplitude: 8, phase: 1.3 },
    { period: 9, amplitude: 4, phase: 0 },
  ],
  190,
  164,
);

/** The nearer canyon shoulder. Same headroom rule: houses and cypresses stand on it. */
const CANYON_HEIGHT_AT = ridgeProfile(
  CANYON_PX,
  [
    { period: 1, amplitude: 16, phase: 1.1 },
    { period: 3, amplitude: 8, phase: 2.7 },
    { period: 8, amplitude: 4, phase: 0.5 },
  ],
  188,
  160,
);

/** The word on the hillside. */
const SIGN_WORD = 'HOLLYWOOD';

/**
 * The letters' own proportions, in native pixels.
 *
 * Half again as tall as they are wide, with a gap a quarter of the width — roughly how
 * the real sign is set out, and close enough to the angular size it subtends from the
 * boulevard that it reads as a landmark without becoming the subject of the frame.
 *
 * The **stroke is heavier than the real sign's**, deliberately. Measured off a
 * photograph it is about a seventh of the letter's height, and drawn that way here it
 * came out at three pixels: enough to be a letterform up close and not enough to be a
 * *white* one from the street, where the hillside behind it is a high-frequency dither
 * of greens and sands that eats a three-pixel stroke alive. Four pixels is a quarter of
 * the height, which is wrong on paper and right on screen — the word holds its colour
 * against the chaparral, which is the only job it has at this distance.
 *
 * The *word* is deliberately the same width it has always been. How much of the sign
 * stays on screen across the whole drive is decided by the parallax factor and the band
 * every camera window shares (see `SIGN_BAND_CENTRE_PX`), and that band is 200 px wide;
 * the sign and its transmitter already use 174 of it. So this pass buys fidelity rather
 * than size — where there were 3 x 5 blocks scaled by two, there are now constructed
 * letterforms with round bowls and raked diagonals at the same overall width.
 */
const SIGN_LETTER: SignLetterMetrics = Object.freeze({
  width: 13,
  height: 19,
  stroke: 4,
  gap: 3,
});

/**
 * How far down the slope from the ridge line the letters' feet sit.
 *
 * The sign is **on the far range now**, not on the greener ridge in front of it, and
 * that is the geography rather than a composition choice: the transmitter is on Mount
 * Lee's summit and the sign is bolted to the south face a little way below it. Drawing
 * the two on different tiers made them two objects at two distances that happened to be
 * near each other on screen; on one hill they are one landmark.
 *
 * Fifty-six pixels is the whole of the tuning. High enough that the sign reads as being
 * just under the tower, which is what it looks like from the boulevard; low enough that
 * it stays comfortably inside the frame — everything on this panel is placed relative to
 * a ground row measured up from the bottom HUD, so the closer a thing is to the panel's
 * top edge the sooner a short window pushes it off the screen.
 */
const SIGN_DROP_PX = 56;

/** Clear air between the sign's right-hand end and the transmitter's mast. */
const SIGN_TOWER_GAP_PX = 24;

interface SignLetterPlacement {
  letter: string;
  /** Left column of the letter's own cell. */
  x: number;
  /** Top row of the letter's own cell. */
  y: number;
  /** The cell this letter is set in. Only the `W`'s differs — see `signLetterWidth`. */
  metrics: SignLetterMetrics;
}

interface SignLayout {
  /** Column the transmitter stands on: the summit the whole landmark hangs off. */
  towerX: number;
  /** Row of the far range's ridge line at the summit — the mast's foot. */
  towerBaseY: number;
  /** Column the word is centred on. */
  signX: number;
  /** Row of the far range's ridge line above the word's centre. */
  crestY: number;
  /** Row the *word* is nominally seated on; individual letters step either side of it. */
  signTop: number;
  left: number;
  wordWidth: number;
  /** Every letter, placed. The base panel and both glow panels all iterate this. */
  letters: readonly SignLetterPlacement[];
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
/*
 * Where the sign sits along the ridge, and it is not a composition choice.
 *
 * The camera's window over this layer is `[camera * factor, camera * factor + frame)`,
 * and as the camera crosses the area those windows sweep `travel * factor` columns.
 * Anything that has to stay in frame the whole way must fit in the band *every* window
 * shares, and that band is `frame - travel * factor` wide.
 *
 * **The frame is no longer a constant**, which is what moved this number. It was 1,830 —
 * arithmetic against a 1,920 px frame — and then the render surface started keeping the
 * reference frame's *shape* rather than its width (`apps/client/src/game/pixel-scale.ts`),
 * so a browser window 950 rows tall draws 1,688 columns instead of 1,920. That takes 232
 * columns straight out of the shared band, and the sign fell off the right-hand edge for
 * the first stretch of the boulevard.
 *
 * The factor came down with it (see the `skyline_far` layer in the area source), and
 * these two numbers are now solved together against a 1,600 px frame — the narrowest
 * ordinary one, a 900-row window at 1x. The band that leaves is 292 columns and the sign
 * and its transmitter are 173 of them, so there is real slack at each end.
 *
 * The exact column the sign lands on is still chosen by the ridge profile inside an 80 px
 * reach either side of this, so that it sits on a crest rather than on a slope; this only
 * decides which crest it is allowed to look at.
 */
const SIGN_BAND_CENTRE_PX = 1520;
const SIGN_BAND_REACH_PX = 60;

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
  const wordWidth = signWordWidth(SIGN_WORD, SIGN_LETTER);

  /*
   * The summit is found first and everything else hangs off it, which is the reverse of
   * how this used to work.
   *
   * It used to place the sign on the ridge in front, then hunt for somewhere to the
   * right of it to stand the mast. That put the two on different tiers — two distances,
   * two silhouettes, near each other on screen by arithmetic rather than because they
   * are on the same mountain. Solving the summit first and hanging the sign off its
   * slope is the real geography and it cannot come apart: wherever the profile puts the
   * high ground, both go there together.
   */
  const from = SIGN_BAND_CENTRE_PX - SIGN_BAND_REACH_PX;
  const to = SIGN_BAND_CENTRE_PX + SIGN_BAND_REACH_PX;
  let towerX = SIGN_BAND_CENTRE_PX;
  for (let x = from; x <= to; x += 8) {
    const at = wrapX(x, RIDGE_FAR_PX);
    if (FAR_RANGE_HEIGHT_AT(at) > FAR_RANGE_HEIGHT_AT(towerX)) towerX = at;
  }
  const towerBaseY = RIDGE_FAR_HEIGHT_PX - FAR_RANGE_HEIGHT_AT(towerX);

  // The word runs away to the left of the mast, so the mast is clear of the letters —
  // a mast directly over the last two reads as one cluttered object rather than as a
  // tower on the ridge behind a sign.
  const left = towerX - SIGN_TOWER_GAP_PX - wordWidth;
  const signX = left + Math.floor(wordWidth / 2);
  const crestY = RIDGE_FAR_HEIGHT_PX - FAR_RANGE_HEIGHT_AT(wrapX(signX, RIDGE_FAR_PX));
  const signTop = crestY + SIGN_DROP_PX - SIGN_LETTER.height;

  /*
   * The word sits on one level row. Its **legs** are what follow the hillside.
   *
   * Each letter used to be seated on the slope under its own centre and clamped to a few
   * pixels of travel, on the reasoning that the real letters are bolted to the hillside
   * individually and step up and down with it. That is true of the real sign and it did
   * not survive contact with this one. Depth is compressed hard here, so the contour
   * under a word this wide is a near-constant rake rather than a ridge with crests in it,
   * and "follows the terrain" came out as "tilted to the right" — a level word on a
   * slant, which reads as a mistake rather than as topography.
   *
   * The contour is still in the drawing; it is carried by the part that should carry it.
   * `drawSign` runs each letter's scaffold legs from its foot down to wherever the ground
   * actually is, so they are short at the high end of the word and long at the low end —
   * which is what a sign standing level on sloping ground looks like.
   */
  // Advanced letter by letter rather than on a fixed step, because the `W` is set in a
  // wider cell than the rest of the word.
  let cursor = left;
  const letters = [...SIGN_WORD].map((letter) => {
    const metrics = signLetterMetrics(letter, SIGN_LETTER);
    const placed = { letter, x: cursor, y: signTop, metrics };
    cursor += metrics.width + SIGN_LETTER.gap;
    return placed;
  });

  return { towerX, towerBaseY, signX, crestY, signTop, left, wordWidth, letters };
}

/** How tall the Mt Lee transmitter stands above the ridge it is bolted to, and how wide
 *  at the base. Small on purpose: the real tower dwarfs the sign, but a mast drawn to
 *  that ratio on a 128 px panel is a pole up the middle of the sky. Twice the sign's
 *  letter height reads as "much taller than the sign" without becoming the subject. */
const TOWER_HEIGHT_PX = 40;
const TOWER_BASE_HALF_PX = 4;

/**
 * Where the Mt Lee transmitter stands: on the summit `signLayout` already found.
 *
 * A thin reader now rather than a second search. It used to run its own hunt to the
 * right of the sign, which could — and did — stand the mast on ground lower than the
 * sign it was supposed to tower over, because the two searches were looking at two
 * different profiles. One layout, one summit.
 */
function towerLayout(): { towerX: number; baseY: number } {
  const { towerX, towerBaseY } = signLayout();
  return { towerX, baseY: towerBaseY };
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
const TOWER_BAND_PX = 6;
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

  // The beacon, unlit. Lit red after dark by `forgeRidgeFarBeacon`. Three pixels of
  // housing rather than one, now that a pixel is half a pixel of world.
  for (let dy = 0; dy < 3; dy++) {
    canvas.plot(wrapX(towerX, RIDGE_FAR_PX), topY - 1 - dy, 'light_tail_00');
  }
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
  drawRidge(canvas, heightAt, {
    // Palest and least saturated of the three, and graduated from sun-bleached grass at
    // the crest into the only green on it down in the gullies. Four kilometres of air
    // has taken most of the colour out of this range; what is left is the *tonal* fall
    // across it, which is why the band matters more here than on either tier in front.
    band: ['sand_02', 'sand_01', 'dry_grass_02', 'foliage_04'],
    crest: 'sand_03',
    rim: 'sand_03',
    shade: 'foliage_03',
  });

  /*
   * Sun-bleached patches, heavily weighted to dry grass. These are the Hollywood Hills
   * in August: chaparral, which is olive and tan and only green in the gullies — not
   * the lawn the first green cut produced. The haze grey keeps the tier receding.
   */
  scrub(canvas, rng, {
    /*
     * Light to dark, because `scrub` now lights each clump from its top rather than
     * filling it flat — so the order of this list is the direction of the light. Density
     * roughly halved with it: the same number over device-space grain covers four times
     * as many pixels, and at 0.09 this hillside came out looking like an orchard in
     * blossom rather than chaparral in August.
     */
    colourIds: ['dry_grass_02', 'sand_00', 'foliage_03', 'foliage_02'],
    /*
     * A quarter of what it was, and the same texture on screen. `scrub` divides its
     * density by the square of the canvas scale, so a panel that stopped going through
     * the authored-scale bridge (scale 2 to scale 1) quadrupled the number of clumps it
     * scattered for the same number here. Written as the *device* density it now is.
     */
    density: 0.012,
    spreadPx: 8,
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
  drawRidge(canvas, heightAt, {
    // A step in from the range behind it at both ends of its band: drier at the crest,
    // properly green at the foot. The two tiers therefore never share a tone, which is
    // what makes them read as two distances rather than as one lumpy hill.
    band: ['dry_grass_02', 'dry_grass_01', 'foliage_03', 'foliage_02'],
    crest: 'dry_grass_02',
    rim: 'dry_grass_03',
    shade: 'foliage_01',
  });

  /*
   * Rock outcrops on the steeper stretches, where a hillside actually shows its bones.
   * Steepness is the profile's own local gradient, so the outcrops move with the hill
   * instead of being scattered over flat ground where nothing would be exposed.
   */
  for (let x = 4; x < RIDGE_FAR_PX - 4; x++) {
    const slope = Math.abs(heightAt(x + 4) - heightAt(x - 4));
    if (slope < 4 || !rng.chance(0.012)) continue;
    const top = canvas.height - heightAt(x) + rng.int(4, 20);
    const size = rng.int(4, 10);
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
    colourIds: ['dry_grass_02', 'dry_grass_01', 'foliage_01', 'foliage_00'],
    density: 0.01,
    spreadPx: 6,
  });
}

/**
 * The Hollywood Sign, its graded bench, its scaffolding and the fire road that serves it
 * — all on the **far range**, on the slope under the summit the transmitter stands on.
 *
 * Its own function rather than the tail of `drawSignRidge`, because it is no longer on
 * the sign ridge. The name had stopped being true: the sign moved to the tier behind,
 * where Mount Lee actually is, and everything that belongs to the sign moved with it.
 * The fire road especially — a fire road one tier back from the sign it serves is a fire
 * road going somewhere else.
 *
 * Drawn after both ridges, which is what makes it safe: the sign ridge in front is
 * already down, so `aboveFrontRidge` can refuse any pixel that would land on it. That
 * guard is cheap insurance rather than a live concern — the summit is about ninety rows
 * above the front ridge's own crest — but it is the one relationship in this panel that
 * would fail silently if a profile were ever retuned.
 */
function drawSign(canvas: PixelCanvas): void {
  const { signX, letters } = signLayout();
  const ridgeAt = (x: number): number => canvas.height - FAR_RANGE_HEIGHT_AT(wrapX(x, RIDGE_FAR_PX));
  /** Whether a row at this column is still on the far range rather than behind the tier
   *  in front of it. */
  const aboveFrontRidge = (x: number, y: number): boolean =>
    y < canvas.height - SIGN_RIDGE_HEIGHT_AT(wrapX(x, RIDGE_FAR_PX));

  /*
   * **No graded bench.** There was a scraped shelf of bare dirt behind the word — the
   * cut the real letters stand on, which is genuinely there and genuinely visible from
   * Hollywood Boulevard.
   *
   * It does not survive being drawn. At this size the shelf is a pale horizontal bar
   * exactly as long as the word and only a little taller, sitting directly behind it,
   * and there is no way for that to read as *ground*: it reads as the plate the word is
   * printed on. Which is the precise failure the bench was added to prevent, arrived at
   * from the other direction. Earth tones fixed it being a grey banner and left it a
   * sand-coloured one.
   *
   * The word sits on the hillside itself now, with its scaffold legs going down into the
   * chaparral. That is less literal and reads far better: white letters on a green slope
   * are unmistakably *on* the slope, because nothing else in the panel is that colour and
   * nothing is boxing them.
   */

  for (const placed of letters) {
    /*
     * The scaffold under each letter: two legs down to the bench and nothing else. It
     * had a diagonal brace between them as well, and with eighteen legs across the word
     * the braces joined up into a continuous zigzag — a picket fence standing in front of
     * the sign rather than a frame holding it up.
     */
    const footY = placed.y + SIGN_LETTER.height;
    const legRun = Math.max(2, ridgeAt(placed.x) + SIGN_DROP_PX + 3 - footY);
    for (const legX of [placed.x + 2, placed.x + SIGN_LETTER.width - 3]) {
      for (let y = footY; y < footY + legRun; y++) {
        if (!aboveFrontRidge(legX, y)) break;
        canvas.plot(wrapX(legX, RIDGE_FAR_PX), y, 'neutral_00');
      }
    }

    /*
     * The letter, in two tones. White is the fill and the shadow runs down its right and
     * lower edges — the sign is painted steel standing a little proud of the hill, and a
     * flat white shape at this size reads as a decal. Drawn by offsetting the whole
     * letterform rather than by trying to find its edges, which is the same trick the
     * glow's dilation uses in reverse.
     */
    drawSignLetter(canvas, placed.letter, placed.x + 1, placed.y + 1, placed.metrics, 'neutral_04');
    drawSignLetter(canvas, placed.letter, placed.x, placed.y, placed.metrics, 'white_02');
  }

  /*
   * Three switchback legs of fire road below the sign.
   *
   * Each **follows the ridge's own profile** rather than running straight across the
   * frame. That is the whole difference between a road and a scratch: a straight pale
   * bar on a curved hill reads as a pipe or a handrail hanging in front of it, which is
   * exactly what the first version looked like. A road cut into a hillside stays at
   * roughly one depth below the crest and rises or falls only as the hill does.
   *
   * Short, too. A switchback leg is a hundred metres of road, not half the panel; three
   * short ones stacked read as a road going up, and three long ones read as stripes.
   */
  for (let leg = 0; leg < 3; leg++) {
    const run = 86 - leg * 8;
    const direction = leg % 2 === 0 ? 1 : -1;
    const fromX = signX - direction * Math.round(run / 2) - direction * 12;
    const belowRidge = SIGN_DROP_PX + 26 + leg * 22;
    for (let step = 0; step <= run; step++) {
      const at = wrapX(fromX + direction * step, RIDGE_FAR_PX);
      const climb = Math.round((step / run) * 10);
      const row = ridgeAt(at) + belowRidge - climb;
      if (!canvas.isOpaque(at, row) || !aboveFrontRidge(at, row + 2)) continue;
      // Two rows of graded dirt with a shaded lip under them, so the road is a cut into
      // the hill rather than a line drawn on it. No lit edge: a dirt road is not kerbed.
      canvas.plot(at, row, 'sand_01');
      canvas.plot(at, row + 1, 'sand_00');
      canvas.plot(at, row + 2, 'dry_grass_00');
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
  hazeFoot(canvas, streamFor('ridge_far_haze_back'), 40, 'neutral_04');
  drawSignRidge(canvas, streamFor('ridge_far_sign'));
  /*
   * The sign after both ridges, because it stands on the far one and nothing that
   * weathers a hillside should be weathering a painted steel letter. `drawSignRidge`'s
   * scrub pass speckles every opaque pixel it passes over, and that is exactly what put
   * dry grass through the middle of the transmitter's mast once already.
   */
  drawSign(canvas);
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
  hazeFoot(canvas, streamFor('ridge_far_haze_front'), 16, 'neutral_03');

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
  const { letters } = signLayout();

  // Undithered, one step down the ramp from the brightest - the core carries the read
  // whether or not the halo around it is showing. Placed from the same `letters` the
  // day panel draws, so a letter that stepped down the slope takes its light with it.
  for (const placed of letters) {
    drawSignLetter(canvas, placed.letter, placed.x, placed.y, placed.metrics, 'glass_lit_01');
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
  const { letters } = signLayout();

  /*
   * Two pixels of dilation rather than one, because the letters are twice the size they
   * were: a halo is a fixed fraction of what it surrounds, not a fixed number of pixels,
   * and a one-pixel ring around a nineteen-pixel letter is a hairline.
   */
  const dilation: readonly [number, number][] = [
    [-2, 0],
    [-1, 0],
    [2, 0],
    [1, 0],
    [0, -2],
    [0, -1],
    [0, 2],
    [0, 1],
  ];
  for (const [dx, dy] of dilation) {
    for (const placed of letters) {
      drawSignLetter(
        canvas,
        placed.letter,
        placed.x + dx,
        placed.y + dy,
        placed.metrics,
        'glass_lit_00',
      );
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
  const beaconY = baseY - TOWER_HEIGHT_PX - 2;
  canvas.fillCircle(wrapX(towerX, RIDGE_FAR_PX), beaconY, 3, 'light_tail_02');
  canvas.fillCircle(wrapX(towerX, RIDGE_FAR_PX), beaconY, 1, 'light_brake_01');
  return canvas;
}

// ---------------------------------------------------------------------------
// The canyon shoulder: hillside houses, cypresses, a road with a guardrail
// ---------------------------------------------------------------------------

/**
 * A hillside house: a box on posts, cantilevered out over a slope too steep to build on.
 *
 * ## What was wrong with it
 *
 * It was a flat `sand_01` rectangle with a one-pixel top edge, a three-step roof and a
 * row of 2 x 2 blocks for windows, drawn through the authored-scale bridge so every one
 * of those blocks came out as a 4 x 4 square. At night `forgeEmissiveFrom` lights
 * whatever sits in the `glass` ramp, so the houses' lights were sixteen-pixel squares of
 * flat colour scattered up a hill — which is the "textures on the house hills" report.
 * A window is the one thing on a distant building that has *structure*: a frame, a
 * head, a sill, and glass that is darker than the wall around it by day and brighter by
 * night. None of that fits in two pixels.
 *
 * ## What it is now
 *
 * Drawn at 64 px/m, so a house is 50-110 px of frontage rather than 24-52, and every
 * part of it is the part it claims to be: a shaded wall with a storey band, a deck with
 * a rail and posts under it, a glazed elevation divided into panes with its own frame,
 * and a roof with an eave that oversails the wall and throws a shadow on it. The glass
 * is still in the `glass` ramp and still lit by remap rather than by a second asset
 * (invariant 7); what changed is that there is now a window for it to be.
 */
function drawHillsideHouse(
  canvas: PixelCanvas,
  rng: Rng,
  options: { x: number; groundY: number; width: number; height: number },
): void {
  const { x, groundY, width, height } = options;
  const top = groundY - height;

  /*
   * The posts, under the downhill half only, and the whole point of the house.
   *
   * A Hollywood Hills house sitting flat on the ground reads as a shed in a field; the
   * posts under its outer half are what say "built on a slope steeper than it should
   * be", which is the character of the place. Cross-braced, because at this size a bare
   * post is a stick and a braced bay is a structure.
   */
  const postFrom = x + Math.floor(width / 2);
  const postSpacing = 10;
  const postDrop = height + 14;
  const posts: number[] = [];
  for (let postX = postFrom; postX < x + width; postX += postSpacing) posts.push(postX);
  for (const postX of posts) {
    canvas.fillRect(postX, top, 2, postDrop, 'wood_01');
    canvas.vLine(postX, top, postDrop, 'wood_02');
  }
  for (let i = 0; i + 1 < posts.length; i++) {
    const a = posts[i] as number;
    const b = posts[i + 1] as number;
    canvas.line(a, top + Math.round(postDrop * 0.45), b, top + postDrop - 2, 'wood_00');
  }

  /*
   * The wall. Three tones across its height rather than one flat fill: the underside of
   * a cantilever is in shadow, the body is lit, and there is a storey band where the
   * deck meets it. Stucco rather than sand — these are stucco houses, and the sand ramp
   * was the hillside's own colour, which is why they used to disappear into it.
   */
  const deckY = top + Math.round(height * 0.58);
  for (let y = top; y < groundY; y++) {
    const tone = y < deckY - 1 ? 'stucco_02' : y < deckY + 2 ? 'stucco_00' : 'stucco_01';
    canvas.hLine(x, y, width, tone);
  }
  canvas.vLine(x, top, height, 'stucco_03');
  canvas.vLine(x + width - 1, top, height, 'stucco_00');
  // The underside of the floor slab, which is what you actually see from below.
  canvas.hLine(x, groundY - 1, width, 'neutral_00');
  canvas.hLine(x, groundY - 2, width, 'stucco_00');

  /*
   * The glazed elevation. These houses are mostly window on the view side, so the glass
   * is one run divided into panes rather than a scatter of holes — which is also what
   * makes the night reading right: a lit house up there is a bright *band*, not a
   * constellation of dots.
   */
  const glassFrom = x + 3;
  const glassTo = x + width - 3;
  const glassTop = top + 4;
  const glassBottom = deckY - 3;
  if (glassBottom > glassTop + 3) {
    canvas.fillRect(glassFrom, glassTop, glassTo - glassFrom, glassBottom - glassTop, 'glass_01');
    // Two tones of glass, split on the diagonal the sky reflects off.
    for (let gy = glassTop; gy < glassBottom; gy++) {
      for (let gx = glassFrom; gx < glassTo; gx++) {
        if (gx - glassFrom > (gy - glassTop) * 2 + (glassTo - glassFrom) * 0.45) continue;
        canvas.plot(gx, gy, 'glass_02');
      }
    }
    // Mullions every couple of metres, and the frame around the whole run.
    for (let mx = glassFrom + 6; mx < glassTo - 2; mx += 7) {
      canvas.vLine(mx, glassTop, glassBottom - glassTop, 'neutral_01');
    }
    canvas.hLine(glassFrom - 1, glassTop - 1, glassTo - glassFrom + 2, 'neutral_02');
    canvas.hLine(glassFrom - 1, glassBottom, glassTo - glassFrom + 2, 'neutral_00');
    canvas.vLine(glassFrom - 1, glassTop - 1, glassBottom - glassTop + 2, 'neutral_02');
    canvas.vLine(glassTo, glassTop - 1, glassBottom - glassTop + 2, 'neutral_01');
  }

  /*
   * The deck rail along the front. Uprights with a top rail, which at this distance is
   * three rows and is the difference between a house and a shipping container.
   */
  const railTop = deckY + 3;
  canvas.hLine(x + 1, railTop, width - 2, 'neutral_02');
  for (let rx = x + 2; rx < x + width - 2; rx += 4) {
    canvas.vLine(rx, railTop + 1, 4, 'neutral_01');
  }

  /*
   * The roof. A shallow pitch or a flat one with a parapet — both are common up there —
   * and either way it oversails the wall and throws a shadow line under its eave.
   */
  if (rng.chance(0.55)) {
    const pitch = Math.max(4, Math.round(width * 0.14));
    for (let step = 0; step < pitch; step++) {
      const inset = Math.round((step / pitch) * (width * 0.36));
      canvas.hLine(x - 2 + inset, top - 1 - step, width + 4 - inset * 2, step < 2 ? 'brick_02' : 'brick_01');
    }
    canvas.hLine(x - 2, top - 1, width + 4, 'brick_03');
  } else {
    canvas.fillRect(x - 3, top - 4, width + 6, 4, 'concrete_02');
    canvas.hLine(x - 3, top - 4, width + 6, 'concrete_04');
    canvas.hLine(x - 3, top - 1, width + 6, 'concrete_00');
  }
  // The shadow the eave throws on the wall below it.
  canvas.hLine(x, top, width, 'stucco_00');

  // A carport light or a lit doorway at the uphill end, which is where the road is.
  if (rng.chance(0.6)) {
    canvas.fillRect(x + 2, deckY + 8, 3, Math.max(3, groundY - deckY - 9), 'glass_01');
  }
}

/** A cypress: a narrow flame-shaped silhouette. The other tree in those canyons. */
function drawCypress(canvas: PixelCanvas, rng: Rng, x: number, groundY: number, height: number): void {
  const halfMax = Math.max(2, Math.round(height * 0.16));
  for (let row = 0; row < height; row++) {
    const through = row / Math.max(1, height - 1);
    // Widest a third of the way up, tapering to a point at the top.
    const halfWidth = Math.max(0, Math.round(Math.sin(Math.pow(through, 0.55) * Math.PI) * halfMax));
    const y = groundY - height + row;
    for (let dx = -halfWidth; dx <= halfWidth; dx++) {
      const across = halfWidth === 0 ? 0 : dx / halfWidth;
      canvas.plot(x + dx, y, across < -0.4 ? 'foliage_03' : across < 0.3 ? 'foliage_02' : 'foliage_01');
    }
    // A ragged lit edge, so the silhouette is foliage rather than a leaf shape.
    if (halfWidth > 0 && rng.chance(0.35)) canvas.plot(x - halfWidth, y, 'foliage_04');
    if (halfWidth > 1 && rng.chance(0.2)) canvas.clear(x + halfWidth, y);
  }
  canvas.fillRect(x - 1, groundY - 6, 2, 6, 'wood_01');
}

/** The nearer canyon shoulder, and what people have built on it. */
function forgeCanyon(): PixelCanvas {
  const canvas = new PixelCanvas(CANYON_PX, CANYON_HEIGHT_PX);
  const rng = streamFor('canyon');
  const heightAt = CANYON_HEIGHT_AT;
  drawRidge(canvas, heightAt, {
    // The nearest tier, so the least hazed and the darkest: a hillside in its own
    // shadow, running from dry grass on the crest down into deep chaparral.
    band: ['dry_grass_01', 'foliage_03', 'foliage_02', 'foliage_01'],
    crest: 'dry_grass_02',
    rim: 'foliage_04',
    shade: 'foliage_00',
  });
  scrub(canvas, rng, {
    colourIds: ['dry_grass_01', 'foliage_02', 'dry_grass_00', 'foliage_00'],
    density: 0.012,
    spreadPx: 6,
  });

  /*
   * The canyon road: a pale line a little way down from the crest, following the slope,
   * with guardrail posts on its downhill side. It is the strongest single cue that the
   * hill is a *place* rather than scenery, and it costs a handful of rows.
   */
  for (let x = 0; x < CANYON_PX; x++) {
    const road =
      canvas.height - heightAt(x) + 32 + Math.round(Math.sin((x / CANYON_PX) * Math.PI * 6) * 8);
    if (!canvas.isOpaque(x, road)) continue;
    canvas.plot(x, road - 2, 'concrete_04');
    canvas.plot(x, road - 1, 'concrete_03');
    canvas.plot(x, road, 'asphalt_04');
    canvas.plot(x, road + 1, 'asphalt_03');
    canvas.plot(x, road + 2, 'asphalt_02');
    canvas.plot(x, road + 3, 'neutral_00');
    // A broken centre line, and guardrail posts on the downhill side.
    if (x % 24 < 10) canvas.plot(x, road + 1, 'neutral_04');
    if (x % 12 === 0) {
      canvas.vLine(x, road + 4, 4, 'metal_04');
      canvas.plot(x, road + 4, 'metal_05');
    }
  }

  // Retaining walls where the slope is steepest — the only way anything gets built there.
  for (let x = 8; x < CANYON_PX - 48; x++) {
    if (Math.abs(heightAt(x + 6) - heightAt(x - 6)) < 4 || !rng.chance(0.01)) continue;
    const width = rng.int(20, 44);
    const top = canvas.height - heightAt(x) + rng.int(44, 80);
    canvas.fillRect(x, top, width, 7, 'concrete_02');
    canvas.hLine(x, top, width, 'concrete_04');
    canvas.hLine(x, top + 6, width, 'concrete_00');
    // Weep holes, which is the detail that makes a concrete wall a retaining wall.
    for (let hole = x + 4; hole < x + width - 3; hole += 9) canvas.plot(hole, top + 4, 'concrete_00');
  }

  let cursor = rng.int(20, 120);
  while (cursor < CANYON_PX - 60) {
    const width = rng.int(26, 54);
    drawHillsideHouse(canvas, rng, {
      x: cursor,
      groundY: canvas.height - heightAt(cursor) + rng.int(8, 22),
      width,
      height: rng.int(16, 26),
    });
    cursor += width + rng.int(60, 220);
  }

  cursor = rng.int(8, 80);
  while (cursor < CANYON_PX - 16) {
    drawCypress(canvas, rng, cursor, canvas.height - heightAt(cursor) + rng.int(4, 14), rng.int(18, 34));
    cursor += rng.int(36, 140);
  }

  hazeFoot(canvas, streamFor('canyon_haze'), 20, 'neutral_03');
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

  // Brick gets coursing: a bed joint every 5 px with a lit arris under it, which is a
  // course rather than the single dark line there used to be room for.
  if (kind === 'warehouse' || kind === 'theatre') {
    for (let y = top + 4; y < top + height; y += 5) {
      canvas.hLine(x, y, width, tones.shadow);
      canvas.hLine(x, y + 1, width, tones.edge);
    }
  }

  /*
   * A parapet across the top, two pixels of coping over a shadow. A block whose wall
   * simply stops at its top edge reads as a flat card; the coping is what gives the
   * roofline thickness, and it is the single cheapest thing on this panel.
   */
  canvas.fillRect(x, top, width, 3, tones.edge);
  canvas.hLine(x, top, width, tones.edge);
  canvas.hLine(x, top + 3, width, tones.shadow);

  // Lit down the near side, shadowed down the far one, so a run of blocks reads as
  // separate buildings with gaps of shadow between rather than as one continuous facade.
  canvas.fillRect(x, top, 2, height, tones.edge);
  canvas.fillRect(x + width - 3, top, 3, height, tones.shadow);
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
      // Vertical ribbons running the full height: the Art Deco signature. Each is glass
      // between two pilasters, rather than the bare two-pixel stripe it used to be.
      for (let wx = x + 7; wx < x + width - 9; wx += 14) {
        canvas.fillRect(wx, top + 7, 5, groundY - top - 22, 'glass_01');
        for (let wy = top + 7; wy < groundY - 15; wy += 2) {
          canvas.hLine(wx, wy, 5, rng.chance(0.25) ? 'glass_03' : 'glass_02');
        }
        canvas.vLine(wx - 1, top + 7, groundY - top - 22, 'sand_02');
        canvas.vLine(wx + 5, top + 7, groundY - top - 22, 'sand_00');
      }
      break;
    }
    case 'warehouse': {
      // Clerestory glazing high up, in steel frames, and a roller door below it.
      for (let wx = x + 5; wx < x + width - 8; wx += 12) {
        canvas.fillRect(wx, top + 6, 8, 7, 'glass_01');
        canvas.vLine(wx + 4, top + 6, 7, 'metal_01');
        canvas.hLine(wx, top + 6, 8, 'glass_03');
        canvas.hLine(wx, top + 13, 8, 'brick_00');
      }
      const doorWidth = Math.floor(width / 3);
      const doorX = x + doorWidth;
      canvas.fillRect(doorX, groundY - 17, doorWidth, 16, 'metal_02');
      // Corrugations, every 3 px, each with its own shadow: that is a roller shutter.
      for (let wy = groundY - 17; wy < groundY - 1; wy += 3) {
        canvas.hLine(doorX, wy, doorWidth, 'metal_03');
        canvas.hLine(doorX, wy + 1, doorWidth, 'metal_01');
      }
      canvas.fillRect(doorX - 2, groundY - 20, doorWidth + 4, 3, 'metal_01');
      break;
    }
    case 'parking': {
      // Open decks: a dark band per level, a pale spandrel between, and the edge beam.
      for (let wy = top + 7; wy < groundY - 7; wy += 11) {
        canvas.fillRect(x + 4, wy, width - 8, 7, 'ink_02');
        canvas.hLine(x + 4, wy - 1, width - 8, 'concrete_03');
        canvas.hLine(x + 4, wy + 7, width - 8, 'concrete_00');
        // The cars inside, as blocks of colour a couple of pixels tall. At this distance
        // that is all a parked car is, and an empty deck at every level reads as derelict.
        for (let cx = x + 6; cx < x + width - 10; cx += 9) {
          if (!rng.chance(0.5)) continue;
          canvas.fillRect(cx, wy + 3, 6, 3, rng.pick(['neutral_02', 'neutral_04', 'ui_03']));
        }
      }
      break;
    }
    case 'theatre': {
      // A blank upper wall — a theatre's whole face is its marquee — with an arched
      // window either side of centre, and the marquee itself across the ground floor.
      for (const wx of [x + 7, x + width - 15]) {
        canvas.fillRect(wx, top + 9, 8, 13, 'glass_01');
        // The arch: two stepped rows rather than a flat top.
        canvas.fillRect(wx + 1, top + 7, 6, 2, 'glass_01');
        canvas.fillRect(wx + 2, top + 6, 4, 1, 'glass_02');
        canvas.hLine(wx, top + 22, 8, 'brick_00');
      }
      canvas.fillRect(x + 3, groundY - 16, width - 6, 6, 'ui_accent_00');
      canvas.hLine(x + 3, groundY - 16, width - 6, 'ui_accent_02');
      for (let lx = x + 5; lx < x + width - 5; lx += 5) canvas.plot(lx, groundY - 10, 'light_amber_00');
      break;
    }
    default: {
      /*
       * Ordinary punched sash windows on a regular grid. Each is a recessed opening with
       * a lit sill under it — three pixels of detail that were simply not available when
       * a window was a single plotted pixel and its neighbour.
       */
      for (let wy = top + 12; wy < groundY - 14; wy += 11) {
        for (let wx = x + 6; wx < x + width - 8; wx += 10) {
          if (!rng.chance(0.82)) continue;
          canvas.fillRect(wx, wy, 5, 7, 'glass_01');
          canvas.hLine(wx, wy, 5, rng.chance(0.25) ? 'glass_03' : 'glass_02');
          canvas.hLine(wx, wy - 1, 5, 'stucco_00');
          canvas.hLine(wx - 1, wy + 7, 7, 'stucco_02');
        }
      }
      // A shopfront along the ground floor, which is what a low-rise block is for.
      canvas.fillRect(x + 4, groundY - 13, width - 8, 9, 'glass_01');
      for (let wx = x + 4; wx < x + width - 6; wx += 8) canvas.vLine(wx, groundY - 13, 9, 'ink_03');
      canvas.hLine(x + 4, groundY - 13, width - 8, 'glass_03');
      canvas.hLine(x + 4, groundY - 4, width - 8, 'stucco_00');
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
/**
 * The campaigns a rooftop billboard may be carrying.
 *
 * A fixed table rather than three random palette picks: an advertisement is *designed*,
 * so its colours agree with each other, and three colours pulled at random from a
 * palette look like a fault rather than like a poster. Each entry is a field, a block
 * of contrasting weight over it and a small flash — which is the layout of almost every
 * billboard ever printed.
 *
 * Nine of them, which at the twenty-odd boards on a panel means neighbours rarely
 * repeat and the eye never finds the pattern.
 */
const BILLBOARD_SCHEMES: readonly { field: string; block: string; flash: string }[] = Object.freeze([
  { field: 'paint_red_01', block: 'white_01', flash: 'paint_amber_03' },
  { field: 'paint_blue_01', block: 'paint_amber_03', flash: 'white_01' },
  { field: 'white_01', block: 'paint_red_02', flash: 'ink_02' },
  { field: 'paint_violet_01', block: 'paint_amber_02', flash: 'white_00' },
  { field: 'paint_green_01', block: 'white_00', flash: 'paint_amber_03' },
  { field: 'ink_02', block: 'paint_amber_03', flash: 'paint_red_02' },
  { field: 'paint_amber_02', block: 'ink_01', flash: 'white_01' },
  { field: 'paint_exotic_02', block: 'white_01', flash: 'paint_violet_02' },
  { field: 'paint_earth_02', block: 'paint_red_01', flash: 'paint_earth_03' },
]);

function drawRoofFurniture(
  canvas: PixelCanvas,
  rng: Rng,
  kind: BlockKind,
  x: number,
  top: number,
  width: number,
): void {
  if (width < 28) return;
  const roll = rng.range(0, 1);

  if (roll < 0.22) {
    // A water tank on a frame — the one silhouette everybody reads as "roof". Now with
    // staves, a conical cap and cross-braced legs, which is what a redwood tank is.
    const tankWidth = rng.int(13, 19);
    const tankX = x + rng.int(4, Math.max(5, width - tankWidth - 4));
    const tankTop = top - 18;
    canvas.fillRect(tankX, tankTop, tankWidth, 12, 'wood_02');
    for (let sx = tankX; sx < tankX + tankWidth; sx += 3) canvas.vLine(sx, tankTop, 12, 'wood_01');
    // Hoops.
    for (const hy of [tankTop + 2, tankTop + 6, tankTop + 10]) {
      canvas.hLine(tankX, hy, tankWidth, 'metal_02');
    }
    // Conical cap.
    for (let row = 0; row < 4; row++) {
      const inset = Math.round((row / 4) * (tankWidth / 2 - 1));
      canvas.hLine(tankX + inset, tankTop - 4 + row, tankWidth - inset * 2, 'wood_03');
    }
    // Legs and a cross-brace between them.
    for (const legX of [tankX + 2, tankX + tankWidth - 3]) canvas.vLine(legX, tankTop + 12, 6, 'wood_01');
    canvas.line(tankX + 2, tankTop + 12, tankX + tankWidth - 3, tankTop + 18, 'wood_00');
  } else if (roll < 0.44) {
    // A billboard on legs, with the lamps that light its face from below at night.
    const boardWidth = Math.min(width - 8, rng.int(28, 52));
    const boardX = x + rng.int(2, Math.max(3, width - boardWidth - 2));
    canvas.fillRect(boardX, top - 24, boardWidth, 18, 'ui_02');
    canvas.fillRect(boardX + 2, top - 22, boardWidth - 4, 14, 'ui_03');
    canvas.hLine(boardX, top - 24, boardWidth, 'ui_04');
    canvas.hLine(boardX, top - 6, boardWidth, 'ui_01');

    /*
     * The "artwork": a field, a block over it and a strip under it. Enough to read as a
     * poster at this distance, and no more — legible type is not legible here, and
     * baking a word in would need a file per word rather than data (SRS §43.1).
     *
     * The scheme is *picked*, and that is the change. It was one hardcoded pair —
     * `ui_accent_01` over `accent_blue_01` — on every billboard in the panel, so a
     * skyline that is otherwise full of variation carried a dozen copies of the same
     * red-and-blue advertisement. A campaign is the one thing on a roof that is
     * supposed to look different from its neighbours.
     *
     * Drawn from the `paint_*` ramps, which is where the saturated colour in this
     * palette lives, and paired light-on-dark or dark-on-light within one ramp plus a
     * contrasting flash — the way a real poster is laid out, rather than two random
     * colours next to each other.
     */
    const scheme = rng.pick(BILLBOARD_SCHEMES);
    canvas.fillRect(boardX + 3, top - 21, boardWidth - 6, 12, scheme.field);
    canvas.fillRect(boardX + 5, top - 19, Math.round((boardWidth - 10) * 0.42), 8, scheme.block);
    canvas.fillRect(
      boardX + 7 + Math.round((boardWidth - 10) * 0.42),
      top - 17,
      Math.round((boardWidth - 10) * 0.34),
      3,
      scheme.flash,
    );
    canvas.fillRect(
      boardX + 7 + Math.round((boardWidth - 10) * 0.42),
      top - 13,
      Math.round((boardWidth - 10) * 0.22),
      2,
      scheme.flash,
    );

    for (const legX of [boardX + 4, boardX + boardWidth - 6]) canvas.fillRect(legX, top - 6, 2, 6, 'metal_02');
    for (let lampX = boardX + 4; lampX < boardX + boardWidth - 4; lampX += 11) {
      canvas.fillRect(lampX, top - 4, 3, 2, 'light_head_00');
    }
  } else if (roll < 0.6) {
    /*
     * A rooftop sign: uprights on a lattice, and no glyphs. Legible text at this size is
     * not legible, and baking a word in would need a new file per word rather than new
     * data (SRS §43.1).
     */
    const signWidth = Math.min(width - 12, rng.int(24, 44));
    const signX = x + rng.int(4, Math.max(5, width - signWidth - 4));
    canvas.fillRect(signX, top - 22, signWidth, 2, 'metal_03');
    canvas.fillRect(signX, top - 8, signWidth, 2, 'metal_02');
    // The lattice the sign stands in, cross-braced bay by bay.
    for (let bx = signX; bx < signX + signWidth - 6; bx += 7) {
      canvas.line(bx, top - 20, bx + 7, top - 8, 'metal_01');
      canvas.line(bx + 7, top - 20, bx, top - 8, 'metal_01');
    }
    for (let ux = signX; ux < signX + signWidth; ux += 6) {
      canvas.fillRect(ux, top - 22, 2, 16, rng.chance(0.5) ? 'ui_accent_01' : 'metal_03');
      if (rng.chance(0.5)) canvas.fillRect(ux, top - 24, 2, 2, 'light_amber_00');
    }
  } else if (roll < 0.78) {
    // Plant: an air handler and a vent stack, which is what most roofs actually carry.
    const boxWidth = rng.int(10, 20);
    const boxX = x + rng.int(4, Math.max(5, width - boxWidth - 4));
    canvas.fillRect(boxX, top - 9, boxWidth, 9, 'metal_02');
    canvas.hLine(boxX, top - 9, boxWidth, 'metal_04');
    canvas.fillRect(boxX + boxWidth - 3, top - 9, 3, 9, 'metal_00');
    // Louvres across its face.
    for (let ly = top - 7; ly < top - 1; ly += 2) canvas.hLine(boxX + 2, ly, boxWidth - 5, 'metal_01');
    canvas.fillRect(boxX + boxWidth + 4, top - 15, 3, 15, 'metal_01');
    canvas.fillRect(boxX + boxWidth + 3, top - 17, 5, 2, 'metal_03');
  } else if (kind !== 'parking') {
    // An aerial array. Cheap, and it breaks up a run of flat parapets.
    const mastX = x + rng.int(6, Math.max(7, width - 8));
    const mastHeight = rng.int(14, 28);
    canvas.fillRect(mastX, top - mastHeight, 2, mastHeight, 'metal_03');
    for (let armY = top - mastHeight + 4; armY < top - 4; armY += 6) {
      const arm = rng.int(4, 8);
      canvas.hLine(mastX - arm, armY, arm * 2 + 2, 'metal_02');
      canvas.plot(mastX - arm, armY - 1, 'metal_03');
      canvas.plot(mastX + arm + 1, armY - 1, 'metal_03');
    }
    // Guy wires, which is what stops a mast reading as a stray line.
    canvas.line(mastX, top - mastHeight + 2, mastX - 9, top, 'metal_01');
    canvas.line(mastX + 1, top - mastHeight + 2, mastX + 10, top, 'metal_01');
  }
}

/**
 * A fire escape zigzagging down a facade. Half of Hollywood Boulevard has one.
 *
 * Landings, rails and a raking stair between them. It used to be two lines and a
 * diagonal per storey, which is the most a six-pixel-wide fitting can hold; at twice the
 * resolution the rails can be uprights with a top rail, and the stair can have treads.
 */
function drawFireEscape(canvas: PixelCanvas, x: number, top: number, groundY: number): void {
  const bay = 13;
  const wide = 14;
  let flip = false;
  for (let y = top + 12; y < groundY - 12; y += bay) {
    // The landing: a grating with a shadow under its outer edge.
    canvas.fillRect(x, y, wide, 2, 'metal_02');
    canvas.hLine(x, y + 2, wide, 'metal_00');
    for (let gx = x; gx < x + wide; gx += 3) canvas.plot(gx, y, 'metal_04');
    // The rail: uprights and a top rail, which is the part that reads at a distance.
    for (let rx = x; rx < x + wide; rx += 4) canvas.vLine(rx, y - 5, 5, 'metal_01');
    canvas.hLine(x, y - 5, wide, 'metal_03');
    // The stair down to the next landing, with treads.
    const fromX = flip ? x : x + wide - 2;
    const toX = flip ? x + wide - 2 : x;
    canvas.line(fromX, y + 2, toX, y + bay - 5, 'metal_03');
    const steps = 5;
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      canvas.hLine(
        Math.round(fromX + (toX - fromX) * t) - 1,
        Math.round(y + 2 + (bay - 7) * t),
        3,
        'metal_02',
      );
    }
    flip = !flip;
  }
  // The stringers either side, tying every landing into one structure.
  canvas.vLine(x, top + 7, Math.max(0, groundY - top - 19), 'metal_03');
  canvas.vLine(x + wide - 1, top + 7, Math.max(0, groundY - top - 19), 'metal_03');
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

  /*
   * Block widths, now in the panel's own full-resolution pixels rather than in a drawing
   * space half that size. The world sizes are unchanged — a 36-to-88-pixel frontage is
   * the same frontage it always was — but a block is now made of that many real pixels
   * instead of half as many doubled ones.
   */
  const widths: number[] = [];
  let laid = 0;
  while (LOWRISE_PX - laid > 92) {
    const width = rng.int(36, 88);
    widths.push(width);
    laid += width;
  }
  widths.push(LOWRISE_PX - laid);

  const EDGE_HEIGHT = 52;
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
          32,
          Math.min(132, previousHeight + rng.int(-24, 24) + (rng.chance(0.1) ? rng.int(20, 52) : 0)),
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
    if (block.kind === 'shopfront' && block.width > 52 && block.height > 68 && rng.chance(0.45)) {
      drawFireEscape(canvas, block.x + rng.int(6, block.width - 20), top, groundY);
    }
    /*
     * A cornice where the ground floor meets the storey above it — the horizontal that
     * makes a run of blocks read as a *street* rather than as a fence. Three pixels with
     * its own shadow, now that there is room for one: a single line is a drawn edge, and
     * a cornice is a thing that sticks out and throws one.
     */
    if (block.height > 44) {
      const trim = block.kind === 'warehouse' ? 'brick_03' : 'neutral_04';
      canvas.fillRect(block.x, groundY - 28, block.width, 3, trim);
      canvas.hLine(block.x, groundY - 25, block.width, BLOCK_TONES[block.kind].shadow);
    }
  }

  /*
   * Palm crowns rising between the roofs. Crowns only: the trunks belong to the
   * foreground layer, and a whole palm drawn here would be a palm at the wrong distance
   * standing in the middle of a building.
   */
  for (const block of blocks) {
    if (block.height > 68 || !rng.chance(0.28)) continue;
    const crownX = block.x + rng.int(4, Math.max(5, block.width - 6));
    const crownY = groundY - block.height - rng.int(8, 24);
    for (let frond = 0; frond < 9; frond++) {
      const spread = (frond / 8) * 2 - 1;
      for (let step = 0; step <= 13; step++) {
        const through = step / 13;
        canvas.plot(
          wrapX(crownX + Math.round(spread * 15 * through), LOWRISE_PX),
          crownY - Math.round(Math.sin(through * Math.PI * 0.7) * 6) + Math.round(7 * through * through),
          through < 0.7 ? 'foliage_02' : 'foliage_01',
        );
      }
    }
    canvas.fillRect(crownX, crownY, 2, Math.max(0, groundY - block.height - crownY + 4), 'wood_01');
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
  const POLE_TOP_Y = groundY - 136;
  for (const poleX of poleXs) {
    canvas.fillRect(poleX, POLE_TOP_Y, 2, groundY - POLE_TOP_Y, 'wood_01');
    canvas.vLine(poleX, POLE_TOP_Y, groundY - POLE_TOP_Y, 'wood_02');
    for (const [armY, armWidth] of [
      [POLE_TOP_Y + 8, 19],
      [POLE_TOP_Y + 20, 15],
    ] as const) {
      canvas.fillRect(poleX - Math.floor(armWidth / 2) + 1, armY, armWidth, 2, 'wood_02');
      // Insulators on the crossarm, which is what makes it a power pole and not a mast.
      for (let ix = poleX - Math.floor(armWidth / 2) + 2; ix < poleX + armWidth / 2; ix += 5) {
        canvas.plot(ix, armY - 1, 'glass_02');
      }
    }
  }
  for (const [index, poleX] of poleXs.entries()) {
    const nextX =
      index + 1 < poleXs.length ? (poleXs[index + 1] as number) : (poleXs[0] as number) + LOWRISE_PX;
    const span = nextX - poleX;
    if (span <= 0) continue;
    for (let step = 0; step <= span; step++) {
      const through = step / span;
      const sag = Math.round(Math.sin(through * Math.PI) * 10);
      const at = wrapX(poleX + step, LOWRISE_PX);
      canvas.plot(at, POLE_TOP_Y + 8 + sag, 'ink_03');
      canvas.plot(at, POLE_TOP_Y + 20 + Math.round(sag * 0.7), 'ink_02');
    }
  }

  /*
   * No global grain pass on this layer. There was one, in the `neutral` ramp, left over
   * from when every block was neutral grey — and once the blocks became stucco and brick
   * it was scattering grey-blue speckle across brown walls, which read as dirt on the
   * screen rather than as texture on a building. Material texture belongs to the
   * material, and `drawBlockBody` does it per block in that block's own ramp.
   */
  hazeFoot(canvas, streamFor('lowrise_haze'), 12, 'neutral_03');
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
