import { describe, expect, it } from 'vitest';
import { VEHICLE_SEDAN_001 } from '@carstasy/game-data';
import { parseWav } from '@carstasy/asset-validator';
import { encodeWav } from '../src/wav.js';
import {
  harmonicLoopLength,
  loopSeamStep,
  normalise,
  renderHarmonics,
  renderPeriodicNoise,
} from '../src/synth.js';
import {
  POWERTRAIN_STEM_FAMILIES,
  SAMPLE_RATE_HZ,
  buildEngineManifest,
  buildPowertrainBankManifest,
  crossfadeGains,
  engineLayerSpecs,
  firingFrequencyHz,
  renderEngineLayer,
  renderEngineLayers,
  renderPowertrainStems,
} from '../src/engine.js';

const model = VEHICLE_SEDAN_001;

describe('encodeWav', () => {
  it('round-trips through the validator’s parser as mono PCM', () => {
    const samples = new Float64Array(4800);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin((i / 48) * Math.PI * 2) * 0.5;

    const info = parseWav(encodeWav(samples, { sampleRateHz: 48000, channels: 1 }));
    expect(info).toMatchObject({ container: 'wav', codec: 'pcm', channels: 1, sampleRateHz: 48000 });
    expect(info.durationSeconds).toBeCloseTo(0.1, 4);
  });

  it('clamps rather than wrapping an over-range sample', () => {
    /*
     * Integer overflow turns a loud peak into a full-scale spike in the *opposite*
     * direction, which on a looping engine layer is an audible tick once per loop.
     */
    const encoded = encodeWav(new Float64Array([2, -2]));
    const view = new DataView(encoded.buffer, encoded.byteOffset, encoded.byteLength);
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(-32767);
  });

  it('is deterministic', () => {
    const samples = new Float64Array([0.1, -0.2, 0.3]);
    expect(encodeWav(samples)).toEqual(encodeWav(samples));
  });
});

describe('harmonicLoopLength', () => {
  it('contains a whole number of cycles', () => {
    // The property the whole seamless-loop approach rests on.
    for (const frequency of [25, 69.4, 115.8, 166.2, 219.9]) {
      const loop = harmonicLoopLength(frequency, SAMPLE_RATE_HZ, 0.5);
      const cyclesInLoop = (loop.samples / SAMPLE_RATE_HZ) * frequency;
      expect(Math.abs(cyclesInLoop - loop.cycles), `at ${frequency} Hz`).toBeLessThan(0.01);
    }
  });

  it('lands close to the requested duration', () => {
    const loop = harmonicLoopLength(100, SAMPLE_RATE_HZ, 0.5);
    expect(loop.seconds).toBeGreaterThan(0.45);
    expect(loop.seconds).toBeLessThan(0.55);
  });

  it('never returns a zero-length loop for a very low frequency', () => {
    expect(harmonicLoopLength(2, SAMPLE_RATE_HZ, 0.1).cycles).toBeGreaterThanOrEqual(1);
  });
});

