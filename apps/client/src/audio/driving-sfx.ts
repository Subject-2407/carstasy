/**
 * Pooled procedural Web Audio driving SFX.
 *
 * Every continuous channel (tyre screech/scrub, turbo spool, nitrous hiss, starter crank)
 * and every transient voice (Carstasy chime + exhaust bark, gear clunk/crunch, BOV flutter,
 * stall cough, collision impact) is built ONCE from a fixed graph of persistent nodes and
 * modulated via GainNode envelopes — zero unbounded Web Audio node instantiation.
 *
 * Safely no-ops when Phaser has no active WebAudio context (e.g. headless tests or before
 * browser autoplay unlock).
 */

import type Phaser from 'phaser';
import { SurfaceType } from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';

export interface ContinuousSfxInput {
  /** `0..1` tyre slip / skid intensity. */
  tyreIntensity: number;
  /** Current road surface (changes tyre tone from asphalt screech to loose-surface scrub). */
  surface: SurfaceType;
  /** `0..1` turbo boost ratio (`boostBar / peakBoostBar`). */
  turboRatio: number;
  /** Whether nitrous is actively flowing. */
  nitrousActive: boolean;
  /** Whether the starter motor is currently cranking a stopped engine. */
  cranking: boolean;
  /** `0..1` per-family gains resolved from fitted parts. */
  familyGains: {
    tyre: number;
    turbo: number;
    transmission: number;
    nitrous: number;
  };
}

interface NoiseLoop {
  source: AudioBufferSourceNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

interface ToneVoice {
  osc: OscillatorNode;
  filter: BiquadFilterNode;
  gain: GainNode;
}

function getWebAudioContext(scene: Phaser.Scene): AudioContext | null {
  const manager = scene.sound as Phaser.Sound.BaseSoundManager & { context?: AudioContext };
  return manager.context ?? null;
}

function isLooseSurface(surface: SurfaceType): boolean {
  return (
    surface === SurfaceType.Dirt ||
    surface === SurfaceType.Mud ||
    surface === SurfaceType.Grass
  );
}

/** Generate one reusable 2-second mono white-noise buffer. */
function buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 2));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  // Simple deterministic LCG so buffer creation is fast and reproducible.
  let seed = 0x12345678;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0x7fffffff) - 1;
  }
  return buffer;
}

export class DrivingSfx {
  private readonly scene: Phaser.Scene;
  private ctx: AudioContext | null = null;
  private masterBus: GainNode | null = null;
  private masterLevel = 0.85;
  private destroyed = false;

  // Continuous channels
  private tyreLoop: NoiseLoop | null = null;
  private turboOsc: ToneVoice | null = null;
  private nitrousLoop: NoiseLoop | null = null;
  private crankVoice: ToneVoice | null = null;
  private crankPhase = 0;

