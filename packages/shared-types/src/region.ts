/**
 * Region definitions and the single live world state.
 *
 * Time, weather and lighting are resolved once per **region** and shared by every area
 * and instance inside it (CLAUDE.md invariant 13, SRS §6.1.1, §27.5). No system may
 * independently guess environmental conditions, and nothing here is ever taken from the
 * *player's* real location — region state is region-specific (SRS §63.1-2).
 */

import type { AreaId, AreaInstanceId, EventInstanceId, RegionId } from './ids.js';
import type { AreaWeatherModifiers } from './area.js';
import type {
  AcousticZone,
  DriveSide,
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

/**
 * A region (SRS §27.3). Carries identity and environmental context; it holds no
 * playable geometry of its own — that belongs to its areas (SRS §7.1-7.2).
 */
export interface Region {
  id: RegionId;
  name: string;
  country: string;
  /** IANA timezone, e.g. `America/Los_Angeles`. Drives local time (SRS §18.1). */
  timezone: string;
  latitude: number;
  longitude: number;
  /**
   * Which side of the road this region drives on (SRS §9.3 "traffic rules").
   *
   * Region-level because it is a property of the *country*, not of a street, and every
   * area inside a region inherits it. What reads it: which kerb a junction's signal
   * head stands on, which lane an approach uses, and eventually which way NPC traffic
   * turns. Los Angeles is `right`; a Tokyo or London region would say `left` and the
   * same code would put the heads on the other kerb with no other change.
   */
  driveSide: DriveSide;
  areaIds: readonly AreaId[];
  defaultAreaId: AreaId;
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
 * The region-wide slice of live state (SRS §27.5, §51, CLAUDE.md invariant 6).
 *
 * Resolved once per region and shared by every area inside it — never re-derived per
 * area. `activeAreas` carries each area's own derived slice (`LiveAreaState`).
 */
export interface LiveRegionState {
  regionId: RegionId;
  localTime: RegionTimeState;
  weather: WeatherState;
  lighting: LightingState;
  activeAreas: readonly LiveAreaState[];
}

/**
 * The per-area slice of live state (SRS §27.5).
 *
 * `effectiveWeather` is the regional `WeatherState` with this area's
 * `AreaWeatherModifiers` applied — an adjustment, never a second source of truth
 * (SRS §6.1.1). Consumed by lighting, weather VFX, the grip model, tyre audio and
 * ambience for players standing in this area.
 */
export interface LiveAreaState {
  areaId: AreaId;
  effectiveWeather: WeatherState;
  surface: SurfaceState;
  audio: AudioEnvironmentState;
  activeEventInstanceIds: readonly EventInstanceId[];
  activeInstances: readonly AreaInstanceId[];
  /** Number of players currently across all of this area's instances. */
  playerCount: number;
}

/**
 * Apply an area's weather modifiers to the regional weather.
 *
 * The only place a modifier is allowed to touch weather — every other system reads
 * `LiveAreaState.effectiveWeather` rather than combining a modifier with the regional
 * state itself, so there is exactly one derivation to keep correct (CLAUDE.md
 * invariant 6).
 */
export function effectiveWeather(
  regional: WeatherState,
  modifiers: AreaWeatherModifiers,
): WeatherState {
  return {
    ...regional,
    fogDensity: Math.min(1, Math.max(0, regional.fogDensity + modifiers.fogBias)),
    windSpeedMs: Math.max(0, regional.windSpeedMs - modifiers.windShelter),
  };
}
