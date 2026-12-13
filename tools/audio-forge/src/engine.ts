/**
 * Modular powertrain audio synthesis (P1-T13 + modular stem expansion).
 *
 * Vehicle audio is composed from **independent modular stems** — `engine` (mechanical
 * block/valvetrain core), `exhaust` (tailpipe acoustic chamber), and `intake` (plenum
 * and runner induction) — each rendered as five seamless RPM-layered loops (`idle`,
 * `low`, `mid`, `high`, `redline`).
 *
 * Everything is derived from a `PowertrainSpec` + `EngineSpec` (cylinder count, layout,
 * displacement, idle/redline RPM) rather than hardcoded per vehicle, so swapping from
 * the Touya Seiran's stock 2.5L I4 (`A25A-FKS`-inspired) to a 2.0L I4, 3.5L V6, or
 * 5.0L V8 automatically selects a distinct, physically grounded acoustic bank while
 * aftermarket exhausts, headers, and intakes sculpt the live stems via Web Audio filters.
 */

import { VEHICLE_SEDAN_001, powertrainAudioToken } from '@carstasy/game-data';
import type { EngineLayout, EngineSpec, PowertrainSpec, VehicleModel } from '@carstasy/shared-types';
import {
  applyBiquad,
  applyOrganicModulation,
  applyPulseEnvelope,
  harmonicLoopLength,
  highPass,
  lowPass,
  mixInto,
  normalise,
  removeDc,
  renderHarmonics,
  renderPeriodicNoise,
  softSaturate,
} from './synth.js';
import type { BiquadSpec, Harmonic } from './synth.js';

export const SAMPLE_RATE_HZ = 48000;

/** Continuous RPM-tracked stem families baked by audio-forge and mixed live at runtime. */
export const POWERTRAIN_STEM_FAMILIES = ['engine', 'exhaust', 'intake'] as const;
export type PowertrainStemFamily = (typeof POWERTRAIN_STEM_FAMILIES)[number];

/**
 * Firing-order divisor `D` such that `firingFrequencyHz = rpm / D`.
 *
 * - Four-stroke piston engine: `cylinders / 2` firing events per revolution -> `D = 120 / cylinders`
 *   (I4 = 30, V6/I6 = 20, V8 = 15, V10 = 12, V12 = 10).
 * - Rotary: one firing pulse per rotor per revolution -> `D = 60 / rotors`.
 * - Electric motor: 4-pole base electrical excitation -> `D = 15`.
 */
export function firingOrderDivisor(powertrain: Pick<PowertrainSpec, 'layout' | 'cylinderCount'>): number {
  if (powertrain.layout === 'motor') return 15;
  const count = Math.max(1, powertrain.cylinderCount);
  if (powertrain.layout === 'rotary') return 60 / count;
  return 120 / count;
}

/** Primary combustion firing frequency in hertz. */
export function firingFrequencyHz(
  rpm: number,
  cylinders = 4,
  layout: EngineLayout = 'inline',
): number {
  const divisor = firingOrderDivisor({ layout, cylinderCount: cylinders });
  return rpm / divisor;
}

export interface EngineLayerSpec {
  /** Layer name, used in the filename and the manifest. */
  name: string;
  /** RPM this layer is rendered at. */
  rpm: number;
  /** Target loop length in seconds; the real length snaps to whole firing cycles. */
  targetSeconds: number;
}

const LAYER_NAMES = ['idle', 'low', 'mid', 'high', 'redline'] as const;
const LAYER_TARGET_SECONDS = [0.88, 0.72, 0.6, 0.5, 0.44] as const;

/**
 * Five geometrically spaced layers from `idleRpm` to `0.97 * redlineRpm`.
 *
 * Geometric spacing gives every adjacent handover the exact same pitch ratio (~1.72x
 * for 750->6600 rpm, so at the 50/50 equal-power midpoint each loop is only resampled
 * by ~1.31x / 0.76x), avoiding the 2.7x stretch that linear spacing forced on idle->low.
 */
