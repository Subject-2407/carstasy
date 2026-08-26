/**
 * Synthesis primitives.
 *
 * ## Seamless loops, by construction
 *
 * The usual way to make a loop seamless is to trim it to zero crossings and crossfade
 * the seam. That works, and it also blurs the transient at the join and needs tuning
 * per file. Everything here takes a different route: a loop's length is chosen so that
 * *every* component completes a whole number of cycles within it, which makes the
 * waveform genuinely periodic. There is no seam to hide, and the loop survives pitch
 * and volume modulation — which matters, because the runtime resamples these layers to
 * track exact RPM (CLAUDE.md §5).
 *
 * That constraint drives the API: `harmonicLoopLength` picks the duration, and the
 * noise generator builds its "noise" out of harmonics of the loop frequency rather
 * than from random samples, so even the hiss is periodic.
 */

import { createRng } from '@carstasy/utilities';

/**
 * Loop length in samples that contains a whole number of cycles of `frequencyHz`.
 *
 * Both the cycle count and the sample count have to be integers, so the returned
 * length is the nearest whole number of samples to a whole number of cycles — the
 * residual error is under one sample and inaudible, while a length chosen without this
 * leaves a phase discontinuity at the join that clicks on every repeat.
 */
export function harmonicLoopLength(
  frequencyHz: number,
  sampleRateHz: number,
  targetSeconds: number,
): { samples: number; cycles: number; seconds: number } {
  const cycles = Math.max(1, Math.round(targetSeconds * frequencyHz));
  const samples = Math.round((cycles * sampleRateHz) / frequencyHz);
  return { samples, cycles, seconds: samples / sampleRateHz };
}

export interface Harmonic {
  /** Multiple of the fundamental. Fractional values give inharmonic, metallic content. */
  multiple: number;
  amplitude: number;
  /** Phase offset in turns, `0..1`. */
  phase?: number;
}

/**
 * Sum a harmonic series over one loop.
 *
 * Every partial's frequency is **snapped to a whole number of cycles in the loop**
 * before rendering. That is what makes the result unconditionally periodic, including
 * the deliberately inharmonic partials that give an engine its metallic edge: `7.3` and
 * `11.7` times the fundamental complete 306.6 and 491.4 cycles in a 42-cycle loop, and
 * those fractions of a cycle are a step at the join. Snapping moves each partial by at
 * most half a loop-frequency — under a hertz at these loop lengths, inaudible — and
 * removes the seam entirely rather than leaving one to be crossfaded away.
 *
 * The constraint that actually matters is periodicity over the *loop*, not integer
 * multiples of the fundamental, so a snapped partial stays every bit as inharmonic as
 * it was asked to be.
 */
export function renderHarmonics(
  loopSamples: number,
  sampleRateHz: number,
  fundamentalHz: number,
  harmonics: readonly Harmonic[],
): Float64Array {
  const out = new Float64Array(loopSamples);
  const twoPi = Math.PI * 2;

  const loopHz = sampleRateHz / loopSamples;

  for (const harmonic of harmonics) {
    const requested = fundamentalHz * harmonic.multiple;
    // Snap to the nearest whole number of cycles in the loop, so the partial ends
    // exactly where it began.
    const cycles = Math.max(1, Math.round(requested / loopHz));
    const frequency = cycles * loopHz;

    // Skip anything above Nyquist rather than letting it alias down into the audible
    // band as a tone that was never intended.
    if (frequency >= sampleRateHz / 2) continue;

    const phase = (harmonic.phase ?? 0) * twoPi;
    const increment = (twoPi * frequency) / sampleRateHz;
    for (let i = 0; i < loopSamples; i++) {
      out[i] = (out[i] as number) + harmonic.amplitude * Math.sin(increment * i + phase);
    }
  }
  return out;
}

/**
 * Periodic band-limited noise.
 *
 * Built as a sum of harmonics of the *loop* frequency with seeded random phases, so it
 * is noise-like to the ear and exactly periodic over the loop. Sampling an RNG per
 * sample would be simpler and would not loop: the last sample and the first would be
 * unrelated, and the join would tick.
 *
 * `partials` trades quality for time. A few hundred is enough to sound like noise
 * rather than like a chord.
 */
export function renderPeriodicNoise(
  loopSamples: number,
  sampleRateHz: number,
  options: {
    seed: string;
    lowHz: number;
    highHz: number;
    partials?: number;
  },
): Float64Array {
  const out = new Float64Array(loopSamples);
  const rng = createRng(options.seed);
  const loopHz = sampleRateHz / loopSamples;
  const partials = options.partials ?? 400;
  const twoPi = Math.PI * 2;

  const lowIndex = Math.max(1, Math.floor(options.lowHz / loopHz));
  const highIndex = Math.min(Math.floor(sampleRateHz / 2 / loopHz) - 1, Math.ceil(options.highHz / loopHz));
  if (highIndex <= lowIndex) return out;

  const step = Math.max(1, Math.floor((highIndex - lowIndex) / partials));

  for (let index = lowIndex; index <= highIndex; index += step) {
    const frequency = index * loopHz;
    const phase = rng.nextFloat() * twoPi;
    // Gentle tilt so the result sounds like mechanical rumble rather than white hiss.
    const amplitude = 1 / Math.sqrt(index);
    const increment = (twoPi * frequency) / sampleRateHz;
    for (let i = 0; i < loopSamples; i++) {
      out[i] = (out[i] as number) + amplitude * Math.sin(increment * i + phase);
    }
  }
  return out;
}

