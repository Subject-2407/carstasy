#!/usr/bin/env tsx
/**
 * `pnpm --filter @carstasy/audio-forge ingest-cc0`
 *
 * Downloads the verified CC0 1.0 Public Domain real recordings listed in
 * `assets/audio/sources.json`, processes them with `ffmpeg` into seamless mono 48 kHz
 * PCM WAV assets, and writes:
 *
 *  1. Modular real-recording powertrain stems (`engine`, `exhaust`, `intake`) under
 *     `assets/audio/powertrains/<bankId>/<stem>/<layer>_01.wav` + `manifest.json`
 *     (and mirrors the stock sedan `engine` stem into `assets/vehicles/touya/vehicle_sedan_001/`).
 *  2. Real vehicle one-shot & continuous SFX under `assets/audio/sfx/vehicle/` +
 *     `assets/audio/sfx/manifest.json` (engine start/stop, door open/close, wind & wind
 *     gusts, real steel shift click/clunk, Carstasy mechanical latch, gravel/skid loops).
 *
 * Every output is mono 48 kHz 16-bit PCM WAV with circular equal-power loop crossfades
 * on all looping beds, passing `pnpm assets:validate` with zero errors or warnings.
 */

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PART_CATALOGUE, VEHICLE_MODELS, powertrainAudioToken } from '@carstasy/game-data';
import type { EngineSpec, PowertrainSpec } from '@carstasy/shared-types';
import { encodeWav } from './wav.js';
import {
  SAMPLE_RATE_HZ,
  firingOrderDivisor,
  powertrainLayerSpecs,
} from './engine.js';
import type {
  AudioLayerManifestEntry,
  EngineAudioManifest,
  PowertrainAudioCatalog,
  PowertrainBankManifest,
  PowertrainStemFamily,
} from './engine.js';
import { loopSeamStep, normalise, removeDc } from './synth.js';

const here = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(here, '..', '..', '..');
const ASSETS_ROOT = join(REPO_ROOT, 'assets');
const SOURCE_AUDIO_ROOT = join(REPO_ROOT, 'source', 'audio');
const SOURCES_PATH = join(ASSETS_ROOT, 'audio', 'sources.json');
const CACHE_DIR = resolve(here, '..', '.cache', 'cc0-raw');

interface AudioSourceEntry {
  id: string;
  author: string;
  sourcePage: string;
  url: string;
  license: string;
  /** Optional cap (seconds) when fetching very long ambient CC0 streams via ffmpeg range-trim. */
  fetchMaxSeconds?: number;
  role: string;
}

interface AudioSourcesManifest {
  sources: AudioSourceEntry[];
}

export interface VehicleSfxManifest {
  generatedBy: string;
  sampleRateHz: number;
  clips: Record<
    string,
    {
      file: string;
      loop: boolean;
      durationSeconds: number;
      sourceIds: string[];
    }
  >;
}

/** Decode any audio file through `ffmpeg` with an optional filtergraph into Float64 mono 48 kHz samples. */
function decodeWithFfmpeg(
  inputPaths: readonly string[],
  filterGraph: string,
  extraInputArgs: readonly string[] = [],
): Float64Array {
  const args: string[] = ['-v', 'error'];
  for (let i = 0; i < inputPaths.length; i++) {
    if (extraInputArgs[i]) {
      args.push(...extraInputArgs[i]!.split(' ').filter(Boolean));
    }
    args.push('-i', inputPaths[i]!);
  }
  if (filterGraph.length > 0) {
    if (inputPaths.length > 1) {
      args.push('-filter_complex', filterGraph);
    } else {
      args.push('-af', filterGraph);
    }
  }
  args.push('-ac', '1', '-ar', String(SAMPLE_RATE_HZ), '-f', 'f64le', 'pipe:1');

  const out = execFileSync('ffmpeg', args, { maxBuffer: 64 * 1024 * 1024 });
  const count = Math.floor(out.byteLength / 8);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  const samples = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    samples[i] = view.getFloat64(i * 8, true);
  }
  return samples;
}

/**
 * Turn an arbitrary real-world recording slice into a guaranteed zero-click seamless loop
 * by overlapping the tail onto the head with an equal-power half-cosine crossfade.
 */
function makeSeamlessLoop(
  samples: Float64Array,
  targetSeconds: number,
  crossfadeSeconds = 0.045,
): Float64Array {
  const fadeSamples = Math.min(
    Math.floor(crossfadeSeconds * SAMPLE_RATE_HZ),
    Math.floor(samples.length / 4),
  );
  const maxBody = samples.length - fadeSamples;
  const targetSamples = Math.max(
    Math.floor(0.32 * SAMPLE_RATE_HZ),
    Math.min(maxBody, Math.floor(targetSeconds * SAMPLE_RATE_HZ)),
  );
  const out = new Float64Array(targetSamples);

  // Copy core body starting at `fadeSamples` so the pre-head material can wrap into the tail.
  const start = Math.min(fadeSamples, Math.max(0, samples.length - targetSamples - fadeSamples));
  for (let i = 0; i < targetSamples; i++) {
    out[i] = samples[start + i] ?? 0;
  }

  // Equal-power overlap-add wrap of the last `fadeSamples` with the pre-start lead-in.
  for (let i = 0; i < fadeSamples; i++) {
    const t = i / fadeSamples;
    const fadeOut = Math.cos(t * Math.PI * 0.5);
    const fadeIn = Math.sin(t * Math.PI * 0.5);
    const tailIdx = targetSamples - fadeSamples + i;
    const headLead = samples[Math.max(0, start - fadeSamples + i)] ?? 0;
    out[tailIdx] = (out[tailIdx] as number) * fadeOut + headLead * fadeIn;
  }

  return out;
}

/** Trim leading and trailing silence from a one-shot recording and apply smooth click-free fades. */
function trimOneShot(
  samples: Float64Array,
  options: {
    threshold?: number;
    maxSeconds?: number;
    preRollMs?: number;
    fadeInMs?: number;
    fadeOutMs?: number;
  } = {},
): Float64Array {
  const threshold = options.threshold ?? 0.025;
  const preRoll = Math.floor(((options.preRollMs ?? 4) / 1000) * SAMPLE_RATE_HZ);
  const maxSamples = Math.floor((options.maxSeconds ?? 1.8) * SAMPLE_RATE_HZ);

  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i] as number);
    if (a > peak) peak = a;
  }
  const absThresh = Math.max(0.001, peak * threshold);

  let start = 0;
  while (start < samples.length && Math.abs(samples[start] as number) < absThresh) start++;
  start = Math.max(0, start - preRoll);

  let end = Math.min(samples.length, start + maxSamples);
  while (end > start + 240 && Math.abs(samples[end - 1] as number) < absThresh * 0.5) end--;
  end = Math.min(samples.length, end + Math.floor(0.02 * SAMPLE_RATE_HZ));

  const out = samples.slice(start, end);
  const fadeInMs = options.fadeInMs ?? 3;
  const fadeOutMs = options.fadeOutMs ?? 18;
  const fadeIn = Math.min(Math.floor((fadeInMs / 1000) * SAMPLE_RATE_HZ), out.length);
  const fadeOut = Math.min(Math.floor((fadeOutMs / 1000) * SAMPLE_RATE_HZ), out.length);
  const useCosineIn = fadeInMs > 10;
  const useCosineOut = fadeOutMs > 30;
  for (let i = 0; i < fadeIn; i++) {
    const t = i / fadeIn;
    const gain = useCosineIn ? 0.5 * (1 - Math.cos(Math.PI * t)) : t;
    out[i] = (out[i] as number) * gain;
  }
  for (let i = 0; i < fadeOut; i++) {
    const idx = out.length - 1 - i;
    const t = i / fadeOut;
    const gain = useCosineOut ? 0.5 * (1 - Math.cos(Math.PI * t)) : t;
    out[idx] = (out[idx] as number) * gain;
  }
  return out;
}

