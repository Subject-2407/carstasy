/**
 * The top-right toolbar and the three panels hanging off it.
 *
 * One object owns the whole HTML layer, so a scene that restarts — which `WorldScene`
 * does on every area crossing — attaches to an overlay that is already there rather than
 * building a second one on top of the first. That is the same trap the debug overlay
 * scene documents about `scene.launch`, and it is worse here: a duplicated DOM overlay
 * survives the scene that made it.
 *
 * ## Why a toolbar and not more keys
 *
 * F3 already toggles the pixel HUD, and the digits 1–9 are the time-of-day shortcuts.
 * More importantly, a discoverable button is the difference between a feature the player
 * uses and one only its author knows about — the request was for a menu, and a menu is
 * a thing you can find by looking.
 *
 * The keyboard bindings that do exist are `C`, `I` and `B`, and both are deliberately not
 * `InputManager` actions: they are not rebindable player controls, they are the same
 * kind of developer affordance as the time keys, and routing them through the binding
 * system would have put them in the controls menu as though they were driving inputs.
 */

import { ensureOverlayRoot, ensureToolbar, Toast, suspendGameInputWhileTyping, toolbarButton } from './overlay.js';
import { DebugPanel } from './debug-panel.js';
import { SpawnPanel } from './spawn-panel.js';
import { InventoryPanel } from './inventory-panel.js';
import { AvatarPanel } from './avatar-panel.js';
import type { OverlayContext } from './overlay-context.js';

/** Keys the overlay claims for itself. Not rebindable, and deliberately so. */
type PanelName = 'avatar' | 'inventory' | 'spawn' | 'debug';

const TOGGLE_KEYS: Readonly<Record<string, PanelName>> = Object.freeze({
  // C for character: what the player looks like.
  KeyC: 'avatar',
  KeyI: 'inventory',
  KeyB: 'spawn',
  F2: 'debug',
});

export class GameOverlay {
  private readonly root: HTMLDivElement;
  private readonly toast: Toast;
  private readonly debug: DebugPanel;
  private readonly spawn: SpawnPanel;
  private readonly inventory: InventoryPanel;
  private readonly avatar: AvatarPanel;
  private readonly buttons: Record<string, HTMLButtonElement>;
  private readonly detachTyping: () => void;
  private readonly onKeyDown: (event: KeyboardEvent) => void;

  constructor(context: OverlayContext, setInputSuspended: (suspended: boolean) => void) {
    this.root = ensureOverlayRoot();
    const bar = ensureToolbar(this.root);
    bar.replaceChildren();

    this.toast = new Toast(this.root);
    this.debug = new DebugPanel(this.root, context);
    this.spawn = new SpawnPanel(this.root, context);
    this.inventory = new InventoryPanel(this.root, context);
    this.avatar = new AvatarPanel(this.root, context);

    this.buttons = {
      avatar: toolbarButton(bar, 'Avatar', () => this.toggle('avatar')),
      inventory: toolbarButton(bar, 'Inventory', () => this.toggle('inventory')),
      spawn: toolbarButton(bar, 'Spawn', () => this.toggle('spawn')),
      debug: toolbarButton(bar, 'Debug', () => this.toggle('debug')),
    };

    this.detachTyping = suspendGameInputWhileTyping(this.root, setInputSuspended);

    this.onKeyDown = (event: KeyboardEvent): void => {
      // A keystroke aimed at the filter box is not a shortcut.
      if (event.target instanceof HTMLInputElement) return;
      const which = TOGGLE_KEYS[event.code];
      if (which === undefined) return;
      event.preventDefault();
      this.toggle(which);
    };
    window.addEventListener('keydown', this.onKeyDown);
  }

  /**
   * Open or close one panel.
   *
   * Panels are not mutually exclusive on purpose: reading telemetry while fitting a part
   * is the normal way to use this, and a UI that closed the diagnostics every time the
   * bag opened would make comparing before and after impossible.
   */
  toggle(which: PanelName): void {
    const panel =
      which === 'avatar'
        ? this.avatar
        : which === 'inventory'
          ? this.inventory
          : which === 'spawn'
            ? this.spawn
            : this.debug;
    const next = !panel.isOpen;
    panel.setOpen(next);
    this.buttons[which]?.setAttribute('aria-pressed', String(next));
  }

  /** Say something briefly. Routed through here so panels do not each own a toast. */
  say(message: string): void {
    this.toast.show(message);
  }

  /** Tell the open panels that the car under them has changed. */
  vehicleChanged(): void {
    this.inventory.refresh();
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.detachTyping();
    this.debug.destroy();
    this.spawn.destroy();
    this.inventory.destroy();
    this.avatar.destroy();
    this.toast.destroy();
    // The root and its stylesheet stay: they are page-level and outlive any one scene.
    ensureToolbar(this.root).replaceChildren();
  }
}
