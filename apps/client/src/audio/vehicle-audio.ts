/**
 * Turning a running simulation and a fitted build into a noise.
 *
 * Composes `EngineAudio` (the five forged RPM loops) with `DrivingSfx` (pooled procedural
 * Web Audio for tyres, turbo spool + BOV, gear clunk/crunch, Carstasy shift payoff,
 * nitrous hiss, starter crank, stall cough, and collision impacts), all scaled by the
 * player's Audio settings in `player-settings.ts`.
 */

import type Phaser from 'phaser';
import type { ResolvedVehicle } from '@carstasy/game-data';
import type { VehicleAudioFamily, VehicleDynamicState } from '@carstasy/shared-types';
import type { StepTelemetry } from '@carstasy/physics';
import type { EngineAudioManifest } from '@carstasy/audio-forge';
import {
  effectiveEngineGain,
  effectiveSfxGain,
  getPlayerSettings,
} from '../game/player-settings.js';
import { DrivingSfx } from './driving-sfx.js';
import { EngineAudio } from './engine-audio.js';

/** Discrete one-shot audio events accumulated across fixed physics ticks for this frame. */
export interface VehicleAudioEvents {
  carstasyLanded?: boolean;
  gearChanged?: boolean;
  gearCrunched?: boolean;
  blowOff?: boolean;
  stalled?: boolean;
  collisionSeverity?: number;
}

/** Everything the director reads. One object, so a family takes the slice it needs. */
export interface VehicleAudioSources {
  state: VehicleDynamicState;
  /** `null` before the first tick has run. */
  telemetry: StepTelemetry | null;
  /** True when the rev limiter is latched on the simulation state. */
  revLimiterLatched?: boolean;
  /** True while the ignition starter is actively cranking. */
  ignitionCranking?: boolean;
  /** Whether either axle is marking the road, from the wheel view. */
  skidding: boolean;
  /** Whether the player is actually in this car. A car across the street is quieter. */
  local: boolean;
  /** Discrete one-shot triggers accumulated since the previous render frame. */
  events?: VehicleAudioEvents;
}

/** What one family is doing right now, for the mixer and for the debug panel. */
export interface FamilyLevel {
  family: VehicleAudioFamily;
  /** `0..1` after the part gains and the source signal. */
  level: number;
  /** Whether a bank or procedural synth is driving it. */
  audible: boolean;
}

/** Overall mix ceiling below unity so ambience and impacts retain headroom. */
const MIX_CEILING = 0.85;

/** A car somebody else is driving is heard, not sat in. */
const REMOTE_LEVEL = 0.35;

export class VehicleAudio {
  private readonly engine: EngineAudio;
  private readonly sfx: DrivingSfx;
  private readonly levels = new Map<VehicleAudioFamily, FamilyLevel>();
  private build: ResolvedVehicle;

  constructor(scene: Phaser.Scene, build: ResolvedVehicle, manifest: EngineAudioManifest) {
    this.build = build;
    this.engine = new EngineAudio(scene, manifest);
    this.sfx = new DrivingSfx(scene);
    for (const family of build.audio) {
      this.levels.set(family.family, { family: family.family, level: 0, audible: false });
    }
  }

  /** Texture and audio keys the scene must preload. Delegated, not restated. */
  static preloadKeys(manifest: EngineAudioManifest): readonly { key: string; url: string }[] {
    return EngineAudio.preloadKeys(manifest);
  }

  create(): void {
    this.engine.create();
  }

  /** Swap in a new configuration. Part gains change; the loops keep their phase. */
  rebuild(build: ResolvedVehicle): void {
    this.build = build;
  }