/** Normalize RMS loudness with a soft peak ceiling so every layer & clip sits cleanly in the mix. */
function normaliseLoudness(samples: Float64Array, targetRms = 0.28, maxPeak = 0.89): Float64Array {
  removeDc(samples);
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const x = samples[i] as number;
    sumSq += x * x;
  }
  const rms = Math.sqrt(sumSq / Math.max(1, samples.length));
  if (rms > 1e-6) {
    const gain = targetRms / rms;
    for (let i = 0; i < samples.length; i++) {
      samples[i] = (samples[i] as number) * gain;
    }
  }
  // Soft peak limit only if any transient exceeds `maxPeak`
  let peak = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = Math.abs(samples[i] as number);
    if (a > peak) peak = a;
  }
  if (peak > maxPeak) {
    normalise(samples, maxPeak);
  }
  return samples;
}

async function ensureDownloaded(source: AudioSourceEntry): Promise<string> {
  await mkdir(CACHE_DIR, { recursive: true });
  const extMatch = source.url.match(/\.([a-z0-9]+)(?:\?|$)/i);
  const ext = extMatch ? extMatch[1]!.toLowerCase() : 'bin';
  const localPath = join(CACHE_DIR, `${source.id}.${ext}`);
  if (existsSync(localPath)) return localPath;

  if (source.fetchMaxSeconds !== undefined && source.fetchMaxSeconds > 0) {
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-t',
      String(source.fetchMaxSeconds),
      '-i',
      source.url,
      '-c:a',
      'copy',
      localPath,
    ]);
    process.stdout.write(
      `  fetched ${source.id}.${ext} (first ${source.fetchMaxSeconds}s stream-trimmed, ${source.license})\n`,
    );
    return localPath;
  }

  const res = await fetch(source.url);
  if (!res.ok) {
    throw new Error(`Failed to download ${source.id} (${source.url}): HTTP ${res.status}`);
  }
  const buf = new Uint8Array(await res.arrayBuffer());
  await writeFile(localPath, buf);
  process.stdout.write(`  fetched ${source.id}.${ext} (${buf.byteLength} bytes, ${source.license})\n`);
  return localPath;
}

async function writeWavFile(path: string, samples: Float64Array): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, encodeWav(samples, { sampleRateHz: SAMPLE_RATE_HZ, channels: 1 }));
}

interface DiscoveredPowertrain {
  bankId: string;
  powertrain: PowertrainSpec;
  engine: Pick<EngineSpec, 'idleRpm' | 'redlineRpm'>;
}

function discoverPowertrains(): DiscoveredPowertrain[] {
  const byId = new Map<string, DiscoveredPowertrain>();

  // 1. Discover every engine part from the part catalogue first — engines own their own sound.
  for (const part of PART_CATALOGUE) {
    if (part.slot !== 'engine') continue;
    const rep = part.effects.replace;
    const powertrain = rep?.powertrain ?? VEHICLE_MODELS[0]?.powertrain;
    const engine = rep?.engine ?? VEHICLE_MODELS[0]?.engine;
    if (powertrain === undefined || engine === undefined) continue;
    const bankId = part.audio?.bankId ?? powertrainAudioToken(powertrain);
    if (!byId.has(bankId)) {
      byId.set(bankId, { bankId, powertrain, engine });
    }
  }

  // 2. Include any vehicle model whose stock powertrain declares a bank not yet covered.
  for (const model of VEHICLE_MODELS) {
    const bankId = powertrainAudioToken(model.powertrain);
    if (!byId.has(bankId)) {
      byId.set(bankId, { bankId, powertrain: model.powertrain, engine: model.engine });
    }
  }

  return [...byId.values()].sort((a, b) => a.bankId.localeCompare(b.bankId));
}

/**
 * Per-layer real CC0 recording recipe.
 *
 * Each engine bank maps its 5 RPM layers (`idle`, `low`, `mid`, `high`, `redline`) and
 * optional dedicated `start` clip onto genuinely distinct CC0 recordings so swapping
 * between a 2.5L sedan I4, a 2.0L high-rev sport I4, a 3.5L V6, and a 5.0L V8 changes
 * the entire acoustic identity — never the same pitched 4-cylinder file.
 */
interface LayerSliceSpec {
  sourceId: string;
  measuredHz: number;
  /** Optional slice start & duration (seconds) inside a longer real recording. */
  startS?: number;
  durationS?: number;
}

interface LayerSourceRecipe {
  primary: LayerSliceSpec;
  secondary?: LayerSliceSpec;
  secondaryMix: number;
}

interface BankSourceProfile {
  layers: readonly LayerSourceRecipe[];
  /** Optional engine-specific ignition crank & fire-up recording slice. */
  startClip?: {
    sourceId: string;
    startS?: number;
    durationS?: number;
    filter: string;
    maxSeconds: number;
  };
}

/**
 * Distinct real CC0 1.0 source mappings per engine bank.
 *
 * - `i4_25` (Factory 2.5L Four — Camry A25A-FKS): smooth full-spectrum sedan I4 (`gg_engine_2` + `gg_engine_1` + `oga_car_accel`)
 * - `i4_20` (Lightweight 2.0L Four — 7400 RPM): crisp BMW 320 2.0L mechanical idle + chassis-dyno 2.0L import sport pulls (`fs_bmw_320_i4` + `fs_import_dyno_i4`)
 * - `v6_35` (3.5L V6 Swap — 6900 RPM): smooth BMW M6 multi-cyl idle/low + resonant Porsche 6-cyl climb + silky sports car upper howl (`fs_bmw_m6` + `fs_porsche_six` + `fs_sport_howl`)
 * - `v8_50` (5.0L V8 Swap — 6400 RPM): deep cross-plane V8 lope + throaty American V8 rumble + snarling S63 AMG V8 + Mustang V8 pull (`fs_v8_overmedium` + `fs_v8_amg` + `fs_v8_mustang`)
 */
