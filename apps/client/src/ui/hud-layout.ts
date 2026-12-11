/**
 * The bottom HUD's fixed layout (P2A bugfix).
 *
 * Previously derived per area from the world's own pavement/lane depth (a removed
 * `hud-floor.ts` provider registry, fed by `WorldScene.hudFloorScreenY()`) so the
 * HUD's top edge met the near pavement exactly. That put an area's own geometry in
 * charge of the HUD's position — fragile by construction (an area authoring no
 * pedestrian paths at all, like the i10 freeway corridor, left it with nothing to
 * derive from — the crash that produced was the "HUD disappears" report) and
 * inconsistent on top of that (the bar's height changed area to area).
 *
 * The HUD is UI, not world geometry. It now occupies a fixed band at the bottom of
 * the screen, sized for its own worst-case content, the same in every area. The
 * trade-off is the other way round from before: in the ring's two widest roads
 * (dtla, i10 — six lanes), the outermost near lane sits partly behind the bar, since
 * a bar tall enough to read comfortably there covers more of the carriageway than in
 * a narrower area. Accepted deliberately rather than reworking the world's own
 * ground-row anchor to dodge it — that would move every area's sky and skyline on
 * screen, not just the road.
 */

import { surfaceHeight } from '../game/viewport.js';
import { LINE_ADVANCE } from './pixel-font-metrics.js';

/** The most lines any one HUD column ever asks for (the centre column's driving HUD
 * with the shift coaching line, and the right column's tyre/steer telemetry). */
const MAX_HUD_LINES = 6;

/** Clearance above the first line and below the last, native pixels. */
const HUD_MARGIN_PX = 4;

/** Fixed height of the bottom HUD bar, native pixels. */
export const HUD_HEIGHT_PX = MAX_HUD_LINES * LINE_ADVANCE + HUD_MARGIN_PX * 2;

/**
 * How long the bar takes to swipe out of frame and back, seconds.
 *
 * Short enough not to be a wait and long enough to read as the bar *moving* rather than
 * disappearing — which is the whole reason it animates. A bar that vanished between two
 * frames would look like a rendering fault, and the world slides with it.
 */
const HUD_SLIDE_SECONDS = 0.18;

/** Native pixels per second, derived so the travel always takes the same time. */
const HUD_SLIDE_PX_PER_SECOND = HUD_HEIGHT_PX / HUD_SLIDE_SECONDS;

/**
 * How far the bar has slid down out of the frame, native pixels.
 *
 * `0` is fully shown, `HUD_HEIGHT_PX` is fully hidden. Kept as a float and rounded only
 * when read, so a slide at a fractional frame rate still lands on whole pixels without
 * the animation itself quantising to them.
 */
let slidePx = 0;
/** Where the slide is heading: `0` or `HUD_HEIGHT_PX`. */
let slideTargetPx = 0;
/** The hide hotkey's own state. */
let hiddenByPlayer = false;
/** The scene's: hidden while the player is on foot (`setHudAutoHidden`). */
let hiddenAutomatically = false;

/**
 * Screen row of the HUD bar's top edge, native pixels.
 *
 * A function rather than a constant since the frame started following the window
 * (`game/viewport.ts`): the bar is pinned to the bottom of the *frame*, and the frame's
 * height is now a property of the window rather than of the build. Its height is still
 * fixed — the bar holds the same six lines whatever the display — so only where it
 * starts moves.
 *
 * **It is also the world's floor**, which is why hiding the bar is not purely a UI
 * change. `groundScreenYFor` fits an area's nearest surface onto this row, so a bar slid
 * fully out of frame returns `surfaceHeight()` and the whole street settles onto the
 * bottom of the screen — the band the bar was covering becomes world, and the same
 * number of rows appears at the top as sky and building tops. That is the trade the
 * hidden state makes, and it is made here rather than by each caller so that nothing can
 * be laid out against a row the world is no longer using.
 */
export function hudTopPx(): number {
  return surfaceHeight() - HUD_HEIGHT_PX + Math.round(slidePx);
}

/** How far the bar is currently slid out of frame, whole native pixels. */
export function hudSlidePx(): number {
  return Math.round(slidePx);
}

/** Whether the bar is hidden or on its way there. */
export function isHudHidden(): boolean {
  return slideTargetPx > 0;
}

/**
 * Whether the player explicitly hid the entire HUD with the toggle hotkey.
 *
 * Distinct from `isHudHidden()`, which is also true when the bottom bar auto-hides on
 * foot — on foot the player still needs the DOM toolbar and interaction prompts, whereas
 * toggling HUD off hides everything on screen.
 */
export function isHudHiddenByPlayer(): boolean {
  return hiddenByPlayer;
}

/** Start the bar moving the other way. The hotkey's whole implementation. */
export function toggleHud(): void {
  hiddenByPlayer = !hiddenByPlayer;
  retarget();
}

/**
 * Hide the bar for the scene's own reasons — the player is on foot, where there is no
 * car to read out — or give it back. Independent of the hotkey: the bar shows only when
 * neither wants it hidden, so a bar the player put away stays away when they get back in
 * the car. `immediate` jumps straight there, for a scene that starts in the state and
 * should not open on a slide.
 */
export function setHudAutoHidden(hidden: boolean, immediate = false): void {
  hiddenAutomatically = hidden;
  retarget();
  if (immediate) slidePx = slideTargetPx;
}

function retarget(): void {
  slideTargetPx = hiddenByPlayer || hiddenAutomatically ? HUD_HEIGHT_PX : 0;
}

/**
 * Move the slide along by one frame.
 *
 * Returns whether the *rounded* position changed, which is the question every caller
 * actually has: the world's ground row is a whole number of pixels, so a frame in which
 * the float moved but the pixel did not is a frame with nothing to re-lay-out.
 */
export function advanceHudSlide(deltaMs: number): boolean {
  if (slidePx === slideTargetPx) return false;
  const before = Math.round(slidePx);
  const step = HUD_SLIDE_PX_PER_SECOND * (deltaMs / 1000);
  slidePx =
    slidePx < slideTargetPx
      ? Math.min(slideTargetPx, slidePx + step)
      : Math.max(slideTargetPx, slidePx - step);
  return Math.round(slidePx) !== before;
}

/** Whether the bar has finished moving. Tells a caller when to do the expensive re-fit. */
export function hudSlideSettled(): boolean {
  return slidePx === slideTargetPx;
}

/** Back to a shown bar. For scene setup and for tests, so one does not leak into the next. */
export function resetHudSlide(): void {
  slidePx = 0;
  slideTargetPx = 0;
  hiddenByPlayer = false;
  hiddenAutomatically = false;
}