  // Fixed reusable transient voices (all persistent, zero per-event node creation)
  private impactTone: ToneVoice | null = null;
  private impactNoise: NoiseLoop | null = null;
  private shiftTone: ToneVoice | null = null;
  private shiftNoise: NoiseLoop | null = null;
  private bovNoise: NoiseLoop | null = null;
  private carstasyToneA: ToneVoice | null = null;
  private carstasyToneB: ToneVoice | null = null;
  private carstasyPop: NoiseLoop | null = null;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
  }

  /** Set overall SFX gain (`0..1`), typically from `effectiveSfxGain(settings)`. */
  setMasterLevel(level: number): void {
    this.masterLevel = clamp01(level);
    if (this.masterBus !== null && this.ctx !== null) {
      this.masterBus.gain.setTargetAtTime(this.masterLevel, this.ctx.currentTime, 0.02);
    }
  }

  /** Update continuous driving channels once per render frame. */
  updateContinuous(input: ContinuousSfxInput, deltaSeconds: number): void {
    if (this.destroyed || this.masterLevel <= 0.001) {
      this.silenceContinuous();
      return;
    }
    if (!this.ensureGraph()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // 1. Tyre screech / gravel scrub
    if (this.tyreLoop !== null) {
      const loose = isLooseSurface(input.surface);
      const level = clamp01(input.tyreIntensity) * clamp01(input.familyGains.tyre || 1) * (loose ? 0.24 : 0.16);
      const freq = loose
        ? 360 + input.tyreIntensity * 280
        : 1080 + input.tyreIntensity * 620;
      const q = loose ? 1.2 : 5.2;
      this.tyreLoop.filter.frequency.setTargetAtTime(freq, now, 0.03);
      this.tyreLoop.filter.Q.setTargetAtTime(q, now, 0.04);
      this.tyreLoop.gain.gain.setTargetAtTime(level, now, 0.025);
    }

    // 2. Turbo spool whistle
    if (this.turboOsc !== null) {
      const ratio = clamp01(input.turboRatio);
      const active = ratio > 0.05;
      const level = active ? (ratio - 0.05) * clamp01(input.familyGains.turbo || 1) * 0.075 : 0;
      const freq = 1650 + ratio * 2900;
      this.turboOsc.osc.frequency.setTargetAtTime(freq, now, 0.04);
      this.turboOsc.gain.gain.setTargetAtTime(level, now, 0.04);
    }

    // 3. Nitrous hiss
    if (this.nitrousLoop !== null) {
      const level = input.nitrousActive ? clamp01(input.familyGains.nitrous || 1) * 0.18 : 0;
      this.nitrousLoop.gain.gain.setTargetAtTime(level, now, 0.02);
    }

    // 4. Starter crank pulse
    if (this.crankVoice !== null) {
      if (input.cranking) {
        this.crankPhase += Math.max(0, deltaSeconds) * 7.5 * Math.PI * 2;
        const pulse = 0.55 + 0.45 * Math.sin(this.crankPhase);
        this.crankVoice.osc.frequency.setTargetAtTime(52 + pulse * 14, now, 0.015);
        this.crankVoice.gain.gain.setTargetAtTime(0.11 * pulse, now, 0.015);
      } else {
        this.crankPhase = 0;
        this.crankVoice.gain.gain.setTargetAtTime(0, now, 0.02);
      }
    }
  }

  /** Play the Carstasy perfect-shift payoff: subtle exhaust bark + crisp rising chime. */
  triggerCarstasy(): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Subtle exhaust pop / intake bark
    if (this.carstasyPop !== null) {
      const { filter, gain } = this.carstasyPop;
      filter.frequency.cancelScheduledValues(now);
      filter.frequency.setValueAtTime(920, now);
      filter.frequency.exponentialRampToValueAtTime(240, now + 0.09);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.22, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.11);
      gain.gain.setValueAtTime(0, now + 0.115);
    }

    // Crisp harmonic fifth chime (C5 -> G5), warm and rewarding without being harsh
    if (this.carstasyToneA !== null) {
      const { osc, gain } = this.carstasyToneA;
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(523.25, now);
      osc.frequency.setValueAtTime(659.25, now + 0.055);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.11, now + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
      gain.gain.setValueAtTime(0, now + 0.27);
    }
    if (this.carstasyToneB !== null) {
      const { osc, gain } = this.carstasyToneB;
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(783.99, now + 0.055);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.setValueAtTime(0.0001, now + 0.055);
      gain.gain.linearRampToValueAtTime(0.095, now + 0.07);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
      gain.gain.setValueAtTime(0, now + 0.31);
    }
  }

  /** Play a gear change sound: crisp mechanical clunk, or metallic grind when crunched. */
  triggerShift(crunched: boolean): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    if (this.shiftTone !== null) {
      const { osc, filter, gain } = this.shiftTone;
      osc.type = crunched ? 'sawtooth' : 'triangle';
      osc.frequency.cancelScheduledValues(now);
      filter.frequency.cancelScheduledValues(now);
      gain.gain.cancelScheduledValues(now);

      if (crunched) {
        osc.frequency.setValueAtTime(145, now);
        osc.frequency.linearRampToValueAtTime(225, now + 0.07);
        osc.frequency.linearRampToValueAtTime(125, now + 0.14);
        filter.frequency.setValueAtTime(1200, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.18, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
        gain.gain.setValueAtTime(0, now + 0.155);
      } else {
        osc.frequency.setValueAtTime(190, now);
        osc.frequency.exponentialRampToValueAtTime(88, now + 0.05);
        filter.frequency.setValueAtTime(520, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.13, now + 0.006);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
        gain.gain.setValueAtTime(0, now + 0.065);
      }
    }

    if (this.shiftNoise !== null) {
      const { filter, gain } = this.shiftNoise;
      filter.frequency.setValueAtTime(crunched ? 1800 : 1200, now);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(crunched ? 0.16 : 0.07, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (crunched ? 0.13 : 0.03));
      gain.gain.setValueAtTime(0, now + (crunched ? 0.135 : 0.035));
    }
  }

  /** Play a turbo blow-off valve flutter/psssh scaled by boost ratio (`0..1`). */
  triggerBlowOff(boostRatio: number): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    if (this.bovNoise === null) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const strength = 0.08 + clamp01(boostRatio) * 0.16;

    const { filter, gain } = this.bovNoise;
    filter.frequency.cancelScheduledValues(now);
    filter.frequency.setValueAtTime(2600, now);
    filter.frequency.exponentialRampToValueAtTime(1050, now + 0.24);

    // Three quick flutter pulses (stututu / psssh)
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(strength, now + 0.015);
    gain.gain.linearRampToValueAtTime(strength * 0.35, now + 0.065);
    gain.gain.linearRampToValueAtTime(strength * 0.72, now + 0.105);
    gain.gain.linearRampToValueAtTime(strength * 0.24, now + 0.155);
    gain.gain.linearRampToValueAtTime(strength * 0.42, now + 0.19);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);
    gain.gain.setValueAtTime(0, now + 0.265);
  }

  /** Play a brief low sputter when the engine stalls. */
  triggerStall(): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    if (this.impactTone === null) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const { osc, filter, gain } = this.impactTone;

    osc.type = 'sawtooth';
    osc.frequency.cancelScheduledValues(now);
    osc.frequency.setValueAtTime(86, now);
    osc.frequency.exponentialRampToValueAtTime(36, now + 0.2);
    filter.frequency.setValueAtTime(220, now);

    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.02);
    gain.gain.linearRampToValueAtTime(0.05, now + 0.09);
    gain.gain.linearRampToValueAtTime(0.1, now + 0.13);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    gain.gain.setValueAtTime(0, now + 0.23);
  }

  /** Play a collision impact thud + metallic crunch scaled by severity (`0..1`). */
  triggerCollision(severity: number): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const mag = clamp01(severity);
    if (mag < 0.04) return;

    if (this.impactTone !== null) {
      const { osc, filter, gain } = this.impactTone;
      osc.type = 'triangle';
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(115 + mag * 35, now);
      osc.frequency.exponentialRampToValueAtTime(34, now + 0.16);
      filter.frequency.setValueAtTime(340, now);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.16 + mag * 0.24, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
      gain.gain.setValueAtTime(0, now + 0.19);
    }

    if (this.impactNoise !== null) {
      const { filter, gain } = this.impactNoise;
      filter.frequency.setValueAtTime(780 + mag * 600, now);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.1 + mag * 0.22, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14 + mag * 0.08);
      gain.gain.setValueAtTime(0, now + 0.23);
    }
  }

  destroy(): void {
    this.destroyed = true;
    const stopLoop = (loop: NoiseLoop | null): void => {
      if (loop === null) return;
      try {
        loop.source.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      loop.source.disconnect();
      loop.filter.disconnect();
      loop.gain.disconnect();
    };
    const stopVoice = (voice: ToneVoice | null): void => {
      if (voice === null) return;
      try {
        voice.osc.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      voice.osc.disconnect();
      voice.filter.disconnect();
      voice.gain.disconnect();
    };

    stopLoop(this.tyreLoop);
    stopVoice(this.turboOsc);
    stopLoop(this.nitrousLoop);
    stopVoice(this.crankVoice);
    stopVoice(this.impactTone);
    stopLoop(this.impactNoise);
    stopVoice(this.shiftTone);
    stopLoop(this.shiftNoise);
    stopLoop(this.bovNoise);
    stopVoice(this.carstasyToneA);
    stopVoice(this.carstasyToneB);
    stopLoop(this.carstasyPop);

    this.masterBus?.disconnect();
    this.tyreLoop = null;
    this.turboOsc = null;
    this.nitrousLoop = null;
    this.crankVoice = null;
    this.impactTone = null;
    this.impactNoise = null;
    this.shiftTone = null;
    this.shiftNoise = null;
    this.bovNoise = null;
    this.carstasyToneA = null;
    this.carstasyToneB = null;
    this.carstasyPop = null;
    this.masterBus = null;
    this.ctx = null;
  }

  private silenceContinuous(): void {
    if (this.ctx === null) return;
    const now = this.ctx.currentTime;
    this.tyreLoop?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.turboOsc?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.nitrousLoop?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.crankVoice?.gain.gain.setTargetAtTime(0, now, 0.02);
  }

  /** Lazily construct the fixed pooled Web Audio graph once the AudioContext is unlocked. */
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

    const noiseBuffer = buildNoiseBuffer(ctx);

    const makeNoiseLoop = (
      type: BiquadFilterType,
      freq: number,
      q: number,
    ): NoiseLoop => {
      const source = ctx.createBufferSource();
      source.buffer = noiseBuffer;
      source.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.setValueAtTime(freq, ctx.currentTime);
      filter.Q.setValueAtTime(q, ctx.currentTime);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      source.connect(filter);
      filter.connect(gain);
      gain.connect(bus);
      source.start();
      return { source, filter, gain };
    };

    const makeToneVoice = (
      oscType: OscillatorType,
      freq: number,
      filterType: BiquadFilterType,
      filterFreq: number,
    ): ToneVoice => {
      const osc = ctx.createOscillator();
      osc.type = oscType;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(bus);
      osc.start();
      return { osc, filter, gain };
    };

    this.tyreLoop = makeNoiseLoop('bandpass', 1200, 4.5);
    this.turboOsc = makeToneVoice('sine', 1800, 'highpass', 1400);
    this.nitrousLoop = makeNoiseLoop('bandpass', 3200, 2.0);
    this.crankVoice = makeToneVoice('sawtooth', 52, 'lowpass', 240);

    this.impactTone = makeToneVoice('triangle', 100, 'lowpass', 340);
    this.impactNoise = makeNoiseLoop('bandpass', 850, 1.4);
    this.shiftTone = makeToneVoice('triangle', 180, 'lowpass', 520);
    this.shiftNoise = makeNoiseLoop('bandpass', 1300, 2.2);
    this.bovNoise = makeNoiseLoop('bandpass', 2200, 3.2);
    this.carstasyToneA = makeToneVoice('triangle', 523.25, 'lowpass', 2800);
    this.carstasyToneB = makeToneVoice('sine', 783.99, 'lowpass', 3200);
    this.carstasyPop = makeNoiseLoop('bandpass', 720, 1.8);

    return true;
  }
}
