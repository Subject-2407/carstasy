/**
 * The player's camera mode, kept between sessions.
 *
 * A viewing preference, not game state: it lives in the browser and never reaches the
 * server. Anything unreadable or unknown falls back to the default mode — including the
 * `cursor` mode older builds saved, which is now free look rather than a mode.
 */

import { CAMERA_MODES } from './camera.js';
import type { CameraMode } from './camera.js';

const STORAGE_KEY = 'carstasy.camera-mode.v1';

export function loadCameraMode(): CameraMode {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    return CAMERA_MODES.find((mode) => mode === raw) ?? 'default';
  } catch {
    return 'default';
  }
}

export function saveCameraMode(mode: CameraMode): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, mode);
  } catch {
    // Private windows and blocked storage: the mode lasts the session.
  }
}
