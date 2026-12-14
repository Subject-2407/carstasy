/**
 * Sample-first pooled Web Audio driving SFX.
 *
 * Uses real CC0 recordings loaded via `assets/audio/sfx/manifest.json` (real engine
 * start/stop, machined steel shift click & clunk, real Carstasy steel lock-in latch,
 * real gravel & tire scrub loops, real pressurized gust air for Carstasy surge) and
 * pairs them with restrained, fixed-graph Web Audio DSP envelopes so every sound feels
 * organic and physical — never robotic — while still degrading gracefully when run
 * without preloaded audio buffers.
 *
 * Every channel reads part-resolved parameters (`gain`, `pitchScale`, `brightnessHz`,
 * `profile`) from `ResolvedVehicle.audio` plus `TransmissionType` and `SurfaceType`.
 */

import type Phaser from 'phaser';
import { SurfaceType } from '@carstasy/shared-types';
import type { TransmissionType } from '@carstasy/shared-types';
import { clamp01 } from '@carstasy/utilities';
import {
  CrossfadeLoopPool,
  SampleOneShotPool,
  createSampleLoop,
  getDecodedSfxBuffer,
  getWebAudioContext,
} from './sample-audio.js';
import type { SampleLoopNode } from './sample-audio.js';

/** Multi-variant clip collections (add new clips in audio-forge without touching engine logic). */
const SHIFT_SHORT_CLIPS = ['shift_short_01', 'shift_short_02', 'shift_short_03'] as const;
const SHIFT_LONG_CLIPS = ['shift_long_01', 'shift_long_02', 'shift_long_03'] as const;
const TYRE_SKID_CLIPS = ['tyre_skid_01', 'tyre_skid_02', 'tyre_skid_03', 'tyre_skid_04'] as const;
const CRASH_CLIPS = ['crash_01', 'crash_02', 'crash_03'] as const;

/** Upshift grades that play escalating aerodynamic car-swift feedback (Bad, Normal, RevMatch excluded). */
export type ShiftFeedbackGrade = 'good' | 'perfect' | 'carstasy';

interface ShiftGradeFeedbackProfile {
  clipId: string;
  /** Playback gain (calibrated 30% softer so the swift accents the car cleanly). */
  gain: number;
  /** Base playback rate. */
  rate: number;
  /** Smooth fade-in swell duration in seconds (no abrupt onset). */
  fadeInS: number;
  /** Smooth fade-out tail duration in seconds. */
  fadeOutS: number;
  /** Gentle onset offset in seconds so the swift glides out of the gear throw. */
  delayS: number;
}

/** Data-driven escalating swift feedback profiles per positive upshift grade. */
const SHIFT_GRADE_FEEDBACK: Readonly<Record<ShiftFeedbackGrade, ShiftGradeFeedbackProfile>> = {
  good: {
    clipId: 'shift_grade_good',
    gain: 1.5,
    rate: 1.0,
    fadeInS: 0.015,
    fadeOutS: 0.16,
    delayS: 0,
  },
  perfect: {
    clipId: 'shift_grade_perfect',
    gain: 1.5,
    rate: 1.02,
    fadeInS: 0.018,
    fadeOutS: 0.18,
    delayS: 0,
  },
  carstasy: {
    clipId: 'shift_grade_carstasy',
    gain: 1.5,
    rate: 1.04,
    fadeInS: 0.015,
    fadeOutS: 0.2,
    delayS: 0,
  },
};

/** Minimal per-family shaping slice read from `ResolvedAudioFamily`. */
export interface FamilyAudioParams {
  gain: number;
  pitchScale: number;
  brightnessHz: number;
  profile: string;
  profiles: readonly string[];
  bankId: string;
}

export type ShiftDirection = 'up' | 'down' | 'neutral' | 'reverse';

export interface ShiftSfxOptions {
  direction: ShiftDirection;
  crunched: boolean;
  transmissionType: TransmissionType;
  transmission: FamilyAudioParams;
  exhaust: FamilyAudioParams;
  /** `0..1` driver throttle during shift (drives upshift torque-cut exhaust thump). */
  throttle: number;
  /** True when a manual downshift landed a clean rev-match. */
  revMatched?: boolean;
}

export interface ContinuousSfxInput {
  /** `0..1` overall tyre slip / skid intensity (wheelspin, lockup, or drift). */
  tyreIntensity: number;
  /** `0..1` sideways drift / handbrake / turnaround intensity. */
  driftIntensity: number;
  /** `0..1` tyre-to-road slip speed factor (`0` standstill, `1` high-speed slide/spin). */
  tyreSlipSpeed: number;
  /** True when tyres are locked under braking rather than spinning under power/drift. */
  brakeLockup: boolean;
  /** Current road surface (asphalt stick-slip, wet spray, loose gravel scrub, ice scrape). */
  surface: SurfaceType;
  /** `0..1` turbo/supercharger boost ratio (`boostBar / peakBoostBar`). */
  turboRatio: number;
  /** `0..1` normalized road speed (`|velocityMs| / 50`) for driveline, drift & brake voices. */
  speedRatio: number;
  /** `0..1` normalized engine RPM (`rpm / redlineRpm`) for blower, driveline & Carstasy surge. */
  rpmRatio: number;
  /** `0..1` effective throttle for load-coupled gear whine & Carstasy airflow. */
  throttle: number;
  /** `0..1` brake pedal work while rolling. */
  brakeIntensity: number;
  /** `0..1` active Carstasy surge state strength (`> 0` while `carstasyRewardSeconds > 0`). */
  carstasyActiveRatio: number;
  /** Whether the engine is currently running. */
  engineRunning: boolean;
  /** Whether nitrous is actively flowing. */
  nitrousActive: boolean;
  /** Whether the starter motor is currently cranking a stopped engine. */
  cranking: boolean;
  /** Part-resolved audio parameters per family. */
  families: {
    engine: FamilyAudioParams;
    exhaust: FamilyAudioParams;
    tyre: FamilyAudioParams;
    turbo: FamilyAudioParams;
    transmission: FamilyAudioParams;
    brake: FamilyAudioParams;
    nitrous: FamilyAudioParams;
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

function isLooseSurface(surface: SurfaceType): boolean {
  return (
    surface === SurfaceType.Dirt ||
    surface === SurfaceType.Mud ||
    surface === SurfaceType.Grass
  );
}

/** Generate one reusable 2-second mono white-noise buffer for filtered bursts & fallbacks. */
function buildNoiseBuffer(ctx: AudioContext): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * 2));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let seed = 0x12345678;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = seed / 0x7fffffff - 1;
  }
  return buffer;
}

export class DrivingSfx {
  private readonly scene: Phaser.Scene;
  private readonly oneShots: SampleOneShotPool;
  private ctx: AudioContext | null = null;
  private masterBus: GainNode | null = null;
  private masterLevel = 0.85;
  private destroyed = false;