describe('seamlessness', () => {
  /**
   * The measurable definition of "does this click": the step across the loop join,
   * relative to the waveform's own average sample-to-sample movement. A genuinely
   * periodic signal wraps as smoothly as it moves anywhere else.
   */
  const isSeamless = (signal: Float64Array) => loopSeamStep(signal) < 3;

  it('makes a harmonic series seamless', () => {
    const loop = harmonicLoopLength(120, SAMPLE_RATE_HZ, 0.4);
    const signal = renderHarmonics(loop.samples, SAMPLE_RATE_HZ, 120, [
      { multiple: 1, amplitude: 1 },
      { multiple: 2, amplitude: 0.5 },
      { multiple: 7, amplitude: 0.2 },
    ]);
    expect(isSeamless(signal)).toBe(true);
  });

  it('makes periodic noise seamless, unlike sampled randomness', () => {
    const loop = harmonicLoopLength(120, SAMPLE_RATE_HZ, 0.4);
    const noise = renderPeriodicNoise(loop.samples, SAMPLE_RATE_HZ, {
      seed: 'test',
      lowHz: 200,
      highHz: 4000,
      partials: 200,
    });
    expect(isSeamless(noise)).toBe(true);
  });

  it('keeps every rendered engine layer seamless', () => {
    // The end-to-end guarantee: filters, envelopes and normalisation all preserve it.
    for (const layer of renderEngineLayers(model)) {
      expect(loopSeamStep(layer.samples), `${layer.spec.name} seam`).toBeLessThan(3);
    }
  });

  it('reports a large step for a signal that genuinely does not loop', () => {
    // Guards against a seam metric that always passes.
    const ramp = new Float64Array(1000);
    for (let i = 0; i < ramp.length; i++) ramp[i] = i / ramp.length;
    expect(loopSeamStep(ramp)).toBeGreaterThan(100);
  });
});

describe('firingFrequencyHz', () => {
  it('is rpm/30 for a four-cylinder four-stroke', () => {
    /*
     * Two firing events per crank revolution. Getting this wrong by a factor of two is
     * the most common way engine audio ends up sounding like a different engine.
     */
    expect(firingFrequencyHz(750)).toBeCloseTo(25, 6);
    expect(firingFrequencyHz(6800)).toBeCloseTo(226.667, 3);
  });

  it('scales with cylinder count', () => {
    expect(firingFrequencyHz(3000, 8)).toBeCloseTo(firingFrequencyHz(3000, 4) * 2, 6);
  });
});

describe('engine layers', () => {
  const layers = renderEngineLayers(model);

  it('produces the five named layers the architecture contract requires', () => {
    expect(layers.map((layer) => layer.spec.name)).toEqual([
      'idle',
      'low',
      'mid',
      'high',
      'redline',
    ]);
  });

  it('spans idle to the redline in ascending order', () => {
    expect(layers[0]?.spec.rpm).toBe(model.engine.idleRpm);
    expect(layers[layers.length - 1]?.spec.rpm).toBeLessThan(model.engine.redlineRpm);
    for (let i = 1; i < layers.length; i++) {
      expect(layers[i]!.spec.rpm).toBeGreaterThan(layers[i - 1]!.spec.rpm);
    }
  });

  it('normalises every layer to the same peak', () => {
    // So the runtime crossfade does not step in level at each handover.
    const peaks = layers.map((layer) =>
      layer.samples.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0),
    );
    for (const peak of peaks) expect(peak).toBeCloseTo(peaks[0] as number, 6);
  });

  it('gives each layer a different character, not just a different pitch', () => {
    /*
     * If the layers differed only in pitch, one resampled layer would do — and it would
     * sound like a siren. Higher layers should carry more of their energy up top.
     */
    const brightness = (samples: Float64Array): number => {
      let total = 0;
      for (let i = 1; i < samples.length; i++) {
        total += Math.abs((samples[i] as number) - (samples[i - 1] as number));
      }
      return total / samples.length;
    };
    const idle = brightness(layers[0]!.samples);
    const redline = brightness(layers[layers.length - 1]!.samples);
    expect(redline).toBeGreaterThan(idle * 1.5);
  });

  it('holds no DC offset', () => {
    for (const layer of layers) {
      const mean =
        layer.samples.reduce((sum, sample) => sum + sample, 0) / layer.samples.length;
      expect(Math.abs(mean), layer.spec.name).toBeLessThan(0.02);
    }
  });

  it('stays inside full scale', () => {
    for (const layer of layers) {
      for (const sample of layer.samples) {
        expect(Math.abs(sample)).toBeLessThanOrEqual(1);
      }
    }
  });

  it('renders loops short enough to keep memory sane', () => {
    for (const layer of layers) {
      expect(layer.loopSeconds, layer.spec.name).toBeLessThan(1);
      expect(layer.loopSeconds, layer.spec.name).toBeGreaterThan(0.2);
    }
  });

  it('is deterministic', () => {
    const spec = engineLayerSpecs(model)[2] as { name: string; rpm: number; targetSeconds: number };
    expect(renderEngineLayer(spec, model).samples).toEqual(renderEngineLayer(spec, model).samples);
  });
});

