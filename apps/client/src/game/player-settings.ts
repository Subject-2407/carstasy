/**
 * Player preferences — graphics/VFX, HUD, and audio — persisted locally between sessions.
 *
 * Viewing and audio choices belong to the browser, never to the authoritative simulation.
 * Every field is validated and clamped on load so corrupt or older stored data degrades
 * gracefully to defaults.
 */

export type SpeedUnit = 'kph' | 'mph';
export type EffectQuality = 'off' | 'low' | 'high';
export type LightingQuality = EffectQuality;
export type MotionBlurQuality = EffectQuality;
export type TransmissionMode = 'manual' | 'auto';
export type DrivingLayout = 'pedals' | 'side_view';

export interface PlayerSettings {
  // Driving
  /** `manual` drives the vehicle's physical gearbox; `auto` shifts and clutches for you. */
  transmissionMode: TransmissionMode;
  /** `pedals`: W/S gas/brake, A/D lanes; `side_view`: D/A drive/brake by facing, W/S lanes. */
  drivingLayout: DrivingLayout;

  // Graphics & VFX
  /** Dynamic lamp illumination: `high` (cars + streetlights/signals), `low` (cars only), `off`. */
  dynamicLighting: LightingQuality;
  /** World particles: tyre smoke, overheat bonnet steam, Carstasy exhaust flash. */
  particles: boolean;
  /** Camera & chassis motion: screen shake and rev-limiter jitter. */
  cameraEffects: boolean;
  /** High-speed wind streaks in Dynamic camera mode. */
  speedStreaks: boolean;
  /** Subtle edge darkening around the game viewport (never covers the HUD). */
  vignette: boolean;
  /** Car-focused directional motion blur at speed: `off`, `low`, or `high`. */
  motionBlur: MotionBlurQuality;
  /** Zoom-out adaptive edge & texture smoothing when camera zoom is below 1.0x. */
  edgeSmoothing: boolean;

  // HUD
  /** Displayed speed unit in the driving HUD. */
  speedUnit: SpeedUnit;
  /** Show compact on-screen quick controls hint strip. */
  showControlsHint: boolean;
  /** Show F3 left/right developer telemetry columns on the bottom bar. */
  debugTelemetry: boolean;

  // Audio
  /** Master mute toggle. */
  muted: boolean;
  /** Master volume multiplier, `0..1`. */
  masterVolume: number;
  /** Engine audio volume multiplier, `0..1`. */
  engineVolume: number;
  /** Driving SFX volume multiplier (tyres, shifts, turbo, Carstasy, crashes), `0..1`. */
  sfxVolume: number;
}

export const DEFAULT_PLAYER_SETTINGS: Readonly<PlayerSettings> = Object.freeze({
  transmissionMode: 'manual',
  drivingLayout: 'pedals',
  dynamicLighting: 'high',
  particles: true,
  cameraEffects: true,
  speedStreaks: true,
  vignette: true,
  motionBlur: 'low',
  edgeSmoothing: true,
  speedUnit: 'kph',
  showControlsHint: true,
  debugTelemetry: false,
  muted: false,
  masterVolume: 0.85,
  engineVolume: 0.85,
  sfxVolume: 0.85,
});

const STORAGE_KEY = 'carstasy.settings.v1';

const TRANSMISSION_MODES: readonly TransmissionMode[] = ['manual', 'auto'];
const DRIVING_LAYOUTS: readonly DrivingLayout[] = ['pedals', 'side_view'];
const EFFECT_QUALITIES: readonly EffectQuality[] = ['off', 'low', 'high'];
const SPEED_UNITS: readonly SpeedUnit[] = ['kph', 'mph'];

type Listener = (settings: Readonly<PlayerSettings>) => void;

let current: PlayerSettings | null = null;
const listeners = new Set<Listener>();

