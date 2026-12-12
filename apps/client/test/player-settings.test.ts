import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PLAYER_SETTINGS,
  effectiveEngineGain,
  effectiveSfxGain,
  getPlayerSettings,
  onPlayerSettingsChange,
  resetPlayerSettings,
  resetPlayerSettingsCache,
  updatePlayerSettings,
} from '../src/game/player-settings.js';

afterEach(() => {
  resetPlayerSettings();
  resetPlayerSettingsCache();
});

describe('player-settings', () => {
  it('starts with safe defaults', () => {
    const s = getPlayerSettings();
    expect(s).toEqual(DEFAULT_PLAYER_SETTINGS);
    expect(s.transmissionMode).toBe('manual');
    expect(s.drivingLayout).toBe('pedals');
    expect(s.showControlsHint).toBe(true);
    expect(s.debugTelemetry).toBe(false);
    expect(s.dynamicLighting).toBe('high');
  });

  it('persists driving assist preferences cleanly', () => {
    const updated = updatePlayerSettings({
      transmissionMode: 'auto',
      drivingLayout: 'side_view',
      showControlsHint: false,
    });
    expect(updated.transmissionMode).toBe('auto');
    expect(updated.drivingLayout).toBe('side_view');
    expect(updated.showControlsHint).toBe(false);
  });

  it('clamps volumes and notifies subscribers on update', () => {
    const seen: number[] = [];
    const off = onPlayerSettingsChange((next) => seen.push(next.masterVolume));

    const updated = updatePlayerSettings({ masterVolume: 1.8, sfxVolume: -0.4, speedUnit: 'mph' });
    expect(updated.masterVolume).toBe(1);
    expect(updated.sfxVolume).toBe(0);
    expect(updated.speedUnit).toBe('mph');
    expect(seen).toEqual([1]);

    off();
    updatePlayerSettings({ masterVolume: 0.5 });
    expect(seen).toEqual([1]);
  });

  it('computes effective audio gains with mute respected', () => {
    const active = updatePlayerSettings({ muted: false, masterVolume: 0.5, engineVolume: 0.8, sfxVolume: 0.6 });
    expect(effectiveEngineGain(active)).toBeCloseTo(0.4, 5);
    expect(effectiveSfxGain(active)).toBeCloseTo(0.3, 5);

    const muted = updatePlayerSettings({ muted: true });
    expect(effectiveEngineGain(muted)).toBe(0);
    expect(effectiveSfxGain(muted)).toBe(0);
  });
});
