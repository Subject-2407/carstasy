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
 * The keyboard bindings that do exist are `C`, `I`, `B`, `T` and `V` (camera mode), and all are deliberately not
 * `InputManager` actions: they are not rebindable player controls, they are the same
 * kind of developer affordance as the time keys, and routing them through the binding
 * system would have put them in the controls menu as though they were driving inputs.
 */

import { ensureOverlayRoot, ensureToolbar, Toast, suspendGameInputWhileTyping, toolbarButton } from './overlay.js';
import { DebugPanel } from './debug-panel.js';
import { SpawnPanel } from './spawn-panel.js';
import { InventoryPanel } from './inventory-panel.js';
import { AvatarPanel } from './avatar-panel.js';
import { TeleportPanel } from './teleport-panel.js';
import { SettingsPanel } from './settings-panel.js';
import { ControlsHintBar, ControlsPanel } from './controls-panel.js';
import type { OverlayContext } from './overlay-context.js';
import { CAMERA_MODES } from '../../game/camera.js';
import type { CameraMode } from '../../game/camera.js';
import { isHudHiddenByPlayer } from '../hud-layout.js';

const CAMERA_MODE_LABELS: Readonly<Record<CameraMode, string>> = Object.freeze({
  default: 'Default',
  dynamic: 'Dynamic',
});

const CAMERA_MODE_HINTS: Readonly<Record<CameraMode, string>> = Object.freeze({
  default: 'Camera: fixed framing, no zoom',
  dynamic: 'Camera: zooms and shakes with the drive',
});

const FREE_LOOK_HINT = 'Free look: the view leans toward the mouse, wheel zooms. Hold right mouse to look.';

/** Cycles the camera mode, like the toolbar button. */
const CAMERA_KEY = 'KeyV';

/** Keys the overlay claims for itself. Not rebindable, and deliberately so. */
type PanelName = 'avatar' | 'inventory' | 'spawn' | 'teleport' | 'settings' | 'controls' | 'debug';

const TOGGLE_KEYS: Readonly<Record<string, PanelName>> = Object.freeze({
  // C for character: what the player looks like.
  KeyC: 'avatar',
  KeyI: 'inventory',
  KeyB: 'spawn',
  KeyT: 'teleport',
  KeyO: 'settings',
  KeyH: 'controls',
  F2: 'debug',
});

export class GameOverlay {
  private readonly root: HTMLDivElement;
  private readonly toast: Toast;
  private readonly debug: DebugPanel;
  private readonly spawn: SpawnPanel;
  private readonly inventory: InventoryPanel;
  private readonly avatar: AvatarPanel;
  private readonly teleport: TeleportPanel;
  private readonly settings: SettingsPanel;
  private readonly controls: ControlsPanel;
  private readonly controlsHint: ControlsHintBar;
  private readonly buttons: Record<string, HTMLButtonElement>;
  private readonly cameraButton: HTMLButtonElement;
  private readonly freeLookButton: HTMLButtonElement;
  private readonly context: OverlayContext;
  private readonly detachTyping: () => void;
  private readonly onKeyDown: (event: KeyboardEvent) => void;