export function powertrainLayerSpecs(idleRpm: number, redlineRpm: number): EngineLayerSpec[] {
  const lowRpm = Math.max(300, idleRpm);
  const topRpm = Math.max(lowRpm + 500, Math.round(redlineRpm * 0.97));
  const ratio = topRpm / lowRpm;

  return LAYER_NAMES.map((name, index) => {
    const frac = index / (LAYER_NAMES.length - 1);
    const rpm =
      index === 0
        ? Math.round(lowRpm)
        : index === LAYER_NAMES.length - 1
          ? topRpm
          : Math.round(lowRpm * Math.pow(ratio, frac));
    return {
      name,
      rpm,
      targetSeconds: LAYER_TARGET_SECONDS[index] as number,
    };
  });
}

/** Convenience wrapper accepting a full `VehicleModel`. */
export function engineLayerSpecs(model: VehicleModel): EngineLayerSpec[] {
  return powertrainLayerSpecs(model.engine.idleRpm, model.engine.redlineRpm);
}

// ---------------------------------------------------------------------------
// Acoustic voice recipe derived purely from PowertrainSpec + StemFamily
// ---------------------------------------------------------------------------

interface StemVoiceRecipe {
  harmonics: Harmonic[];
  pulse: { attack: number; decay: number; floor: number };
  saturation: { drive: number; asymmetry: number };
  airflow: { lowHz: number; highHz: number; mix: number; pulseModulated: boolean };
  formants: BiquadSpec[];
  highPassHz: number;
  lowPassHz: number;
  organicDepth: number;
}

/**
 * Build harmonic series & acoustic cavity formants for any powertrain + stem.
 *
 * Displacement scales cavity resonances inversely via cube-root (`(2.5 / L)^(1/3)`),
 * matching physical Helmholtz scaling of engine blocks, plenums, and exhaust pipes.
 */
