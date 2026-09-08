/**
 * Engine audio playback: RPM-driven crossfade across the forged layers.
 *
 * All five loops play continuously from the moment the engine starts, at zero volume
 * except the one or two the current RPM selects. Starting and stopping sources as RPM
 * moves would click at every handover and lose loop phase; leaving them running costs
 * four idle buffer sources and sounds seamless.
 *
 * The crossfade shape itself lives in `@carstasy/audio-forge` next to the material it
 * applies to, and the layer table comes from the generated `audio.json` — so a new
 * vehicle with a different rev range needs no change here (CLAUDE.md §7).
 */

import Phaser from 'phaser';
import { crossfadeGains } from '@carstasy/audio-forge';
import type { EngineAudioManifest } from '@carstasy/audio-forge';
import { clamp01 } from '@carstasy/utilities';

/** Overall engine level. Leaves headroom for tyres, wind and collisions. */
const ENGINE_MIX_LEVEL = 0.5;

/**
 * Playback rate applied on top of the crossfade while the rev limiter is cutting.
 *
 * A limiter is heard as a stutter, not as a steady note, and the layers are smooth
 * loops. A brief rate wobble is the cheapest convincing stand-in until a dedicated
 * limiter sample exists.
 */
const LIMITER_WOBBLE = 0.04;

export interface EngineAudioSources {
  rpm: number;
  engineRunning: boolean;
  /** `0..1`, opens the exhaust note up under load. */
  throttle: number;
  /** True while the limiter is cutting fuel. */
  onLimiter: boolean;
}

export class EngineAudio {
  private readonly layers = new Map<string, Phaser.Sound.BaseSound>();
  private started = false;
  /**
   * How loud this engine is allowed to be, `0..1`.
   *
   * Settable rather than the fixed constant it was, because the family mix is now a
   * property of what is *fitted* — an aggressive exhaust makes the whole car louder —
   * and of whether the player is in this car or hearing it go past. Defaults to the
   * original constant, so an `EngineAudio` nobody sets a level on behaves exactly as it
   * always did.
   */
  private mixLevel = ENGINE_MIX_LEVEL;
  /** Advances only while the limiter is active, so the wobble is deterministic-ish. */
  private limiterPhase = 0;

  constructor(
    private readonly scene: Phaser.Scene,
    private readonly manifest: EngineAudioManifest,
  ) {}

  /** Asset paths for the scene's `preload`, keyed by the cache key to load them under. */
  static preloadKeys(manifest: EngineAudioManifest): { key: string; url: string }[] {
    return manifest.layers.map((layer) => ({
      key: `engine_${manifest.vehicleId}_${layer.name}`,
      url: `/vehicles/${manifest.brandId}/${manifest.vehicleId}/audio/engine/${layer.file}`,
    }));
  }

  /**
   * Create the sources. Safe to call before the audio context is unlocked: Phaser
   * queues playback until the first user gesture, which browsers require.
   */
  create(): void {
    for (const layer of this.manifest.layers) {
      const key = `engine_${this.manifest.vehicleId}_${layer.name}`;
      if (!this.scene.cache.audio.exists(key)) continue;
      const sound = this.scene.sound.add(key, { loop: true, volume: 0 });
      this.layers.set(layer.name, sound);
    }
  }

  private ensurePlaying(): void {
    if (this.started) return;
    for (const sound of this.layers.values()) {
      if (!sound.isPlaying) sound.play();
    }
    this.started = this.layers.size > 0;
  }

  /** Called once per render frame with the current simulation state. */
  update(sources: EngineAudioSources, deltaSeconds: number): void {
    if (this.layers.size === 0) return;

    if (!sources.engineRunning) {
      // Silence rather than stop: a stalled engine restarts, and stopping loses phase.
      for (const sound of this.layers.values()) this.setVolume(sound, 0);
      return;
    }

    this.ensurePlaying();

    const gains = crossfadeGains(this.manifest, sources.rpm);

    // Load opens the note up. A closed throttle at the same RPM is a quieter, duller
    // sound, and without this the engine has one dynamic for the whole rev range.
    const load = 0.55 + 0.45 * clamp01(sources.throttle);

    let rate = gains.playbackRate;
    if (sources.onLimiter) {
      this.limiterPhase += deltaSeconds * 60;
      rate *= 1 + Math.sin(this.limiterPhase) * LIMITER_WOBBLE;
    }

    for (const [name, sound] of this.layers) {
      const gain =
        name === gains.lower ? gains.lowerGain : name === gains.upper ? gains.upperGain : 0;
      this.setVolume(sound, gain * load * this.mixLevel);
      this.setRate(sound, rate);
    }
  }

  private setVolume(sound: Phaser.Sound.BaseSound, volume: number): void {
    // `volume` and `rate` live on the web-audio and HTML5 subclasses rather than on
    // BaseSound, so they are set through the narrowed type when available.
    const adjustable = sound as Phaser.Sound.BaseSound & { volume?: number };
    if (typeof adjustable.volume === 'number') adjustable.volume = volume;
  }

  private setRate(sound: Phaser.Sound.BaseSound, rate: number): void {
    const adjustable = sound as Phaser.Sound.BaseSound & { rate?: number };
    // Clamped: an extreme rate on a short loop is a chirp, and a non-finite one throws.
    const safe = Number.isFinite(rate) ? Math.min(2, Math.max(0.5, rate)) : 1;
    if (typeof adjustable.rate === 'number') adjustable.rate = safe;
  }

  /** Set by the vehicle audio director from the resolved `engine` family gain. */
  setLevel(level: number): void {
    this.mixLevel = level < 0 ? 0 : level > 1 ? 1 : level;
  }

  destroy(): void {
    for (const sound of this.layers.values()) sound.destroy();
    this.layers.clear();
    this.started = false;
  }

  /** For the debug HUD: which layers are audible and how loud. */
  describe(rpm: number): string {
    const gains = crossfadeGains(this.manifest, rpm);
    return `${gains.lower}/${gains.upper} ${(gains.lowerGain * 100).toFixed(0)}:${(
      gains.upperGain * 100
    ).toFixed(0)} x${gains.playbackRate.toFixed(2)}`;
  }
}