  constructor(context: OverlayContext, setInputSuspended: (suspended: boolean) => void) {
    this.context = context;
    this.root = ensureOverlayRoot();
    this.root.hidden = isHudHiddenByPlayer();
    const bar = ensureToolbar(this.root);
    bar.replaceChildren();

    this.toast = new Toast(this.root);
    this.debug = new DebugPanel(this.root, context);
    this.spawn = new SpawnPanel(this.root, context);
    this.inventory = new InventoryPanel(this.root, context);
    this.avatar = new AvatarPanel(this.root, context);
    this.teleport = new TeleportPanel(this.root, context);
    this.settings = new SettingsPanel(this.root, (message) => this.toast.show(message));
    this.controls = new ControlsPanel(this.root);
    this.controlsHint = new ControlsHintBar(this.root, () => this.toggle('controls'));

    this.buttons = {
      avatar: toolbarButton(bar, 'Avatar', () => this.toggle('avatar')),
      inventory: toolbarButton(bar, 'Inventory', () => this.toggle('inventory')),
      spawn: toolbarButton(bar, 'Spawn', () => this.toggle('spawn')),
      teleport: toolbarButton(bar, 'Teleport', () => this.toggle('teleport')),
      settings: toolbarButton(bar, 'Settings', () => this.toggle('settings')),
      controls: toolbarButton(bar, 'Controls', () => this.toggle('controls')),
      debug: toolbarButton(bar, 'Debug', () => this.toggle('debug')),
    };
    // Not a panel toggle, so it reports the mode it is in rather than pressed/unpressed.
    this.cameraButton = toolbarButton(bar, '', () => this.cycleCameraMode());
    this.cameraButton.removeAttribute('aria-pressed');
    this.showCameraMode();
    // A latch, so it does report pressed: on means free look without holding the button.
    this.freeLookButton = toolbarButton(bar, 'Free look', () => this.toggleFreeLook());
    this.freeLookButton.title = FREE_LOOK_HINT;
    this.freeLookButton.setAttribute('aria-pressed', String(context.freeLookLatched()));

    this.detachTyping = suspendGameInputWhileTyping(this.root, setInputSuspended);

    this.onKeyDown = (event: KeyboardEvent): void => {
      // A keystroke aimed at the filter box is not a shortcut.
      if (event.target instanceof HTMLInputElement) return;
      if (event.code === CAMERA_KEY) {
        event.preventDefault();
        this.cycleCameraMode();
        return;
      }
      const which = event.key === '?' ? 'controls' : TOGGLE_KEYS[event.code];
      if (which === undefined) return;
      if (this.root.hidden) return;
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
            : which === 'teleport'
              ? this.teleport
              : which === 'settings'
                ? this.settings
                : which === 'controls'
                  ? this.controls
                  : this.debug;
    const next = !panel.isOpen;
    panel.setOpen(next);
    this.buttons[which]?.setAttribute('aria-pressed', String(next));
    if (which === 'debug') {
      this.controlsHint.setContext(this.context.activeVehicle()?.driving ?? false, this.debug.isOpen);
    }
  }

  /** Latch free look on, or let it go back to the right mouse button alone. */
  toggleFreeLook(): void {
    const next = !this.context.freeLookLatched();
    this.context.setFreeLookLatched(next);
    this.freeLookButton.setAttribute('aria-pressed', String(next));
    this.toast.show(next ? 'Free look on — the wheel zooms' : 'Free look off — hold right mouse to look');
  }

  /** Default, then dynamic, then round again. */
  cycleCameraMode(): void {
    const index = CAMERA_MODES.indexOf(this.context.cameraMode());
    const next = CAMERA_MODES[(index + 1) % CAMERA_MODES.length] ?? 'default';
    this.context.setCameraMode(next);
    this.showCameraMode();
    this.toast.show(CAMERA_MODE_HINTS[next]);
  }

  private showCameraMode(): void {
    const mode = this.context.cameraMode();
    this.cameraButton.textContent = `Camera: ${CAMERA_MODE_LABELS[mode]}`;
    this.cameraButton.title = `${CAMERA_MODE_HINTS[mode]} (V to cycle)`;
  }

  /** Say something briefly. Routed through here so panels do not each own a toast. */
  say(message: string): void {
    this.toast.show(message);
  }

  /** Hide or show the entire HTML overlay (toolbar, open panels, and toasts). */
  setHidden(hidden: boolean): void {
    this.root.hidden = hidden;
  }

  /** Tell the open panels that the car under them has changed. */
  vehicleChanged(): void {
    this.inventory.refresh();
  }

  /** Keep the compact top-left controls hint synced with on-foot vs. driving state. */
  setDrivingContext(driving: boolean): void {
    this.controlsHint.setContext(driving, this.debug.isOpen);
  }

  destroy(): void {
    window.removeEventListener('keydown', this.onKeyDown);
    this.detachTyping();
    this.debug.destroy();
    this.spawn.destroy();
    this.inventory.destroy();
    this.avatar.destroy();
    this.teleport.destroy();
    this.settings.destroy();
    this.controls.destroy();
    this.controlsHint.destroy();
    this.toast.destroy();
    // The root and its stylesheet stay: they are page-level and outlive any one scene.
    ensureToolbar(this.root).replaceChildren();
  }
}
