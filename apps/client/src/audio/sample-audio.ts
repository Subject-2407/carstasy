/**
 * Generalized sample-first Web Audio helpers for shared vehicle SFX.
 *
 * Preloads every clip declared in `assets/audio/sfx/manifest.json` through Phaser's
 * standard audio cache and exposes reusable, filter-equipped Web Audio playback for
 * both persistent loops (wind, wind gusts, gravel/skid) and rate-limited one-shots
 * (engine start/stop, car doors, real steel gear shifts, Carstasy mechanical latch).
 *
 * Every call degrades gracefully (returns `false`) when a sample is not yet cached or
 * when the browser AudioContext is locked, so procedural fallbacks remain intact and
 * any clip can be swapped on disk with zero engine code changes.
 */

import type Phaser from 'phaser';
import type { VehicleSfxManifest } from '@carstasy/audio-forge';
import { clamp01 } from '@carstasy/utilities';

export const SFX_CACHE_PREFIX = 'vsfx_';

export function sfxCacheKey(clipId: string): string {
  return `${SFX_CACHE_PREFIX}${clipId}`;
}

/** Build Phaser `this.load.audio` descriptors for every clip in `assets/audio/sfx/manifest.json`. */
export function vehicleSfxPreloadKeys(
  manifest: VehicleSfxManifest,
): readonly { key: string; url: string }[] {
  return Object.entries(manifest.clips).map(([id, entry]) => ({
    key: sfxCacheKey(id),
    url: `/audio/sfx/vehicle/${entry.file}`,
  }));
}

export function getWebAudioContext(scene: Phaser.Scene): AudioContext | null {
  const manager = scene.sound as Phaser.Sound.BaseSoundManager & { context?: AudioContext };
  return manager.context ?? null;
}

export function getDecodedSfxBuffer(scene: Phaser.Scene, clipId: string): AudioBuffer | null {
  const prefixed = sfxCacheKey(clipId);
  if (scene.cache.audio.exists(prefixed)) {
    const buf = scene.cache.audio.get(prefixed) as AudioBuffer | undefined;
    if (buf instanceof AudioBuffer) return buf;
  }
  if (scene.cache.audio.exists(clipId)) {
    const buf = scene.cache.audio.get(clipId) as AudioBuffer | undefined;
    if (buf instanceof AudioBuffer) return buf;
  }
  return null;
}

export interface SampleLoopNode {
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
  /** True when backed by a real decoded recording rather than fallback noise. */
  isRealSample: boolean;
}

/**
 * Create one persistent looping Web Audio voice backed by a real CC0 `AudioBuffer`
 * if present in Phaser's cache, or by `fallbackBuffer` otherwise.
 */
export function createSampleLoop(
  ctx: AudioContext,
  scene: Phaser.Scene,
  bus: AudioNode,
  clipId: string,
  fallbackBuffer: AudioBuffer,
  options: { filterType: BiquadFilterType; freq: number; q?: number },
): SampleLoopNode {
  const realBuffer = getDecodedSfxBuffer(scene, clipId);
  const source = ctx.createBufferSource();
  source.buffer = realBuffer ?? fallbackBuffer;
  source.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = options.filterType;
  filter.frequency.setValueAtTime(options.freq, ctx.currentTime);
  filter.Q.setValueAtTime(options.q ?? 1, ctx.currentTime);

  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, ctx.currentTime);

  source.connect(filter);
  filter.connect(gain);
  gain.connect(bus);
  source.start();

  return {
    source,
    filter,
    gain,
    isRealSample: realBuffer !== null,
  };
}

export interface OneShotSampleOptions {
  /** Linear gain `0..2.5`. */
  gain?: number;
  /** Playback rate multiplier (pitch). */
  rate?: number;
  /** Optional random pitch jitter fraction (e.g. `0.04` = ±4%) for organic variation. */
  pitchJitter?: number;
  /** Optional low-pass filter cutoff in Hz (`<= 0` disables filtering). */
  cutoffHz?: number;
  /** Optional start delay in seconds from `ctx.currentTime`. */
  delayS?: number;
  /** Optional smooth fade-in swell duration in seconds from silence to `gain`. */
  fadeInS?: number;
  /** Optional smooth tail fade-out duration in seconds (ramped over the end of the clip). */
  fadeOutS?: number;
  /** Optional maximum playback duration in seconds (truncates long clips cleanly, e.g. crank-only). */
  maxDurationS?: number;
}

