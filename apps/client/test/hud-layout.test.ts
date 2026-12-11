import { afterEach, describe, expect, it } from 'vitest';
import { NATIVE_HEIGHT } from '@carstasy/game-data';
import {
  HUD_HEIGHT_PX,
  advanceHudSlide,
  hudSlidePx,
  hudSlideSettled,
  hudTopPx,
  isHudHidden,
  isHudHiddenByPlayer,
  resetHudSlide,
  setHudAutoHidden,
  toggleHud,
} from '../src/ui/hud-layout.js';
import { groundScreenYFor } from '../src/world/world-geometry.js';

afterEach(() => {
  resetHudSlide();
});

/** Run the slide to a standstill, and say how many frames it took. */
function runToSettled(msPerFrame = 16): number {
  let frames = 0;
  while (!hudSlideSettled() && frames < 1000) {
    advanceHudSlide(msPerFrame);
    frames++;
  }
  return frames;
}

describe('the HUD bar', () => {
  it('sits at the bottom of the frame while it is shown', () => {
    expect(hudTopPx()).toBe(NATIVE_HEIGHT - HUD_HEIGHT_PX);
    expect(isHudHidden()).toBe(false);
    expect(hudSlidePx()).toBe(0);
  });

  it('slides exactly its own height out of frame and back', () => {
    toggleHud();
    expect(isHudHidden()).toBe(true);
    runToSettled();
    // Fully hidden: its top edge is the bottom of the frame, so none of it is on screen.
    expect(hudSlidePx()).toBe(HUD_HEIGHT_PX);
    expect(hudTopPx()).toBe(NATIVE_HEIGHT);

    toggleHud();
    expect(isHudHidden()).toBe(false);
    runToSettled();
    expect(hudSlidePx()).toBe(0);
    expect(hudTopPx()).toBe(NATIVE_HEIGHT - HUD_HEIGHT_PX);
  });

  it('takes the same time whatever the frame rate', () => {
    /*
     * The travel is a speed, not a step per frame. A slide that advanced a fixed number
     * of pixels per call would take twice as long at 30 fps as at 60, which is the
     * classic way an animation ends up feeling different on different machines.
     */
    toggleHud();
    const atSixty = runToSettled(1000 / 60);
    resetHudSlide();
    toggleHud();
    const atThirty = runToSettled(1000 / 30);
    expect(atSixty / atThirty).toBeGreaterThan(1.8);
    expect(atSixty / atThirty).toBeLessThan(2.2);
  });

  it('reports a move only when the whole pixel it lands on changes', () => {
    /*
     * What every caller does with `true` is re-lay-out the world, and the world's ground
     * row is a whole number of pixels — so a frame in which the float moved but the
     * pixel did not is a frame with nothing to do. At a very high frame rate most frames
     * are that frame.
     */
    toggleHud();
    let moved = 0;
    let frames = 0;
    while (!hudSlideSettled() && frames < 5000) {
      if (advanceHudSlide(1)) moved++;
      frames++;
    }
    expect(moved).toBe(HUD_HEIGHT_PX);
    expect(frames).toBeGreaterThan(moved);
  });

  it('takes the world down with it, because the bar is the world’s floor', () => {
    /*
     * The trade the hidden state makes. `groundScreenYFor` fits an area's nearest
     * surface onto the bar's top row, so hiding the bar hands that band back to the
     * street — and the same number of rows appears at the top of the frame as sky and
     * building tops, which is what the player is actually buying.
     */
    const nearestSurfaceYM = 6.125;
    const shown = groundScreenYFor(nearestSurfaceYM);
    toggleHud();
    runToSettled();
    const hidden = groundScreenYFor(nearestSurfaceYM);
    expect(hidden - shown).toBe(HUD_HEIGHT_PX);
  });

  it('does not stall part-way if it is toggled mid-slide', () => {
    toggleHud();
    advanceHudSlide(50);
    expect(hudSlidePx()).toBeGreaterThan(0);
    expect(hudSlidePx()).toBeLessThan(HUD_HEIGHT_PX);
    // Back the other way from wherever it had got to.
    toggleHud();
    runToSettled();
    expect(hudSlidePx()).toBe(0);
  });

  it('hides for the scene, independently of the hotkey', () => {
    setHudAutoHidden(true);
    expect(isHudHidden()).toBe(true);
    runToSettled();
    expect(hudSlidePx()).toBe(HUD_HEIGHT_PX);
    // Back in the car: shown again.
    setHudAutoHidden(false);
    expect(isHudHidden()).toBe(false);
  });

  it('keeps a bar the player put away hidden when the scene gives it back', () => {
    toggleHud();
    setHudAutoHidden(true);
    setHudAutoHidden(false);
    expect(isHudHidden()).toBe(true);
    toggleHud();
    expect(isHudHidden()).toBe(false);
  });

  it('can start hidden without a slide', () => {
    setHudAutoHidden(true, true);
    expect(hudSlidePx()).toBe(HUD_HEIGHT_PX);
    expect(hudSlideSettled()).toBe(true);
  });

  it('distinguishes player-toggled HUD hide from auto-hide on foot', () => {
    setHudAutoHidden(true);
    expect(isHudHidden()).toBe(true);
    expect(isHudHiddenByPlayer()).toBe(false);

    toggleHud();
    expect(isHudHiddenByPlayer()).toBe(true);

    toggleHud();
    expect(isHudHiddenByPlayer()).toBe(false);
    expect(isHudHidden()).toBe(true);
  });
});
