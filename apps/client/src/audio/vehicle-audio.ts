/**
 * Modular vehicle audio director: turns a running simulation and a resolved part build
 * into layered sound.
 *
 * A vehicle's voice is **never one monolithic file**. It is composed live from independent
 * modular families resolved by `resolveVehicleBuild`:
 *
 * - **`engine`** stem (`StemBankPlayer`): mechanical core, block & valvetrain, selected by
 *   `powertrainAudioToken(build.model.powertrain)` so engine swaps (2.0L I4, 2.5L I4,
 *   3.5L V6, 5.0L V8, ...) automatically switch acoustic banks.
 * - **`exhaust`** stem (`StemBankPlayer` + overrun pops): tailpipe chamber sculpted live
 *   by the fitted exhaust + headers' `gain`, `pitchScale`, and `brightnessHz` low-pass
 *   corner — keeping a stock silenced Camry velvety and quiet while opening into a sharp
 *   bark + overrun crackle on sport / straight-through / titanium systems.
 * - **`intake`** stem (`StemBankPlayer`): throttle-gated induction roar sculpted by the
 *   fitted intake (`airbox` -> `cold_air` -> `stacks` ITBs).
 * - **`turbo` / `transmission` / `brake` / `tyre` / `nitrous` / `collision` + Carstasy**:
 *   pooled procedural Web Audio voices in `DrivingSfx`, all reading their family's `gain`,
 *   `pitchScale`, `brightnessHz`, and `profile`, plus two-stage mechanical gear shifts,
 *   multi-layer stick-slip tyre/drift audio, and a crisp mechanical Carstasy state surge.
 */

import type Phaser from 'phaser';
import { powertrainAudioToken } from '@carstasy/game-data';
import type { ResolvedAudioFamily, ResolvedVehicle } from '@carstasy/game-data';
import { VehicleMotionState } from '@carstasy/shared-types';
import type { VehicleAudioFamily, VehicleDynamicState } from '@carstasy/shared-types';
import type { ShiftGrade, StepTelemetry } from '@carstasy/physics';
import { POWERTRAIN_STEM_FAMILIES } from '@carstasy/audio-forge';
import type {
  PowertrainAudioCatalog,
  PowertrainBankManifest,
  PowertrainStemFamily,
} from '@carstasy/audio-forge';
import { clamp01 } from '@carstasy/utilities';
import {
  effectiveEngineGain,
  effectiveSfxGain,
  getPlayerSettings,
} from '../game/player-settings.js';
import { DrivingSfx } from './driving-sfx.js';
import type { FamilyAudioParams, ShiftDirection } from './driving-sfx.js';
import { StemBankPlayer } from './stem-bank-player.js';

/** Discrete one-shot audio events accumulated across fixed physics ticks for this frame. */
export interface VehicleAudioEvents {
  engineStarted?: boolean;
  engineCrankAttempted?: boolean;
  engineStopped?: boolean;
  carstasyLanded?: boolean;
  shiftGrade?: ShiftGrade | null;
  gearChanged?: boolean;
  shiftDirection?: ShiftDirection;
  gearCrunched?: boolean;
  revMatched?: boolean;
  blowOff?: boolean;
  stalled?: boolean;
  collisionSeverity?: number;
  collisionIsSide?: boolean;
  collisionScrapeSpeedMs?: number;
}

/** Everything the director reads. One object, so each family takes the slice it needs. */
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
  /** True while the handbrake is actively held. */
  handbrakeHeld?: boolean;
  /** True while a turnaround arc or exit slide is active. */
  turnaroundActive?: boolean;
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

/**
 * Per-stem base mix weights before part gains and user volume.
 *
 * Calibrated so the stock Touya Seiran (2.5L I4 + stock airbox + stock silencer) sits
 * comfortably below unity with warm body and zero clipping, while a full race build
 * (V8 + titanium exhaust + ITBs) opens up dramatically without blowing out the master bus.
 */