function buildStemRecipe(
  powertrain: PowertrainSpec,
  stem: PowertrainStemFamily,
  intensity: number,
): StemVoiceRecipe {
  const disp = Math.max(0.6, powertrain.displacementLitres || 2.5);
  const dispScale = Math.pow(2.5 / disp, 1 / 3);
  // Smaller engines sing brighter up top; larger ones carry more low-order body.
  const brightnessBias = Math.min(1.3, Math.max(0.75, dispScale));

  const harmonics = buildLayoutHarmonics(powertrain, stem, intensity, brightnessBias);

  if (powertrain.layout === 'motor') {
    return {
      harmonics,
      pulse: { attack: 0.25, decay: 0.5, floor: 0.92 },
      saturation: { drive: 0.4, asymmetry: 0 },
      airflow: { lowHz: 600, highHz: 2400, mix: stem === 'engine' ? 0.015 : 0.01, pulseModulated: false },
      formants: [{ type: 'peaking', frequencyHz: 950, q: 1.6, gainDb: 3 }],
      highPassHz: 40,
      lowPassHz: 4200 + intensity * 2600,
      organicDepth: 0.015,
    };
  }

  if (stem === 'exhaust') {
    const isV8 = powertrain.layout === 'v' && powertrain.cylinderCount >= 8;
    const isV6 = powertrain.layout === 'v' && powertrain.cylinderCount === 6;
    const chestHz = (isV8 ? 74 : isV6 ? 86 : 94) * dispScale;
    const bodyHz = (isV8 ? 185 : isV6 ? 215 : 235) * dispScale;
    const barkHz = (isV8 ? 520 : isV6 ? 600 : 650) * dispScale;

    return {
      harmonics,
      pulse: {
        attack: 0.07 + intensity * 0.05,
        decay: 0.56 - intensity * 0.14,
        floor: 0.34 + intensity * 0.46,
      },
      saturation: {
        drive: (isV8 ? 1.75 : 1.4) + intensity * 0.65,
        asymmetry: isV8 ? 0.14 : 0.09,
      },
      airflow: {
        // Warm low-mid exhaust gas pulse, strictly combustion-modulated — never white static.
        lowHz: 110 * dispScale,
        highHz: (520 + intensity * 380) * dispScale,
        mix: 0.03 + intensity * 0.04,
        pulseModulated: true,
      },
      formants: [
        { type: 'peaking', frequencyHz: chestHz, q: 1.65, gainDb: isV8 ? 7.5 : 6.0 },
        { type: 'peaking', frequencyHz: bodyHz, q: 1.4, gainDb: 4.0 },
        { type: 'peaking', frequencyHz: barkHz, q: 1.5, gainDb: 1.5 + intensity * 3.5 },
        // Trim harsh upper-mid buzz so stock silencers sound velvety while sport pipes bark cleanly.
        { type: 'highshelf', frequencyHz: 2200, q: 0.7, gainDb: -4.5 + intensity * 2.5 },
      ],
      highPassHz: 22,
      lowPassHz: 2600 + intensity * 2800,
      organicDepth: 0.045 * (1 - intensity * 0.45),
    };
  }

  if (stem === 'intake') {
    const plenumHz = 195 * dispScale;
    const runnerHz = 510 * dispScale;
    const throatHz = 1050 * dispScale;

    return {
      harmonics,
      pulse: {
        attack: 0.11 + intensity * 0.04,
        decay: 0.52 - intensity * 0.12,
        floor: 0.36 + intensity * 0.42,
      },
      saturation: {
        drive: 1.15 + intensity * 0.45,
        asymmetry: 0.05,
      },
      airflow: {
        // Induction air draw through the throttle body & runners, pulsing on every stroke.
        lowHz: 320 * dispScale,
        highHz: (1250 + intensity * 850) * dispScale,
        mix: 0.055 + intensity * 0.075,
        pulseModulated: true,
      },
      formants: [
        { type: 'peaking', frequencyHz: plenumHz, q: 1.9, gainDb: 5.5 },
        { type: 'peaking', frequencyHz: runnerHz, q: 1.7, gainDb: 5.0 + intensity * 2.0 },
        { type: 'peaking', frequencyHz: throatHz, q: 1.5, gainDb: 1.5 + intensity * 3.0 },
      ],
      highPassHz: 45,
      lowPassHz: 2400 + intensity * 3200,
      organicDepth: 0.035 * (1 - intensity * 0.35),
    };
  }

  // `engine` stem — mechanical block, crank, and DOHC valvetrain core.
  // Tuned on the stock 2.5L I4 to deliver the smooth, refined, purposeful Toyota Camry hum.
  const blockHz = 128 * dispScale;
  const mechanicalHz = 340 * dispScale;
  const valvetrainHz = 1180 * dispScale;

  return {
    harmonics,
    pulse: {
      attack: 0.09 + intensity * 0.05,
      decay: 0.54 - intensity * 0.14,
      floor: 0.38 + intensity * 0.46,
    },
    saturation: {
      drive: 1.2 + intensity * 0.45,
      asymmetry: 0.06,
    },
    airflow: {
      // Very restrained mechanical whir — zero static/hiss.
      lowHz: 260,
      highHz: 1100 + intensity * 650,
      mix: 0.018 + intensity * 0.025,
      pulseModulated: true,
    },
    formants: [
      { type: 'peaking', frequencyHz: blockHz, q: 1.45, gainDb: 4.5 },
      { type: 'peaking', frequencyHz: mechanicalHz, q: 1.35, gainDb: 3.0 },
      { type: 'peaking', frequencyHz: valvetrainHz, q: 1.6, gainDb: 0.5 + intensity * 2.2 },
      { type: 'highshelf', frequencyHz: 1900, q: 0.7, gainDb: -5.5 + intensity * 2.0 },
    ],
    highPassHz: 20,
    lowPassHz: 2100 + intensity * 2200,
    organicDepth: 0.03 * (1 - intensity * 0.4),
  };
}