/**
 * Pooled one-shot player with a hard concurrency cap (SRS §45: zero unbounded nodes).
 *
 * Uses a small fixed pool of filter+gain output chains and disconnects each short-lived
 * `AudioBufferSourceNode` immediately on `ended`.
 */
export class SampleOneShotPool {
  private readonly scene: Phaser.Scene;
  private readonly maxConcurrent: number;
  private readonly lastPoolIndex = new Map<string, number>();
  private rngState = 0x2f6e2b1;
  private activeCount = 0;

  constructor(scene: Phaser.Scene, maxConcurrent = 10) {
    this.scene = scene;
    this.maxConcurrent = maxConcurrent;
  }

  private nextUnitRandom(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }

  /**
   * Play a real cached SFX clip through `bus`. Returns `true` if the real sample played,
   * or `false` if unavailable (caller may fall back to procedural voice).
   */
  play(
    ctx: AudioContext,
    bus: AudioNode,
    clipId: string,
    options: OneShotSampleOptions = {},
  ): boolean {
    if (this.activeCount >= this.maxConcurrent) return false;
    const buffer = getDecodedSfxBuffer(this.scene, clipId);
    if (buffer === null) return false;

    const now = ctx.currentTime;
    const startAt = now + Math.max(0, options.delayS ?? 0);
    const jitter =
      options.pitchJitter && options.pitchJitter > 0
        ? 1 + (this.nextUnitRandom() * 2 - 1) * options.pitchJitter
        : 1;
    const baseRate = Number.isFinite(options.rate) ? options.rate! : 1;
    const rate = Math.min(2.2, Math.max(0.45, baseRate * jitter));
    const level = Math.min(2.5, Math.max(0, options.gain ?? 0.8));
    if (level <= 0.001) return true;

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.setValueAtTime(rate, startAt);

    const gainNode = ctx.createGain();
    const fullPlayDurationS = buffer.duration / rate;
    const playDurationS =
      options.maxDurationS !== undefined && options.maxDurationS > 0
        ? Math.min(fullPlayDurationS, options.maxDurationS)
        : fullPlayDurationS;
    const fadeInS =
      options.fadeInS !== undefined && options.fadeInS > 0.005
        ? Math.min(options.fadeInS, playDurationS * 0.45)
        : 0;
    if (fadeInS > 0) {
      gainNode.gain.setValueAtTime(0.0001, startAt);
      gainNode.gain.linearRampToValueAtTime(level, startAt + fadeInS);
    } else {
      gainNode.gain.setValueAtTime(level, startAt);
    }
    if (options.fadeOutS !== undefined && options.fadeOutS > 0.01) {
      const maxFadeOut = Math.max(0.01, playDurationS - fadeInS);
      const fadeS = Math.min(options.fadeOutS, playDurationS * 0.6, maxFadeOut);
      const fadeStart = startAt + Math.max(fadeInS, playDurationS - fadeS);
      gainNode.gain.setValueAtTime(level, fadeStart);
      gainNode.gain.linearRampToValueAtTime(0.0001, startAt + playDurationS);
    }

    let filterNode: BiquadFilterNode | null = null;
    if (options.cutoffHz !== undefined && options.cutoffHz > 0) {
      filterNode = ctx.createBiquadFilter();
      filterNode.type = 'lowpass';
      filterNode.frequency.setValueAtTime(Math.min(18000, Math.max(120, options.cutoffHz)), startAt);
      source.connect(filterNode);
      filterNode.connect(gainNode);
    } else {
      source.connect(gainNode);
    }
    gainNode.connect(bus);

    this.activeCount++;
    source.onended = () => {
      this.activeCount = Math.max(0, this.activeCount - 1);
      source.disconnect();
      filterNode?.disconnect();
      gainNode.disconnect();
    };
    if (options.maxDurationS !== undefined && options.maxDurationS > 0 && playDurationS < fullPlayDurationS) {
      source.start(startAt, 0, playDurationS * rate);
    } else {
      source.start(startAt);
    }
    return true;
  }

