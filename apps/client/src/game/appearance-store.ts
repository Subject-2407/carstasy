/**
 * The player's appearance, kept between sessions.
 *
 * In the browser's storage until persistence arrives (ROADMAP P8), after which the server
 * holds it and this becomes a cache. Either way a stored appearance is *intent*: it is run
 * through `appearanceProblems` on the way in, and one that names a garment the catalogue
 * no longer has — or was edited by hand — is dropped for the default rather than drawn.
 */

import { DEFAULT_APPEARANCES, appearanceProblems } from '@carstasy/game-data';
import type { AvatarAppearance } from '@carstasy/shared-types';

const STORAGE_KEY = 'carstasy.appearance.v1';

export function loadAppearance(): AvatarAppearance {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return DEFAULT_APPEARANCES.male;
    const parsed = JSON.parse(raw) as AvatarAppearance;
    return appearanceProblems(parsed).length === 0 ? parsed : DEFAULT_APPEARANCES.male;
  } catch {
    // Unparseable, or storage is blocked: a new player, as far as anyone can tell.
    return DEFAULT_APPEARANCES.male;
  }
}

export function saveAppearance(look: AvatarAppearance): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, JSON.stringify(look));
  } catch {
    // Private windows and blocked storage: the look lasts the session, which is fine.
  }
}