/**
 * Harmonic order recipe per engine layout and cylinder count.
 *
 * Every order is expressed as a multiple of `firingFrequencyHz` (which is itself a
 * rational multiple of crank speed). Using physically accurate crank/firing orders —
 * and zero arbitrary inharmonic metallic partials — is what makes an I4 sound like a
 * clean modern sedan four, a V6 sound silky, and a cross-plane V8 rumble with its
 * unmistakable uneven bank beat.
 */
function buildLayoutHarmonics(
  powertrain: PowertrainSpec,
  stem: PowertrainStemFamily,
  intensity: number,
  brightnessBias: number,
): Harmonic[] {
  const harmonics: Harmonic[] = [];
  const push = (multiple: number, amplitude: number, phase: number): void => {
    if (amplitude > 0.002) harmonics.push({ multiple, amplitude, phase });
  };

  if (powertrain.layout === 'motor') {
    push(1, 0.85, 0);
    push(2, 0.35 + intensity * 0.25, 0.17);
    push(3, 0.15 + intensity * 0.22, 0.41);
    push(6, 0.08 + intensity * 0.18, 0.63);
    push(12, 0.04 + intensity * 0.14, 0.29);
    return harmonics;
  }

  if (powertrain.layout === 'rotary') {
    const upper = 0.25 + intensity * 0.55;
    push(1, 1.0, 0.0);
    push(2, 0.72 + intensity * 0.18, 0.19);
    push(3, 0.48 * upper + 0.22, 0.37);
    push(4, 0.34 * upper + 0.1, 0.54);
    push(5, 0.22 * upper, 0.71);
    push(6, 0.14 * upper, 0.83);
    return harmonics;
  }

  const isExhaust = stem === 'exhaust';
  const isIntake = stem === 'intake';
  const hiScale = brightnessBias * (isExhaust ? 1.05 : isIntake ? 0.95 : 0.88);

  if (powertrain.layout === 'v' && powertrain.cylinderCount >= 8) {
    // Cross-plane V8: uneven 90-degree bank pairing produces strong 0.25x, 0.5x, 0.75x
    // crank-order sub-harmonics — the authentic V8 lope and muscle rumble.
    const subWeight = (isExhaust ? 1.15 : isIntake ? 0.8 : 0.95) * (1 - intensity * 0.35);
    push(0.25, 0.42 * subWeight, 0.08);
    push(0.5, 0.68 * subWeight, 0.27);
    push(0.75, 0.46 * subWeight, 0.51);
    push(1.0, 1.0, 0.0);
    push(1.25, 0.32 * (0.7 + intensity * 0.4), 0.69);
    push(1.5, 0.44 * (0.65 + intensity * 0.45), 0.33);
    push(2.0, (0.48 + intensity * 0.28) * hiScale, 0.14);
    push(2.5, (0.16 + intensity * 0.16) * hiScale, 0.77);
    push(3.0, (0.2 + intensity * 0.24) * hiScale, 0.42);
    push(4.0, (0.09 + intensity * 0.16) * hiScale, 0.61);
    push(5.0, (0.04 + intensity * 0.1) * hiScale, 0.23);
    return harmonics;
  }

  if (
    (powertrain.layout === 'v' || powertrain.layout === 'inline' || powertrain.layout === 'flat') &&
    powertrain.cylinderCount === 6
  ) {
    // Smooth 6-cylinder (3.5L V6 / I6): dense 3rd-crank fundamental with lush 0.5x
    // (1.5th crank) growl and silky 1.5x / 2x / 3x howl at upper RPM.
    const growl = (isExhaust ? 1.1 : isIntake ? 1.0 : 0.85) * (1 - intensity * 0.3);
    push(0.333, 0.14 * growl, 0.12);
    push(0.5, 0.38 * growl, 0.29);
    push(0.667, 0.28 * growl, 0.58);
    push(1.0, 1.0, 0.0);
    push(1.333, 0.24 + intensity * 0.12, 0.41);
    push(1.5, 0.32 + intensity * 0.22, 0.73);
    push(2.0, (0.56 + intensity * 0.26) * hiScale, 0.18);
    push(2.5, (0.14 + intensity * 0.16) * hiScale, 0.64);
    push(3.0, (0.24 + intensity * 0.28) * hiScale, 0.35);
    push(4.0, (0.11 + intensity * 0.18) * hiScale, 0.82);
    push(5.0, (0.05 + intensity * 0.11) * hiScale, 0.11);
    return harmonics;
  }

  if (powertrain.layout === 'flat' && powertrain.cylinderCount === 4) {
    // Unequal-length boxer rumble: prominent 0.5x and 1.5x half-orders.
    push(0.5, (isExhaust ? 0.55 : 0.35) * (1 - intensity * 0.35), 0.22);
    push(1.0, 1.0, 0.0);
    push(1.5, 0.36 * (0.8 + intensity * 0.25), 0.57);
    push(2.0, (0.52 + intensity * 0.24) * hiScale, 0.16);
    push(2.5, (0.14 + intensity * 0.12) * hiScale, 0.74);
    push(3.0, (0.22 + intensity * 0.26) * hiScale, 0.39);
    push(4.0, (0.11 + intensity * 0.18) * hiScale, 0.68);
    return harmonics;
  }

  // Inline-4 (default, including the Touya Seiran's 2.5L A25A-FKS & 2.0L swap):
  // Dominant 1x (2nd crank order) and warm 2x (4th crank order) give the unmistakable
  // smooth modern Toyota four-cylinder hum, blooming cleanly into 3x/4x/5x at high revs.
  const halfOrder = (isExhaust ? 0.28 : isIntake ? 0.2 : 0.16) * (1 - intensity * 0.6);
  const thirdHalf = (isExhaust ? 0.18 : isIntake ? 0.16 : 0.11) * (1 - intensity * 0.35);

  push(0.5, halfOrder, 0.24);
  push(1.0, 1.0 * (1 - intensity * 0.18), 0.0);
  push(1.5, thirdHalf, 0.56);
  push(2.0, (isIntake ? 0.64 : 0.58) + intensity * 0.24, 0.19);
  push(2.5, (0.06 + intensity * 0.05) * hiScale, 0.73);
  push(3.0, (0.24 + intensity * 0.34) * hiScale, 0.41);
  push(4.0, (0.12 + intensity * 0.26) * hiScale, 0.67);
  push(5.0, (0.05 + intensity * 0.16) * hiScale, 0.14);
  push(6.0, (0.025 + intensity * 0.11) * hiScale, 0.52);
  push(8.0, (0.01 + intensity * 0.06) * hiScale, 0.85);

  return harmonics;
}