const STEM_BASE_WEIGHT: Readonly<Record<PowertrainStemFamily, number>> = {
  engine: 0.34,
  exhaust: 0.44,
  intake: 0.32,
};

/** Overall mix ceiling per stem so combined stems + SFX retain headroom. */
const STEM_CEILING = 0.72;

/** A car somebody else is driving is heard, not sat in. */
const REMOTE_LEVEL = 0.35;

const DEFAULT_FAMILY_PARAMS: FamilyAudioParams = {
  gain: 0,
  pitchScale: 1,
  brightnessHz: 5200,
  profile: '',
  profiles: [],
  bankId: '',
};

function stemCacheKey(bankId: string, stem: PowertrainStemFamily, layerName: string): string {
  return `pt_${bankId}_${stem}_${layerName}`;
}

function bankStartCacheKey(bankId: string): string {
  return `pt_${bankId}_start`;
}

function bankStopCacheKey(bankId: string): string {
  return `pt_${bankId}_stop`;
}

/**
 * Data-driven per-part tonal resonance profiles for exhaust, header, and intake hardware.
 *
 * Keeps aftermarket swaps (e.g. stock silencer -> titanium race pipe, stock airbox ->
 * individual throttle bodies) unmistakably distinct on top of whichever engine bank is fitted.
 */
interface StemResonanceSpec {
  hz: number;
  gainDb: number;
  q: number;
}

const PART_RESONANCE_PROFILES: Readonly<Record<string, StemResonanceSpec>> = {
  // Exhaust silencers / pipes
  silenced: { hz: 220, gainDb: -1.5, q: 1.0 },
  cat_back: { hz: 260, gainDb: 3.0, q: 1.2 },
  sport: { hz: 920, gainDb: 4.5, q: 1.5 },
  straight_through: { hz: 1280, gainDb: 6.0, q: 1.6 },
  titanium: { hz: 2350, gainDb: 6.8, q: 2.2 },
  // Headers (accentuate pulse scavenging)
  shorty: { hz: 1100, gainDb: 1.5, q: 1.3 },
  long_tube: { hz: 1480, gainDb: 3.0, q: 1.6 },
  equal_length: { hz: 1950, gainDb: 4.2, q: 2.0 },
  // Intakes
  airbox: { hz: 800, gainDb: -1.0, q: 1.0 },
  panel: { hz: 1200, gainDb: 2.0, q: 1.3 },
  cold_air: { hz: 1550, gainDb: 5.0, q: 1.6 },
  stacks: { hz: 2200, gainDb: 7.5, q: 2.0 },
};

function resolveStemResonance(profiles: readonly string[]): StemResonanceSpec {
  let hz = 1000;
  let gainDb = 0;
  let q = 1.4;
  let count = 0;
  for (const token of profiles) {
    const spec = PART_RESONANCE_PROFILES[token];
    if (spec === undefined) continue;
    if (count === 0) {
      hz = spec.hz;
      gainDb = spec.gainDb;
      q = spec.q;
    } else {
      // Blend primary + secondary (e.g. titanium exhaust + equal-length headers)
      hz = Math.round(hz * 0.65 + spec.hz * 0.35);
      gainDb = Math.min(9.5, gainDb + spec.gainDb * 0.45);
      q = Math.min(3.0, (q + spec.q) * 0.5);
    }
    count++;
  }
  return { hz, gainDb, q };
}

/**
 * Pick the acoustic bank declared by the fitted **engine part** (`engine.bankId`),
 * never hardcoded to a car model.
 *
 * Exact bank match first (`i4_25`, `i4_20`, `v6_35`, `v8_50`), then same layout &
 * cylinder count (so future engine parts still land cleanly), then any bank.
 */
