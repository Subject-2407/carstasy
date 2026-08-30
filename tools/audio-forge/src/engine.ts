/**
 * Engine audio layers (P1-T13).
 *
 * Engine sound is **layered loops crossfaded by RPM**, never one long recording
 * (CLAUDE.md §5). Five layers — idle, low, mid, high, redline — each a seamless loop
 * rendered at its own RPM, and the runtime crossfades the adjacent pair while
 * resampling both slightly to land on the exact current RPM.
 *
 * ## Why the fundamental is RPM/30
 *
 * A four-stroke fires each cylinder once every two crank revolutions, so a
 * four-cylinder produces two firing events per revolution: `rpm / 60 * 2 = rpm / 30`
 * hertz. At the 750 rpm idle that is 25 Hz, and at the 6800 redline 227 Hz. Getting
 * this wrong by a factor of two is the single most common way engine audio ends up
 * sounding like the wrong engine.
 *
 * ## Why the layers differ in more than pitch
 *
 * If they only differed in pitch, one layer resampled across the whole range would do,
 * and it would sound like a siren. A real engine changes *character* with load and
 * speed: idle is dominated by the low firing pulse and mechanical clatter, while at the
 * redline the higher harmonics take over and the individual pulses blur into a tone.
 * So harmonic content, pulse sharpness and noise balance are all functions of RPM here.
 */

import { VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import type { VehicleModel } from '@carstasy/shared-types';
import {
  applyPulseEnvelope,
  harmonicLoopLength,
  highPass,
  lowPass,
  mixInto,
  normalise,
  renderHarmonics,
  renderPeriodicNoise,
} from './synth.js';
import type { Harmonic } from './synth.js';

export const SAMPLE_RATE_HZ = 48000;

/** Firing frequency of a four-cylinder four-stroke, hertz. */
export function firingFrequencyHz(rpm: number, cylinders = 4): number {
  return (rpm / 60) * (cylinders / 2);
}

export interface EngineLayerSpec {
  /** Layer name, used in the filename and the manifest. */
  name: string;
  /** RPM this layer is rendered at. */
  rpm: number;
  /** Target loop length in seconds; the real length snaps to whole firing cycles. */
  targetSeconds: number;
}

/**
 * The five layers, spaced across the rev range.
 *
 * Spacing is tighter at the top: a crossfade covering 1000 rpm down low is
 * imperceptible, while the same span near the redline is where all the drama is.
 */
export function engineLayerSpecs(model: VehicleModel): EngineLayerSpec[] {
  const { idleRpm, redlineRpm } = model.engine;
  return [
    { name: 'idle', rpm: idleRpm, targetSeconds: 0.75 },
    { name: 'low', rpm: Math.round(idleRpm + (redlineRpm - idleRpm) * 0.22), targetSeconds: 0.6 },
    { name: 'mid', rpm: Math.round(idleRpm + (redlineRpm - idleRpm) * 0.45), targetSeconds: 0.5 },
    { name: 'high', rpm: Math.round(idleRpm + (redlineRpm - idleRpm) * 0.7), targetSeconds: 0.45 },
    { name: 'redline', rpm: Math.round(redlineRpm * 0.97), targetSeconds: 0.4 },
  ];
}

/**
 * Harmonic content for a given point in the rev range.
 *
 * `intensity` runs 0 at idle to 1 at the redline. The low harmonics fade and the
 * mid-upper ones grow, which is the shift from a lumpy idle to a hard-edged top end.
 * A couple of fractional multiples carry the mechanical, slightly metallic quality
 * that a pure integer series lacks.
 */
function engineHarmonics(intensity: number): Harmonic[] {
  const harmonics: Harmonic[] = [];

  // Firing fundamental and its series. Amplitude tilts with intensity.
  const series = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24];
  for (const multiple of series) {
    // Low orders dominate at idle; higher orders take over as revs rise.
    const lowWeight = 1 / (multiple * multiple);
    const highWeight = 1 / (1 + Math.abs(multiple - (4 + intensity * 12)));
    const amplitude = lowWeight * (1 - intensity * 0.65) + highWeight * intensity * 0.9;
    // Phases are fixed, not random: the loop must be reproducible byte for byte.
    harmonics.push({ multiple, amplitude, phase: (multiple * 0.137) % 1 });
  }

  // Half-order content: the uneven, off-beat component of a real four-cylinder.
  harmonics.push({ multiple: 0.5, amplitude: 0.35 * (1 - intensity * 0.5), phase: 0.25 });
  harmonics.push({ multiple: 1.5, amplitude: 0.18, phase: 0.6 });

  // Inharmonic partials for mechanical edge, stronger with revs.
  harmonics.push({ multiple: 7.3, amplitude: 0.06 + intensity * 0.1, phase: 0.11 });
  harmonics.push({ multiple: 11.7, amplitude: 0.04 + intensity * 0.09, phase: 0.72 });

  return harmonics;
}

