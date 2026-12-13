/**
 * Pooled Web Audio playback for one RPM-layered stem (`engine`, `exhaust`, or `intake`).
 *
 * All five loops run continuously in a fixed, pre-allocated node graph:
 *   `[5 AudioBufferSourceNode] -> [5 GainNode] -> [BiquadFilterNode (lowpass)] -> [GainNode] -> bus`
 *
 * Each active layer is resampled to its own exact pitch ratio (`rpm / layer.rpm * pitchScale`),
 * so both halves of any crossfade vibrate at the identical firing frequency with zero pitch
 * clash, and the family's resolved `brightnessHz` + throttle load sculpt the tone live.
 */

import type Phaser from 'phaser';
import { crossfadeGains } from '@carstasy/audio-forge';
import type { RpmLayeredManifest } from '@carstasy/audio-forge';
import { clamp01 } from '@carstasy/utilities';

/** Playback rate clamping bounds to keep short loops artifact-free under extreme revs. */
const MIN_RATE = 0.35;
const MAX_RATE = 2.6;

/** Amplitude of the brief rate stutter while the rev limiter cuts fuel. */
const LIMITER_WOBBLE = 0.038;

export interface StemLayerBinding {
  name: string;
  cacheKey: string;
}

export interface StemBankUpdate {
  rpm: number;
  running: boolean;
  /** `0..1` linear stem level after family gain, load curve, attenuation, and user mix. */
  level: number;
  /** Playback-rate multiplier from the resolved family's `pitchScale`. */
  pitchScale: number;
  /** Low-pass corner in Hz after combining the family's `brightnessHz` with load/throttle. */
  cutoffHz: number;
  /** Optional part-driven peaking resonance frequency (Hz) for exhaust/intake voicing. */
  resonanceHz?: number;
  /** Optional peaking resonance gain in dB (`0` = flat). */
  resonanceGainDb?: number;
  /** Optional peaking resonance Q factor (defaults to `1.4`). */
  resonanceQ?: number;
  /** True while the rev limiter is cutting fuel. */
  onLimiter: boolean;
}

interface PooledLayerVoice {
  name: string;
  source: AudioBufferSourceNode;
  gain: GainNode;
}

function getWebAudioContext(scene: Phaser.Scene): AudioContext | null {
  const manager = scene.sound as Phaser.Sound.BaseSoundManager & { context?: AudioContext };
  return manager.context ?? null;
}

export class StemBankPlayer {
  private readonly scene: Phaser.Scene;
  private readonly manifest: RpmLayeredManifest;
  private readonly bindings: readonly StemLayerBinding[];
  private readonly destinationBus: GainNode | null;

  private ctx: AudioContext | null = null;
  private peakFilter: BiquadFilterNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private stemGain: GainNode | null = null;
  private readonly voices = new Map<string, PooledLayerVoice>();
  private limiterPhase = 0;
  private destroyed = false;

  constructor(
    scene: Phaser.Scene,
    manifest: RpmLayeredManifest,
    bindings: readonly StemLayerBinding[],
    destinationBus: GainNode | null = null,
  ) {
    this.scene = scene;
    this.manifest = manifest;
    this.bindings = bindings;
    this.destinationBus = destinationBus;
  }

  /**
   * Attempt to initialize the fixed Web Audio graph immediately if the context is already
   * running. Safe to call before browser autoplay unlock — `update()` retries lazily.
   */
  create(): void {
    this.ensureGraph();
  }