function selectPowertrainBank(
  catalog: PowertrainAudioCatalog,
  build: ResolvedVehicle,
): PowertrainBankManifest | null {
  const engineFamily = build.audio.find((item) => item.family === 'engine');
  const token =
    engineFamily !== undefined && engineFamily.bankId.length > 0
      ? engineFamily.bankId
      : powertrainAudioToken(build.model.powertrain);
  const exact = catalog.banks[token];
  if (exact !== undefined) return exact;

  const banks = Object.values(catalog.banks);
  const { layout, cylinderCount } = build.model.powertrain;
  const sameConfig = banks.find(
    (bank) => bank.layout === layout && bank.cylinders === cylinderCount,
  );
  if (sameConfig !== undefined) return sameConfig;

  const sameLayout = banks.find((bank) => bank.layout === layout);
  return sameLayout ?? banks[0] ?? null;
}

export class VehicleAudio {
  private readonly scene: Phaser.Scene;
  private readonly catalog: PowertrainAudioCatalog;
  private readonly sfx: DrivingSfx;
  private readonly levels = new Map<VehicleAudioFamily, FamilyLevel>();

  private build: ResolvedVehicle;
  private activeBankId: string | null = null;
  private stems: Record<PowertrainStemFamily, StemBankPlayer> | null = null;

  // Overrun decel burble state (deterministic cadence, zero Math.random)
  private previousThrottle = 0;
  private overrunPopsRemaining = 0;
  private overrunCooldownS = 0;
  private overrunStrength = 0;

  // Keeps powertrain stems alive until the engine-stop SFX finishes playing
  private shutdownTailRemainingS = 0;
  private shutdownTailTotalS = 0;
  // Holds continuous engine stems silent during key_on + crank, then smoothly crossfades them in
  private startHoldRemainingS = 0;
  private startFadeElapsedS = 0;
  private startFadeTotalS = 0;
  // Blocks overlapping ignition toggles until the active start or stop sound finishes playing
  private ignitionBusyRemainingS = 0;

  constructor(
    scene: Phaser.Scene,
    build: ResolvedVehicle,
    catalog: PowertrainAudioCatalog,
  ) {
    this.scene = scene;
    this.catalog = catalog;
    this.build = build;
    this.sfx = new DrivingSfx(scene);
    for (const family of build.audio) {
      this.levels.set(family.family, { family: family.family, level: 0, audible: false });
    }
  }

  /**
   * Asset preload descriptors for every modular powertrain stem bank in the catalog.
   * One data-driven list covers every vehicle and every engine swap in `@carstasy/game-data`.
   */
  static preloadKeys(
    catalog: PowertrainAudioCatalog,
  ): readonly { key: string; url: string }[] {
    const keys: { key: string; url: string }[] = [];
    for (const bank of Object.values(catalog.banks)) {
      for (const stem of POWERTRAIN_STEM_FAMILIES) {
        for (const layer of bank.stems[stem]) {
          keys.push({
            key: stemCacheKey(bank.bankId, stem, layer.name),
            url: `/audio/powertrains/${bank.bankId}/${stem}/${layer.file}`,
          });
        }
      }
      if (bank.startFile !== undefined) {
        keys.push({
          key: bankStartCacheKey(bank.bankId),
          url: `/audio/powertrains/${bank.bankId}/${bank.startFile}`,
        });
      }
      if (bank.stopFile !== undefined) {
        keys.push({
          key: bankStopCacheKey(bank.bankId),
          url: `/audio/powertrains/${bank.bankId}/${bank.stopFile}`,
        });
      }
    }
    return keys;
  }

  create(): void {
    this.attachBankForBuild(this.build);
  }

  /** True while an ignition start or stop audio sequence is still playing. */
  isIgnitionTransitioning(): boolean {
    return this.ignitionBusyRemainingS > 0;
  }