export interface RenderedLayer {
  spec: EngineLayerSpec;
  samples: Float64Array;
  fundamentalHz: number;
  loopSeconds: number;
  cycles: number;
}

/**
 * Render one seamless loop for any powertrain spec and stem family (`engine`, `exhaust`, `intake`).
 */
export function renderStemLayer(
  spec: EngineLayerSpec,
  powertrain: PowertrainSpec,
  engine: Pick<EngineSpec, 'idleRpm' | 'redlineRpm'>,
  stem: PowertrainStemFamily = 'engine',
  seedKey = powertrainAudioToken(powertrain),
  sampleRateHz = SAMPLE_RATE_HZ,
): RenderedLayer {
  const span = Math.max(1, engine.redlineRpm - engine.idleRpm);
  const intensity = Math.min(1, Math.max(0, (spec.rpm - engine.idleRpm) / span));

  const fundamentalHz = firingFrequencyHz(spec.rpm, powertrain.cylinderCount, powertrain.layout);
  const loop = harmonicLoopLength(fundamentalHz, sampleRateHz, spec.targetSeconds);
  const recipe = buildStemRecipe(powertrain, stem, intensity);

  // 1. Harmonic firing core.
  const signal = renderHarmonics(loop.samples, sampleRateHz, fundamentalHz, recipe.harmonics);

  // 2. Smooth combustion pressure pulse shaping.
  applyPulseEnvelope(signal, loop.cycles, recipe.pulse);

  // 3. Gentle nonlinear manifold/combustion warmth (normalise pre-drive so saturation is consistent).
  normalise(signal, 0.92);
  softSaturate(signal, recipe.saturation.drive, recipe.saturation.asymmetry);

  // 4. Restrained, band-shaped airflow / mechanical texture — pulse-modulated so it
  // breathes with the engine instead of sitting on top as broadband static.
  if (recipe.airflow.mix > 0) {
    const air = renderPeriodicNoise(loop.samples, sampleRateHz, {
      seed: `${seedKey}_${stem}_${spec.name}`,
      lowHz: recipe.airflow.lowHz,
      highHz: recipe.airflow.highHz,
      partials: 240,
    });
    if (recipe.airflow.pulseModulated) {
      applyPulseEnvelope(air, loop.cycles, {
        attack: recipe.pulse.attack,
        decay: recipe.pulse.decay,
        floor: 0.22 + intensity * 0.28,
      });
    }
    applyBiquad(air, sampleRateHz, {
      type: 'bandpass',
      frequencyHz: Math.sqrt(recipe.airflow.lowHz * recipe.airflow.highHz),
      q: 1.1,
    });
    normalise(air, 1);
    mixInto(signal, air, recipe.airflow.mix);
  }

  // 5. Stationary acoustic chamber / resonator formants (primed around the loop).
  for (const formant of recipe.formants) {
    applyBiquad(signal, sampleRateHz, formant);
  }

  // 6. Subtle loop-periodic cycle-to-cycle organic variation.
  const stemOffset = stem === 'engine' ? 0.1 : stem === 'exhaust' ? 0.43 : 0.77;
  applyOrganicModulation(signal, recipe.organicDepth, stemOffset + intensity * 0.5);

  // 7. Clean subsonic & anti-harshness boundary filtering, DC removal, and peak matching.
  highPass(signal, sampleRateHz, recipe.highPassHz);
  lowPass(signal, sampleRateHz, recipe.lowPassHz);
  removeDc(signal);

  // Gentle ceiling compression via soft saturation before final peak normalisation so
  // RMS loudness stays even from idle through redline without spiky idle transients.
  normalise(signal, 0.95);
  softSaturate(signal, 1.15, 0);
  removeDc(signal);
  normalise(signal, 0.89);

  return {
    spec,
    samples: signal,
    fundamentalHz,
    loopSeconds: loop.seconds,
    cycles: loop.cycles,
  };
}

