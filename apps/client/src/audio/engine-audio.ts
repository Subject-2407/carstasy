/**
 * Single-bank engine audio playback: RPM-driven crossfade across five forged layers.
 *
 * Delegates to `StemBankPlayer` so every layer receives its exact pitch-locked playback
 * rate (`rpm / layer.rpm`), smooth `setTargetAtTime` envelopes, and load-responsive
 * low-pass filtering — used directly by standalone test scenes (`driving-scene.ts`)
 * while `VehicleAudio` composes three independent stem players (`engine`, `exhaust`,
 * `intake`) per vehicle.
 */

import type Phaser from 'phaser';
import type { EngineAudioManifest } from '@carstasy/audio-forge';
import { clamp01 } from '@carstasy/utilities';
import { StemBankPlayer } from './stem-bank-player.js';

/** Overall engine level. Leaves headroom for tyres, wind and collisions. */
const ENGINE_MIX_LEVEL = 0.5;

export interface EngineAudioSources {
  rpm: number;
  engineRunning: boolean;
  /** `0..1`, opens the note and filter up under load. */
  throttle: number;
  /** True while the limiter is cutting fuel. */
  onLimiter: boolean;
  /** Optional playback-rate bias from the resolved `engine` family (`1` default). */
  pitchScale?: number;
  /** Optional low-pass corner in Hz from the resolved `engine` family (`5200` default). */
  brightnessHz?: number;
}

export class EngineAudio {
  private readonly stem: StemBankPlayer;
  private mixLevel = ENGINE_MIX_LEVEL;

  constructor(
    scene: Phaser.Scene,
    manifest: EngineAudioManifest,
    destinationBus: GainNode | null = null,
  ) {
    const bindings = manifest.layers.map((layer) => ({
      name: layer.name,
      cacheKey: `engine_${manifest.vehicleId}_${layer.name}`,
    }));
    this.stem = new StemBankPlayer(scene, manifest, bindings, destinationBus);
  }

  /** Asset paths for the scene's `preload`, keyed by the cache key to load them under. */
  static preloadKeys(manifest: EngineAudioManifest): { key: string; url: string }[] {
    return manifest.layers.map((layer) => ({
      key: `engine_${manifest.vehicleId}_${layer.name}`,
      url: `/vehicles/${manifest.brandId}/${manifest.vehicleId}/audio/engine/${layer.file}`,
    }));
  }

  create(): void {
    this.stem.create();
  }

  /** Called once per render frame with the current simulation state. */
  update(sources: EngineAudioSources, deltaSeconds: number): void {
    const throttle = clamp01(sources.throttle);
    const load = 0.58 + 0.42 * throttle;
    const baseCutoff = sources.brightnessHz ?? 5200;
    const cutoffHz = baseCutoff * (0.48 + 0.52 * throttle);

    this.stem.update(
      {
        rpm: sources.rpm,
        running: sources.engineRunning,
        level: load * this.mixLevel,
        pitchScale: sources.pitchScale ?? 1,
        cutoffHz,
        onLimiter: sources.onLimiter,
      },
      deltaSeconds,
    );
  }

  /** Set by the vehicle audio director from the resolved `engine` family gain. */
  setLevel(level: number): void {
    this.mixLevel = clamp01(level);
  }

  destroy(): void {
    this.stem.destroy();
  }

  /** For the debug HUD: which layers are audible and their exact resampling rates. */
  describe(rpm: number): string {
    return this.stem.describe(rpm);
  }
}