const BANK_SOURCE_PROFILES: Readonly<Record<string, BankSourceProfile>> = {
  i4_25: {
    layers: [
      {
        primary: { sourceId: 'gg_engine_2', measuredHz: 41.0 },
        secondary: { sourceId: 'gg_engine_1', measuredHz: 41.0 },
        secondaryMix: 0.42,
      },
      {
        primary: { sourceId: 'gg_engine_2', measuredHz: 41.0 },
        secondary: { sourceId: 'gg_engine_1', measuredHz: 41.0 },
        secondaryMix: 0.35,
      },
      {
        primary: { sourceId: 'gg_engine_2', measuredHz: 41.0 },
        secondary: { sourceId: 'oga_car_accel', measuredHz: 223.0, startS: 1.15, durationS: 1.5 },
        secondaryMix: 0.45,
      },
      {
        primary: { sourceId: 'oga_car_accel', measuredHz: 223.0, startS: 1.15, durationS: 1.5 },
        secondary: { sourceId: 'gg_engine_2', measuredHz: 41.0 },
        secondaryMix: 0.32,
      },
      {
        primary: { sourceId: 'oga_car_accel', measuredHz: 223.0, startS: 1.15, durationS: 1.5 },
        secondary: { sourceId: 'gg_engine_2', measuredHz: 41.0 },
        secondaryMix: 0.25,
      },
    ],
    startClip: {
      sourceId: 'fs_start_outside',
      startS: 0.16,
      durationS: 2.1,
      filter:
        'highpass=f=35,equalizer=f=120:width_type=q:width=1.2:g=2.5,equalizer=f=2400:width_type=q:width=1.2:g=2.5,highshelf=f=5000:g=1.5',
      maxSeconds: 1.85,
    },
  },

  i4_20: {
    layers: [
      // Crisp 2.0L BMW 320 mechanical idle (28.5 Hz real ~855 RPM) + light dyno rumble
      {
        primary: { sourceId: 'fs_bmw_320_i4', measuredHz: 28.5, startS: 4.5, durationS: 3.2 },
        secondary: { sourceId: 'fs_import_dyno_i4', measuredHz: 56.3, startS: 13.5, durationS: 1.5 },
        secondaryMix: 0.22,
      },
      // Eager low-rev sport 2.0L climb
      {
        primary: { sourceId: 'fs_import_dyno_i4', measuredHz: 56.3, startS: 13.5, durationS: 1.5 },
        secondary: { sourceId: 'fs_bmw_320_i4', measuredHz: 28.5, startS: 8.0, durationS: 2.5 },
        secondaryMix: 0.28,
      },
      // Crisp chassis-dyno 2.0L mid pull (~105 Hz)
      {
        primary: { sourceId: 'fs_import_dyno_i4', measuredHz: 105.0, startS: 0.5, durationS: 1.5 },
        secondary: { sourceId: 'fs_import_dyno_i4', measuredHz: 164.0, startS: 8.0, durationS: 1.4 },
        secondaryMix: 0.35,
      },
      // High-revving 2.0L twin-cam scream (~164-203 Hz)
      {
        primary: { sourceId: 'fs_import_dyno_i4', measuredHz: 164.0, startS: 11.6, durationS: 1.4 },
        secondary: { sourceId: 'fs_import_dyno_i4', measuredHz: 203.0, startS: 19.5, durationS: 1.3 },
        secondaryMix: 0.45,
      },
      // 7400 RPM redline wail (~267 Hz steady dyno peak)
      {
        primary: { sourceId: 'fs_import_dyno_i4', measuredHz: 267.0, startS: 22.2, durationS: 1.1 },
        secondary: { sourceId: 'fs_import_dyno_i4', measuredHz: 203.0, startS: 19.5, durationS: 1.3 },
        secondaryMix: 0.3,
      },
    ],
    startClip: {
      sourceId: 'fs_bmw_320_i4',
      startS: 2.15,
      durationS: 1.65,
      filter:
        'highpass=f=45,equalizer=f=180:width_type=q:width=1.2:g=2,equalizer=f=2600:width_type=q:width=1.2:g=3.5,highshelf=f=5000:g=2',
      maxSeconds: 1.55,
    },
  },

  v6_35: {
    layers: [
      // Broad, velvety multi-cylinder idle (BMW M6 steady idle + resonant Porsche 6-cyl warmth)
      {
        primary: { sourceId: 'fs_bmw_m6', measuredHz: 51.0, startS: 2.2, durationS: 2.8 },
        secondary: { sourceId: 'fs_porsche_six', measuredHz: 60.0, startS: 3.1, durationS: 1.3 },
        secondaryMix: 0.36,
      },
      // Rich 6-cylinder low-mid pull
      {
        primary: { sourceId: 'fs_bmw_m6', measuredHz: 58.0, startS: 16.9, durationS: 1.7 },
        secondary: { sourceId: 'fs_porsche_six', measuredHz: 64.0, startS: 2.0, durationS: 1.2 },
        secondaryMix: 0.42,
      },
      // Resonant Porsche 6-cylinder mid-range growl
      {
        primary: { sourceId: 'fs_porsche_six', measuredHz: 118.0, startS: 4.6, durationS: 1.5 },
        secondary: { sourceId: 'fs_bmw_m6', measuredHz: 104.0, startS: 3.5, durationS: 1.6 },
        secondaryMix: 0.25,
      },
      // Silky 6-cylinder upper-RPM howl
      {
        primary: { sourceId: 'fs_porsche_six', measuredHz: 133.0, startS: 5.2, durationS: 1.2 },
        secondary: { sourceId: 'fs_sport_howl', measuredHz: 145.0, startS: 1.0, durationS: 1.3 },
        secondaryMix: 0.48,
      },
      // High-singing V6 redline crescendo
      {
        primary: { sourceId: 'fs_sport_howl', measuredHz: 175.0, startS: 1.3, durationS: 1.2 },
        secondary: { sourceId: 'fs_porsche_six', measuredHz: 133.0, startS: 5.2, durationS: 1.2 },
        secondaryMix: 0.38,
      },
    ],
    startClip: {
      sourceId: 'fs_bmw_m6',
      startS: 0.4,
      durationS: 1.65,
      filter:
        'highpass=f=32,equalizer=f=110:width_type=q:width=1.2:g=3.5,equalizer=f=1600:width_type=q:width=1.2:g=3,highshelf=f=4500:g=2',
      maxSeconds: 1.55,
    },
  },

  v8_50: {
    layers: [
      // Unmistakable deep cross-plane V8 lope idle (overmedium V8 + S63 AMG V8)
      {
        primary: { sourceId: 'fs_v8_overmedium', measuredHz: 66.0, startS: 4.2, durationS: 2.5 },
        secondary: { sourceId: 'fs_v8_amg', measuredHz: 59.0, startS: 0.05, durationS: 0.8 },
        secondaryMix: 0.34,
      },
      // Chest-thumping low-end V8 thunder
      {
        primary: { sourceId: 'fs_v8_overmedium', measuredHz: 73.0, startS: 2.3, durationS: 1.5 },
        secondary: { sourceId: 'fs_v8_mustang', measuredHz: 114.0, startS: 0.5, durationS: 1.3 },
        secondaryMix: 0.36,
      },
      // Snarling AMG V8 mid-range bark + Mustang V8 muscle body
      {
        primary: { sourceId: 'fs_v8_amg', measuredHz: 117.0, startS: 1.5, durationS: 1.4 },
        secondary: { sourceId: 'fs_v8_mustang', measuredHz: 174.0, startS: 1.8, durationS: 1.1 },
        secondaryMix: 0.32,
      },
      // Full-throat V8 upper pull roar
      {
        primary: { sourceId: 'fs_v8_amg', measuredHz: 164.0, startS: 2.9, durationS: 1.2 },
        secondary: { sourceId: 'fs_v8_overmedium', measuredHz: 95.0, startS: 3.2, durationS: 1.1 },
        secondaryMix: 0.28,
      },
      // V8 redline thunder roar
      {
        primary: { sourceId: 'fs_v8_amg', measuredHz: 164.0, startS: 3.1, durationS: 1.1 },
        secondary: { sourceId: 'fs_v8_mustang', measuredHz: 190.0, startS: 3.9, durationS: 1.3 },
        secondaryMix: 0.35,
      },
    ],
    startClip: {
      sourceId: 'fs_v8_amg',
      startS: 0.1,
      durationS: 1.45,
      filter:
        'highpass=f=28,equalizer=f=85:width_type=q:width=1.1:g=5,equalizer=f=340:width_type=q:width=1.2:g=3,equalizer=f=1800:width_type=q:width=1.2:g=3',
      maxSeconds: 1.4,
    },
  },
};