  /**
   * Swap in a new part configuration.
   *
   * If the powertrain bank changed (e.g., 2.5L I4 -> 3.5L V6 or 5.0L V8), cleanly swaps
   * the three stem players to the new bank. If only bolt-ons changed (exhaust, headers,
   * intake, turbo, gearbox, brakes, tyres), keeps loop phase intact while filters and
   * gains glide seamlessly to the new part values.
   */
  rebuild(build: ResolvedVehicle): void {
    this.build = build;
    const desired = selectPowertrainBank(this.catalog, build);
    if (desired !== null && desired.bankId !== this.activeBankId) {
      this.attachBankForBuild(build);
    }
  }

  update(sources: VehicleAudioSources, deltaSeconds: number): void {
    const settings = getPlayerSettings();
    const engineUserGain = effectiveEngineGain(settings);
    const sfxUserGain = effectiveSfxGain(settings);
    const attenuation = sources.local ? 1 : REMOTE_LEVEL;

    const engineFam = this.familyParams('engine');
    const exhaustFam = this.familyParams('exhaust');
    const intakeFam = this.familyParams('intake');
    const turboFam = this.familyParams('turbo');
    const transFam = this.familyParams('transmission');
    const tyreFam = this.familyParams('tyre');
    const brakeFam = this.familyParams('brake');
    const nitrousFam = this.familyParams('nitrous');

    const throttle = clamp01(sources.state.effectiveThrottle);
    const running = sources.state.engineRunning;
    const redline = Math.max(1000, this.build.model.engine.redlineRpm);
    const rpmRatio = clamp01(sources.state.engineRpm / redline);
    const onLimiter =
      sources.revLimiterLatched ??
      (sources.telemetry?.engineDriveTorqueNm === 0 && throttle > 0.5);

    // Ensure SFX master level is current before any immediate ignition/shutdown one-shot.
    this.sfx.setMasterLevel(sfxUserGain * attenuation);

    // Trigger engine-start / engine-stop before updating stems so:
    // - On start: key_on -> engine_start play cleanly first, then stems smoothly equal-power crossfade in.
    // - On stop: engine stems stay audible until stop_key finishes.
    const dt = Math.max(0, deltaSeconds);
    if (this.ignitionBusyRemainingS > 0) {
      this.ignitionBusyRemainingS = Math.max(0, this.ignitionBusyRemainingS - dt);
    }
    if (sources.events?.engineStarted) {
      const activeBank =
        this.activeBankId !== null ? this.catalog.banks[this.activeBankId] : undefined;
      const startKey =
        activeBank?.startFile !== undefined ? bankStartCacheKey(activeBank.bankId) : undefined;
      const timing = this.sfx.triggerEngineStart(engineFam.pitchScale, engineFam.gain, startKey);
      this.startHoldRemainingS = timing.holdSeconds;
      this.startFadeTotalS = timing.fadeInSeconds;
      this.startFadeElapsedS = 0;
      this.shutdownTailRemainingS = 0;
      this.shutdownTailTotalS = 0;
      if (timing.totalSeconds > 0) {
        this.ignitionBusyRemainingS = Math.max(this.ignitionBusyRemainingS, timing.totalSeconds);
      }
    } else if (running) {
      this.shutdownTailRemainingS = 0;
      this.shutdownTailTotalS = 0;
      if (this.startHoldRemainingS > 0) {
        this.startHoldRemainingS = Math.max(0, this.startHoldRemainingS - dt);
      } else if (this.startFadeTotalS > 0 && this.startFadeElapsedS < this.startFadeTotalS) {
        this.startFadeElapsedS = Math.min(this.startFadeTotalS, this.startFadeElapsedS + dt);
      }
    } else {
      this.startHoldRemainingS = 0;
      this.startFadeTotalS = 0;
      this.startFadeElapsedS = 0;
      if (sources.events?.engineStopped) {
        const stopDurationS = this.sfx.triggerEngineStop(engineFam.pitchScale, engineFam.gain);
        if (stopDurationS > 0) {
          this.shutdownTailRemainingS = stopDurationS;
          this.shutdownTailTotalS = stopDurationS;
          this.ignitionBusyRemainingS = Math.max(this.ignitionBusyRemainingS, stopDurationS);
        }
      } else if (sources.events?.engineCrankAttempted) {
        const activeBank =
          this.activeBankId !== null ? this.catalog.banks[this.activeBankId] : undefined;
        const startKey =
          activeBank?.startFile !== undefined ? bankStartCacheKey(activeBank.bankId) : undefined;
        const crankBusyS = this.sfx.triggerEngineCrank(
          engineFam.pitchScale,
          engineFam.gain,
          startKey,
        );
        this.ignitionBusyRemainingS = Math.max(this.ignitionBusyRemainingS, Math.max(crankBusyS, 0.85));
      }
    }

    const inShutdownTail = !running && this.shutdownTailRemainingS > 0;
    const stemsRunning = (running && this.startHoldRemainingS <= 0) || inShutdownTail;
    const startFadeGain =
      running && this.startHoldRemainingS <= 0 && this.startFadeTotalS > 0
        ? Math.sin(clamp01(this.startFadeElapsedS / this.startFadeTotalS) * Math.PI * 0.5)
        : 1;
    const shutdownTaper =
      inShutdownTail && this.shutdownTailTotalS > 0
        ? Math.min(1, this.shutdownTailRemainingS / Math.max(0.08, this.shutdownTailTotalS * 0.16))
        : 1;
    const stemEnvelope = stemsRunning ? startFadeGain * shutdownTaper : 0;
    const stemRpm = inShutdownTail
      ? Math.max(sources.state.engineRpm, this.build.model.engine.idleRpm * 0.85)
      : sources.state.engineRpm;
    if (inShutdownTail) {
      this.shutdownTailRemainingS = Math.max(0, this.shutdownTailRemainingS - dt);
    }

    // Active Carstasy state progress (`0..1`): sharpens powertrain presence while surging
    const rewardDuration = Math.max(0.25, this.build.model.carstasy.rewardDurationSeconds);
    const carstasyActiveRatio = clamp01(sources.state.carstasyRewardSeconds / rewardDuration);
    const carstasyClarityBoost = 1 + carstasyActiveRatio * 0.22;
    const carstasyGainLift = 1 + carstasyActiveRatio * 0.08;

    // 1. Modular RPM-tracked stems (`engine` + `exhaust` + `intake`)
    // Keep filter corners open enough for vivid presence while preserving clear audible
    // separation between stock silencers/airboxes and aftermarket sport/race hardware.
    const engineLoad = 0.62 + 0.38 * throttle;
    const engineLevel = Math.min(
      STEM_CEILING,
      STEM_BASE_WEIGHT.engine * engineFam.gain * engineLoad * carstasyGainLift * attenuation * engineUserGain,
    );
    const engineCutoffHz = engineFam.brightnessHz * (0.84 + 0.52 * throttle) * carstasyClarityBoost;

    // Exhaust breathes strongly with throttle and carries warm overrun presence above mid-RPM.
    const overrunPresence = !running ? 0 : Math.max(0, rpmRatio - 0.32) * (1 - throttle) * 0.28;
    const exhaustLoad = 0.38 + 0.62 * throttle + overrunPresence;
    const exhaustLevel = Math.min(
      STEM_CEILING,
      STEM_BASE_WEIGHT.exhaust * exhaustFam.gain * exhaustLoad * carstasyGainLift * attenuation * engineUserGain,
    );
    const exhaustCutoffHz =
      Math.max(2100, exhaustFam.brightnessHz * (0.98 + 0.62 * Math.max(throttle, overrunPresence * 1.4))) *
      carstasyClarityBoost;

    // Intake is heavily throttle-gated: tucked behind the airbox at cruise, vivid roar at WOT.
    const intakeLoad = 0.08 + 0.92 * Math.pow(throttle, 1.45);
    const intakeLevel = Math.min(
      STEM_CEILING,
      STEM_BASE_WEIGHT.intake * intakeFam.gain * intakeLoad * carstasyGainLift * attenuation * engineUserGain,
    );
    const intakeCutoffHz =
      Math.max(2400, intakeFam.brightnessHz * (0.9 + 0.72 * throttle)) * carstasyClarityBoost;

    if (this.stems !== null) {
      const exhaustRes = resolveStemResonance(exhaustFam.profiles);
      const intakeRes = resolveStemResonance(intakeFam.profiles);

      this.stems.engine.update(
        {
          rpm: stemRpm,
          running: stemsRunning,
          level: engineLevel * stemEnvelope,
          pitchScale: engineFam.pitchScale,
          cutoffHz: engineCutoffHz,
          onLimiter: running && onLimiter,
        },
        deltaSeconds,
      );
      this.stems.exhaust.update(
        {
          rpm: stemRpm,
          running: stemsRunning,
          level: exhaustLevel * stemEnvelope,
          pitchScale: exhaustFam.pitchScale,
          cutoffHz: exhaustCutoffHz,
          resonanceHz: exhaustRes.hz,
          resonanceGainDb: exhaustRes.gainDb * (0.65 + 0.35 * throttle),
          resonanceQ: exhaustRes.q,
          onLimiter: running && onLimiter,
        },
        deltaSeconds,
      );
      this.stems.intake.update(
        {
          rpm: stemRpm,
          running: stemsRunning,
          level: intakeLevel * stemEnvelope,
          pitchScale: intakeFam.pitchScale,
          cutoffHz: intakeCutoffHz,
          resonanceHz: intakeRes.hz,
          resonanceGainDb: intakeRes.gainDb * (0.45 + 0.55 * throttle),
          resonanceQ: intakeRes.q,
          onLimiter: running && onLimiter,
        },
        deltaSeconds,
      );
    }

    // 2. Exhaust overrun decel burble / crackle on lift-off (aftermarket exhausts only)
    this.updateOverrunBurble(running, throttle, rpmRatio, exhaustFam, deltaSeconds);

    // 3. Continuous procedural SFX (multi-layer tyre/drift, turbo/blower, gear whine, brakes, Carstasy bed)
    const slip = Math.abs(sources.state.slipRatio);
    const speedAbs = Math.abs(sources.state.velocityMs);
    const wheelLinearSpeed =
      Math.abs(sources.state.wheelAngularVelocity) * this.build.model.tyres.radiusM;
    const speedFactor = Math.min(1, speedAbs / 12);
    const brakeIntensity = this.brakeSignal(sources);

    const motion = sources.state.motionState;
    const inDriftMotion =
      motion === VehicleMotionState.Drift ||
      motion === VehicleMotionState.Spin ||
      motion === VehicleMotionState.Turnaround ||
      sources.turnaroundActive === true;
    const handbrakeSlide = sources.handbrakeHeld === true && speedAbs > 1.5;

    // Longitudinal slip / burnout / wheelspin intensity
    const peakSlip = Math.max(0.08, this.build.model.tyres.peakSlipRatio);
    const longitudinalSlip =
      slip > peakSlip * 0.9 && Math.max(speedAbs, wheelLinearSpeed) > 1.2
        ? clamp01((slip - peakSlip * 0.9) / 0.42)
        : 0;
    const wheelSkidIntensity = sources.skidding
      ? Math.max(0.42, clamp01(slip * 1.45)) * Math.max(0.32, speedFactor)
      : 0;

    // Sideways drift / handbrake / turnaround intensity
    const driftIntensity =
      inDriftMotion || handbrakeSlide
        ? Math.max(
            handbrakeSlide ? 0.65 * Math.min(1, speedAbs / 10) : 0,
            inDriftMotion ? Math.max(0.5, clamp01(slip * 1.2 + 0.35)) * Math.min(1, speedAbs / 10) : 0,
          )
        : 0;

    const tyreIntensity = Math.max(wheelSkidIntensity, longitudinalSlip, driftIntensity);
    const tyreSlipSpeed = clamp01(
      Math.max(Math.abs(wheelLinearSpeed - speedAbs), driftIntensity * speedAbs) / 18,
    );
    const brakeLockup =
      sources.skidding && brakeIntensity > 0.18 && !handbrakeSlide && wheelLinearSpeed < speedAbs * 0.85;

    const boostRatio = this.boostSignal(sources);
    const speedRatio = Math.min(1, speedAbs / 50);

    this.sfx.updateContinuous(
      {
        tyreIntensity,
        driftIntensity,
        tyreSlipSpeed,
        brakeLockup,
        surface: sources.state.surface,
        turboRatio: boostRatio,
        speedRatio,
        rpmRatio,
        throttle,
        brakeIntensity,
        carstasyActiveRatio,
        engineRunning: running,
        nitrousActive: sources.state.nitrousActive,
        cranking: sources.ignitionCranking === true && !running,
        families: {
          engine: engineFam,
          exhaust: exhaustFam,
          tyre: tyreFam,
          turbo: turboFam,
          transmission: transFam,
          brake: brakeFam,
          nitrous: nitrousFam,
        },
      },
      deltaSeconds,
    );

    // 4. Discrete one-shot procedural triggers accumulated from physics ticks
    const events = sources.events;
    if (events !== undefined) {
      if (events.carstasyLanded) {
        this.sfx.triggerCarstasy(exhaustFam.gain, exhaustFam.brightnessHz, transFam.pitchScale);
      } else if (events.shiftGrade === 'good' || events.shiftGrade === 'perfect') {
        this.sfx.triggerShiftGradeFeedback(events.shiftGrade, transFam.pitchScale);
      }
      if (events.gearChanged) {
        this.sfx.triggerShift({
          direction: events.shiftDirection ?? 'up',
          crunched: events.gearCrunched === true,
          transmissionType: this.build.model.transmission.type,
          transmission: transFam,
          exhaust: exhaustFam,
          throttle,
          revMatched: events.revMatched === true,
        });
      }
      if (events.blowOff) {
        this.sfx.triggerBlowOff(Math.max(0.25, boostRatio), turboFam.gain, turboFam.pitchScale);
      }
      if (events.stalled) {
        this.sfx.triggerStall(engineFam.pitchScale);
      }
      if ((events.collisionSeverity ?? 0) > 0.04) {
        this.sfx.triggerCollision(events.collisionSeverity ?? 0, {
          ...(events.collisionIsSide === true ? { isSide: true } : {}),
          ...(events.collisionScrapeSpeedMs !== undefined
            ? { scrapeSpeedMs: events.collisionScrapeSpeedMs }
            : {}),
        });
      }
    }

    // 5. Telemetry for debug panel
    this.record('engine', running ? engineLevel : 0, true);
    this.record('exhaust', running ? exhaustLevel : 0, true);
    this.record('intake', running ? intakeLevel : 0, true);
    this.record('turbo', turboFam.gain * attenuation * boostRatio * sfxUserGain, true);
    this.record('transmission', transFam.gain * attenuation * this.speedSignal(sources) * sfxUserGain, true);
    this.record('tyre', tyreFam.gain * attenuation * tyreIntensity * sfxUserGain, true);
    this.record('brake', brakeFam.gain * attenuation * brakeIntensity * sfxUserGain, true);
    this.record('suspension', this.familyParams('suspension').gain * attenuation * this.speedSignal(sources) * 0.5, false);
    this.record('damage', this.familyParams('damage').gain * attenuation, false);
    this.record(
      'nitrous',
      nitrousFam.gain * attenuation * (sources.state.nitrousActive ? 1 : 0) * sfxUserGain,
      true,
    );
    this.record('collision', (events?.collisionSeverity ?? 0) * sfxUserGain, true);
  }

