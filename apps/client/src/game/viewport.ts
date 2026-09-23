/**
 * The render surface, live.
 *
 * One mutable fact that a dozen layouts need and none of them owns: how many native
 * pixels wide and tall the frame currently is. `pixel-scale.ts` computes it from the
 * window; everything that used to import `NATIVE_WIDTH`/`NATIVE_HEIGHT` as *the frame*
 * reads it from here instead.
 *
 * Deliberately a module singleton rather than something threaded through constructors.
 * The surface is a property of the window, not of any scene, and there is exactly one
 * window — passing it down would mean every renderer, every HUD section and every
 * layout helper carrying a parameter that can only ever hold one value, and the first
 * one that forgot to pass it on would silently lay itself out against the reference
 * frame while everything around it used the real one.
 *
 * It falls back to the reference frame (`NATIVE_WIDTH` x `NATIVE_HEIGHT`) until a window
 * has been measured, which is what makes this safe under Node: a test or a tool that
 * imports a layout helper gets the frame the art was authored against, exactly as it did
 * when the frame was fixed.
 */

import { NATIVE_HEIGHT, NATIVE_WIDTH } from '@carstasy/game-data';

export interface RenderSurface {
  /** Frame width in native pixels. */
  readonly width: number;
  /** Frame height in native pixels. */
  readonly height: number;
  /** Device pixels per native pixel. Always a whole number. */
  readonly zoom: number;
  /** CSS pixels the canvas element is shown at. */
  readonly displayWidth: number;
  readonly displayHeight: number;
}

const REFERENCE: RenderSurface = Object.freeze({
  width: NATIVE_WIDTH,
  height: NATIVE_HEIGHT,
  zoom: 1,
  displayWidth: NATIVE_WIDTH,
  displayHeight: NATIVE_HEIGHT,
});

let current: RenderSurface = REFERENCE;

type Listener = (surface: RenderSurface) => void;
const listeners = new Set<Listener>();

/** The whole surface. */
export function renderSurface(): RenderSurface {
  return current;
}

/** Frame width in native pixels. The replacement for `NATIVE_WIDTH` in a layout. */
export function surfaceWidth(): number {
  return current.width;
}

/** Frame height in native pixels. The replacement for `NATIVE_HEIGHT` in a layout. */
export function surfaceHeight(): number {
  return current.height;
}

/**
 * Publish a new surface and notify.
 *
 * A no-op when nothing about the frame changed, so a resize event that only moved the
 * window does not walk every listener. `pixel-scale.ts` is the only intended caller;
 * tests use it to put a layout under a different frame.
 */
export function setRenderSurface(surface: RenderSurface): void {
  if (
    current.width === surface.width &&
    current.height === surface.height &&
    current.zoom === surface.zoom &&
    current.displayWidth === surface.displayWidth &&
    current.displayHeight === surface.displayHeight
  ) {
    return;
  }
  current = Object.freeze({ ...surface });
  for (const listener of listeners) listener(current);
}

/** Back to the reference frame. For tests, so one does not leak into the next. */
export function resetRenderSurface(): void {
  setRenderSurface(REFERENCE);
}

/** Subscribe to frame changes. Returns an unsubscriber. */
export function onSurfaceChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
