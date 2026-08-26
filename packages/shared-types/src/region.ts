/**
 * Region definitions and the single live world state.
 *
 * `RegionState` is the one structure every environmental system reads from
 * (CLAUDE.md invariant 6, SRS §51). Weather, lighting, surface condition, audio
 * environment and ambience all derive from it. No system may independently guess
 * environmental conditions, and nothing here is ever taken from the *player's* real
 * location — region state is region-specific (SRS §63.1-2).
 */

import type { EventInstanceId, RegionId, RegionInstanceId } from './ids.js';
import type {
  AcousticZone,
  PrecipitationType,
  SurfaceType,
  TimeState,
  WeatherCondition,
} from './enums.js';

// ---------------------------------------------------------------------------
// Static region definition
// ---------------------------------------------------------------------------

/** Colour and intensity targets for one time state. Applied at runtime, never baked. */
export interface LightingProfileEntry {
  /** Ambient tint as `#rrggbb`. Multiplied over neutral base assets. */
  ambientColour: string;
  /** `0..1` ambient light level. */
  ambientIntensity: number;
  /** Directional sun/moon tint as `#rrggbb`. */
  worldLightColour: string;
  /** `0..1` directional light level. */
  worldLightIntensity: number;
  /** Whether streetlights, window lights and headlights default to on. */
  artificialLightsOn: boolean;
}

export interface RegionAudioProfile {
  /** Ambience bed asset ids keyed by time state. */
  ambienceByTimeState: Readonly<Record<TimeState, string>>;
  /** Region music playlist asset ids. */
  musicTrackIds: readonly string[];
  /** Default acoustic zone for open world space in this region. */
  defaultAcousticZone: AcousticZone;
}

export interface RegionWeatherConfig {
  /** Latitude used for the weather query and sun position. */
  latitude: number;
  longitude: number;
  /** Seconds between backend weather polls (SRS §19.2). Never per-client, never per-frame. */
  pollIntervalSeconds: number;
  /** Seconds over which a condition change is blended in (SRS §19.4). */
  transitionSeconds: number;
}

/** A playable region (SRS §27.3). Adding one should be data, not engine code. */
export interface Region {
  id: RegionId;
  name: string;
  country: string;
  /** IANA timezone, e.g. `America/Los_Angeles`. Drives local time (SRS §18.1). */
  timezone: string;
  latitude: number;
  longitude: number;
  /** World extent in metres along x. */
  widthM: number;
  /** Spawn point for players arriving with no saved position. */
  defaultSpawnM: number;
  audioProfile: RegionAudioProfile;
  lightingProfile: Readonly<Record<TimeState, LightingProfileEntry>>;
  weatherConfig: RegionWeatherConfig;
}

// ---------------------------------------------------------------------------
// Live state
// ---------------------------------------------------------------------------

/** Normalized weather, produced by the backend from a provider (SRS §19.1). */
export interface WeatherState {
  condition: WeatherCondition;
  precipitation: PrecipitationType;
  /** `0..1` precipitation intensity. */
  precipitationIntensity: number;
  /** `0..1` cloud cover. */
  cloudCover: number;
  /** `0..1` fog density. */
  fogDensity: number;
  temperatureC: number;
  windSpeedMs: number;
  /** `-1` blowing left, `1` blowing right. */
  windDirection: number;
  /** Epoch millis the provider sample was taken. */
  observedAtMs: number;
}

/** Region-local clock (SRS §18). Never the player's device clock. */
export interface RegionTimeState {
  /** Epoch millis, so client and server agree without parsing. */
  epochMs: number;
  /** IANA timezone this was resolved in. */
  timezone: string;
  /** Local hour, `0..23`. */
  hour: number;
  minute: number;
  /** `0..1` fraction through the local day. Drives continuous lighting blends. */
  dayFraction: number;
  state: TimeState;
  /** `0..1` blend into the *next* time state, so lighting never pops. */
  stateBlend: number;
  sunriseEpochMs: number;
  sunsetEpochMs: number;
}

/** Resolved lighting for this instant, derived from time and weather. */
export interface LightingState {
  ambientColour: string;
  ambientIntensity: number;
  worldLightColour: string;
  worldLightIntensity: number;
  artificialLightsOn: boolean;
}

/**
 * Road condition derived from weather (SRS §51).
 *
 * The physics grip model reads `gripMultiplier` from here; it must not re-derive
 * wetness from the weather condition itself.
 */
export interface SurfaceState {
  /** Base surface type of the road network in this region. */
  baseSurface: SurfaceType;
  /** The surface as currently conditioned, e.g. asphalt becomes wet asphalt. */
  effectiveSurface: SurfaceType;
  /** `0..1` road wetness. Also drives reflections and tyre audio selection. */
  wetness: number;
  /** `0..1` standing snow or ice coverage. */
  iceCoverage: number;
  /** Multiplier applied to tyre peak friction, after surface type. */
  gripMultiplier: number;
}

/** Audio environment selection (SRS §21.6, §51). */
export interface AudioEnvironmentState {
  zone: AcousticZone;
  /** `0..1` wet-signal level for the zone's reverb. */
  reverbMix: number;
  /** Low-pass cutoff in Hz applied by the zone. */
  lowPassHz: number;
  /** Currently selected ambience bed asset id. */
  ambienceId: string;
  /** `0..1` weather audio bed level. */
  weatherAudioLevel: number;
}

/**
 * The single unified world state (SRS §51, CLAUDE.md invariant 6).
 *
 * Broadcast by the region room; consumed by lighting, weather VFX, the grip model,
 * tyre audio and ambience. One state in, everything downstream agrees.
 */
export interface RegionState {
  regionId: RegionId;
  instanceId: RegionInstanceId;
  time: RegionTimeState;
  weather: WeatherState;
  lighting: LightingState;
  surface: SurfaceState;
  audio: AudioEnvironmentState;
  activeEventInstanceIds: readonly EventInstanceId[];
  /** Number of players currently in this instance. */
  playerCount: number;
}