  update(sources: VehicleAudioSources, deltaSeconds: number): void {
    const settings = getPlayerSettings();
    const engineUserGain = effectiveEngineGain(settings);
    const sfxUserGain = effectiveSfxGain(settings);
    const attenuation = sources.local ? 1 : REMOTE_LEVEL;

    const engineFamily = this.familyGain('engine');
    const onLimiter =
      sources.revLimiterLatched ??
      (sources.telemetry?.engineDriveTorqueNm === 0 && sources.state.effectiveThrottle > 0.5);

    this.engine.update(
      {
        rpm: sources.state.engineRpm,
        engineRunning: sources.state.engineRunning,
        throttle: sources.state.effectiveThrottle,
        onLimiter,
      },
      deltaSeconds,
    );
    this.engine.setLevel(Math.min(MIX_CEILING, engineFamily * attenuation * engineUserGain));

    // Continuous procedural SFX (tyres, turbo spool, nitrous hiss, starter crank).
    this.sfx.setMasterLevel(sfxUserGain * attenuation);
    const slip = Math.abs(sources.state.slipRatio);
    const speedFactor = Math.min(1, Math.abs(sources.state.velocityMs) / 14);
    const tyreIntensity = sources.skidding
      ? Math.max(0.45, Math.min(1, slip * 1.4)) * Math.max(0.35, speedFactor)
      : slip > 0.16 && Math.abs(sources.state.wheelAngularVelocity) > 2
        ? Math.min(1, (slip - 0.16) * 2.2)
        : 0;
    const boostRatio = this.boostSignal(sources);

    this.sfx.updateContinuous(
      {
        tyreIntensity,
        surface: sources.state.surface,
        turboRatio: boostRatio,
        nitrousActive: sources.state.nitrousActive,
        cranking: sources.ignitionCranking === true && !sources.state.engineRunning,
        familyGains: {
          tyre: this.familyGain('tyre'),
          turbo: this.familyGain('turbo'),
          transmission: this.familyGain('transmission'),
          nitrous: this.familyGain('nitrous'),
        },
      },
      deltaSeconds,
    );

    // Discrete one-shot procedural triggers accumulated from physics ticks.
    const events = sources.events;
    if (events !== undefined) {
      if (events.carstasyLanded) this.sfx.triggerCarstasy();
      if (events.gearChanged) this.sfx.triggerShift(events.gearCrunched === true);
      if (events.blowOff) this.sfx.triggerBlowOff(Math.max(0.25, boostRatio));
      if (events.stalled) this.sfx.triggerStall();
      if ((events.collisionSeverity ?? 0) > 0.04) {
        this.sfx.triggerCollision(events.collisionSeverity ?? 0);
      }
    }

    this.record('engine', engineFamily * attenuation * engineUserGain, true);
    this.record('exhaust', this.familyGain('exhaust') * attenuation * this.throttleSignal(sources), false);
    this.record('intake', this.familyGain('intake') * attenuation * this.throttleSignal(sources), false);
    this.record('turbo', this.familyGain('turbo') * attenuation * boostRatio * sfxUserGain, true);
    this.record('transmission', this.familyGain('transmission') * attenuation * this.speedSignal(sources), true);
    this.record('tyre', this.familyGain('tyre') * attenuation * tyreIntensity * sfxUserGain, true);
    this.record('brake', this.familyGain('brake') * attenuation * this.brakeSignal(sources), false);
    this.record('suspension', this.familyGain('suspension') * attenuation * this.speedSignal(sources) * 0.5, false);
    this.record('damage', this.familyGain('damage') * attenuation, false);
    this.record(
      'nitrous',
      this.familyGain('nitrous') * attenuation * (sources.state.nitrousActive ? 1 : 0) * sfxUserGain,
      true,
    );
    this.record('collision', (events?.collisionSeverity ?? 0) * sfxUserGain, true);
  }

  /** What every family is doing, for the debug panel. Read-only. */
  get familyLevels(): readonly FamilyLevel[] {
    return [...this.levels.values()];
  }

  destroy(): void {
    this.engine.destroy();
    this.sfx.destroy();
  }

  // -------------------------------------------------------------------------
  // Signals
  // -------------------------------------------------------------------------

  private familyGain(family: VehicleAudioFamily): number {
    return this.build.audio.find((entry) => entry.family === family)?.gain ?? 0;
  }

  private record(family: VehicleAudioFamily, level: number, audible: boolean): void {
    const clamped = level < 0 ? 0 : level > 1 ? 1 : level;
    const existing = this.levels.get(family);
    if (existing === undefined) this.levels.set(family, { family, level: clamped, audible });
    else {
      existing.level = clamped;
      existing.audible = audible;
    }
  }

  /** Intake and exhaust follow load, not speed: they are loudest under throttle. */
  private throttleSignal(sources: VehicleAudioSources): number {
    return sources.state.engineRunning ? sources.state.effectiveThrottle : 0;
  }

  /** A compressor's noise is its pressure, which is state rather than a derived guess. */
  private boostSignal(sources: VehicleAudioSources): number {
    const peak = this.build.model.induction.peakBoostBar;
    return peak <= 0 ? 0 : Math.min(1, sources.state.boostBar / peak);
  }

  /** Gear whine and tyre roll follow road speed. Full by about 30 m/s. */
  private speedSignal(sources: VehicleAudioSources): number {
    return Math.min(1, Math.abs(sources.state.velocityMs) / 30);
  }

  /** Brake noise follows pedal work, which telemetry already measures directly. */
  private brakeSignal(sources: VehicleAudioSources): number {
    if (sources.telemetry === null) return 0;
    return Math.min(1, Math.abs(sources.telemetry.brakeTorqueNm) / 4000);
  }
}