/**
 * Shape each firing event within the loop.
 *
 * An engine is a series of impulses, not a steady tone, and the pulse envelope is most
 * of what makes it sound like combustion. Applied as a multiplier over the whole loop
 * so periodicity is preserved: `cycles` pulses across `loopSamples` divides exactly.
 */
export function applyPulseEnvelope(
  signal: Float64Array,
  cycles: number,
  options: { attack?: number; decay?: number; floor?: number } = {},
): Float64Array {
  const attack = options.attack ?? 0.04;
  const decay = options.decay ?? 0.45;
  const floor = options.floor ?? 0.25;
  const period = signal.length / cycles;

  for (let i = 0; i < signal.length; i++) {
    const positionInCycle = (i % period) / period;
    let envelope: number;
    if (positionInCycle < attack) {
      envelope = positionInCycle / attack;
    } else if (positionInCycle < attack + decay) {
      envelope = 1 - (positionInCycle - attack) / decay;
    } else {
      envelope = 0;
    }
    signal[i] = (signal[i] as number) * (floor + (1 - floor) * envelope);
  }
  return signal;
}

/**
 * One-pole low-pass, run twice for a steeper slope.
 *
 * Primed by running the filter over the signal once and discarding the output, so its
 * state starts where a continuous loop would leave it — otherwise the first few
 * milliseconds differ from the rest and the loop ticks.
 */
export function lowPass(signal: Float64Array, sampleRateHz: number, cutoffHz: number): Float64Array {
  const rc = 1 / (Math.PI * 2 * cutoffHz);
  const dt = 1 / sampleRateHz;
  const alpha = dt / (rc + dt);

  for (let pass = 0; pass < 2; pass++) {
    // Prime the state around the loop.
    let value = signal[signal.length - 1] as number;
    for (let i = 0; i < signal.length; i++) {
      value += alpha * ((signal[i] as number) - value);
    }
    for (let i = 0; i < signal.length; i++) {
      value += alpha * ((signal[i] as number) - value);
      signal[i] = value;
    }
  }
  return signal;
}

/**
 * One-pole high-pass, to strip DC and rumble a small speaker cannot reproduce.
 *
 * Primed by running the filter over the loop once and discarding the output, exactly
 * as {@link lowPass} is. Starting from a zero state instead leaves a settling ramp at
 * the head of the loop that does not match its tail, and the loop ticks. That was most
 * pronounced at idle, where the cutoff sits nearest the fundamental and the filter is
 * doing the most work.
 */
export function highPass(signal: Float64Array, sampleRateHz: number, cutoffHz: number): Float64Array {
  const rc = 1 / (Math.PI * 2 * cutoffHz);
  const dt = 1 / sampleRateHz;
  const alpha = rc / (rc + dt);

  let previousInput = signal[signal.length - 1] as number;
  let previousOutput = 0;

  // Priming pass: settle the filter state around the loop, keeping no output.
  for (let i = 0; i < signal.length; i++) {
    const input = signal[i] as number;
    previousOutput = alpha * (previousOutput + input - previousInput);
    previousInput = input;
  }

  for (let i = 0; i < signal.length; i++) {
    const input = signal[i] as number;
    previousOutput = alpha * (previousOutput + input - previousInput);
    previousInput = input;
    signal[i] = previousOutput;
  }
  return signal;
}

/** Add `source` into `target`, scaled. */
export function mixInto(target: Float64Array, source: Float64Array, gain: number): Float64Array {
  const count = Math.min(target.length, source.length);
  for (let i = 0; i < count; i++) {
    target[i] = (target[i] as number) + (source[i] as number) * gain;
  }
  return target;
}

/**
 * Scale to a peak level.
 *
 * Normalising every layer to the *same* peak is what lets the runtime crossfade them
 * by RPM without the mix jumping in level at each handover. Loudness differences
 * between layers belong in the crossfade gains, not baked into the files.
 */
export function normalise(signal: Float64Array, peak = 0.89): Float64Array {
  let maximum = 0;
  for (const sample of signal) {
    const magnitude = Math.abs(sample);
    if (magnitude > maximum) maximum = magnitude;
  }
  if (maximum === 0) return signal;
  const gain = peak / maximum;
  for (let i = 0; i < signal.length; i++) signal[i] = (signal[i] as number) * gain;
  return signal;
}

/**
 * Largest discontinuity between the last sample and the first.
 *
 * The measurable definition of "does this loop click". Asserted in tests rather than
 * trusted, because every synthesis change is a chance to reintroduce a seam.
 */
export function loopSeamStep(signal: Float64Array): number {
  if (signal.length < 2) return 0;
  const wrap = Math.abs((signal[0] as number) - (signal[signal.length - 1] as number));
  // Compared against the typical step inside the loop: a seam only matters if it is
  // larger than the waveform's own sample-to-sample movement.
  let total = 0;
  for (let i = 1; i < signal.length; i++) {
    total += Math.abs((signal[i] as number) - (signal[i - 1] as number));
  }
  const average = total / (signal.length - 1);
  return average === 0 ? 0 : wrap / average;
}