/** Render one `engine` layer for a `VehicleModel` (backwards-compatible entry point). */
export function renderEngineLayer(
  spec: EngineLayerSpec,
  model: VehicleModel,
  sampleRateHz = SAMPLE_RATE_HZ,
): RenderedLayer {
  return renderStemLayer(
    spec,
    model.powertrain,
    model.engine,
    'engine',
    `engine_${model.id}`,
    sampleRateHz,
  );
}

/** Render every `engine` layer for a vehicle. */
export function renderEngineLayers(
  model: VehicleModel = VEHICLE_SEDAN_001,
  sampleRateHz = SAMPLE_RATE_HZ,
): RenderedLayer[] {
  return engineLayerSpecs(model).map((spec) => renderEngineLayer(spec, model, sampleRateHz));
}

/** Render all three modular stems (`engine`, `exhaust`, `intake`) for any powertrain. */
export function renderPowertrainStems(
  powertrain: PowertrainSpec,
  engine: Pick<EngineSpec, 'idleRpm' | 'redlineRpm'>,
  seedKey = powertrainAudioToken(powertrain),
  sampleRateHz = SAMPLE_RATE_HZ,
): Record<PowertrainStemFamily, RenderedLayer[]> {
  const specs = powertrainLayerSpecs(engine.idleRpm, engine.redlineRpm);
  return {
    engine: specs.map((spec) =>
      renderStemLayer(spec, powertrain, engine, 'engine', seedKey, sampleRateHz),
    ),
    exhaust: specs.map((spec) =>
      renderStemLayer(spec, powertrain, engine, 'exhaust', seedKey, sampleRateHz),
    ),
    intake: specs.map((spec) =>
      renderStemLayer(spec, powertrain, engine, 'intake', seedKey, sampleRateHz),
    ),
  };
}

