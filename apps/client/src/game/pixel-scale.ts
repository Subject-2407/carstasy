/**
 * Sizing the render surface to the window.
 *
 * The game draws in native pixels and the canvas is shown at a whole-number multiple of
 * them. Phaser's `FIT` mode would scale by a fraction, which makes a one-pixel line land
 * on 1.4 device pixels and shimmer as the camera moves — precisely what the design specification
 * forbids.
 *
 * ## Three versions, and why this is the one
 *
 * **A fixed frame** held the surface at exactly `NATIVE_WIDTH` x `NATIVE_HEIGHT` and
 * scaled it to fit. That is defensible at 1280 x 720, which fits a browser window with
 * room to spare; at 1920 x 1080 it is not, because a maximised browser on a 1080p display
 * is about 1920 x 950, so the frame was scaled *down* by 0.88 and pillarboxed — a
 * fractional grid under every pixel in the game, for the sake of 130 rows nobody could
 * see anyway.
 *
 * **A shape-locked frame** kept the reference frame's proportions and gutters the rest.
 * That fixes the scale and guarantees everyone sees the same amount of world, at the cost
 * of two bars down the sides of an ordinary window. Tried, looked at, and rejected: the
 * bars cost more than the guarantee was worth for a game nobody is racing in yet.
 *
 * **The surface follows the window**, which is what is here. `PIXELS_PER_METER` is
 * untouched, so a metre is still 64 native pixels and the world is unchanged; what varies
 * is how much of it the frame holds. A wider window shows more street, a taller one more
 * sky.
 *
 * The thing to know before touching anything that reads the frame's *width*: it is a
 * property of the player's window now, not of the build. Anything whose visibility was
 * solved against 1920 columns has to be re-solved against the narrowest window worth
 * supporting — the Hollywood Sign's parallax band is the one that already was
 * (`LANDMARK_FRAME_PX` in the area source), and it is the pattern for any other.
 *
 * Three rules keep the frame honest, and they are all in `computeRenderSurface`:
 *
 * - **The zoom is a whole number**, so every native pixel is an exact square of device
 *   pixels. It is the largest whole number that still shows at least the reference
 *   frame, raised by one more step only when that is what lets a very large window fill
 *   exactly rather than letterbox.
 * - **The surface is capped** (`RENDER_SURFACE_LIMITS`). Past the cap the canvas is
 *   letterboxed rather than grown, so a 21:9 monitor does not turn into a wider view of
 *   the world than everyone else gets.
 * - **The surface is floored.** A window below the floor draws at the floor and has the
 *   canvas scaled down by a fraction to fit, with `image-rendering: pixelated` so the
 *   browser drops rows rather than blending them. That is the one remaining fractional
 *   case and it is the honest cost of a frame the HUD fits in.
 *
 * The fraction is never applied through Phaser's zoom, which would move the *render*
 * resolution off the native grid. It is a CSS size on the canvas element, so the game
 * still renders whole native pixels and only the presentation shrinks.
 */

import {
  NATIVE_HEIGHT,
  NATIVE_WIDTH,
  RENDER_SURFACE_LIMITS as LIMITS,
} from '@carstasy/game-data';
import { setRenderSurface } from './viewport.js';
import type { RenderSurface } from './viewport.js';

/**
 * Round *up* to an even number, so a surface always has a whole-pixel centre column and
 * covers the window it was measured against.
 *
 * Up rather than down. A surface that follows the window is supposed to fill it, and the
 * up-to-one-pixel-per-axis of overflow that rounding up costs disappears behind the
 * page's own clipping — whereas rounding down would leave a one-pixel strip of page
 * background down the edge of the canvas, which is visible and looks like a fault.
 */
function evenUp(value: number): number {
  const whole = Math.ceil(value);
  return whole % 2 === 0 ? whole : whole + 1;
}

function clamp(value: number, low: number, high: number): number {
  return value < low ? low : value > high ? high : value;
}

/**
 * Largest whole-number zoom that still shows at least the reference frame.
 *
 * Never less than 1. A window smaller than the reference frame returns 1 and the surface
 * shrinks to match it rather than the picture growing.
 */
export function computeIntegerScale(
  viewportWidth: number,
  viewportHeight: number,
  nativeWidth: number = NATIVE_WIDTH,
  nativeHeight: number = NATIVE_HEIGHT,
): number {
  if (!Number.isFinite(viewportWidth) || !Number.isFinite(viewportHeight)) return 1;
  const scale = Math.floor(Math.min(viewportWidth / nativeWidth, viewportHeight / nativeHeight));
  return scale < 1 ? 1 : scale;
}

/**
 * The surface to draw, the zoom to draw it at, and the CSS size to show it at.
 *
 * `width` and `height` are native pixels — the numbers every layout in the client works
 * in. `displayWidth`/`displayHeight` are CSS pixels and are normally exactly
 * `width * zoom`; they are smaller only when the cap or the floor stopped the surface
 * covering the window, which is the letterboxed and the fractional case respectively.
 */