  /**
   * Play a randomized non-repeating clip from `clipIds` (e.g. crash or shift collections).
   * Returns `true` if a cached clip was played, or `false` if none were available.
   */
  playRandom(
    ctx: AudioContext,
    bus: AudioNode,
    poolKey: string,
    clipIds: readonly string[],
    options: OneShotSampleOptions = {},
  ): boolean {
    const available: string[] = [];
    for (const id of clipIds) {
      if (getDecodedSfxBuffer(this.scene, id) !== null) {
        available.push(id);
      }
    }
    if (available.length === 0) return false;

    const prev = this.lastPoolIndex.get(poolKey) ?? -1;
    let pick = Math.floor(this.nextUnitRandom() * available.length);
    if (available.length > 1 && pick === prev) {
      pick = (pick + 1 + Math.floor(this.nextUnitRandom() * (available.length - 1))) % available.length;
    }
    this.lastPoolIndex.set(poolKey, pick);
    return this.play(ctx, bus, available[pick]!, options);
  }
}

export interface CrossfadeLoopOptions {
  filterType: BiquadFilterType;
  freq: number;
  q?: number;
  /** Minimum seconds before crossfading to another segment (default `1.3`). */
  minHoldSeconds?: number;
  /** Maximum seconds before crossfading to another segment (default `2.5`). */
  maxHoldSeconds?: number;
  /** Equal-power crossfade duration in seconds (default `0.38`). */
  crossfadeSeconds?: number;
}

interface CrossfadeSlot {
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

/**
 * Generalized bounded 2-voice (A/B) equal-power crossfading loop pool.
 *
 * Cycles smoothly across a collection of seamless loop buffers (such as multiple racing
 * tyre screech cuts) without repeating the same segment twice in a row and without ever
 * allocating more than two concurrent Web Audio chains (SRS §45).
 */
export class CrossfadeLoopPool {
  readonly isRealSample: boolean;
  private readonly ctx: AudioContext;
  private readonly buffers: readonly AudioBuffer[];
  private readonly slots: [CrossfadeSlot, CrossfadeSlot];
  private readonly minHoldS: number;
  private readonly maxHoldS: number;
  private readonly fadeS: number;

  private activeSlot: 0 | 1 = 0;
  private currentBufferIndex = 0;
  private holdElapsedS = 0;
  private nextHoldS: number;
  private fadeProgress = 1;
  private wasSilent = true;
  private rngState = 0x6c8e9cf5;

  constructor(
    ctx: AudioContext,
    scene: Phaser.Scene,
    bus: AudioNode,
    clipIds: readonly string[],
    fallbackBuffer: AudioBuffer,
    options: CrossfadeLoopOptions,
  ) {
    this.ctx = ctx;
    this.minHoldS = Math.max(0.4, options.minHoldSeconds ?? 1.3);
    this.maxHoldS = Math.max(this.minHoldS + 0.1, options.maxHoldSeconds ?? 2.5);
    this.fadeS = Math.max(0.08, options.crossfadeSeconds ?? 0.38);

    const decoded: AudioBuffer[] = [];
    for (const id of clipIds) {
      const buf = getDecodedSfxBuffer(scene, id);
      if (buf !== null) decoded.push(buf);
    }
    this.isRealSample = decoded.length > 0;
    this.buffers = decoded.length > 0 ? decoded : [fallbackBuffer];
    this.nextHoldS = this.pickHoldSeconds();

    const makeSlot = (bufferIndex: number): CrossfadeSlot => {
      const buf = this.buffers[bufferIndex % this.buffers.length]!;
      const source = ctx.createBufferSource();
      source.buffer = buf;
      source.loop = true;

      const filter = ctx.createBiquadFilter();
      filter.type = options.filterType;
      filter.frequency.setValueAtTime(options.freq, ctx.currentTime);
      filter.Q.setValueAtTime(options.q ?? 1, ctx.currentTime);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(bus);
      source.start();
      return { source, filter, gain };
    };

    this.slots = [makeSlot(0), makeSlot(this.buffers.length > 1 ? 1 : 0)];
  }

  private nextUnitRandom(): number {
    this.rngState = (Math.imul(this.rngState, 1664525) + 1013904223) >>> 0;
    return this.rngState / 0x100000000;
  }