// ---------------------------------------------------------------------------
// Manifests
// ---------------------------------------------------------------------------

export interface AudioLayerManifestEntry {
  name: string;
  file: string;
  rpm: number;
  fundamentalHz: number;
  loopSeconds: number;
  /** Whole firing cycles in the loop; the reason it is seamless. */
  cycles: number;
}

/**
 * Per-vehicle engine manifest (`assets/vehicles/<brand>/<id>/metadata/audio.json`).
 */
export interface EngineAudioManifest {
  vehicleId: string;
  /** The manufacturer folder the audio lives under: `vehicles/<brandId>/<vehicleId>/`. */
  brandId: string;
  generatedBy: string;
  sampleRateHz: number;
  cylinders: number;
  /** `rpm / D` firing frequency divisor. Recorded so the runtime need not know. */
  firingOrderDivisor: number;
  idleRpm: number;
  redlineRpm: number;
  layers: AudioLayerManifestEntry[];
}

/** Minimal manifest shape required by `crossfadeGains`. */
export interface RpmLayeredManifest {
  idleRpm: number;
  redlineRpm: number;
  layers: readonly Pick<AudioLayerManifestEntry, 'name' | 'rpm'>[];
}

/** Modular powertrain bank descriptor (shared across vehicles & engine swaps). */
export interface PowertrainBankManifest {
  /** Part/powertrain bank token (e.g. `i4_25`, `i4_20`, `v6_35`, `v8_50`). */
  bankId: string;
  layout: EngineLayout;
  cylinders: number;
  displacementLitres: number;
  firingOrderDivisor: number;
  sampleRateHz: number;
  idleRpm: number;
  redlineRpm: number;
  /** Optional engine-specific ignition start clip filename inside `audio/powertrains/<bankId>/`. */
  startFile?: string;
  /** Optional engine-specific ignition shutoff clip filename inside `audio/powertrains/<bankId>/`. */
  stopFile?: string;
  stems: Record<PowertrainStemFamily, AudioLayerManifestEntry[]>;
}

/** Master catalog written to `assets/audio/powertrains/manifest.json`. */
export interface PowertrainAudioCatalog {
  generatedBy: string;
  sampleRateHz: number;
  banks: Record<string, PowertrainBankManifest>;
}

function toLayerEntries(layers: readonly RenderedLayer[]): AudioLayerManifestEntry[] {
  return layers.map((layer) => ({
    name: layer.spec.name,
    file: `${layer.spec.name}_01.wav`,
    rpm: layer.spec.rpm,
    fundamentalHz: Number(layer.fundamentalHz.toFixed(4)),
    loopSeconds: Number(layer.loopSeconds.toFixed(6)),
    cycles: layer.cycles,
  }));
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
    cylinders: model.powertrain.cylinderCount,
    firingOrderDivisor: firingOrderDivisor(model.powertrain),
    idleRpm: model.engine.idleRpm,
    redlineRpm: model.engine.redlineRpm,
    layers: toLayerEntries(layers),
  };
}