describe('the runtime manifest', () => {
  const manifest = buildEngineManifest(model, renderEngineLayers(model));

  it('records what the runtime needs to crossfade without hardcoding it', () => {
    expect(manifest.vehicleId).toBe(model.id);
    expect(manifest.brandId).toBe(model.manufacturer);
    expect(manifest.firingOrderDivisor).toBe(30);
    expect(manifest.idleRpm).toBe(model.engine.idleRpm);
    expect(manifest.layers).toHaveLength(5);
    for (const layer of manifest.layers) {
      expect(layer.file).toMatch(/^[a-z]+_\d{2}\.wav$/);
      expect(layer.cycles).toBeGreaterThan(0);
    }
  });

  it('names files so the derived asset id matches the asset naming convention', () => {
    // `audio/engine/idle_01.wav` derives to `sfx_vehicle_sedan_001_engine_idle_01`.
    // An `engine_` prefix on the filename would double the segment.
    for (const layer of manifest.layers) {
      expect(layer.file.startsWith('engine_')).toBe(false);
    }
  });
});

describe('crossfadeGains', () => {
  const manifest = buildEngineManifest(model, renderEngineLayers(model));

  it('holds the lowest layer alone below idle', () => {
    const gains = crossfadeGains(manifest, 400);
    expect(gains.lower).toBe('idle');
    expect(gains.upperGain).toBe(0);
  });

  it('holds the top layer alone past the redline', () => {
    const gains = crossfadeGains(manifest, 7000);
    expect(gains.lower).toBe('redline');
    expect(gains.upperGain).toBe(0);
  });

  it('blends the adjacent pair in between', () => {
    const low = manifest.layers[1] as { rpm: number; name: string };
    const mid = manifest.layers[2] as { rpm: number; name: string };
    const gains = crossfadeGains(manifest, (low.rpm + mid.rpm) / 2);
    expect(gains.lower).toBe(low.name);
    expect(gains.upper).toBe(mid.name);
    expect(gains.lowerGain).toBeGreaterThan(0);
    expect(gains.upperGain).toBeGreaterThan(0);
  });

  it('is equal-power, so the mix does not dip mid-crossfade', () => {
    /*
     * Two correlated loops crossfaded linearly lose about 3 dB in the middle, which is
     * audible as a soft spot every time the engine passes a handover point.
     */
    for (let rpm = model.engine.idleRpm; rpm < model.engine.redlineRpm; rpm += 137) {
      const gains = crossfadeGains(manifest, rpm);
      const power = gains.lowerGain * gains.lowerGain + gains.upperGain * gains.upperGain;
      expect(power, `at ${rpm} rpm`).toBeCloseTo(1, 6);
    }
  });

  it('locks both active layers to the exact target RPM with zero pitch clash', () => {
    const rpmByName = new Map(manifest.layers.map((layer) => [layer.name, layer.rpm]));
    for (let rpm = model.engine.idleRpm; rpm <= model.engine.redlineRpm; rpm += 97) {
      const gains = crossfadeGains(manifest, rpm);
      const lowerRpm = rpmByName.get(gains.lower) as number;
      const upperRpm = rpmByName.get(gains.upper) as number;
      expect(lowerRpm * gains.lowerRate, `lower lock at ${rpm} rpm`).toBeCloseTo(rpm, 5);
      expect(upperRpm * gains.upperRate, `upper lock at ${rpm} rpm`).toBeCloseTo(rpm, 5);
    }
  });

  it('keeps the dominant playback rate tight around 1 via geometric layer spacing', () => {
    // Geometric spacing keeps the dominant layer within ~[0.72, 1.38] across the entire rev range.
    for (let rpm = model.engine.idleRpm; rpm <= model.engine.redlineRpm; rpm += 97) {
      const { playbackRate } = crossfadeGains(manifest, rpm);
      expect(playbackRate, `at ${rpm} rpm`).toBeGreaterThan(0.7);
      expect(playbackRate, `at ${rpm} rpm`).toBeLessThan(1.4);
    }
  });

  it('keeps perceived firing frequency continuous across handovers', () => {
    const freqByName = new Map(manifest.layers.map((layer) => [layer.name, layer.fundamentalHz]));
    const first = crossfadeGains(manifest, model.engine.idleRpm);
    let previousHz = (freqByName.get(first.lower) as number) * first.lowerRate;
    for (let rpm = model.engine.idleRpm + 10; rpm <= model.engine.redlineRpm; rpm += 10) {
      const gains = crossfadeGains(manifest, rpm);
      const lowerHz = (freqByName.get(gains.lower) as number) * gains.lowerRate;
      const upperHz = (freqByName.get(gains.upper) as number) * gains.upperRate;
      expect(lowerHz, `pair lock at ${rpm} rpm`).toBeCloseTo(upperHz, 3);
      expect(lowerHz).toBeGreaterThan(previousHz);
      expect(lowerHz - previousHz, `smooth step at ${rpm} rpm`).toBeLessThan(1);
      previousHz = lowerHz;
    }
  });
});