  private pickHoldSeconds(): number {
    return this.minHoldS + this.nextUnitRandom() * (this.maxHoldS - this.minHoldS);
  }

  private pickNextBufferIndex(): number {
    if (this.buffers.length <= 1) return 0;
    const step = 1 + Math.floor(this.nextUnitRandom() * (this.buffers.length - 1));
    return (this.currentBufferIndex + step) % this.buffers.length;
  }

  private swapSlotSource(slotIndex: 0 | 1, bufferIndex: number, rate: number): void {
    const slot = this.slots[slotIndex];
    try {
      slot.source.stop();
    } catch {
      // Ignore already-stopped nodes.
    }
    slot.source.disconnect();

    const buf = this.buffers[bufferIndex]!;
    const source = this.ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.playbackRate.setValueAtTime(rate, this.ctx.currentTime);
    source.connect(slot.filter);

    const offset = buf.duration > 0.2 ? this.nextUnitRandom() * buf.duration : 0;
    source.start(this.ctx.currentTime, offset);
    slot.source = source;
  }

  /** Advance segment crossfade state and update gain, pitch, and cutoff for this frame. */
  update(
    dt: number,
    now: number,
    params: { level: number; rate: number; cutoffHz: number },
  ): void {
    const clampedRate = Math.min(2.1, Math.max(0.5, params.rate));
    const clampedCutoff = Math.min(18000, Math.max(120, params.cutoffHz));

    if (params.level <= 0.002) {
      this.silence(now);
      return;
    }

    if (this.wasSilent) {
      this.wasSilent = false;
      this.holdElapsedS = 0;
      this.nextHoldS = this.pickHoldSeconds();
      if (this.buffers.length > 1) {
        this.currentBufferIndex = this.pickNextBufferIndex();
        this.swapSlotSource(this.activeSlot, this.currentBufferIndex, clampedRate);
      }
      this.fadeProgress = 1;
    } else if (this.buffers.length > 1) {
      this.holdElapsedS += dt;
      if (this.fadeProgress >= 1 && this.holdElapsedS >= this.nextHoldS) {
        this.holdElapsedS = 0;
        this.nextHoldS = this.pickHoldSeconds();
        this.activeSlot = (1 - this.activeSlot) as 0 | 1;
        this.currentBufferIndex = this.pickNextBufferIndex();
        this.swapSlotSource(this.activeSlot, this.currentBufferIndex, clampedRate);
        this.fadeProgress = 0;
      }
    }

    if (this.fadeProgress < 1) {
      this.fadeProgress = Math.min(1, this.fadeProgress + dt / this.fadeS);
    }

    const activeWeight = Math.sin(this.fadeProgress * Math.PI * 0.5);
    const otherWeight = Math.cos(this.fadeProgress * Math.PI * 0.5);
    const active = this.slots[this.activeSlot];
    const other = this.slots[(1 - this.activeSlot) as 0 | 1];

    active.source.playbackRate.setTargetAtTime(clampedRate, now, 0.03);
    active.filter.frequency.setTargetAtTime(clampedCutoff, now, 0.035);
    active.gain.gain.setTargetAtTime(params.level * activeWeight, now, 0.03);

    other.source.playbackRate.setTargetAtTime(clampedRate, now, 0.03);
    other.filter.frequency.setTargetAtTime(clampedCutoff, now, 0.035);
    other.gain.gain.setTargetAtTime(params.level * otherWeight, now, 0.03);
  }

  silence(now: number): void {
    this.wasSilent = true;
    this.slots[0].gain.gain.setTargetAtTime(0, now, 0.025);
    this.slots[1].gain.gain.setTargetAtTime(0, now, 0.025);
  }