  /** What every family is doing, for the debug panel. Read-only. */
  get familyLevels(): readonly FamilyLevel[] {
    return [...this.levels.values()];
  }

  /** Active powertrain acoustic bank id, e.g. `i4_25`, `v6_35`, `v8_50`. */
  get bankId(): string | null {
    return this.activeBankId;
  }

  destroy(): void {
    this.destroyStems();
    this.sfx.destroy();
  }

  // -------------------------------------------------------------------------
  // Bank lifecycle & overrun logic
  // -------------------------------------------------------------------------

  private attachBankForBuild(build: ResolvedVehicle): void {
    this.destroyStems();
    const bank = selectPowertrainBank(this.catalog, build);
    if (bank === null) return;

    const makeStem = (stem: PowertrainStemFamily): StemBankPlayer => {
      const layers = bank.stems[stem];
      const bindings = layers.map((layer) => ({
        name: layer.name,
        cacheKey: stemCacheKey(bank.bankId, stem, layer.name),
      }));
      const player = new StemBankPlayer(
        this.scene,
        { idleRpm: bank.idleRpm, redlineRpm: bank.redlineRpm, layers },
        bindings,
      );
      player.create();
      return player;
    };

    this.stems = {
      engine: makeStem('engine'),
      exhaust: makeStem('exhaust'),
      intake: makeStem('intake'),
    };
    this.activeBankId = bank.bankId;
  }

