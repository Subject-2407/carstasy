/**
 * Fixed-timestep accumulator.
 *
 * The simulation advances in whole ticks of a constant duration, decoupled from the
 * render frame rate. This is what lets the client predict and the server arbitrate
 * with the same code and reach the same answer (CLAUDE.md invariant 2) — a
 * variable `dt` would make the two diverge immediately.
 *
 * Typical use:
 *
 * ```ts
 * const clock = createFixedStep(FIXED_TIMESTEP_HZ);
 * // per render frame:
 * const steps = clock.advance(frameDeltaSeconds);
 * for (let i = 0; i < steps; i++) simulate(clock.stepSeconds);
 * render(clock.alpha); // interpolate the last two states
 * ```
 */

export interface FixedStepClock {
  /** Duration of one tick in seconds. Constant for the lifetime of the clock. */
  readonly stepSeconds: number;
  /** Ticks per second. */
  readonly hz: number;
  /**
   * Feed elapsed wall-clock time and receive the number of whole ticks to run.
   *
   * Long stalls (a background tab, a breakpoint) are truncated to
   * `maxStepsPerAdvance` rather than producing a burst of catch-up ticks that would
   * itself stall the next frame. The dropped time is discarded, not carried.
   */
  advance(deltaSeconds: number): number;
  /**
   * Leftover fraction of a tick, `0..1`. Use to interpolate between the previous and
   * current simulation state when rendering, so motion is smooth at any frame rate.
   */
  readonly alpha: number;
  /** Total ticks run since creation. This is the simulation clock — never `Date.now()`. */
  readonly tick: number;
  /** Whether the previous `advance` had to discard time. Surfaced by the debug HUD. */
  readonly didClamp: boolean;
  /** Discard the accumulator, e.g. after a level load. Does not reset `tick`. */
  reset(): void;
}

export interface FixedStepOptions {
  /**
   * Ceiling on ticks produced by one `advance` call. Guards the spiral of death:
   * without it a slow frame requests more ticks, which makes the next frame slower.
   */
  maxStepsPerAdvance?: number;
}

export function createFixedStep(hz: number, options: FixedStepOptions = {}): FixedStepClock {
  if (!(hz > 0)) throw new Error(`createFixedStep: hz must be positive, received ${hz}`);
  const stepSeconds = 1 / hz;
  const maxSteps = options.maxStepsPerAdvance ?? 5;

  let accumulator = 0;
  let tick = 0;
  let didClamp = false;

  return {
    stepSeconds,
    hz,
    advance(deltaSeconds: number): number {
      // Guard against NaN, negative deltas and the huge first frame after a load.
      if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) return 0;

      accumulator += deltaSeconds;
      let steps = Math.floor(accumulator / stepSeconds);
      didClamp = false;

      if (steps > maxSteps) {
        steps = maxSteps;
        // Drop the backlog but keep sub-tick remainder so alpha stays meaningful.
        accumulator = accumulator % stepSeconds;
        didClamp = true;
      } else {
        accumulator -= steps * stepSeconds;
      }

      tick += steps;
      return steps;
    },
    get alpha(): number {
      return accumulator / stepSeconds;
    },
    get tick(): number {
      return tick;
    },
    get didClamp(): boolean {
      return didClamp;
    },
    reset(): void {
      accumulator = 0;
      didClamp = false;
    },
  };
}
