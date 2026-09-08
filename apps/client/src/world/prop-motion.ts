/**
 * Motion for street furniture: frame-swap sway and stepped glow.
 *
 * Nothing in the renderer moved before this. There is still not a single Phaser tween
 * in the client and there should not be one here either — a tween interpolates, and an
 * interpolated position lands a sprite on a fraction of a pixel, which is the one thing
 * the whole nearest-neighbour contract exists to prevent (CLAUDE.md invariant 8,
 * SRS §30A.5). So both effects here are **discrete**:
 *
 * - A palm's crown sways by *swapping between baked frames*. The frames differ by whole
 *   pixels at the frond tips (`tools/asset-forge/src/environment/palm.ts`), so the
 *   motion is a sprite animation in the traditional sense, not a transform.
 * - A lamp's glow pulses by stepping its overlay's *alpha* down a short ladder. Alpha is
 *   not a position, so stepping it cannot misalign anything; the ladder is short and
 *   coarse for the same reason a gradient is dithered rather than blended — a smooth
 *   fade on pixel art reads as a mistake.
 *
 * All the timing is a pure function of elapsed seconds and a per-object phase. No
 * accumulators, so a dropped frame cannot leave one palm out of step with the rest
 * forever, and a value can be asserted in a test without a renderer.
 *
 * Everything is **phase-offset by the prop's own id**. Fifty palms swaying in perfect
 * unison is worse than fifty still palms: it reads as the whole street being on a
 * conveyor belt. Deriving the offset from the id rather than from a counter keeps it
 * stable across chunk unload and reload, so a palm does not jump when you drive past it
 * twice.
 */

import { glowAssetId } from '@carstasy/game-data';
import { hashStringToSeed } from '@carstasy/utilities';

/** Seconds each sway frame is held. */
export const SWAY_STEP_SECONDS = 0.45;

/**
 * Which baked frame each step of the cycle shows.
 *
 * `0` is the still palm, `1` and `2` are the two swayed frames. Four steps out of three
 * frames, passing back through rest twice per cycle, which is what a frond crown in a
 * breeze actually does — a straight `0, 1, 2` loop snaps from one extreme to the other.
 */
export const SWAY_CYCLE: readonly number[] = Object.freeze([0, 1, 0, 2]);

/** Seconds each glow step is held. */
export const GLOW_STEP_SECONDS = 0.7;

/**
 * The glow's alpha ladder.
 *
 * Never reaches zero: an unlit sign is the *absence* of the overlay, not a transparent
 * one, and a pulse that blinks fully off reads as a fault rather than as neon.
 */
export const GLOW_ALPHA_STEPS: readonly number[] = Object.freeze([0.62, 0.8, 1, 0.8]);

/** A stable phase offset for a prop, from its id. */
export function phaseOf(propId: string, steps: number): number {
  return hashStringToSeed(propId) % steps;
}

/** Which sway frame a prop shows at a given moment. */
export function swayFrameIndex(elapsedSeconds: number, phase: number): number {
  const step = Math.floor(elapsedSeconds / SWAY_STEP_SECONDS) + phase;
  return SWAY_CYCLE[((step % SWAY_CYCLE.length) + SWAY_CYCLE.length) % SWAY_CYCLE.length] as number;
}

/** What alpha a glow overlay draws at, at a given moment. */
export function glowAlpha(elapsedSeconds: number, phase: number): number {
  const step = Math.floor(elapsedSeconds / GLOW_STEP_SECONDS) + phase;
  return GLOW_ALPHA_STEPS[
    ((step % GLOW_ALPHA_STEPS.length) + GLOW_ALPHA_STEPS.length) % GLOW_ALPHA_STEPS.length
  ] as number;
}

/** Seconds one full on-off cycle of the Mt Lee transmitter's obstruction beacon takes. */
export const BEACON_BLINK_PERIOD_SECONDS = 1.2;

/** Fraction of the cycle the beacon spends lit. */
const BEACON_DUTY = 0.5;

/**
 * Whether the transmitter's beacon is lit at a given moment.
 *
 * Boolean, and genuinely off between flashes — unlike `glowAlpha`, which is written to
 * never reach zero because a sign or a lamp pulsing fully dark reads as a fault. An
 * aviation obstruction light is the one fixture in the region this is not true of: it
 * switches, by rule, and a beacon that only ever dimmed would not read as one. There is
 * only the one tower in the region, so there is no phase parameter to offset it by —
 * a second beacon sharing this exact rhythm is not a bug to guard against yet.
 */
export function beaconLit(elapsedSeconds: number): boolean {
  const through = (elapsedSeconds % BEACON_BLINK_PERIOD_SECONDS) / BEACON_BLINK_PERIOD_SECONDS;
  return through < BEACON_DUTY;
}

/** Seconds one full breath of the Hollywood Sign's floodlighting takes. */
export const SIGN_GLOW_PULSE_PERIOD_SECONDS = 4;

/**
 * How far into its breath the sign's floodlighting is, `0..1`, continuously.
 *
 * A sine wave rather than `glowAlpha`'s short alpha ladder, and deliberately the one
 * departure from this file's own rule that a fade on pixel art has to be stepped. What
 * that rule is actually protecting is *position* — a tween lands a sprite on a fraction
 * of a pixel, which nearest-neighbour sampling then has to lie about (invariant 8). An
 * additive overlay's alpha is not a position; it is how much of a colour that is
 * already fully decided gets added to the frame, and a continuous value there paints no
 * pixel that a stepped one would not, it just doesn't visibly stair-step doing it. A
 * sign floodlit by old lamps breathes smoothly, not four times a second — this is
 * flooding, not neon signage, which is what `glowAlpha`'s coarser ladder is for.
 *
 * Only the one sign in the region, so — like `beaconLit` — there is no phase parameter.
 */
export function signGlowPulse(elapsedSeconds: number): number {
  const through = (elapsedSeconds % SIGN_GLOW_PULSE_PERIOD_SECONDS) / SIGN_GLOW_PULSE_PERIOD_SECONDS;
  return (1 - Math.cos(through * Math.PI * 2)) / 2;
}

/**
 * The texture keys of a prop's sway frames, base frame first.
 *
 * Derived from the id rather than tabulated (CLAUDE.md invariant 10): the forge writes
 * `<id>_sway_01` and `<id>_sway_02` beside `<id>`, so a new swaying prop needs new art
 * and no code. A caller checks which of them actually loaded — a prop with no frames on
 * disk simply does not sway, which is what lets the Content track add sway to one
 * vegetation asset without touching the others.
 */
export function swayFrameKeys(assetId: string): readonly string[] {
  return [assetId, `${assetId}_sway_01`, `${assetId}_sway_02`];
}

/**
 * The texture key of a prop's emissive overlay, or `null` if its id has no variant
 * suffix to rewrite.
 *
 * `env_hollywood_streetlight_01` -> `env_hollywood_streetlight_glow_01`. The overlay is
 * authored on the same canvas at the same origin as the fitting, so it is drawn at the
 * identical position and only its alpha and blend mode differ. Two files rather than a
 * lit copy and an unlit copy of every lamp (invariant 7).
 *
 * The rule itself is `@carstasy/game-data`'s, because the bake needs it too — a profile
 * declaring that a scatter glows has to be able to put the companion's id in the area
 * manifest. This is the renderer's name for the same thing.
 */
export const glowKeyFor = glowAssetId;