export interface RenderedLayer {
  spec: EngineLayerSpec;
  samples: Float64Array;
  fundamentalHz: number;
  loopSeconds: number;
  cycles: number;
}

/** Render one layer as a seamless loop. */
export function renderEngineLayer(
  spec: EngineLayerSpec,
  model: VehicleModel,
  sampleRateHz = SAMPLE_RATE_HZ,
): RenderedLayer {
  const { idleRpm, redlineRpm } = model.engine;
  const intensity = Math.min(1, Math.max(0, (spec.rpm - idleRpm) / (redlineRpm - idleRpm)));

  const fundamentalHz = firingFrequencyHz(spec.rpm);
  const loop = harmonicLoopLength(fundamentalHz, sampleRateHz, spec.targetSeconds);

  // Tonal core.
  const tone = renderHarmonics(loop.samples, sampleRateHz, fundamentalHz, engineHarmonics(intensity));

  // Firing pulses. Sharper and shallower as revs rise: at idle each combustion event
  // is distinct, near the redline they run together into a tone.
  applyPulseEnvelope(tone, loop.cycles, {
    attack: 0.03 + intensity * 0.05,
    decay: 0.5 - intensity * 0.2,
    floor: 0.2 + intensity * 0.55,
  });

  // Mechanical and induction noise, rising with revs and moving up in frequency.
  const noise = renderPeriodicNoise(loop.samples, sampleRateHz, {
    // Seeded per layer so each has its own texture, and reproducibly so.
    seed: `engine_${model.id}_${spec.name}`,
    lowHz: 180 + intensity * 300,
    highHz: 2600 + intensity * 5200,
    partials: 320,
  });
  normalise(noise, 1);
  mixInto(tone, noise, 0.1 + intensity * 0.22);

  /*
   * Trim the extremes. The high-pass sits at 18 Hz, below the 25 Hz firing fundamental
   * of this engine's idle — at the 32 Hz it started on, the filter was attenuating the
   * very component that makes an idle sound like an idle, and phase-shifting it enough
   * to leave a visible step at the loop join.
   */
  highPass(tone, sampleRateHz, 18);
  lowPass(tone, sampleRateHz, 5200 + intensity * 5000);

  // Every layer to the same peak, so the runtime crossfade does not step in level.
  normalise(tone);

  return {
    spec,
    samples: tone,
    fundamentalHz,
    loopSeconds: loop.seconds,
    cycles: loop.cycles,
  };
}

/** Render every layer for a vehicle. */
export function renderEngineLayers(
  model: VehicleModel = VEHICLE_SEDAN_001,
  sampleRateHz = SAMPLE_RATE_HZ,
): RenderedLayer[] {
  return engineLayerSpecs(model).map((spec) => renderEngineLayer(spec, model, sampleRateHz));
}