  destroy(): void {
    for (const slot of this.slots) {
      try {
        slot.source.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      slot.source.disconnect();
      slot.filter.disconnect();
      slot.gain.disconnect();
    }
  }
}

/**
 * Build a soft-clipped saturation curve to give high-speed wind gusts a gritty, raw,
 * microphone-buffeting harshness rather than smooth ambient breeze.
 */
function buildWindGritCurve(drive = 2.6): Float32Array<ArrayBuffer> {
  const n = 256;
  const curve = new Float32Array(new ArrayBuffer(n * 4));
  const norm = Math.tanh(drive);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

/**
 * Scene-persistent vehicle foley & harsh high-speed wind-turbulence audio player.
 *
 * Lives independently of `VehicleAudio` so car door open/close sounds still ring cleanly
 * when the player steps out of a vehicle, and high-speed aerodynamic roar + violent
 * wind-buffeting shake track speed and camera shake smoothly across all states.
 */
export class WorldVehicleFoley {
  private readonly scene: Phaser.Scene;
  private readonly oneShots: SampleOneShotPool;
  private ctx: AudioContext | null = null;
  private masterBus: GainNode | null = null;
  private masterLevel = 0.85;
  private destroyed = false;

  // Three real-sample-backed layers with coprime loop lengths (12.7s & 10.3s) and ZERO
  // periodic LFO chopping — pure organic high-speed wind & storm buffeting:
  // 1. `windRoar`   — real 12.7s harsh gale wind (`wind_loop_01.wav`) for cutting high-speed air rip
  // 2. `windGust`   — real 10.3s 100 mph Storm Arwen (`wind_gust_01.wav`) for raw chaotic buffeting
  // 3. `windBuffet` — low-band sub-pressure cut of `wind_gust_01.wav` for cabin/chassis wind shake
  private windRoar: SampleLoopNode | null = null;
  private windGust: SampleLoopNode | null = null;
  private windBuffet: SampleLoopNode | null = null;
  private windShaper: WaveShaperNode | null = null;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.oneShots = new SampleOneShotPool(scene, 6);
  }

  setMasterLevel(level: number): void {
    this.masterLevel = clamp01(level);
    if (this.masterBus !== null && this.ctx !== null) {
      this.masterBus.gain.setTargetAtTime(this.masterLevel, this.ctx.currentTime, 0.03);
    }
  }

  /**
   * Play realistic vehicle entry or exit door sequence (door unlatch + open, followed by
   * solid door shut).
   */
  triggerVehicleDoor(action: 'enter' | 'exit'): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const bus = this.masterBus!;

    if (action === 'enter') {
      this.oneShots.play(ctx, bus, 'door_open', { gain: 0.72, rate: 1.0 });
      this.oneShots.play(ctx, bus, 'door_close', {
        gain: 0.88,
        rate: 0.98,
        delayS: 0.28,
      });
    } else {
      this.oneShots.play(ctx, bus, 'door_open', { gain: 0.74, rate: 1.04 });
      this.oneShots.play(ctx, bus, 'door_close', {
        gain: 0.82,
        rate: 1.02,
        delayS: 0.34,
      });
    }
  }

  /**
   * Update continuous harsh high-speed car wind & storm buffeting shake.
   *
   * Driven purely by two long, real CC0 harsh wind recordings (`wind_loop_01.wav` 12.7s
   * & `wind_gust_01.wav` 10.3s) with zero artificial LFO chopping — quiet in town
   * (< 50 km/h), roaring and buffeting hard at 130–300+ km/h in sync with camera shake.
   */
  updateWind(
    windFactor: number,
    shakeFactor: number,
    speedMs: number,
    insideInterior: boolean,
    _deltaSeconds: number,
  ): void {
    if (this.destroyed || this.masterLevel <= 0.001 || insideInterior) {
      this.silenceWind();
      return;
    }
    if (!this.ensureGraph()) return;

    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Speed ramp: silent < 50 km/h (14 m/s), builds sharply through 120–220 km/h,
    // full harsh roaring & buffeting by 270+ km/h (75+ m/s).
    const speedAbs = Math.abs(speedMs);
    const speedNorm = clamp01((speedAbs - 14) / 60);
    const speedCurve = Math.pow(speedNorm, 1.35);
    const wind = Math.max(clamp01(windFactor), speedCurve);
    const shake = Math.max(clamp01(shakeFactor), Math.pow(speedNorm, 1.6), wind * 0.85);

    if (wind <= 0.01 && shake <= 0.01) {
      this.silenceWind();
      return;
    }

    // 1. Real 12.7s harsh cutting gale wind (`wind_loop_01.wav`) — open & raw air rip
    if (this.windRoar !== null) {
      const roarLevel = Math.pow(wind, 1.1) * 0.52;
      const hpHz = 120 + wind * 320;
      const rate = 0.88 + wind * 0.44;
      this.windRoar.filter.frequency.setTargetAtTime(hpHz, now, 0.06);
      this.windRoar.source.playbackRate.setTargetAtTime(rate, now, 0.08);
      this.windRoar.gain.gain.setTargetAtTime(roarLevel, now, 0.05);
    }

    // 2. Real 10.3s Storm Arwen heavy buffeting (`wind_gust_01.wav`) — gritty chaotic blasts
    if (this.windGust !== null) {
      const gustLevel = shake > 0.02 ? Math.pow(shake, 1.05) * 0.68 : 0;
      const gustCutoff = 2600 + shake * 8500;
      const gustRate = 0.92 + shake * 0.42;
      this.windGust.filter.frequency.setTargetAtTime(gustCutoff, now, 0.05);
      this.windGust.source.playbackRate.setTargetAtTime(gustRate, now, 0.07);
      this.windGust.gain.gain.setTargetAtTime(gustLevel, now, 0.045);
    }

    // 3. Real sub-bass storm pressure shake (low-band of `wind_gust_01.wav`, offset phase)
    if (this.windBuffet !== null) {
      const buffetLevel = shake > 0.04 ? Math.pow(shake, 1.15) * 0.62 : 0;
      const buffetCutoff = 140 + shake * 180;
      const buffetRate = 0.85 + shake * 0.35;
      this.windBuffet.filter.frequency.setTargetAtTime(buffetCutoff, now, 0.05);
      this.windBuffet.source.playbackRate.setTargetAtTime(buffetRate, now, 0.07);
      this.windBuffet.gain.gain.setTargetAtTime(buffetLevel, now, 0.045);
    }
  }