  update(input: StemBankUpdate, deltaSeconds: number): void {
    if (this.destroyed) return;
    if (!this.ensureGraph()) return;

    const ctx = this.ctx!;
    const now = ctx.currentTime;

    if (!input.running || input.level <= 0.0005) {
      // Silence smoothly rather than stopping sources, preserving phase across stalls/restarts.
      this.stemGain!.gain.setTargetAtTime(0, now, 0.025);
      return;
    }

    const gains = crossfadeGains(this.manifest, input.rpm);
    const pitchScale = Number.isFinite(input.pitchScale)
      ? Math.min(1.6, Math.max(0.55, input.pitchScale))
      : 1;

    let limiterMod = 1;
    let limiterGainMod = 1;
    if (input.onLimiter) {
      this.limiterPhase += Math.max(0, deltaSeconds) * 72;
      const wave = Math.sin(this.limiterPhase);
      limiterMod = 1 + wave * LIMITER_WOBBLE;
      // Subtle fuel-cut chop on the limiter so it sounds like ignition/fuel bounce, not vibrato.
      limiterGainMod = wave > -0.25 ? 1 : 0.42;
    } else {
      this.limiterPhase = 0;
    }

    const safeCutoff = Number.isFinite(input.cutoffHz)
      ? Math.min(18000, Math.max(120, input.cutoffHz))
      : 5200;

    if (this.peakFilter !== null) {
      const resHz = Number.isFinite(input.resonanceHz)
        ? Math.min(10000, Math.max(60, input.resonanceHz!))
        : 1000;
      const resDb = Number.isFinite(input.resonanceGainDb)
        ? Math.min(12, Math.max(-8, input.resonanceGainDb!))
        : 0;
      const resQ = Number.isFinite(input.resonanceQ)
        ? Math.min(6, Math.max(0.5, input.resonanceQ!))
        : 1.4;
      this.peakFilter.frequency.setTargetAtTime(resHz, now, 0.03);
      this.peakFilter.gain.setTargetAtTime(resDb, now, 0.03);
      this.peakFilter.Q.setTargetAtTime(resQ, now, 0.03);
    }

    this.filter!.frequency.setTargetAtTime(safeCutoff, now, 0.025);
    this.stemGain!.gain.setTargetAtTime(clamp01(input.level) * limiterGainMod, now, 0.02);

    for (const [name, voice] of this.voices) {
      let targetGain = 0;
      let targetRate = 1;

      if (name === gains.lower && name === gains.upper) {
        targetGain = gains.lowerGain;
        targetRate = gains.lowerRate;
      } else if (name === gains.lower) {
        targetGain = gains.lowerGain;
        targetRate = gains.lowerRate;
      } else if (name === gains.upper) {
        targetGain = gains.upperGain;
        targetRate = gains.upperRate;
      }

      voice.gain.gain.setTargetAtTime(targetGain, now, 0.018);

      if (targetGain > 0.001) {
        const rate = targetRate * pitchScale * limiterMod;
        const safeRate = Number.isFinite(rate)
          ? Math.min(MAX_RATE, Math.max(MIN_RATE, rate))
          : 1;
        voice.source.playbackRate.setTargetAtTime(safeRate, now, 0.012);
      }
    }
  }

  describe(rpm: number): string {
    const gains = crossfadeGains(this.manifest, rpm);
    return `${gains.lower}/${gains.upper} ${(gains.lowerGain * 100).toFixed(0)}:${(
      gains.upperGain * 100
    ).toFixed(0)} x${gains.lowerRate.toFixed(2)}/${gains.upperRate.toFixed(2)}`;
  }

  destroy(): void {
    this.destroyed = true;
    for (const voice of this.voices.values()) {
      try {
        voice.source.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      voice.source.disconnect();
      voice.gain.disconnect();
    }
    this.voices.clear();
    this.peakFilter?.disconnect();
    this.filter?.disconnect();
    this.stemGain?.disconnect();
    this.peakFilter = null;
    this.filter = null;
    this.stemGain = null;
    this.ctx = null;
  }

  private ensureGraph(): boolean {
    if (this.stemGain !== null && this.ctx !== null) {
      return this.ctx.state === 'running';
    }
    const ctx = getWebAudioContext(this.scene);
    if (ctx === null || ctx.state !== 'running') return false;

    // Collect decoded AudioBuffers from Phaser's cache before building any nodes.
    const buffers: { name: string; buffer: AudioBuffer }[] = [];
    for (const binding of this.bindings) {
      if (!this.scene.cache.audio.exists(binding.cacheKey)) continue;
      const decoded = this.scene.cache.audio.get(binding.cacheKey) as AudioBuffer | undefined;
      if (decoded instanceof AudioBuffer) {
        buffers.push({ name: binding.name, buffer: decoded });
      }
    }
    if (buffers.length === 0) return false;

    this.ctx = ctx;
    const now = ctx.currentTime;

    const peakFilter = ctx.createBiquadFilter();
    peakFilter.type = 'peaking';
    peakFilter.frequency.setValueAtTime(1000, now);
    peakFilter.Q.setValueAtTime(1.4, now);
    peakFilter.gain.setValueAtTime(0, now);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(5200, now);
    filter.Q.setValueAtTime(0.75, now);

    const stemGain = ctx.createGain();
    stemGain.gain.setValueAtTime(0, now);

    peakFilter.connect(filter);
    filter.connect(stemGain);
    stemGain.connect(this.destinationBus ?? ctx.destination);

    this.peakFilter = peakFilter;
    this.filter = filter;
    this.stemGain = stemGain;

    for (const { name, buffer } of buffers) {
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.playbackRate.setValueAtTime(1, now);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, now);

      source.connect(gain);
      gain.connect(peakFilter);
      source.start();

      this.voices.set(name, { name, source, gain });
    }

    return true;
  }
}