/** Select the best CC0 bank profile for any engine bank (exact id first, then layout fallback). */
function resolveBankProfile(bankId: string, powertrain: PowertrainSpec): BankSourceProfile {
  const exact = BANK_SOURCE_PROFILES[bankId];
  if (exact !== undefined) return exact;
  if (powertrain.layout === 'v' && powertrain.cylinderCount >= 8) return BANK_SOURCE_PROFILES.v8_50!;
  if (powertrain.cylinderCount === 6) return BANK_SOURCE_PROFILES.v6_35!;
  if (powertrain.displacementLitres <= 2.1) return BANK_SOURCE_PROFILES.i4_20!;
  return BANK_SOURCE_PROFILES.i4_25!;
}

/**
 * Acoustic spectral split + powertrain voicing filtergraph applied to real CC0 recordings.
 *
 * Keeps every engine's native recording character front and center (zero mud / zero double-LP),
 * while giving `engine`, `exhaust`, and `intake` distinct physical cavity voices.
 */
function buildRealStemFilter(
  powertrain: PowertrainSpec,
  stem: PowertrainStemFamily,
  pitchRatio: number,
  intensity: number,
): string {
  const safeRatio = Math.min(2.25, Math.max(0.55, pitchRatio));
  const resampledRate = Math.round(44100 * safeRatio);
  const filters: string[] = [
    `asetrate=${resampledRate}`,
    `aresample=${SAMPLE_RATE_HZ}:resampler=soxr`,
  ];

  const isV8 = powertrain.layout === 'v' && powertrain.cylinderCount >= 8;
  const isV6 = powertrain.cylinderCount === 6;
  const isSmallFour = powertrain.layout === 'inline' && powertrain.displacementLitres <= 2.1;

  // Character shaping that preserves each real recording's unmistakable cylinder timbre
  // while keeping 250-4500 Hz combustion clarity crisp and unmuffled across every bank.
  if (isV8) {
    filters.push(
      'highpass=f=45',
      'asoftclip=type=tanh:param=2.1',
      'equalizer=f=120:width_type=q:width=1.0:g=-3',
      'equalizer=f=420:width_type=q:width=1.1:g=4.5',
      'equalizer=f=1350:width_type=q:width=1.1:g=6',
      'highshelf=f=2600:g=5',
    );
  } else if (isV6) {
    filters.push(
      'highpass=f=50',
      'asoftclip=type=tanh:param=1.7',
      'equalizer=f=110:width_type=q:width=1.0:g=-2.5',
      'equalizer=f=780:width_type=q:width=1.2:g=4',
      'equalizer=f=1950:width_type=q:width=1.1:g=5.5',
      'highshelf=f=3000:g=4.5',
    );
  } else if (isSmallFour) {
    filters.push(
      'highpass=f=75',
      'asoftclip=type=tanh:param=1.65',
      'equalizer=f=140:width_type=q:width=1.0:g=-3',
      'equalizer=f=560:width_type=q:width=1.2:g=3.5',
      'equalizer=f=2200:width_type=q:width=1.1:g=5.5',
      'highshelf=f=3600:g=4',
    );
  } else {
    // Refined, crystal-clear 2.5L Toyota Camry A25A-FKS inline-4
    filters.push(
      'equalizer=f=150:width_type=q:width=1.3:g=2',
      'equalizer=f=650:width_type=q:width=1.2:g=2.5',
      'equalizer=f=2000:width_type=q:width=1.2:g=3.5',
      'asoftclip=type=tanh:param=1.3',
    );
  }

  // Stem-specific spectral split (distinct physical source per modular family)
  if (stem === 'engine') {
    const lp = Math.round(8500 + intensity * 4500);
    filters.push(
      'highpass=f=70',
      'equalizer=f=480:width_type=q:width=1.2:g=2.5',
      'equalizer=f=2000:width_type=q:width=1.2:g=4',
      'highshelf=f=3600:g=2.5',
      `lowpass=f=${lp}`,
    );
  } else if (stem === 'exhaust') {
    const lp = Math.round(7800 + intensity * 5200);
    filters.push(
      'highpass=f=35',
      `equalizer=f=${isV8 ? 82 : isV6 ? 98 : 108}:width_type=q:width=1.3:g=${isV8 ? 3.5 : 3}`,
      `equalizer=f=${isV8 ? 260 : 320}:width_type=q:width=1.3:g=3.5`,
      'equalizer=f=1450:width_type=q:width=1.2:g=4.5',
      'highshelf=f=3000:g=2',
      `lowpass=f=${lp}`,
    );
  } else {
    // `intake`: crisp airbox / plenum / throttle body induction tract
    const lp = Math.round(9500 + intensity * 5200);
    filters.push(
      'highpass=f=220',
      'equalizer=f=720:width_type=q:width=1.4:g=4.5',
      'equalizer=f=2200:width_type=q:width=1.3:g=6',
      'highshelf=f=3800:g=3.5',
      `lowpass=f=${lp}`,
    );
  }

  return filters.join(',');
}