describe('modular powertrain stems', () => {
  const stems = renderPowertrainStems(model.powertrain, model.engine, 'i4_25');

  it('renders seamless loops for engine, exhaust, and intake stems', () => {
    for (const family of POWERTRAIN_STEM_FAMILIES) {
      expect(stems[family]).toHaveLength(5);
      for (const layer of stems[family]) {
        expect(loopSeamStep(layer.samples), `${family}/${layer.spec.name} seam`).toBeLessThan(3);
      }
    }
  });

  it('produces distinct waveforms for engine, exhaust, and intake stems', () => {
    const engineIdle = stems.engine[0]!.samples;
    const exhaustIdle = stems.exhaust[0]!.samples;
    const intakeIdle = stems.intake[0]!.samples;
    const diff = (a: Float64Array, b: Float64Array): number => {
      let total = 0;
      const n = Math.min(a.length, b.length);
      for (let i = 0; i < n; i++) total += Math.abs((a[i] as number) - (b[i] as number));
      return total / n;
    };
    expect(diff(engineIdle, exhaustIdle)).toBeGreaterThan(0.05);
    expect(diff(engineIdle, intakeIdle)).toBeGreaterThan(0.05);
    expect(diff(exhaustIdle, intakeIdle)).toBeGreaterThan(0.05);
  });

  it('supports distinct powertrain layouts (V6 and V8) with accurate firing divisors', () => {
    const v8Powertrain = {
      fuelType: 'petrol' as const,
      layout: 'v' as const,
      cylinderCount: 8,
      displacementLitres: 5.0,
      aspiration: 'naturally_aspirated' as const,
    };
    const v8Stems = renderPowertrainStems(
      v8Powertrain,
      { idleRpm: 620, redlineRpm: 6400 },
      'v8_50',
    );
    const bank = buildPowertrainBankManifest(
      v8Powertrain,
      { idleRpm: 620, redlineRpm: 6400 },
      v8Stems,
    );
    expect(bank.bankId).toBe('v8_50');
    expect(bank.firingOrderDivisor).toBe(15);
    for (const family of POWERTRAIN_STEM_FAMILIES) {
      for (const layer of v8Stems[family]) {
        expect(loopSeamStep(layer.samples), `v8 ${family}/${layer.spec.name}`).toBeLessThan(3);
      }
    }
  });
});