export function buildPowertrainBankManifest(
  powertrain: PowertrainSpec,
  engine: Pick<EngineSpec, 'idleRpm' | 'redlineRpm'>,
  stems: Record<PowertrainStemFamily, readonly RenderedLayer[]>,
  sampleRateHz = SAMPLE_RATE_HZ,
): PowertrainBankManifest {
  return {
    bankId: powertrainAudioToken(powertrain),
    layout: powertrain.layout,
    cylinders: powertrain.cylinderCount,
    displacementLitres: powertrain.displacementLitres,
    firingOrderDivisor: firingOrderDivisor(powertrain),
    sampleRateHz,
    idleRpm: engine.idleRpm,
    redlineRpm: engine.redlineRpm,
    stems: {
      engine: toLayerEntries(stems.engine),
      exhaust: toLayerEntries(stems.exhaust),
      intake: toLayerEntries(stems.intake),
    },
  };
}

// ---------------------------------------------------------------------------
// RPM Crossfade & Exact Per-Layer Resampling
// ---------------------------------------------------------------------------

export interface CrossfadeResult {
  lower: string;
  upper: string;
  lowerGain: number;
  upperGain: number;
  /** Exact playback rate for the lower layer so its firing pitch matches `rpm`. */
  lowerRate: number;
  /** Exact playback rate for the upper layer so its firing pitch matches `rpm`. */
  upperRate: number;
  /**
   * Dominant layer's playback rate (summary metric for diagnostics).
   * Always locks to true RPM rather than collapsing to 1.0.
   */
  playbackRate: number;
}

/**
 * Equal-power crossfade gains and **per-layer pitch-locked playback rates** at `rpm`.
 *
 * Each layer is resampled by `rpm / layer.rpm` so that during any crossfade BOTH the
 * lower and upper loops vibrate at the exact same firing frequency (`rpm / divisor` Hz)
 * with zero beating or pitch steps. Crossfade progress `t` is computed in log-RPM space
 * so the 50/50 handover lands at the geometric midpoint where both layers stretch by
 * equal perceptual ratios.
 */
export function crossfadeGains(
  manifest: RpmLayeredManifest,
  rpm: number,
): CrossfadeResult {
  const layers = manifest.layers;
  const first = layers[0] as Pick<AudioLayerManifestEntry, 'name' | 'rpm'>;
  const last = layers[layers.length - 1] as Pick<AudioLayerManifestEntry, 'name' | 'rpm'>;
  const clampedRpm = Math.max(100, rpm);

  if (clampedRpm <= first.rpm) {
    const rate = clampedRpm / first.rpm;
    return {
      lower: first.name,
      upper: first.name,
      lowerGain: 1,
      upperGain: 0,
      lowerRate: rate,
      upperRate: rate,
      playbackRate: rate,
    };
  }
  if (clampedRpm >= last.rpm) {
    const rate = clampedRpm / last.rpm;
    return {
      lower: last.name,
      upper: last.name,
      lowerGain: 1,
      upperGain: 0,
      lowerRate: rate,
      upperRate: rate,
      playbackRate: rate,
    };
  }

  for (let i = 1; i < layers.length; i++) {
    const upper = layers[i] as Pick<AudioLayerManifestEntry, 'name' | 'rpm'>;
    const lower = layers[i - 1] as Pick<AudioLayerManifestEntry, 'name' | 'rpm'>;
    if (clampedRpm > upper.rpm) continue;

    // Logarithmic interpolation puts the equal-power crossover at the pitch midpoint.
    const t = Math.log(clampedRpm / lower.rpm) / Math.log(upper.rpm / lower.rpm);
    const lowerGain = Math.sqrt(Math.max(0, 1 - t));
    const upperGain = Math.sqrt(Math.max(0, t));
    const lowerRate = clampedRpm / lower.rpm;
    const upperRate = clampedRpm / upper.rpm;

    return {
      lower: lower.name,
      upper: upper.name,
      lowerGain,
      upperGain,
      lowerRate,
      upperRate,
      playbackRate: lowerGain >= upperGain ? lowerRate : upperRate,
    };
  }

  return {
    lower: last.name,
    upper: last.name,
    lowerGain: 1,
    upperGain: 0,
    lowerRate: 1,
    upperRate: 1,
    playbackRate: 1,
  };
}