  // Continuous channels — real sample-backed tyre skid (randomized crossfade pool), road glide & gravel
  private tyreSkidPool: CrossfadeLoopPool | null = null;
  private tyreGravelSample: SampleLoopNode | null = null;
  private roadGlideSample: SampleLoopNode | null = null;
  private tyreRumble: NoiseLoop | null = null;
  private tyreSquealA: ToneVoice | null = null;
  private tyreSquealB: ToneVoice | null = null;
  private tyreChatterPhase = 0;

  // Continuous channels — driveline, induction, brakes, nitrous, starter, Carstasy state bed
  private turboSpoolSample: SampleLoopNode | null = null;
  private turboOsc: ToneVoice | null = null;
  private blowerHarmonic: ToneVoice | null = null;
  private gearWhineA: ToneVoice | null = null;
  private gearWhineB: ToneVoice | null = null;
  private brakeScrub: NoiseLoop | null = null;
  private brakeSqueal: ToneVoice | null = null;
  private nitrousLoop: NoiseLoop | null = null;
  private crankVoice: ToneVoice | null = null;
  private crankPhase = 0;
  private carstasyBedAir: SampleLoopNode | null = null;
  private carstasyBedTone: ToneVoice | null = null;

  // Fixed reusable transient voices (accents & procedural fallbacks)
  private impactTone: ToneVoice | null = null;
  private impactNoise: NoiseLoop | null = null;
  private shiftLinkage: ToneVoice | null = null;
  private shiftLockTone: ToneVoice | null = null;
  private shiftMetal: NoiseLoop | null = null;
  private shiftExhaustCut: NoiseLoop | null = null;
  private bovNoise: NoiseLoop | null = null;
  private overrunTone: ToneVoice | null = null;
  private overrunNoise: NoiseLoop | null = null;
  private carstasyThump: ToneVoice | null = null;
  private carstasyPop: NoiseLoop | null = null;

  /** Prevents the procedural crank buzz from doubling over a real engine_start recording. */
  private engineStartSampleLockS = 0;

  constructor(scene: Phaser.Scene) {
    this.scene = scene;
    this.oneShots = new SampleOneShotPool(scene, 12);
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
    const dt = Math.max(0, Math.min(0.1, deltaSeconds));
    const { tyre, turbo, transmission, brake, nitrous, engine } = input.families;

    if (this.engineStartSampleLockS > 0) {
      this.engineStartSampleLockS = Math.max(0, this.engineStartSampleLockS - dt);
    }

    // 1. Sample-first stick-slip tyre slip, burnout, brake lockup & drift + continuous road rolling glide
    this.updateTyreChannels(input, tyre, dt, now);
    this.updateRoadGlideChannel(input, tyre, now);

    // 2. Forced induction: real CC0 turbo spool loop (or twin-screw supercharger whine)
    const turboActive = turbo.gain > 0.01 && input.turboRatio > 0.04;
    const isSupercharger =
      turbo.profiles.includes('blower_whine') || turbo.profile.includes('blower');
    const isTwinTurbo =
      turbo.profiles.includes('spool_twin') || turbo.profile.includes('spool_twin');
    if (this.turboSpoolSample !== null) {
      const ratio = clamp01(input.turboRatio);
      const pitch = Math.min(1.5, Math.max(0.7, turbo.pitchScale));
      const useRealTurbo = turboActive && !isSupercharger && this.turboSpoolSample.isRealSample;
      const sampleLevel = useRealTurbo
        ? Math.pow(ratio - 0.04, 0.85) * Math.min(1.5, turbo.gain) * 0.24
        : 0;
      const sampleRate = (0.72 + ratio * 0.85) * pitch;
      this.turboSpoolSample.source.playbackRate.setTargetAtTime(
        Math.min(2.1, Math.max(0.55, sampleRate)),
        now,
        0.04,
      );
      this.turboSpoolSample.filter.frequency.setTargetAtTime(
        Math.min(turbo.brightnessHz, (1600 + ratio * 5200) * pitch),
        now,
        0.04,
      );
      this.turboSpoolSample.gain.gain.setTargetAtTime(sampleLevel, now, 0.035);
    }
    if (this.turboOsc !== null) {
      const ratio = clamp01(input.turboRatio);
      const pitch = Math.min(1.5, Math.max(0.7, turbo.pitchScale));
      const hasRealTurbo = this.turboSpoolSample?.isRealSample === true;
      // Supercharger uses full harmonic whine; real turbo uses subtle whistle support or twin detune
      const weight = isSupercharger ? 0.075 : hasRealTurbo ? (isTwinTurbo ? 0.028 : 0.016) : 0.055;
      const level = turboActive ? (ratio - 0.04) * Math.min(1.4, turbo.gain) * weight : 0;
      const freq = isSupercharger
        ? (680 + input.rpmRatio * 2100 + ratio * 650) * pitch
        : (1550 + ratio * 2800) * pitch * (isTwinTurbo ? 1.07 : 1);
      this.turboOsc.osc.frequency.setTargetAtTime(Math.min(turbo.brightnessHz, freq), now, 0.035);
      this.turboOsc.filter.frequency.setTargetAtTime(
        Math.min(turbo.brightnessHz, 1200 + ratio * 4500),
        now,
        0.04,
      );
      this.turboOsc.gain.gain.setTargetAtTime(level, now, 0.035);
    }
    if (this.blowerHarmonic !== null) {
      const ratio = clamp01(input.turboRatio);
      const pitch = Math.min(1.5, Math.max(0.7, turbo.pitchScale));
      const level =
        turboActive && isSupercharger
          ? (ratio - 0.04) * Math.min(1.4, turbo.gain) * 0.042
          : 0;
      const freq = (1360 + input.rpmRatio * 4200 + ratio * 1200) * pitch;
      this.blowerHarmonic.osc.frequency.setTargetAtTime(Math.min(turbo.brightnessHz, freq), now, 0.035);
      this.blowerHarmonic.gain.gain.setTargetAtTime(level, now, 0.035);
    }

    // 3. Transmission gear whine (silent on stock helical/AT; rises on close-ratio / sequential)
    if (this.gearWhineA !== null && this.gearWhineB !== null) {
      const straightCutFactor = clamp01((transmission.brightnessHz - 3400) / 4800);
      const speed = clamp01(input.speedRatio);
      const load = 0.35 + 0.65 * clamp01(input.throttle);
      const active = straightCutFactor > 0.02 && speed > 0.03 && input.engineRunning;
      const baseLevel = active
        ? straightCutFactor * Math.min(1.2, transmission.gain) * Math.pow(speed, 0.85) * load * 0.04
        : 0;
      const pitch = Math.min(1.5, Math.max(0.8, transmission.pitchScale));
      const freqA = (420 + speed * 1450 + input.rpmRatio * 340) * pitch;
      const freqB = freqA * 1.5;

      this.gearWhineA.osc.frequency.setTargetAtTime(freqA, now, 0.03);
      this.gearWhineA.filter.frequency.setTargetAtTime(
        Math.min(transmission.brightnessHz, freqA * 2.2),
        now,
        0.04,
      );
      this.gearWhineA.gain.gain.setTargetAtTime(baseLevel, now, 0.03);

      this.gearWhineB.osc.frequency.setTargetAtTime(freqB, now, 0.03);
      this.gearWhineB.filter.frequency.setTargetAtTime(
        Math.min(transmission.brightnessHz, freqB * 1.8),
        now,
        0.04,
      );
      this.gearWhineB.gain.gain.setTargetAtTime(baseLevel * 0.38, now, 0.03);
    }

    // 4. Brake rotor scrub + sport/carbon pad squeal
    if (this.brakeScrub !== null && this.brakeSqueal !== null) {
      const braking = clamp01(input.brakeIntensity);
      const speed = clamp01(input.speedRatio * 2.5);
      const rolling = speed > 0.04 && braking > 0.05;
      const brakeGain = Math.min(1.2, Math.max(0, brake.gain));
      const pitch = Math.min(1.45, Math.max(0.8, brake.pitchScale));

      const scrubLevel = rolling ? braking * speed * brakeGain * 0.07 : 0;
      this.brakeScrub.filter.frequency.setTargetAtTime(
        Math.min(brake.brightnessHz, (520 + speed * 380) * pitch),
        now,
        0.03,
      );
      this.brakeScrub.gain.gain.setTargetAtTime(scrubLevel, now, 0.03);

      const aggressivePad = clamp01((brake.brightnessHz - 6200) / 2800);
      const squealLevel =
        rolling && aggressivePad > 0.05
          ? aggressivePad * braking * Math.min(1, speed * 1.4) * brakeGain * 0.018
          : 0;
      const squealFreq = Math.min(brake.brightnessHz, (2650 + braking * 520) * pitch);
      this.brakeSqueal.osc.frequency.setTargetAtTime(squealFreq, now, 0.035);
      this.brakeSqueal.gain.gain.setTargetAtTime(squealLevel, now, 0.04);
    }

    // 5. Sustained Carstasy State surge bed (real filtered rush air + restrained harmonic resonance)
    this.updateCarstasyStateBed(input, now);

    // 6. Nitrous hiss
    if (this.nitrousLoop !== null) {
      const level =
        input.nitrousActive && nitrous.gain > 0.01 ? Math.min(1.4, nitrous.gain) * 0.14 : 0;
      this.nitrousLoop.gain.gain.setTargetAtTime(level, now, 0.02);
    }

    // 7. Starter crank fallback (suppressed while real engine_start sample is playing)
    if (this.crankVoice !== null) {
      if (input.cranking && this.engineStartSampleLockS <= 0) {
        const pitch = Math.min(1.3, Math.max(0.7, engine.pitchScale));
        this.crankPhase += dt * (6.8 * pitch) * Math.PI * 2;
        const pulse = 0.55 + 0.45 * Math.sin(this.crankPhase);
        this.crankVoice.osc.frequency.setTargetAtTime((48 + pulse * 14) * pitch, now, 0.015);
        this.crankVoice.gain.gain.setTargetAtTime(0.08 * pulse, now, 0.015);
      } else {
        this.crankPhase = 0;
        this.crankVoice.gain.gain.setTargetAtTime(0, now, 0.02);
      }
    }
  }