  private destroyStems(): void {
    if (this.stems !== null) {
      this.stems.engine.destroy();
      this.stems.exhaust.destroy();
      this.stems.intake.destroy();
      this.stems = null;
    }
    this.activeBankId = null;
  }

  private updateOverrunBurble(
    running: boolean,
    throttle: number,
    rpmRatio: number,
    exhaust: FamilyAudioParams,
    deltaSeconds: number,
  ): void {
    // Stock silenced exhaust (brightnessHz <= 2600) stays refined with zero overrun pops.
    const freeFlow = clamp01((exhaust.brightnessHz - 3000) / 5000);
    if (!running || freeFlow <= 0.05) {
      this.overrunPopsRemaining = 0;
      this.previousThrottle = throttle;
      return;
    }

    // Trigger a short 1-3 pop cadence when sharply lifting off from upper-mid RPM.
    if (this.previousThrottle > 0.42 && throttle < 0.1 && rpmRatio > 0.46) {
      this.overrunPopsRemaining = freeFlow > 0.6 ? 3 : freeFlow > 0.25 ? 2 : 1;
      this.overrunCooldownS = 0.06;
      this.overrunStrength = freeFlow * clamp01((rpmRatio - 0.38) / 0.55);
    }

    if (this.overrunPopsRemaining > 0 && throttle < 0.14 && rpmRatio > 0.35) {
      this.overrunCooldownS -= Math.max(0, deltaSeconds);
      if (this.overrunCooldownS <= 0) {
        this.sfx.triggerOverrunPop(
          this.overrunStrength,
          exhaust.brightnessHz,
          exhaust.pitchScale,
        );
        this.overrunPopsRemaining--;
        this.overrunStrength *= 0.72;
        this.overrunCooldownS = 0.095 + (3 - this.overrunPopsRemaining) * 0.035;
      }
    } else if (throttle >= 0.18) {
      this.overrunPopsRemaining = 0;
    }

    this.previousThrottle = throttle;
  }

  // -------------------------------------------------------------------------
  // Signals
  // -------------------------------------------------------------------------

  private familyParams(family: VehicleAudioFamily): FamilyAudioParams {
    const entry: ResolvedAudioFamily | undefined = this.build.audio.find(
      (item) => item.family === family,
    );
    if (entry === undefined) return DEFAULT_FAMILY_PARAMS;
    return {
      gain: entry.gain,
      pitchScale: entry.pitchScale,
      brightnessHz: entry.brightnessHz,
      profile: entry.profile,
      profiles: entry.profiles,
      bankId: entry.bankId,
    };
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
