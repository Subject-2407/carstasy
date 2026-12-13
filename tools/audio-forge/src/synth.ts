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
 * track exact RPM.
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
      // Smooth raised-cosine onset instead of a sharp linear corner.
      envelope = 0.5 - 0.5 * Math.cos((Math.PI * positionInCycle) / attack);
    } else if (positionInCycle < attack + decay) {
      // Smooth rounded decay mirroring cylinder pressure falloff.
      const d = (positionInCycle - attack) / decay;
      envelope = 0.5 + 0.5 * Math.cos(Math.PI * d);
    } else {
      envelope = 0;
    }
    signal[i] = (signal[i] as number) * (floor + (1 - floor) * envelope);
  }
  return signal;
}

/**
 * Subtle cycle-to-cycle organic breathing, strictly periodic over the full loop.
 *
 * Real cylinder combustion varies by a few percent from stroke to stroke. Modulating
 * amplitude by low integer multiples of the *loop* frequency preserves zero-click
 * periodicity while eliminating synthetic machine-gun uniformity.
 */
export function applyOrganicModulation(
  signal: Float64Array,
  depth = 0.04,
  seedOffset = 0,
): Float64Array {
  if (depth <= 0 || signal.length === 0) return signal;
  const twoPi = Math.PI * 2;
  const n = signal.length;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    const mod =
      1 +
      depth *
        (0.55 * Math.sin(twoPi * (1 * u + 0.13 + seedOffset)) +
          0.3 * Math.sin(twoPi * (2 * u + 0.41 + seedOffset * 1.7)) +
          0.15 * Math.sin(twoPi * (3 * u + 0.77 + seedOffset * 2.3)));
    signal[i] = (signal[i] as number) * mod;
  }
  return signal;
}

/**
 * Gentle soft saturation (`tanh`) with optional asymmetry.
 *
 * Real exhaust manifolds and combustion pulses are weakly nonlinear — pressure rises
 * harder than it rarefies. Soft waveshaping adds warm low-order harmonic glue without
 * introducing aliasing spikes or broadband static.
 */
export function softSaturate(
  signal: Float64Array,
  drive = 1.4,
  asymmetry = 0.08,
): Float64Array {
  if (drive <= 0) return signal;
  const norm = Math.tanh(drive);
  const dcBias = Math.tanh(drive * asymmetry);
  for (let i = 0; i < signal.length; i++) {
    const x = signal[i] as number;
    signal[i] = (Math.tanh(drive * (x + asymmetry)) - dcBias) / norm;
  }
  return signal;
}

export type BiquadType = 'lowpass' | 'highpass' | 'bandpass' | 'peaking' | 'lowshelf' | 'highshelf';

export interface BiquadSpec {
  type: BiquadType;
  frequencyHz: number;
  q?: number;
  gainDb?: number;
}

/**
 * Second-order IIR biquad filter (Audio EQ Cookbook), primed around the full loop.
 *
 * Acoustic chambers — engine blocks, exhaust mufflers, intake plenums — act as
 * stationary resonant filters whose frequencies do not move with RPM. Priming the
 * filter across one full pass of the loop settles its state to exact periodic steady
 * state so the filtered output remains seamless at the wrap point.
 */
export function applyBiquad(
  signal: Float64Array,
  sampleRateHz: number,
  spec: BiquadSpec,
): Float64Array {
  const freq = Math.max(10, Math.min(sampleRateHz * 0.45, spec.frequencyHz));
  const q = Math.max(0.1, spec.q ?? 0.7071);
  const gainDb = spec.gainDb ?? 0;

  const w0 = (2 * Math.PI * freq) / sampleRateHz;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);
  const aGain = Math.pow(10, gainDb / 40);

  let b0 = 1;
  let b1 = 0;
  let b2 = 0;
  let a0 = 1;
  let a1 = 0;
  let a2 = 0;

  switch (spec.type) {
    case 'lowpass':
      b0 = (1 - cosW0) / 2;
      b1 = 1 - cosW0;
      b2 = (1 - cosW0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    case 'highpass':
      b0 = (1 + cosW0) / 2;
      b1 = -(1 + cosW0);
      b2 = (1 + cosW0) / 2;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    case 'bandpass':
      b0 = alpha;
      b1 = 0;
      b2 = -alpha;
      a0 = 1 + alpha;
      a1 = -2 * cosW0;
      a2 = 1 - alpha;
      break;
    case 'peaking':
      b0 = 1 + alpha * aGain;
      b1 = -2 * cosW0;
      b2 = 1 - alpha * aGain;
      a0 = 1 + alpha / aGain;
      a1 = -2 * cosW0;
      a2 = 1 - alpha / aGain;
      break;
    case 'lowshelf': {
      const twoSqrtAAlpha = 2 * Math.sqrt(aGain) * alpha;
      b0 = aGain * (aGain + 1 - (aGain - 1) * cosW0 + twoSqrtAAlpha);
      b1 = 2 * aGain * (aGain - 1 - (aGain + 1) * cosW0);
      b2 = aGain * (aGain + 1 - (aGain - 1) * cosW0 - twoSqrtAAlpha);
      a0 = aGain + 1 + (aGain - 1) * cosW0 + twoSqrtAAlpha;
      a1 = -2 * (aGain - 1 + (aGain + 1) * cosW0);
      a2 = aGain + 1 + (aGain - 1) * cosW0 - twoSqrtAAlpha;
      break;
    }
    case 'highshelf': {
      const twoSqrtAAlpha = 2 * Math.sqrt(aGain) * alpha;
      b0 = aGain * (aGain + 1 + (aGain - 1) * cosW0 + twoSqrtAAlpha);
      b1 = -2 * aGain * (aGain - 1 + (aGain + 1) * cosW0);
      b2 = aGain * (aGain + 1 + (aGain - 1) * cosW0 - twoSqrtAAlpha);
      a0 = aGain + 1 - (aGain - 1) * cosW0 + twoSqrtAAlpha;
      a1 = 2 * (aGain - 1 - (aGain + 1) * cosW0);
      a2 = aGain + 1 - (aGain - 1) * cosW0 - twoSqrtAAlpha;
      break;
    }
  }

  const nb0 = b0 / a0;
  const nb1 = b1 / a0;
  const nb2 = b2 / a0;
  const na1 = a1 / a0;
  const na2 = a2 / a0;

  let z1 = 0;
  let z2 = 0;

  // Two priming passes settle even high-Q low-frequency resonators to periodic steady state.
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < signal.length; i++) {
      const x = signal[i] as number;
      const y = nb0 * x + z1;
      z1 = nb1 * x - na1 * y + z2;
      z2 = nb2 * x - na2 * y;
    }
  }

  for (let i = 0; i < signal.length; i++) {
    const x = signal[i] as number;
    const y = nb0 * x + z1;
    z1 = nb1 * x - na1 * y + z2;
    z2 = nb2 * x - na2 * y;
    signal[i] = y;
  }

  return signal;
}

/**
 * Remove any residual DC offset without introducing phase drift.
 */
export function removeDc(signal: Float64Array): Float64Array {
  if (signal.length === 0) return signal;
  let sum = 0;
  for (let i = 0; i < signal.length; i++) sum += signal[i] as number;
  const mean = sum / signal.length;
  for (let i = 0; i < signal.length; i++) signal[i] = (signal[i] as number) - mean;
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