  private resolveIgnitionStartProfile(
    enginePitch: number,
    engineGain: number,
    sampleKeyOverride?: string,
  ): {
    rate: number;
    gain: number;
    keyGain: number;
    startClipKey: string;
    startDurationS: number;
    crankBodyS: number;
  } {
    const rate =
      sampleKeyOverride !== undefined
        ? Math.min(1.15, Math.max(0.85, 0.92 + enginePitch * 0.08))
        : Math.min(1.25, Math.max(0.76, enginePitch));
    const gain = Math.min(1.22, Math.max(0.72, engineGain * 0.96));
    const keyGain = Math.min(0.65, Math.max(0.42, engineGain * 0.53));
    const startClipKey =
      sampleKeyOverride !== undefined && getDecodedSfxBuffer(this.scene, sampleKeyOverride) !== null
        ? sampleKeyOverride
        : 'engine_start';
    const startBuf = getDecodedSfxBuffer(this.scene, startClipKey);
    const startDurationS = startBuf !== null ? startBuf.duration / rate : 1.5;
    const crankBodyS = Math.min(0.65, startDurationS * 0.38);
    return { rate, gain, keyGain, startClipKey, startDurationS, crankBodyS };
  }

  /**
   * Play the original ignition key sound (`key_on_01.wav`) first, then the engine-specific
   * ignition crank + fire-up (`start_01.wav` / `engine_start`) right after the key finishes.
   * Returns `{ holdSeconds, fadeInSeconds }` so `VehicleAudio` keeps continuous engine/rev
   * stems strictly silent during `key_on` + starter crank, then smoothly equal-power
   * crossfades them in across the tail of `engine_start`.
   */
  triggerEngineStart(
    enginePitch = 1,
    engineGain = 1,
    sampleKeyOverride?: string,
  ): { holdSeconds: number; fadeInSeconds: number; totalSeconds: number } {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) {
      return { holdSeconds: 0, fadeInSeconds: 0, totalSeconds: 0 };
    }
    const ctx = this.ctx!;
    const bus = this.masterBus!;
    const { rate, gain, keyGain, startClipKey, startDurationS, crankBodyS } =
      this.resolveIgnitionStartProfile(enginePitch, engineGain, sampleKeyOverride);

    // 1. Ignition key sound right at t = 0 (skip if a crank attempt just played it)
    let crankDelayS = 0;
    if (this.engineStartSampleLockS <= 0.05) {
      const playedKey = this.oneShots.play(ctx, bus, 'key_on', {
        gain: keyGain,
        rate: 1.0,
      });
      const keyBuf = playedKey ? getDecodedSfxBuffer(this.scene, 'key_on') : null;
      crankDelayS = keyBuf !== null ? keyBuf.duration : playedKey ? 0.62 : 0;
    }

    // 2. Engine starter crank + catch immediately after the key sound finishes, then tight handoff
    const tailCrossfadeS = Math.min(0.5, Math.max(0.28, startDurationS - crankBodyS));
    const played = this.oneShots.play(ctx, bus, startClipKey, {
      gain,
      rate,
      delayS: crankDelayS,
      fadeOutS: Math.max(tailCrossfadeS, startDurationS - crankBodyS),
    });

    if (!played) {
      return { holdSeconds: crankDelayS, fadeInSeconds: 0.15, totalSeconds: crankDelayS + 0.15 };
    }