export function computeRenderSurface(
  viewportWidth: number,
  viewportHeight: number,
): RenderSurface {
  if (
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return {
      width: NATIVE_WIDTH,
      height: NATIVE_HEIGHT,
      zoom: 1,
      displayWidth: NATIVE_WIDTH,
      displayHeight: NATIVE_HEIGHT,
    };
  }

  const byReference = computeIntegerScale(viewportWidth, viewportHeight);
  /*
   * The smallest zoom that brings the window inside the cap. Adopted only when the
   * surface it leaves is still a usable frame (`zoomFloor…`) — otherwise a 3440 x 1440
   * ultrawide would halve to 720 rows, which is less sky and less road than the HUD and
   * the street were laid out against, and losing that much of the *frame* is a worse
   * trade than the bars the cap costs it.
   */
  const byCap = Math.max(
    1,
    Math.ceil(Math.max(viewportWidth / LIMITS.maxWidth, viewportHeight / LIMITS.maxHeight)),
  );
  const capFits =
    viewportWidth / byCap >= LIMITS.zoomFloorWidth && viewportHeight / byCap >= LIMITS.zoomFloorHeight;
  const zoom = byCap > byReference && capFits ? byCap : byReference;

  const wanted = { width: evenUp(viewportWidth / zoom), height: evenUp(viewportHeight / zoom) };
  const width = clamp(wanted.width, LIMITS.minWidth, LIMITS.maxWidth);
  const height = clamp(wanted.height, LIMITS.minHeight, LIMITS.maxHeight);

  /*
   * Normally 1: the surface was rounded *up* to cover the window, so it already does —
   * by up to one native pixel per axis, which overflows behind the page's own clipping
   * and is the point of rounding up rather than down.
   *
   * Below 1 only when the **floor** made the surface larger than the window, which is
   * the one remaining fractional presentation and the reason this is a CSS size rather
   * than a zoom. Tested for explicitly rather than derived from the sizes, because that
   * one pixel of deliberate overflow is indistinguishable from a genuine overshoot by
   * arithmetic alone — and reading it as one dragged the whole frame off the pixel grid
   * to recover a single column.
   */
  const floored = wanted.width < LIMITS.minWidth || wanted.height < LIMITS.minHeight;
  const fit = floored
    ? Math.min(1, viewportWidth / (width * zoom), viewportHeight / (height * zoom))
    : 1;

  return {
    width,
    height,
    zoom,
    displayWidth: Math.max(1, Math.round(width * zoom * fit)),
    displayHeight: Math.max(1, Math.round(height * zoom * fit)),
  };
}

/**
 * How large to *display* the canvas, in CSS pixels, given the viewport.
 *
 * Kept as a named export because it is the question the page asks, and because it is the
 * one thing here that is testable without a surface in hand.
 */
export function computeCanvasFit(
  viewportWidth: number,
  viewportHeight: number,
): { width: number; height: number; scale: number } {
  const surface = computeRenderSurface(viewportWidth, viewportHeight);
  return {
    width: surface.displayWidth,
    height: surface.displayHeight,
    scale: surface.displayWidth / surface.width,
  };
}

/**
 * Keep a Phaser game's surface, zoom and canvas size in step with the window.
 *
 * Returns a disposer. The surface is published through `viewport.ts` *before* Phaser is
 * resized, so a scene handling the resize event already sees the new numbers.
 */
export function attachViewportScaling(game: Phaser.Game): () => void {
  let applied: RenderSurface | null = null;

  const apply = (): void => {
    const surface = computeRenderSurface(window.innerWidth, window.innerHeight);

    const changed =
      applied === null ||
      applied.width !== surface.width ||
      applied.height !== surface.height ||
      applied.zoom !== surface.zoom;

    if (changed) {
      // Published first: `game.scale.resize` synchronously emits Phaser's resize event,
      // and a scene reacting to it must not read the previous surface.
      setRenderSurface(surface);
      if (game.scale.zoom !== surface.zoom) game.scale.setZoom(surface.zoom);
      game.scale.resize(surface.width, surface.height);
      applied = surface;
    }

    /*
     * The CSS size is written on every pass, changed or not, because Phaser rewrites the
     * canvas style whenever the zoom or the game size changes and a stale size left
     * behind would silently squash the frame.
     */
    const canvas = game.canvas as HTMLCanvasElement | null;
    if (canvas !== null) {
      canvas.style.width = `${surface.displayWidth}px`;
      canvas.style.height = `${surface.displayHeight}px`;
    }
  };

  apply();
  window.addEventListener('resize', apply);
  // Moving between displays can change devicePixelRatio without a resize event.
  const media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
  media.addEventListener('change', apply);

  return () => {
    window.removeEventListener('resize', apply);
    media.removeEventListener('change', apply);
  };
}