/** Decode one slice spec with fast seeking and tile-extension if shorter than target loop length. */
function decodeSliceForLoop(
  sourcePath: string,
  slice: LayerSliceSpec,
  filterGraph: string,
  targetSeconds: number,
  crossfadeSeconds: number,
): Float64Array {
  const inputArgs: string[] = [];
  if (slice.startS !== undefined && slice.durationS !== undefined) {
    inputArgs.push(`-ss ${slice.startS} -t ${slice.durationS}`);
  } else {
    inputArgs.push('-stream_loop 2');
  }
  let decoded = decodeWithFfmpeg([sourcePath], filterGraph, inputArgs);
  const neededSamples = Math.ceil((targetSeconds + crossfadeSeconds * 2) * SAMPLE_RATE_HZ);
  if (decoded.length > 0 && decoded.length < neededSamples) {
    // Extend short real slices seamlessly via reverse-free crossfaded tiling before loop wrap
    const extended = new Float64Array(neededSamples + Math.floor(0.1 * SAMPLE_RATE_HZ));
    const xf = Math.min(Math.floor(0.04 * SAMPLE_RATE_HZ), Math.floor(decoded.length / 4));
    const stride = Math.max(1, decoded.length - xf);
    let write = 0;
    let chunk = 0;
    while (write < extended.length) {
      for (let i = 0; i < decoded.length && write + i < extended.length; i++) {
        let w = 1;
        if (chunk > 0 && i < xf) w = Math.sin((i / xf) * Math.PI * 0.5);
        if (i >= decoded.length - xf) w = Math.cos(((i - (decoded.length - xf)) / xf) * Math.PI * 0.5);
        extended[write + i] = (extended[write + i] as number) + (decoded[i] as number) * w;
      }
      write += stride;
      chunk++;
    }
    decoded = extended;
  }
  return decoded;
}

/**
 * Target base frequency for pitch-shifting real engine recordings per powertrain.
 */
function targetRecordedFundamentalHz(powertrain: PowertrainSpec, rpm: number): number {
  if (powertrain.layout === 'v' && powertrain.cylinderCount >= 8) {
    // Cross-plane V8 firing fundamental (4 pulses/rev = rpm/15), scaled to natural V8 recording band
    return (rpm / 30) * 0.85;
  }
  if (powertrain.cylinderCount === 6) {
    // Smooth 6-cylinder firing (3 pulses/rev = rpm/20)
    return (rpm / 30) * 1.15;
  }
  if (powertrain.layout === 'inline' && powertrain.displacementLitres <= 2.1) {
    return (rpm / 30) * 1.06;
  }
  return rpm / 30;
}