    this.engineStartSampleLockS = crankDelayS + startDurationS;
    return {
      holdSeconds: crankDelayS + crankBodyS,
      fadeInSeconds: tailCrossfadeS,
      totalSeconds: crankDelayS + startDurationS,
    };
  }

  /**
   * Play ignition key-on (`key_on_01.wav`) followed by ONLY the starter-crank portion of
   * `engine_start` (truncated before fire-up) when a damaged/malfunctioned engine cranks
   * without immediately catching. Returns the total cooldown duration in seconds so rapid
   * key spam never overlaps the audio.
   */
  triggerEngineCrank(
    enginePitch = 1,
    engineGain = 1,
    sampleKeyOverride?: string,
  ): number {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) {
      return 0.75;
    }
    const ctx = this.ctx!;
    const bus = this.masterBus!;
    const { rate, gain, keyGain, startClipKey, crankBodyS } =
      this.resolveIgnitionStartProfile(enginePitch, engineGain, sampleKeyOverride);

    const playedKey = this.oneShots.play(ctx, bus, 'key_on', {
      gain: keyGain,
      rate: 1.0,
    });
    const keyBuf = playedKey ? getDecodedSfxBuffer(this.scene, 'key_on') : null;
    const crankDelayS = keyBuf !== null ? keyBuf.duration : playedKey ? 0.62 : 0;

    // Truncate right before the engine catch so a failed crank sounds like starter turnover only.
    const crankOnlyS = Math.max(0.45, crankBodyS);
    const playedCrank = this.oneShots.play(ctx, bus, startClipKey, {
      gain: gain * 0.92,
      rate: rate * 0.94,
      delayS: crankDelayS,
      maxDurationS: crankOnlyS,
      fadeOutS: Math.min(0.16, crankOnlyS * 0.35),
    });

    const lockS = playedCrank ? crankDelayS + crankOnlyS : crankDelayS + 0.45;
    this.engineStartSampleLockS = Math.max(this.engineStartSampleLockS, lockS);
    // Add a short cooldown buffer so spamming G waits cleanly for the crank to finish.
    return lockS + 0.18;
  }

  /**
   * Play real car engine key-off wind-down (`engine_stop_01.wav`), full-bandwidth & crisp.
   * Returns the effective playback duration in seconds so callers can keep the engine stems
   * audible until the key-off clip finishes.
   */
  triggerEngineStop(enginePitch = 1, engineGain = 1): number {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return 0;
    const rate = Math.min(1.22, Math.max(0.78, enginePitch));
    const gain = Math.min(1.25, Math.max(0.78, engineGain * 1.05));
    const played = this.oneShots.play(this.ctx!, this.masterBus!, 'engine_stop', {
      gain,
      rate,
    });
    if (!played) return 0;
    const buffer = getDecodedSfxBuffer(this.scene, 'engine_stop');
    return buffer !== null ? buffer.duration / rate : 0;
  }

  /**
   * Play smooth, escalating aerodynamic car-swift feedback for positive upshift grades
   * (`good` -> `perfect` -> `carstasy`). `bad`, `normal`, and `rev_match` are excluded.
   */
  triggerShiftGradeFeedback(grade: ShiftFeedbackGrade, transmissionPitch = 1): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const profile = SHIFT_GRADE_FEEDBACK[grade];
    const pitch = Math.min(1.12, Math.max(0.92, 0.96 + (transmissionPitch - 1) * 0.25));
    this.oneShots.play(this.ctx!, this.masterBus!, profile.clipId, {
      gain: profile.gain,
      rate: profile.rate * pitch,
      pitchJitter: 0.02,
      delayS: profile.delayS,
      fadeInS: profile.fadeInS,
      fadeOutS: profile.fadeOutS,
    });
  }

  /**
   * Play the Carstasy state ignition feedback: smooth peak-tier aerodynamic speed swift
   * (`shift_grade_carstasy_01.wav`) with no abrupt mechanical/thump kick.
   */
  triggerCarstasy(_exhaustGain = 0.8, _exhaustBrightnessHz = 2600, transmissionPitch = 1): void {
    this.triggerShiftGradeFeedback('carstasy', transmissionPitch);
  }

  /**
   * Play a real two-stage mechanical gear change (`shift_click_01.wav` + `shift_clunk_01.wav`)
   * tailored to `TransmissionType`, shift direction, rev-match, and crunch state.
   */
  triggerShift(options: ShiftSfxOptions): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const bus = this.masterBus!;
    const now = ctx.currentTime;

    const { direction, crunched, transmissionType, transmission, exhaust, throttle, revMatched } =
      options;
    const gainScale = Math.min(1.45, Math.max(0.62, 0.72 + transmission.gain * 0.6));
    const pitch = Math.min(1.35, Math.max(0.82, transmission.pitchScale));

    if (crunched) {
      // Clutchless crunch: metallic double-clack + harsh gear-teeth grind
      this.oneShots.play(ctx, bus, 'shift_clunk', {
        gain: 0.86 * gainScale,
        rate: 1.25 * pitch,
        cutoffHz: 8000,
      });
      if (this.shiftLockTone !== null) {
        const { osc, filter, gain } = this.shiftLockTone;
        osc.type = 'sawtooth';
        osc.frequency.cancelScheduledValues(now);
        osc.frequency.setValueAtTime(140 * pitch, now);
        osc.frequency.linearRampToValueAtTime(240 * pitch, now + 0.055);
        osc.frequency.linearRampToValueAtTime(125 * pitch, now + 0.11);
        osc.frequency.linearRampToValueAtTime(190 * pitch, now + 0.155);
        filter.frequency.setValueAtTime(1550, now);
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.2 * gainScale, now + 0.01);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
        gain.gain.setValueAtTime(0, now + 0.175);
      }
      if (this.shiftMetal !== null) {
        const { filter, gain } = this.shiftMetal;
        filter.frequency.cancelScheduledValues(now);
        filter.frequency.setValueAtTime(2100 * pitch, now);
        filter.frequency.linearRampToValueAtTime(1350 * pitch, now + 0.15);
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(0.2 * gainScale, now + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.165);
        gain.gain.setValueAtTime(0, now + 0.17);
      }
      return;
    }

    const isSequential = transmissionType === 'sequential';
    const isDct = transmissionType === 'dual_clutch';
    const isAuto = transmissionType === 'automatic';
    const isDown = direction === 'down';
    const isReverse = direction === 'reverse';

    const stageDelayS = isDct ? 0.018 : isSequential ? 0.024 : isAuto ? 0.026 : 0.042;
    const mechanicalWeight = isSequential ? 1.28 : isDct ? 1.05 : isAuto ? 0.68 : 1.0;
    const dirPitch = isDown ? 0.93 : isReverse ? 0.85 : 1.04;
    const cutoff = Math.min(10000, Math.max(2200, transmission.brightnessHz * 1.15));

    // Real recorded gear shift collection: choose short vs. long throw naturally by transmission & driver action
    const useShortThrow =
      isDct ||
      isSequential ||
      isAuto ||
      (direction === 'up' && (throttle > 0.55 || pitch > 1.05));
    const primaryPoolKey = useShortThrow ? 'shift_short' : 'shift_long';
    const primaryPool = useShortThrow ? SHIFT_SHORT_CLIPS : SHIFT_LONG_CLIPS;
    const secondaryPool = useShortThrow ? SHIFT_LONG_CLIPS : SHIFT_SHORT_CLIPS;
    const shiftRate =
      (isDct ? 1.12 : isSequential ? 1.06 : isAuto ? 0.96 : 1.0) * pitch * dirPitch;
    const shiftGain = Math.min(
      2.33,
      (revMatched ? 2.13 : 1.94) * gainScale * mechanicalWeight,
    );

    const playedRealShift =
      this.oneShots.playRandom(ctx, bus, primaryPoolKey, primaryPool, {
        gain: shiftGain,
        rate: shiftRate,
        pitchJitter: 0.035,
      }) ||
      this.oneShots.playRandom(ctx, bus, 'shift_alt', secondaryPool, {
        gain: shiftGain,
        rate: shiftRate,
        pitchJitter: 0.035,
      });

    // Fallback to legacy two-stage steel click + clunk if the real gear-shift clips are not cached
    const playedClick =
      playedRealShift ||
      this.oneShots.play(ctx, bus, 'shift_click', {
        gain: 0.62 * gainScale * mechanicalWeight,
        rate: (isDct ? 1.18 : isSequential ? 1.08 : isAuto ? 0.96 : 1.0) * pitch * dirPitch,
      });
    const playedClunk =
      playedRealShift ||
      this.oneShots.play(ctx, bus, 'shift_clunk', {
        gain: (revMatched ? 0.86 : 0.7) * gainScale * mechanicalWeight,
        rate: (isSequential ? 1.12 : isDct ? 1.16 : isAuto ? 0.92 : 0.98) * pitch * dirPitch,
        ...(isAuto ? { cutoffHz: 7200 } : {}),
        delayS: stageDelayS,
      });

    // Procedural fallback only if real samples are absent from cache
    if (!playedClick && this.shiftLinkage !== null) {
      const { osc, filter, gain } = this.shiftLinkage;
      const baseHz = 1180 * pitch * dirPitch;
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(baseHz, now);
      osc.frequency.exponentialRampToValueAtTime(baseHz * 0.65, now + 0.022);
      filter.frequency.setValueAtTime(cutoff, now);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.09 * gainScale * mechanicalWeight, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.024);
      gain.gain.setValueAtTime(0, now + 0.026);
    }
    if (!playedClunk && this.shiftLockTone !== null) {
      const { osc, filter, gain } = this.shiftLockTone;
      const lockTime = now + stageDelayS;
      osc.type = 'triangle';
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(185 * pitch * dirPitch, lockTime);
      osc.frequency.exponentialRampToValueAtTime(76 * pitch, lockTime + 0.055);
      filter.frequency.setValueAtTime(520 * pitch, lockTime);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.setValueAtTime(0.0001, lockTime);
      gain.gain.linearRampToValueAtTime(0.15 * gainScale * mechanicalWeight, lockTime + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, lockTime + 0.068);
      gain.gain.setValueAtTime(0, lockTime + 0.072);
    }

    // Stage 3: High-throttle upshift torque-cut exhaust thump/brap
    if (this.shiftExhaustCut !== null && direction === 'up' && throttle > 0.42) {
      const exhaustFactor = clamp01((exhaust.brightnessHz - 1400) / 5600);
      const cutStrength =
        (isDct ? 0.18 : isSequential ? 0.2 : isAuto ? 0.07 : 0.1) *
        (0.45 + 0.55 * exhaustFactor) *
        Math.min(1.4, Math.max(0.5, exhaust.gain)) *
        throttle;

      if (cutStrength > 0.025) {
        const cutTime = now + stageDelayS * 0.6;
        const { filter, gain } = this.shiftExhaustCut;
        filter.frequency.cancelScheduledValues(now);
        filter.frequency.setValueAtTime(
          Math.min(exhaust.brightnessHz, 680 + exhaustFactor * 520),
          cutTime,
        );
        filter.frequency.exponentialRampToValueAtTime(165, cutTime + 0.075);
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.setValueAtTime(0.0001, cutTime);
        gain.gain.linearRampToValueAtTime(cutStrength, cutTime + 0.007);
        gain.gain.exponentialRampToValueAtTime(0.0001, cutTime + 0.085);
        gain.gain.setValueAtTime(0, cutTime + 0.09);
      }
    }
  }

  /** Play a crisp mechanical synchro-bite accent when a manual downshift lands a rev-match. */
  triggerRevMatch(transmissionPitch = 1, exhaustGain = 0.8, exhaustBrightnessHz = 2600): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const bus = this.masterBus!;
    const now = ctx.currentTime;
    const pitch = Math.min(1.3, Math.max(0.8, transmissionPitch));

    this.oneShots.play(ctx, bus, 'shift_click', {
      gain: 0.46,
      rate: 1.15 * pitch,
      cutoffHz: 8500,
    });

    if (this.shiftExhaustCut !== null) {
      const { filter, gain } = this.shiftExhaustCut;
      const barkScale = Math.min(1.35, Math.max(0.5, exhaustGain));
      filter.frequency.cancelScheduledValues(now);
      filter.frequency.setValueAtTime(Math.min(exhaustBrightnessHz, 780), now);
      filter.frequency.exponentialRampToValueAtTime(220, now + 0.065);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.09 * barkScale, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
      gain.gain.setValueAtTime(0, now + 0.075);
    }
  }

  /**
   * Play an exhaust overrun decel burble / crackle when lifting off at high RPM on a
   * free-flowing exhaust (`intensity` 0..1).
   */
  triggerOverrunPop(intensity: number, exhaustBrightnessHz = 5000, exhaustPitch = 1): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const mag = clamp01(intensity);
    if (mag < 0.08) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const pitch = Math.min(1.35, Math.max(0.75, exhaustPitch));

    if (this.overrunTone !== null) {
      const { osc, filter, gain } = this.overrunTone;
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime(118 * pitch, now);
      osc.frequency.exponentialRampToValueAtTime(52 * pitch, now + 0.07);
      filter.frequency.setValueAtTime(Math.min(exhaustBrightnessHz, 420), now);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.05 + mag * 0.08, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
      gain.gain.setValueAtTime(0, now + 0.09);
    }

    if (this.overrunNoise !== null) {
      const { filter, gain } = this.overrunNoise;
      const topFreq = Math.min(exhaustBrightnessHz, 650 + mag * 900);
      filter.frequency.cancelScheduledValues(now);
      filter.frequency.setValueAtTime(topFreq, now);
      filter.frequency.exponentialRampToValueAtTime(210, now + 0.065);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(0.04 + mag * 0.1, now + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.07);
      gain.gain.setValueAtTime(0, now + 0.075);
    }
  }

  /** Play a real CC0 turbo blow-off valve flutter/psssh scaled by boost ratio and turbo part. */
  triggerBlowOff(boostRatio: number, turboGain = 1, turboPitch = 1): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    if (turboGain <= 0.01) return;
    const ctx = this.ctx!;
    const pitch = Math.min(1.4, Math.max(0.75, turboPitch));

    const playedReal = this.oneShots.play(ctx, this.masterBus!, 'turbo_bov', {
      gain: (0.45 + clamp01(boostRatio) * 0.55) * Math.min(1.3, turboGain),
      rate: pitch,
    });
    if (playedReal || this.bovNoise === null) return;

    const now = ctx.currentTime;
    const strength = (0.075 + clamp01(boostRatio) * 0.15) * Math.min(1.4, turboGain);

    const { filter, gain } = this.bovNoise;
    filter.frequency.cancelScheduledValues(now);
    filter.frequency.setValueAtTime(2550 * pitch, now);
    filter.frequency.exponentialRampToValueAtTime(1020 * pitch, now + 0.24);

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

  /**
   * Play a low mechanical sputter/cough when the engine stalls or dies from damage/impact.
   * Deliberately omits `'engine_stop'` (key-off), which is reserved for intentional key shut-off.
   */
  triggerStall(enginePitch = 1): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    if (this.impactTone === null) return;
    const ctx = this.ctx!;
    const pitch = Math.min(1.3, Math.max(0.7, enginePitch));
    const now = ctx.currentTime;
    const { osc, filter, gain } = this.impactTone;

    osc.type = 'sawtooth';
    osc.frequency.cancelScheduledValues(now);
    osc.frequency.setValueAtTime(84 * pitch, now);
    osc.frequency.exponentialRampToValueAtTime(46 * pitch, now + 0.1);
    osc.frequency.setValueAtTime(58 * pitch, now + 0.12);
    osc.frequency.exponentialRampToValueAtTime(26 * pitch, now + 0.28);
    filter.frequency.setValueAtTime(240, now);

    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.025, now + 0.1);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.13);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.29);
    gain.gain.setValueAtTime(0, now + 0.3);
  }

  /** Play an immediate randomized real car crash impact scaled by severity (`0..1`). */
  triggerCollision(
    severity: number,
    options: { isSide?: boolean; scrapeSpeedMs?: number } = {},
  ): void {
    if (this.destroyed || this.masterLevel <= 0.001 || !this.ensureGraph()) return;
    const ctx = this.ctx!;
    const now = ctx.currentTime;
    const mag = clamp01(severity);
    if (mag < 0.04) return;
    const isSide = options.isSide === true;
    const scrapeFactor = isSide ? clamp01((options.scrapeSpeedMs ?? 0) / 18) : 0;

    const playedRealCrash = this.oneShots.playRandom(ctx, this.masterBus!, 'crash', CRASH_CLIPS, {
      gain: Math.min(1.42, (isSide ? 0.48 : 0.54) + mag * (isSide ? 0.72 : 0.82)),
      rate: (isSide ? 1.04 : 0.94) + mag * 0.14,
      pitchJitter: 0.06,
      ...(mag < 0.45 ? { cutoffHz: (isSide ? 5400 : 4800) + mag * 9000 } : {}),
    });

    if (!playedRealCrash) {
      this.oneShots.play(ctx, this.masterBus!, 'shift_clunk', {
        gain: (0.4 + mag * 0.6) * 0.85,
        rate: (isSide ? 0.8 : 0.65) + mag * 0.2,
        cutoffHz: 2200 + mag * 3500,
      });
    }

    // Restrained physical sub-bass chassis thump underneath the real crash transient
    if (this.impactTone !== null) {
      const { osc, filter, gain } = this.impactTone;
      const thumpScale = playedRealCrash ? 0.55 : 1.0;
      osc.type = 'triangle';
      osc.frequency.cancelScheduledValues(now);
      osc.frequency.setValueAtTime((isSide ? 128 : 110) + mag * 32, now);
      osc.frequency.exponentialRampToValueAtTime(isSide ? 46 : 34, now + 0.15);
      filter.frequency.setValueAtTime(isSide ? 360 : 280, now);
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime((0.14 + mag * 0.2) * thumpScale, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      gain.gain.setValueAtTime(0, now + 0.17);
    }

    // Metallic sheet-metal scrape burst on side-swipes (or noise fallback when no crash sample loaded).
    if ((isSide || !playedRealCrash) && this.impactNoise !== null) {
      const { filter, gain } = this.impactNoise;
      const scrapeHz = isSide ? 1650 + scrapeFactor * 1850 + mag * 650 : 780 + mag * 600;
      const scrapeDur = isSide ? 0.18 + scrapeFactor * 0.24 + mag * 0.08 : 0.14 + mag * 0.08;
      const scrapeGain = isSide
        ? 0.08 + mag * 0.16 + scrapeFactor * 0.14
        : 0.09 + mag * 0.2;
      filter.frequency.cancelScheduledValues(now);
      filter.frequency.setValueAtTime(scrapeHz, now);
      if (isSide) {
        filter.frequency.exponentialRampToValueAtTime(Math.max(600, scrapeHz * 0.55), now + scrapeDur);
      }
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(scrapeGain, now + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + scrapeDur);
      gain.gain.setValueAtTime(0, now + scrapeDur + 0.01);
    }
  }

  destroy(): void {
    this.destroyed = true;
    const stopLoop = (loop: NoiseLoop | SampleLoopNode | null): void => {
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

    this.tyreSkidPool?.destroy();
    stopLoop(this.tyreGravelSample);
    stopLoop(this.roadGlideSample);
    stopLoop(this.tyreRumble);
    stopVoice(this.tyreSquealA);
    stopVoice(this.tyreSquealB);
    stopLoop(this.turboSpoolSample);
    stopVoice(this.turboOsc);
    stopVoice(this.blowerHarmonic);
    stopVoice(this.gearWhineA);
    stopVoice(this.gearWhineB);
    stopLoop(this.brakeScrub);
    stopVoice(this.brakeSqueal);
    stopLoop(this.nitrousLoop);
    stopVoice(this.crankVoice);
    stopLoop(this.carstasyBedAir);
    stopVoice(this.carstasyBedTone);
    stopVoice(this.impactTone);
    stopLoop(this.impactNoise);
    stopVoice(this.shiftLinkage);
    stopVoice(this.shiftLockTone);
    stopLoop(this.shiftMetal);
    stopLoop(this.shiftExhaustCut);
    stopLoop(this.bovNoise);
    stopVoice(this.overrunTone);
    stopLoop(this.overrunNoise);
    stopVoice(this.carstasyThump);
    stopLoop(this.carstasyPop);

    this.masterBus?.disconnect();
    this.tyreSkidPool = null;
    this.tyreGravelSample = null;
    this.roadGlideSample = null;
    this.tyreRumble = null;
    this.tyreSquealA = null;
    this.tyreSquealB = null;
    this.turboSpoolSample = null;
    this.turboOsc = null;
    this.blowerHarmonic = null;
    this.gearWhineA = null;
    this.gearWhineB = null;
    this.brakeScrub = null;
    this.brakeSqueal = null;
    this.nitrousLoop = null;
    this.crankVoice = null;
    this.carstasyBedAir = null;
    this.carstasyBedTone = null;
    this.impactTone = null;
    this.impactNoise = null;
    this.shiftLinkage = null;
    this.shiftLockTone = null;
    this.shiftMetal = null;
    this.shiftExhaustCut = null;
    this.bovNoise = null;
    this.overrunTone = null;
    this.overrunNoise = null;
    this.carstasyThump = null;
    this.carstasyPop = null;
    this.masterBus = null;
    this.ctx = null;
  }

  // -------------------------------------------------------------------------
  // Continuous subsystem updates
  // -------------------------------------------------------------------------

  private updateTyreChannels(
    input: ContinuousSfxInput,
    tyre: FamilyAudioParams,
    dt: number,
    now: number,
  ): void {
    const slip = clamp01(input.tyreIntensity);
    const drift = clamp01(input.driftIntensity);
    const combined = Math.max(slip, drift);
    const slipSpeed = clamp01(input.tyreSlipSpeed);
    const tyreGain = Math.min(1.5, Math.max(0.25, tyre.gain));
    const pitch = Math.min(1.4, Math.max(0.75, tyre.pitchScale));

    const loose = isLooseSurface(input.surface);
    const wet = input.surface === SurfaceType.WetAsphalt;
    const ice = input.surface === SurfaceType.Ice;

    if (combined > 0.02) {
      this.tyreChatterPhase += dt * (18 + slipSpeed * 16) * Math.PI * 2;
    } else {
      this.tyreChatterPhase = 0;
    }
    const chatterA = Math.sin(this.tyreChatterPhase);
    const chatterB = Math.sin(this.tyreChatterPhase * 1.63 + 0.8);
    const ampMod = 0.86 + 0.14 * (0.65 * chatterA + 0.35 * chatterB);

    // A. Real recorded gravel/loose-surface tire loop (dirt, mud, grass — full-range crunch)
    if (this.tyreGravelSample !== null) {
      const gravelLevel =
        loose && combined > 0.03 ? Math.pow(combined, 0.78) * tyreGain * 0.78 * ampMod : 0;
      const gravelRate = (0.82 + slipSpeed * 0.55) * pitch;
      this.tyreGravelSample.source.playbackRate.setTargetAtTime(gravelRate, now, 0.04);
      this.tyreGravelSample.filter.frequency.setTargetAtTime(
        Math.max(4800, Math.min(14000, (5500 + slipSpeed * 5500) * pitch)),
        now,
        0.04,
      );
      this.tyreGravelSample.gain.gain.setTargetAtTime(gravelLevel, now, 0.03);
    }

    // B. Real recorded racing tyre screech pool (4 randomized segments with smooth equal-power crossfades)
    if (this.tyreSkidPool !== null) {
      const pavedWeight = loose ? 0 : ice ? 0.95 : wet ? 1.35 : 1.95;
      const skidLevel =
        !loose && combined > 0.03
          ? Math.pow(combined, 0.65) * tyreGain * pavedWeight * ampMod
          : 0;
      const skidRate =
        (input.brakeLockup ? 0.74 : 0.78 + drift * 0.1) * (0.88 + slipSpeed * 0.28) * pitch;
      const skidCutoff = wet
        ? (6800 + slipSpeed * 4500) * pitch
        : ice
          ? (7800 + slipSpeed * 3500) * pitch
          : (7200 + slipSpeed * 5200 + drift * 2200) * pitch;
      this.tyreSkidPool.update(dt, now, {
        level: skidLevel,
        rate: Math.min(1.3, Math.max(0.58, skidRate)),
        cutoffHz: Math.min(16500, Math.max(4800, skidCutoff)),
      });
    }

    // C. Fallback stick-slip rubber resonance (muted to whisper-level when real racing skid recordings are active)
    const realSkidActive = this.tyreSkidPool?.isRealSample === true;
    const squealSurfaceScale = loose ? 0 : ice ? 0.08 : wet ? 0.28 : 1;
    const squealActive = combined > 0.08 && squealSurfaceScale > 0 && !realSkidActive;
    const baseSquealFreq =
      (input.brakeLockup ? 790 : 890 + drift * 130) +
      slipSpeed * 340 +
      combined * 160 +
      chatterA * (22 + drift * 28);
    const freqA = Math.min(tyre.brightnessHz, baseSquealFreq * pitch);
    const freqB = Math.min(
      tyre.brightnessHz,
      freqA * (1.43 + drift * 0.06) + chatterB * (26 + drift * 22),
    );

    if (this.tyreSquealA !== null) {
      const levelA = squealActive
        ? Math.pow(combined, 0.9) *
          (0.55 + 0.45 * drift) *
          tyreGain *
          squealSurfaceScale *
          ampMod *
          0.038
        : 0;
      this.tyreSquealA.osc.frequency.setTargetAtTime(freqA, now, 0.025);
      this.tyreSquealA.filter.frequency.setTargetAtTime(freqA * 1.12, now, 0.025);
      this.tyreSquealA.gain.gain.setTargetAtTime(levelA, now, 0.03);
    }

    if (this.tyreSquealB !== null) {
      const levelB = squealActive
        ? Math.pow(combined, 1.0) *
          (0.4 + 0.6 * drift) *
          tyreGain *
          squealSurfaceScale *
          (0.84 + 0.16 * chatterB) *
          0.024
        : 0;
      this.tyreSquealB.osc.frequency.setTargetAtTime(freqB, now, 0.025);
      this.tyreSquealB.filter.frequency.setTargetAtTime(freqB * 1.08, now, 0.025);
      this.tyreSquealB.gain.gain.setTargetAtTime(levelB, now, 0.03);
    }

    // D. Low-frequency sidewall / chassis drift shudder
    if (this.tyreRumble !== null) {
      const rumbleDrive = Math.max(drift, slip * 0.5);
      const rumbleLevel =
        rumbleDrive > 0.08 ? Math.pow(rumbleDrive, 0.9) * tyreGain * (loose ? 0.16 : 0.13) : 0;
      const rumbleFreq = (125 + slipSpeed * 90 + drift * 40) * pitch;
      this.tyreRumble.filter.frequency.setTargetAtTime(rumbleFreq, now, 0.03);
      this.tyreRumble.gain.gain.setTargetAtTime(rumbleLevel, now, 0.03);
    }
  }

  /**
   * Continuous road rolling / coasting bed (`road_glide_01.wav`).
   *
   * Plays at normal grounded volume while driving with the engine on, and swells to a higher
   * volume when gliding/coasting at speed with the engine turned off.
   */
  private updateRoadGlideChannel(
    input: ContinuousSfxInput,
    tyre: FamilyAudioParams,
    now: number,
  ): void {
    if (this.roadGlideSample === null || !this.roadGlideSample.isRealSample) return;
    const speed = clamp01(input.speedRatio);
    // Strictly silent only when stopped / dead idle (< ~2.7 km/h), fading smoothly at very low speed
    if (speed < 0.015) {
      this.roadGlideSample.gain.gain.setTargetAtTime(0, now, 0.06);
      return;
    }

    const speedCurve = Math.pow(clamp01((speed - 0.015) / 0.535), 0.65);
    const tyreGain = Math.min(1.4, Math.max(0.55, tyre.gain));
    // Normal grounded presence while engine is running; clearly higher when gliding engine-off
    const modeWeight = input.engineRunning ? 0.42 : 1.38;
    const level = speedCurve * tyreGain * modeWeight;

    const wet = input.surface === SurfaceType.WetAsphalt;
    const loose = isLooseSurface(input.surface);
    const rate = 0.78 + speed * 0.56;
    const cutoffHz = wet
      ? 1600 + speed * 6800
      : loose
        ? 900 + speed * 3200
        : 1100 + speed * 5400;

    this.roadGlideSample.source.playbackRate.setTargetAtTime(rate, now, 0.05);
    this.roadGlideSample.filter.frequency.setTargetAtTime(cutoffHz, now, 0.05);
    this.roadGlideSample.gain.gain.setTargetAtTime(level, now, 0.06);
  }

  private updateCarstasyStateBed(input: ContinuousSfxInput, now: number): void {
    const active = clamp01(input.carstasyActiveRatio);
    const activeOn = active > 0.01 && input.engineRunning;

    // Real filtered rushing wind-intake air bed (zero synth static)
    if (this.carstasyBedAir !== null) {
      const airLevel = activeOn
        ? active * (0.4 + 0.6 * Math.max(input.throttle, input.speedRatio)) * 0.22
        : 0;
      const airFreq = 950 + input.rpmRatio * 1450 + input.speedRatio * 600;
      const airRate = 0.95 + input.rpmRatio * 0.5;
      this.carstasyBedAir.source.playbackRate.setTargetAtTime(airRate, now, 0.04);
      this.carstasyBedAir.filter.frequency.setTargetAtTime(airFreq, now, 0.04);
      this.carstasyBedAir.gain.gain.setTargetAtTime(airLevel, now, 0.045);
    }

    // Very subtle mechanical drivetrain resonance underneath the real airflow
    if (this.carstasyBedTone !== null) {
      const baseFreq = 420 + input.rpmRatio * 520 + input.speedRatio * 150;
      const toneLevel = activeOn ? active * (0.45 + 0.55 * input.throttle) * 0.02 : 0;
      this.carstasyBedTone.osc.frequency.setTargetAtTime(baseFreq, now, 0.03);
      this.carstasyBedTone.filter.frequency.setTargetAtTime(baseFreq * 1.35, now, 0.03);
      this.carstasyBedTone.gain.gain.setTargetAtTime(toneLevel, now, 0.045);
    }
  }

  private silenceContinuous(): void {
    if (this.ctx === null) return;
    const now = this.ctx.currentTime;
    this.tyreSkidPool?.silence(now);
    this.tyreGravelSample?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.roadGlideSample?.gain.gain.setTargetAtTime(0, now, 0.03);
    this.tyreRumble?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.tyreSquealA?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.tyreSquealB?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.turboSpoolSample?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.turboOsc?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.blowerHarmonic?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.gearWhineA?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.gearWhineB?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.brakeScrub?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.brakeSqueal?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.carstasyBedAir?.gain.gain.setTargetAtTime(0, now, 0.02);
    this.carstasyBedTone?.gain.gain.setTargetAtTime(0, now, 0.02);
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
      filterQ = 1,
    ): ToneVoice => {
      const osc = ctx.createOscillator();
      osc.type = oscType;
      osc.frequency.setValueAtTime(freq, ctx.currentTime);
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);
      filter.Q.setValueAtTime(filterQ, ctx.currentTime);
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, ctx.currentTime);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(bus);
      osc.start();
      return { osc, filter, gain };
    };

    // Real sample-backed racing tyre skid crossfade pool / gravel loop + fallback resonance
    this.tyreSkidPool = new CrossfadeLoopPool(ctx, this.scene, bus, TYRE_SKID_CLIPS, noiseBuffer, {
      filterType: 'lowpass',
      freq: 9000,
      q: 0.7,
      minHoldSeconds: 1.25,
      maxHoldSeconds: 2.35,
      crossfadeSeconds: 0.38,
    });
    this.tyreGravelSample = createSampleLoop(ctx, this.scene, bus, 'tyre_gravel', noiseBuffer, {
      filterType: 'lowpass',
      freq: 2400,
      q: 0.8,
    });
    this.roadGlideSample = createSampleLoop(ctx, this.scene, bus, 'road_glide', noiseBuffer, {
      filterType: 'lowpass',
      freq: 2800,
      q: 0.7,
    });
    this.tyreRumble = makeNoiseLoop('bandpass', 160, 1.5);
    this.tyreSquealA = makeToneVoice('triangle', 980, 'bandpass', 1100, 3.6);
    this.tyreSquealB = makeToneVoice('sine', 1420, 'bandpass', 1550, 4.2);

    // Continuous driveline, induction, brake, nitrous, starter, Carstasy surge bed
    this.turboSpoolSample = createSampleLoop(ctx, this.scene, bus, 'turbo_spool', noiseBuffer, {
      filterType: 'lowpass',
      freq: 6200,
      q: 0.85,
    });
    this.turboOsc = makeToneVoice('sine', 1800, 'bandpass', 2200, 1.4);
    this.blowerHarmonic = makeToneVoice('triangle', 2600, 'bandpass', 3200, 2.0);
    this.gearWhineA = makeToneVoice('triangle', 800, 'bandpass', 1200, 2.4);
    this.gearWhineB = makeToneVoice('sine', 1200, 'bandpass', 1800, 2.8);
    this.brakeScrub = makeNoiseLoop('bandpass', 680, 1.6);
    this.brakeSqueal = makeToneVoice('sine', 3000, 'bandpass', 3000, 4.5);
    this.nitrousLoop = makeNoiseLoop('bandpass', 3200, 2.0);
    this.crankVoice = makeToneVoice('sawtooth', 52, 'lowpass', 240);
    this.carstasyBedAir = createSampleLoop(ctx, this.scene, bus, 'wind_gust', noiseBuffer, {
      filterType: 'bandpass',
      freq: 1600,
      q: 1.5,
    });
    this.carstasyBedTone = makeToneVoice('triangle', 680, 'bandpass', 950, 3.2);

    // Reusable transient voices
    this.impactTone = makeToneVoice('triangle', 100, 'lowpass', 340);
    this.impactNoise = makeNoiseLoop('bandpass', 850, 1.4);
    this.shiftLinkage = makeToneVoice('triangle', 1200, 'bandpass', 1600, 2.6);
    this.shiftLockTone = makeToneVoice('triangle', 185, 'lowpass', 560, 1.1);
    this.shiftMetal = makeNoiseLoop('bandpass', 1850, 2.4);
    this.shiftExhaustCut = makeNoiseLoop('bandpass', 580, 1.4);
    this.bovNoise = makeNoiseLoop('bandpass', 2200, 3.2);
    this.overrunTone = makeToneVoice('triangle', 110, 'lowpass', 380);
    this.overrunNoise = makeNoiseLoop('bandpass', 540, 1.5);
    this.carstasyThump = makeToneVoice('sine', 120, 'lowpass', 260, 0.9);
    this.carstasyPop = makeNoiseLoop('bandpass', 820, 1.6);

    return true;
  }
}