/**
 * The runtime manifest.
 *
 * The runtime needs each layer's RPM to know where to crossfade, and its recorded
 * fundamental to know how far to resample. Emitting it as data rather than hardcoding
 * the crossfade points in the audio system is what keeps a new vehicle a data change
 * (CLAUDE.md §7).
 */
export interface EngineAudioManifest {
  vehicleId: string;
  /** The manufacturer folder the audio lives under: `vehicles/<brandId>/<vehicleId>/`. */
  brandId: string;
  generatedBy: string;
  sampleRateHz: number;
  cylinders: number;
  /** `rpm / 30` for a four-cylinder four-stroke. Recorded so the runtime need not know. */
  firingOrderDivisor: number;
  idleRpm: number;
  redlineRpm: number;
  layers: {
    name: string;
    file: string;
    rpm: number;
    fundamentalHz: number;
    loopSeconds: number;
    /** Whole firing cycles in the loop; the reason it is seamless. */
    cycles: number;
  }[];
}

export function buildEngineManifest(
  model: VehicleModel,
  layers: readonly RenderedLayer[],
  sampleRateHz = SAMPLE_RATE_HZ,
): EngineAudioManifest {
  return {
    vehicleId: model.id,
    brandId: model.manufacturer,
    generatedBy: 'tools/audio-forge — regenerate with pnpm assets:forge',
    sampleRateHz,
    cylinders: 4,
    firingOrderDivisor: 30,
    idleRpm: model.engine.idleRpm,
    redlineRpm: model.engine.redlineRpm,
    layers: layers.map((layer) => ({
      name: layer.spec.name,
      file: `${layer.spec.name}_01.wav`,
      rpm: layer.spec.rpm,
      fundamentalHz: Number(layer.fundamentalHz.toFixed(4)),
      loopSeconds: Number(layer.loopSeconds.toFixed(6)),
      cycles: layer.cycles,
    })),
  };
}

/**
 * Crossfade gains for a pair of layers at a given RPM.
 *
 * Equal-power (`sqrt`) rather than linear: two correlated loops crossfaded linearly dip
 * about 3 dB in the middle, which is audible as a soft spot every time the engine
 * passes a handover point.
 *
 * Lives here beside the generator, not in the client, so the shape of the crossfade is
 * defined once next to the material it applies to.
 */
export function crossfadeGains(
  manifest: EngineAudioManifest,
  rpm: number,
): { lower: string; upper: string; lowerGain: number; upperGain: number; playbackRate: number } {
  const layers = manifest.layers;
  const first = layers[0] as EngineAudioManifest['layers'][number];
  const last = layers[layers.length - 1] as EngineAudioManifest['layers'][number];

  if (rpm <= first.rpm) {
    return {
      lower: first.name,
      upper: first.name,
      lowerGain: 1,
      upperGain: 0,
      playbackRate: rpm / first.rpm,
    };
  }
  if (rpm >= last.rpm) {
    return {
      lower: last.name,
      upper: last.name,
      lowerGain: 1,
      upperGain: 0,
      playbackRate: rpm / last.rpm,
    };
  }

  for (let i = 1; i < layers.length; i++) {
    const upper = layers[i] as EngineAudioManifest['layers'][number];
    const lower = layers[i - 1] as EngineAudioManifest['layers'][number];
    if (rpm > upper.rpm) continue;

    const t = (rpm - lower.rpm) / (upper.rpm - lower.rpm);
    return {
      lower: lower.name,
      upper: upper.name,
      lowerGain: Math.sqrt(1 - t),
      upperGain: Math.sqrt(t),
      // Each layer is resampled toward the true RPM, so the pitch is continuous
      // through the handover rather than stepping at it.
      playbackRate: rpm / (lower.rpm + (upper.rpm - lower.rpm) * t),
    };
  }

  return { lower: last.name, upper: last.name, lowerGain: 1, upperGain: 0, playbackRate: 1 };
}