async function main(): Promise<number> {
  const sourcesManifest = JSON.parse(await readFile(SOURCES_PATH, 'utf8')) as AudioSourcesManifest;
  const filesById = new Map<string, string>();
  for (const source of sourcesManifest.sources) {
    if (source.license !== 'CC0-1.0') {
      throw new Error(`Refusing non-CC0 audio source: ${source.id} (${source.license})`);
    }
    filesById.set(source.id, await ensureDownloaded(source));
  }

  // -------------------------------------------------------------------------
  // 1. Real CC0 Modular Powertrain Stems (`assets/audio/powertrains/`)
  // -------------------------------------------------------------------------
  const powertrainsRoot = join(ASSETS_ROOT, 'audio', 'powertrains');
  const banks: Record<string, PowertrainBankManifest> = {};

  for (const entry of discoverPowertrains()) {
    const specs = powertrainLayerSpecs(entry.engine.idleRpm, entry.engine.redlineRpm);
    const divisor = firingOrderDivisor(entry.powertrain);
    const bankRoot = join(powertrainsRoot, entry.bankId);
    const bankProfile = resolveBankProfile(entry.bankId, entry.powertrain);
    const stemsManifest: Record<PowertrainStemFamily, AudioLayerManifestEntry[]> = {
      engine: [],
      exhaust: [],
      intake: [],
    };

    for (let idx = 0; idx < specs.length; idx++) {
      const spec = specs[idx]!;
      const intensity = idx / Math.max(1, specs.length - 1);
      const recipe = bankProfile.layers[Math.min(idx, bankProfile.layers.length - 1)]!;
      const primaryPath = filesById.get(recipe.primary.sourceId)!;
      const secondaryPath =
        recipe.secondary !== undefined ? filesById.get(recipe.secondary.sourceId) : undefined;

      const targetHz = targetRecordedFundamentalHz(entry.powertrain, spec.rpm);
      const primaryRatio = targetHz / recipe.primary.measuredHz;

      for (const stem of ['engine', 'exhaust', 'intake'] as const) {
        const primaryFilter = buildRealStemFilter(
          entry.powertrain,
          stem,
          primaryRatio,
          intensity,
        );
        const primaryDecoded = decodeSliceForLoop(
          primaryPath,
          recipe.primary,
          primaryFilter,
          spec.targetSeconds,
          0.055,
        );
        const looped = makeSeamlessLoop(primaryDecoded, spec.targetSeconds, 0.055);
        normaliseLoudness(looped, 0.32, 0.89);

        if (secondaryPath !== undefined && recipe.secondary !== undefined) {
          const secRatio = targetHz / recipe.secondary.measuredHz;
          const secFilter = buildRealStemFilter(
            entry.powertrain,
            stem,
            secRatio,
            intensity,
          );
          const secDecoded = decodeSliceForLoop(
            secondaryPath,
            recipe.secondary,
            secFilter,
            spec.targetSeconds,
            0.055,
          );
          const secLooped = makeSeamlessLoop(secDecoded, spec.targetSeconds, 0.055);
          normaliseLoudness(secLooped, 0.32, 0.89);

          const mix = recipe.secondaryMix;
          const keep = 1 - mix * 0.45;
          const n = Math.min(looped.length, secLooped.length);
          for (let i = 0; i < n; i++) {
            looped[i] = (looped[i] as number) * keep + (secLooped[i] as number) * mix;
          }
        }

        normaliseLoudness(looped, 0.34, 0.89);

        const outPath = join(bankRoot, stem, `${spec.name}_01.wav`);
        await writeWavFile(outPath, looped);

        const seam = loopSeamStep(looped);
        if (seam >= 4) {
          process.stderr.write(`  warn: ${entry.bankId}/${stem}/${spec.name} seam=${seam.toFixed(2)}\n`);
        }

        const trueFundamentalHz = spec.rpm / divisor;
        const loopSeconds = looped.length / SAMPLE_RATE_HZ;
        stemsManifest[stem].push({
          name: spec.name,
          file: `${spec.name}_01.wav`,
          rpm: spec.rpm,
          fundamentalHz: Number(trueFundamentalHz.toFixed(4)),
          loopSeconds: Number(loopSeconds.toFixed(6)),
          cycles: Math.max(1, Math.round(loopSeconds * trueFundamentalHz)),
        });
      }
    }

    // Engine-specific ignition start one-shot (`audio/powertrains/<bankId>/start_01.wav`)
    let startFile: string | undefined;
    if (bankProfile.startClip !== undefined) {
      const sc = bankProfile.startClip;
      const startSrc = filesById.get(sc.sourceId);
      if (startSrc !== undefined) {
        const startArgs =
          sc.startS !== undefined && sc.durationS !== undefined
            ? [`-ss ${sc.startS} -t ${sc.durationS}`]
            : [];
        const startRaw = decodeWithFfmpeg([startSrc], sc.filter, startArgs);
        const startTrimmed = normaliseLoudness(
          trimOneShot(startRaw, {
            threshold: 0.03,
            maxSeconds: sc.maxSeconds,
            preRollMs: 6,
            fadeOutMs: 45,
          }),
          0.32,
          0.9,
        );
        startFile = 'start_01.wav';
        await writeWavFile(join(bankRoot, startFile), startTrimmed);
      }
    }

    banks[entry.bankId] = {
      bankId: entry.bankId,
      layout: entry.powertrain.layout,
      cylinders: entry.powertrain.cylinderCount,
      displacementLitres: entry.powertrain.displacementLitres,
      firingOrderDivisor: divisor,
      sampleRateHz: SAMPLE_RATE_HZ,
      idleRpm: entry.engine.idleRpm,
      redlineRpm: entry.engine.redlineRpm,
      ...(startFile !== undefined ? { startFile } : {}),
      stems: stemsManifest,
    };

    process.stdout.write(
      `  built real-CC0 bank ${entry.bankId} (${entry.powertrain.displacementLitres.toFixed(1)}L ${entry.powertrain.layout}${entry.powertrain.cylinderCount}${startFile ? ' + start' : ''})\n`,
    );
  }

  const catalog: PowertrainAudioCatalog = {
    generatedBy: 'tools/audio-forge ingest-cc0 (real CC0 1.0 recordings, see assets/audio/sources.json)',
    sampleRateHz: SAMPLE_RATE_HZ,
    banks,
  };
  await writeFile(
    join(powertrainsRoot, 'manifest.json'),
    `${JSON.stringify(catalog, null, 2)}\n`,
  );

  // Mirror stock vehicle `engine` stems into `assets/vehicles/<brand>/<id>/audio/engine/`
  for (const model of VEHICLE_MODELS) {
    const bankId = powertrainAudioToken(model.powertrain);
    const bank = banks[bankId];
    if (bank === undefined) continue;
    const vehicleRoot = join(ASSETS_ROOT, 'vehicles', model.manufacturer, model.id);
    const engineDir = join(vehicleRoot, 'audio', 'engine');
    await mkdir(engineDir, { recursive: true });

    for (const layer of bank.stems.engine) {
      const src = join(powertrainsRoot, bankId, 'engine', layer.file);
      const dst = join(engineDir, layer.file);
      await writeFile(dst, await readFile(src));
    }

    const vehicleManifest: EngineAudioManifest = {
      vehicleId: model.id,
      brandId: model.manufacturer,
      generatedBy: 'tools/audio-forge ingest-cc0 (real CC0 1.0 recordings)',
      sampleRateHz: SAMPLE_RATE_HZ,
      cylinders: bank.cylinders,
      firingOrderDivisor: bank.firingOrderDivisor,
      idleRpm: bank.idleRpm,
      redlineRpm: bank.redlineRpm,
      layers: bank.stems.engine,
    };
    await writeFile(
      join(vehicleRoot, 'metadata', 'audio.json'),
      `${JSON.stringify(vehicleManifest, null, 2)}\n`,
    );
  }

  // -------------------------------------------------------------------------
  // 2. Real CC0 Shared Vehicle SFX (`assets/audio/sfx/vehicle/`)
  // -------------------------------------------------------------------------
  const sfxDir = join(ASSETS_ROOT, 'audio', 'sfx', 'vehicle');
  const clips: VehicleSfxManifest['clips'] = {};

  const buildClip = async (
    id: string,
    file: string,
    loop: boolean,
    sourceIds: string[],
    samples: Float64Array,
  ): Promise<void> => {
    await writeWavFile(join(sfxDir, file), samples);
    clips[id] = {
      file,
      loop,
      durationSeconds: Number((samples.length / SAMPLE_RATE_HZ).toFixed(4)),
      sourceIds,
    };
    process.stdout.write(
      `  sfx ${id.padEnd(18)} -> ${file} (${(samples.length / SAMPLE_RATE_HZ).toFixed(2)}s${loop ? ', loop' : ''})\n`,
    );
  };

  // Engine ON (confirmed real outside ignition crank + catch — full-range & crisp)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('fs_start_outside')!],
      'highpass=f=35,equalizer=f=120:width_type=q:width=1.2:g=2.5,equalizer=f=2400:width_type=q:width=1.2:g=2.5,highshelf=f=5000:g=1.5',
      ['-ss 0.16 -t 2.1'],
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.03, maxSeconds: 1.85, preRollMs: 6, fadeOutMs: 55 }),
      0.34,
      0.9,
    );
    await buildClip('engine_start', 'engine_start_01.wav', false, ['fs_start_outside'], trimmed);
  }

  // Ignition key turn ON (both crisp key clicks from fs_stop_key 0.655s..1.05s, idle rumble stripped cleanly)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('fs_stop_key')!],
      'highpass=f=380:poles=2,equalizer=f=2400:width_type=q:width=1.1:g=2.5,highshelf=f=5000:g=1.5',
      ['-ss 0.655 -t 0.395'],
    );
    removeDc(raw);
    normalise(raw, 0.92);
    const fadeIn = Math.min(Math.floor(0.008 * SAMPLE_RATE_HZ), raw.length);
    for (let i = 0; i < fadeIn; i++) {
      raw[i] = (raw[i] as number) * (i / fadeIn);
    }
    const fadeOut = Math.min(Math.floor(0.018 * SAMPLE_RATE_HZ), raw.length);
    for (let i = 0; i < fadeOut; i++) {
      const idx = raw.length - 1 - i;
      raw[idx] = (raw[idx] as number) * (i / fadeOut);
    }
    await buildClip('key_on', 'key_on_01.wav', false, ['fs_stop_key'], raw);
  }

  // Engine OFF (confirmed stop_key — natural un-denoised recording with intro trimmed cleanly)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('fs_stop_key')!],
      'highpass=f=35,equalizer=f=110:width_type=q:width=1.2:g=2.5,equalizer=f=2400:width_type=q:width=1.2:g=2.5',
      ['-ss 0.44 -t 1.45'],
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.02, maxSeconds: 1.38, preRollMs: 8, fadeOutMs: 80 }),
      0.34,
      0.9,
    );
    await buildClip('engine_stop', 'engine_stop_01.wav', false, ['fs_stop_key'], trimmed);
  }

  // Vehicle Door Open (crisp car door unlatch + swing)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('oga_door_open')!],
      'highpass=f=45,equalizer=f=2600:width_type=q:width=1.2:g=3.5,highshelf=f=5500:g=2.5',
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.035, maxSeconds: 0.72, preRollMs: 3, fadeOutMs: 25 }),
      0.3,
      0.9,
    );
    await buildClip('door_open', 'door_open_01.wav', false, ['oga_door_open'], trimmed);
  }

  // Vehicle Door Close (solid car door thud + crisp latch snap)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('oga_door_close')!],
      'highpass=f=35,equalizer=f=95:width_type=q:width=1.2:g=3.5,equalizer=f=2400:width_type=q:width=1.3:g=3,highshelf=f=5000:g=2',
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.035, maxSeconds: 0.62, preRollMs: 3, fadeOutMs: 30 }),
      0.34,
      0.9,
    );
    await buildClip('door_close', 'door_close_01.wav', false, ['oga_door_close'], trimmed);
  }

  // Harsh speeding wind roar loop (12.7s real gale wind — zero short-loop repetition)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('br_wind_desert')!],
      'atrim=start=30.0:end=43.8,asetpts=PTS-STARTPTS,highpass=f=85,equalizer=f=1100:width_type=q:width=0.9:g=3,highshelf=f=2800:g=3.5',
    );
    const looped = normaliseLoudness(makeSeamlessLoop(raw, 12.7, 0.45), 0.34, 0.89);
    await buildClip('wind_loop', 'wind_loop_01.wav', true, ['br_wind_desert'], looped);
  }

  // Heavy 100 mph storm wind buffeting / shake loop (10.3s coprime length so layers never repeat together)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('storm_arwen_2022')!],
      'atrim=start=49.5:end=60.8,asetpts=PTS-STARTPTS,highpass=f=28,equalizer=f=95:width_type=q:width=1.0:g=4.5,equalizer=f=650:width_type=q:width=1.0:g=3,highshelf=f=2400:g=3',
    );
    const looped = normaliseLoudness(makeSeamlessLoop(raw, 10.3, 0.45), 0.36, 0.89);
    await buildClip('wind_gust', 'wind_gust_01.wav', true, ['storm_arwen_2022'], looped);
  }

  // Gear shift mechanical click (razor-crisp real steel clasp)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('oga_metal_clasp')!],
      'highpass=f=220,equalizer=f=2600:width_type=q:width=1.3:g=4,highshelf=f=5500:g=3',
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.04, maxSeconds: 0.16, preRollMs: 2, fadeOutMs: 12 }),
      0.32,
      0.9,
    );
    await buildClip('shift_click', 'shift_click_01.wav', false, ['oga_metal_clasp'], trimmed);
  }

  // Gear shift mechanical engagement clunk (solid metal thud + crisp metallic bite)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('lav_metal_close')!],
      'highpass=f=50,equalizer=f=150:width_type=q:width=1.2:g=4,equalizer=f=2400:width_type=q:width=1.3:g=3.5,highshelf=f=5000:g=2.5',
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.04, maxSeconds: 0.28, preRollMs: 2, fadeOutMs: 20 }),
      0.34,
      0.9,
    );
    await buildClip('shift_clunk', 'shift_clunk_01.wav', false, ['lav_metal_close'], trimmed);
  }

  // Real recorded manual gear shifting collection (short & long throws from source/audio/gear_shifting.mp3)
  {
    const localShiftPath = existsSync(join(SOURCE_AUDIO_ROOT, 'gear_shifting.mp3'))
      ? join(SOURCE_AUDIO_ROOT, 'gear_shifting.mp3')
      : join(ASSETS_ROOT, 'audio', 'gear_shifting.mp3');
    if (existsSync(localShiftPath)) {
      const shiftSlices: readonly { id: string; file: string; startS: number; durS: number }[] = [
        { id: 'shift_short_01', file: 'shift_short_01.wav', startS: 3.47, durS: 0.42 },
        { id: 'shift_short_02', file: 'shift_short_02.wav', startS: 7.44, durS: 0.38 },
        { id: 'shift_short_03', file: 'shift_short_03.wav', startS: 10.0, durS: 0.42 },
        { id: 'shift_long_01', file: 'shift_long_01.wav', startS: 1.15, durS: 0.94 },
        { id: 'shift_long_02', file: 'shift_long_02.wav', startS: 5.64, durS: 0.85 },
        { id: 'shift_long_03', file: 'shift_long_03.wav', startS: 12.87, durS: 0.5 },
      ];
      for (const slice of shiftSlices) {
        const raw = decodeWithFfmpeg(
          [localShiftPath],
          'highpass=f=65,equalizer=f=240:width_type=q:width=1.1:g=3.5,equalizer=f=2200:width_type=q:width=1.2:g=4.5,highshelf=f=4800:g=3,alimiter=limit=0.95',
          [`-ss ${slice.startS} -t ${slice.durS}`],
        );
        const trimmed = normaliseLoudness(
          trimOneShot(raw, {
            threshold: 0.03,
            maxSeconds: slice.durS,
            preRollMs: 4,
            fadeOutMs: 28,
          }),
          0.44,
          0.95,
        );
        await buildClip(slice.id, slice.file, false, ['local_gear_shifting'], trimmed);
      }
    }
  }

  // Carstasy signature precision mechanical lock (razor-crisp steel bolt + bright titanium ring)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('lav_lock_open')!, filesById.get('oga_metal_clink1')!],
      '[0:a]highpass=f=140,equalizer=f=2200:width_type=q:width=1.4:g=4.5,highshelf=f=5000:g=3,volume=1.0[a0];[1:a]asetrate=52920,aresample=48000,highpass=f=1100,highshelf=f=4500:g=3,adelay=20|20,volume=0.58[a1];[a0][a1]amix=inputs=2:duration=shortest:normalize=0',
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.03, maxSeconds: 0.34, preRollMs: 2, fadeOutMs: 32 }),
      0.34,
      0.9,
    );
    await buildClip(
      'carstasy_latch',
      'carstasy_latch_01.wav',
      false,
      ['lav_lock_open', 'oga_metal_clink1'],
      trimmed,
    );
  }

  // Real highway tire & road rolling glide loop (7.5s seamless bed — normal when driving, boosted when gliding engine-off)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('fs_glide_highway')!],
      'highpass=f=38,equalizer=f=180:width_type=q:width=1.0:g=2.5,equalizer=f=1200:width_type=q:width=1.1:g=2.5,highshelf=f=3600:g=1.5',
      ['-ss 3.0 -t 8.5'],
    );
    const looped = normaliseLoudness(makeSeamlessLoop(raw, 7.5, 0.35), 0.42, 0.94);
    await buildClip('road_glide', 'road_glide_01.wav', true, ['fs_glide_highway'], looped);
  }

  // Real tires on gravel loop (crisp full-bandwidth gravel crunch)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('br_tires_gravel')!],
      'atrim=start=1.0:end=5.2,highpass=f=55,equalizer=f=2400:width_type=q:width=1.2:g=3,highshelf=f=5000:g=2.5',
    );
    const looped = normaliseLoudness(makeSeamlessLoop(raw, 3.2, 0.2), 0.32, 0.89);
    await buildClip('tyre_gravel', 'tyre_gravel_01.wav', true, ['br_tires_gravel'], looped);
  }

  // Real racing tyre screech multi-segment seamless loops (4 distinct cuts from johnnydekk #614627)
  {
    const skidSegments: readonly {
      id: string;
      file: string;
      startS: number;
      durS: number;
      loopS: number;
    }[] = [
      { id: 'tyre_skid_01', file: 'tyre_skid_01.wav', startS: 13.6, durS: 3.3, loopS: 2.4 },
      { id: 'tyre_skid_02', file: 'tyre_skid_02.wav', startS: 19.6, durS: 4.0, loopS: 2.6 },
      { id: 'tyre_skid_03', file: 'tyre_skid_03.wav', startS: 33.9, durS: 2.7, loopS: 2.1 },
      { id: 'tyre_skid_04', file: 'tyre_skid_04.wav', startS: 79.3, durS: 3.9, loopS: 2.5 },
    ];
    for (const seg of skidSegments) {
      const raw = decodeWithFfmpeg(
        [filesById.get('fs_skid_johnny')!],
        'highpass=f=320,equalizer=f=1450:width_type=q:width=1.2:g=3,equalizer=f=2900:width_type=q:width=1.3:g=3.5,highshelf=f=5000:g=2',
        [`-ss ${seg.startS} -t ${seg.durS}`],
      );
      const looped = normaliseLoudness(makeSeamlessLoop(raw, seg.loopS, 0.22), 0.44, 0.95);
      await buildClip(seg.id, seg.file, true, ['fs_skid_johnny'], looped);
    }
  }

  // Immediate-impact randomized car crash collection (zero pre-crash intro wait)
  {
    const crashSpecs: readonly {
      id: string;
      file: string;
      sourceId: string;
      startS?: number;
      durS?: number;
      maxSeconds: number;
    }[] = [
      {
        id: 'crash_01',
        file: 'crash_01.wav',
        sourceId: 'fs_crash_logic',
        maxSeconds: 1.15,
      },
      {
        id: 'crash_02',
        file: 'crash_02.wav',
        sourceId: 'fs_crash_magnus',
        maxSeconds: 1.85,
      },
      {
        id: 'crash_03',
        file: 'crash_03.wav',
        sourceId: 'fs_crash_squareal',
        startS: 0.4,
        durS: 1.8,
        maxSeconds: 1.65,
      },
    ];
    for (const spec of crashSpecs) {
      const inputArgs =
        spec.startS !== undefined && spec.durS !== undefined
          ? [`-ss ${spec.startS} -t ${spec.durS}`]
          : [];
      const raw = decodeWithFfmpeg(
        [filesById.get(spec.sourceId)!],
        'highpass=f=30,equalizer=f=95:width_type=q:width=1.1:g=3.5,equalizer=f=2200:width_type=q:width=1.2:g=3,highshelf=f=5500:g=2',
        inputArgs,
      );
      const trimmed = normaliseLoudness(
        trimOneShot(raw, {
          threshold: 0.14,
          maxSeconds: spec.maxSeconds,
          preRollMs: 2,
          fadeOutMs: 60,
        }),
        0.38,
        0.94,
      );
      await buildClip(spec.id, spec.file, false, [spec.sourceId], trimmed);
    }
  }

  // Real turbocharger compressor spool whistle loop (from CC0 Turbo Spooling and Blow Off)
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('fs_turbo_bov')!],
      'highpass=f=850,equalizer=f=2200:width_type=q:width=1.4:g=5,highshelf=f=3600:g=3',
      ['-ss 0.15 -t 1.25'],
    );
    const looped = normaliseLoudness(makeSeamlessLoop(raw, 0.95, 0.12), 0.3, 0.89);
    await buildClip('turbo_spool', 'turbo_spool_01.wav', true, ['fs_turbo_bov'], looped);
  }

  // Real turbocharger blow-off valve flutter / vent one-shot
  {
    const raw = decodeWithFfmpeg(
      [filesById.get('fs_turbo_bov')!],
      'highpass=f=450,equalizer=f=1800:width_type=q:width=1.3:g=4.5,highshelf=f=3800:g=3',
      ['-ss 2.45 -t 1.45'],
    );
    const trimmed = normaliseLoudness(
      trimOneShot(raw, { threshold: 0.04, maxSeconds: 0.95, preRollMs: 4, fadeOutMs: 55 }),
      0.34,
      0.9,
    );
    await buildClip('turbo_bov', 'turbo_bov_01.wav', false, ['fs_turbo_bov'], trimmed);
  }

  // Smooth escalating shift-grade aerodynamic swift feedback clips (Good -> Perfect -> Carstasy)
  {
    const gradeSwiftSpecs: readonly {
      id: string;
      file: string;
      sourceId: string;
      threshold: number;
      preRollMs: number;
      maxSeconds: number;
      fadeInMs: number;
      fadeOutMs: number;
      filter: string;
    }[] = [
      {
        id: 'shift_grade_good',
        file: 'shift_grade_good_01.wav',
        sourceId: 'fs_whoosh_carstasy',
        threshold: 0.16,
        preRollMs: 12,
        maxSeconds: 1.4,
        fadeInMs: 36,
        fadeOutMs: 180,
        filter:
          'highpass=f=32,equalizer=f=90:width_type=q:width=1.0:g=3.5,equalizer=f=2400:width_type=q:width=1.2:g=2.5,highshelf=f=5200:g=2.0',
      },
      {
        id: 'shift_grade_perfect',
        file: 'shift_grade_perfect_01.wav',
        sourceId: 'fs_whoosh_good',
        threshold: 0.22,
        preRollMs: 18,
        maxSeconds: 1.05,
        fadeInMs: 42,
        fadeOutMs: 160,
        filter:
          'highpass=f=45,equalizer=f=180:width_type=q:width=1.0:g=1.5,equalizer=f=2200:width_type=q:width=1.1:g=2.0,highshelf=f=5000:g=1.5',
      },
      {
        id: 'shift_grade_carstasy',
        file: 'shift_grade_carstasy_01.wav',
        sourceId: 'fs_whoosh_perfect',
        threshold: 0.22,
        preRollMs: 18,
        maxSeconds: 0.82,
        fadeInMs: 38,
        fadeOutMs: 145,
        filter:
          'highpass=f=42,equalizer=f=160:width_type=q:width=1.0:g=2.5,equalizer=f=2400:width_type=q:width=1.2:g=2.5,highshelf=f=5000:g=2.0',
      },
    ];
    for (const spec of gradeSwiftSpecs) {
      const raw = decodeWithFfmpeg([filesById.get(spec.sourceId)!], spec.filter);
      const trimmed = normaliseLoudness(
        trimOneShot(raw, {
          threshold: spec.threshold,
          maxSeconds: spec.maxSeconds,
          preRollMs: spec.preRollMs,
          fadeInMs: spec.fadeInMs,
          fadeOutMs: spec.fadeOutMs,
        }),
        0.34,
        0.92,
      );
      await buildClip(spec.id, spec.file, false, [spec.sourceId], trimmed);
    }
  }

  const sfxManifest: VehicleSfxManifest = {
    generatedBy: 'tools/audio-forge ingest-cc0 (real CC0 1.0 recordings, see assets/audio/sources.json)',
    sampleRateHz: SAMPLE_RATE_HZ,
    clips,
  };
  await writeFile(
    join(ASSETS_ROOT, 'audio', 'sfx', 'manifest.json'),
    `${JSON.stringify(sfxManifest, null, 2)}\n`,
  );

  process.stdout.write(`ingest-cc0: complete (${Object.keys(banks).length} real powertrain banks, ${Object.keys(clips).length} real SFX clips)\n`);
  return 0;
}

process.exitCode = await main();