function clamp01(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return value < 0 ? 0 : value > 1 ? 1 : value;
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function sanitise(raw: Partial<Record<keyof PlayerSettings, unknown>>): PlayerSettings {
  const txMode = TRANSMISSION_MODES.find((m) => m === raw.transmissionMode);
  const layout = DRIVING_LAYOUTS.find((l) => l === raw.drivingLayout);
  const lighting = EFFECT_QUALITIES.find((q) => q === raw.dynamicLighting);
  const blur = EFFECT_QUALITIES.find((q) => q === raw.motionBlur);
  const unit = SPEED_UNITS.find((u) => u === raw.speedUnit);
  return {
    transmissionMode: txMode ?? DEFAULT_PLAYER_SETTINGS.transmissionMode,
    drivingLayout: layout ?? DEFAULT_PLAYER_SETTINGS.drivingLayout,
    dynamicLighting: lighting ?? DEFAULT_PLAYER_SETTINGS.dynamicLighting,
    particles: bool(raw.particles, DEFAULT_PLAYER_SETTINGS.particles),
    cameraEffects: bool(raw.cameraEffects, DEFAULT_PLAYER_SETTINGS.cameraEffects),
    speedStreaks: bool(raw.speedStreaks, DEFAULT_PLAYER_SETTINGS.speedStreaks),
    vignette: bool(raw.vignette, DEFAULT_PLAYER_SETTINGS.vignette),
    motionBlur: blur ?? DEFAULT_PLAYER_SETTINGS.motionBlur,
    edgeSmoothing: bool(raw.edgeSmoothing, DEFAULT_PLAYER_SETTINGS.edgeSmoothing),
    speedUnit: unit ?? DEFAULT_PLAYER_SETTINGS.speedUnit,
    showControlsHint: bool(raw.showControlsHint, DEFAULT_PLAYER_SETTINGS.showControlsHint),
    debugTelemetry: bool(raw.debugTelemetry, DEFAULT_PLAYER_SETTINGS.debugTelemetry),
    muted: bool(raw.muted, DEFAULT_PLAYER_SETTINGS.muted),
    masterVolume: clamp01(raw.masterVolume, DEFAULT_PLAYER_SETTINGS.masterVolume),
    engineVolume: clamp01(raw.engineVolume, DEFAULT_PLAYER_SETTINGS.engineVolume),
    sfxVolume: clamp01(raw.sfxVolume, DEFAULT_PLAYER_SETTINGS.sfxVolume),
  };
}

function loadFromStorage(): PlayerSettings {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return { ...DEFAULT_PLAYER_SETTINGS };
    const parsed = JSON.parse(raw) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return { ...DEFAULT_PLAYER_SETTINGS };
    }
    return sanitise(parsed as Partial<Record<keyof PlayerSettings, unknown>>);
  } catch {
    return { ...DEFAULT_PLAYER_SETTINGS };
  }
}

function saveToStorage(settings: PlayerSettings): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Private browsing or blocked storage: settings still live for the session.
  }
}

function notify(settings: Readonly<PlayerSettings>): void {
  for (const listener of listeners) listener(settings);
}

/** Read the current player settings, loading lazily from storage on first call. */
export function getPlayerSettings(): Readonly<PlayerSettings> {
  if (current === null) current = loadFromStorage();
  return current;
}

/** Merge a partial update into settings, persist it, and notify all subscribers. */
export function updatePlayerSettings(patch: Partial<PlayerSettings>): Readonly<PlayerSettings> {
  const base = getPlayerSettings();
  current = sanitise({ ...base, ...patch });
  saveToStorage(current);
  notify(current);
  return current;
}

/** Restore every setting to its default value. */
export function resetPlayerSettings(): Readonly<PlayerSettings> {
  current = { ...DEFAULT_PLAYER_SETTINGS };
  saveToStorage(current);
  notify(current);
  return current;
}

/** Subscribe to settings changes. Returns an unsubscribe callback. */
export function onPlayerSettingsChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Effective engine gain (`0..1`) accounting for mute, master, and engine volume. */
export function effectiveEngineGain(settings: Readonly<PlayerSettings>): number {
  return settings.muted ? 0 : settings.masterVolume * settings.engineVolume;
}

/** Effective driving SFX gain (`0..1`) accounting for mute, master, and SFX volume. */
export function effectiveSfxGain(settings: Readonly<PlayerSettings>): number {
  return settings.muted ? 0 : settings.masterVolume * settings.sfxVolume;
}

/** Clear the in-memory cache (for unit tests). */
export function resetPlayerSettingsCache(): void {
  current = null;
}