  destroy(): void {
    this.destroyed = true;
    for (const loop of [this.windRoar, this.windGust, this.windBuffet]) {
      if (loop === null) continue;
      try {
        loop.source.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      loop.source.disconnect();
      loop.filter.disconnect();
      loop.gain.disconnect();
    }
    this.windShaper?.disconnect();
    this.masterBus?.disconnect();
    this.windRoar = null;
    this.windGust = null;
    this.windBuffet = null;
    this.windShaper = null;
    this.masterBus = null;
    this.ctx = null;
  }

  private silenceWind(): void {
    if (this.ctx === null) return;
    const now = this.ctx.currentTime;
    this.windRoar?.gain.gain.setTargetAtTime(0, now, 0.06);
    this.windGust?.gain.gain.setTargetAtTime(0, now, 0.06);
    this.windBuffet?.gain.gain.setTargetAtTime(0, now, 0.06);
  }

  private ensureGraph(): boolean {
    if (this.masterBus !== null && this.ctx !== null) {
      return this.ctx.state === 'running';
    }
    const ctx = getWebAudioContext(this.scene);
    if (ctx === null || ctx.state !== 'running') return false;

    this.ctx = ctx;
    const bus = ctx.createGain();
    bus.gain.setValueAtTime(this.masterLevel, ctx.currentTime);
    bus.connect(ctx.destination);
    this.masterBus = bus;

    // Fallback noise buffer only if wind WAVs are absent in a minimal test scene.
    const length = Math.max(1, Math.floor(ctx.sampleRate * 2));
    const fallback = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = fallback.getChannelData(0);
    let seed = 0x51a7c3d1;
    for (let i = 0; i < length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = seed / 0x7fffffff - 1;
    }

    // Subtle soft saturation gives real storm wind extra gritty mic-overdrive punch at top speed.
    const shaper = ctx.createWaveShaper();
    shaper.curve = buildWindGritCurve(1.85);
    shaper.oversample = 'none';
    shaper.connect(bus);
    this.windShaper = shaper;

    this.windRoar = createSampleLoop(ctx, this.scene, bus, 'wind_loop', fallback, {
      filterType: 'highpass',
      freq: 180,
      q: 0.7,
    });
    this.windGust = createSampleLoop(ctx, this.scene, shaper, 'wind_gust', fallback, {
      filterType: 'lowpass',
      freq: 5500,
      q: 0.7,
    });
    this.windBuffet = createSampleLoop(ctx, this.scene, shaper, 'wind_gust', fallback, {
      filterType: 'lowpass',
      freq: 220,
      q: 0.9,
    });

    return true;
  }
}
