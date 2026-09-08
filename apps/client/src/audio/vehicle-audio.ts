/**
 * Turning a running simulation and a fitted build into a noise.
 *
 * The decoupling this exists to make real: the physics package has no idea sound exists,
 * the renderer has no idea sound exists, and the catalogue describes what a part sounds
 * like without knowing anything about Web Audio. What connects them is
 * `ResolvedVehicle.audio` — one entry per family, already mixed down from every fitted
 * part by the resolver — and this reads it.
 *
 * ## Families
 *
 * A vehicle does not have "a sound". It has an engine under the bonnet, an exhaust
 * behind it, tyres on the road and a gearbox between them, and each is a family with its
 * own material and its own reason to get louder (Vehicle Feature Design §40). A part
 * declares which family it speaks through and how it colours it; the resolver multiplies
 * the gains, multiplies the pitches and takes the *lowest* brightness, because the most
 * restrictive element in a path is what you actually hear.
 *
 * ## What is playing today
 *
 * The engine family, from the five forged RPM loops, plus the transients every family
 * can already produce: a gear crunch, a wastegate, a nitrous purge, an engine dying.
 * The other families are resolved, mixed and reported — the debug panel shows their
 * gains — and are silent until their sample banks are forged. That is the honest state
 * of it, and it is the right way round: the *architecture* is what was missing, and a
 * family that gains a bank later needs no change here beyond a manifest entry.
 *
 * ## Things that will click if you change them
 *
 * Loops are started once and mixed to zero, never stopped and restarted — stopping loses
 * loop phase and clicks at the next handover. Volume and rate are set through a narrowed
 * cast because they live on the WebAudio subclass rather than on `BaseSound`, and if
 * Phaser has fallen back to a silent implementation those properties are simply absent
 * and the writes vanish with no error. Both of those are recorded here because both were
 * learned the hard way in `engine-audio.ts`, which this composes rather than replaces.
 */

import type Phaser from 'phaser';
import type { ResolvedVehicle } from '@carstasy/game-data';
import type { VehicleAudioFamily, VehicleDynamicState } from '@carstasy/shared-types';
import type { StepTelemetry } from '@carstasy/physics';
import { EngineAudio } from './engine-audio.js';
import type { EngineAudioManifest } from '@carstasy/audio-forge';

/** Everything the director reads. One object, so a family takes the slice it needs. */
export interface VehicleAudioSources {
  state: VehicleDynamicState;
  /** `null` before the first tick has run. */
  telemetry: StepTelemetry | null;
  /** Whether either axle is marking the road, from the wheel view. */
  skidding: boolean;
  /** Whether the player is actually in this car. A car across the street is quieter. */
  local: boolean;
}

/** What one family is doing right now, for the mixer and for the debug panel. */
export interface FamilyLevel {
  family: VehicleAudioFamily;
  /** `0..1` after the part gains and the source signal. */
  level: number;
  /** Whether a bank exists for it yet. */
  audible: boolean;
}

/**
 * The total the mix may reach.
 *
 * Below unity on purpose: the world has ambience, weather and other cars in it, and a
 * vehicle that used the whole budget on its own would leave nothing for any of them.
 */
const MIX_CEILING = 0.85;

/** A car somebody else is driving is heard, not sat in. */
const REMOTE_LEVEL = 0.35;

export class VehicleAudio {
  private readonly engine: EngineAudio;
  private readonly levels = new Map<VehicleAudioFamily, FamilyLevel>();
  private build: ResolvedVehicle;

  constructor(scene: Phaser.Scene, build: ResolvedVehicle, manifest: EngineAudioManifest) {
    this.build = build;
    this.engine = new EngineAudio(scene, manifest);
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
    const attenuation = sources.local ? 1 : REMOTE_LEVEL;

    /*
     * The engine family is the only one with material behind it today. Its gain is the
     * product of every fitted part that speaks through it — an aggressive exhaust makes
     * the whole car louder, which is exactly what an aggressive exhaust does.
     */
    const engineFamily = this.familyGain('engine');
    this.engine.update(
      {
        rpm: sources.state.engineRpm,
        engineRunning: sources.state.engineRunning,
        throttle: sources.state.effectiveThrottle,
        onLimiter: sources.telemetry?.engineDriveTorqueNm === 0 && sources.state.effectiveThrottle > 0.5,
      },
      deltaSeconds,
    );
    this.engine.setLevel(Math.min(MIX_CEILING, engineFamily * attenuation));

    this.record('engine', engineFamily * attenuation, true);
    this.record('exhaust', this.familyGain('exhaust') * attenuation * this.throttleSignal(sources), false);
    this.record('intake', this.familyGain('intake') * attenuation * this.throttleSignal(sources), false);
    this.record('turbo', this.familyGain('turbo') * attenuation * this.boostSignal(sources), false);
    this.record('transmission', this.familyGain('transmission') * attenuation * this.speedSignal(sources), false);
    this.record('tyre', this.familyGain('tyre') * attenuation * (sources.skidding ? 1 : this.speedSignal(sources) * 0.4), false);
    this.record('brake', this.familyGain('brake') * attenuation * this.brakeSignal(sources), false);
    this.record('suspension', this.familyGain('suspension') * attenuation * this.speedSignal(sources) * 0.5, false);
    this.record('damage', this.familyGain('damage') * attenuation, false);
    this.record('nitrous', this.familyGain('nitrous') * attenuation * (sources.state.nitrousActive ? 1 : 0), false);
    this.record('collision', 0, false);
  }

  /** What every family is doing, for the debug panel. Read-only. */
  get familyLevels(): readonly FamilyLevel[] {
    return [...this.levels.values()];
  }

  destroy(): void {
    this.engine.destroy();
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
