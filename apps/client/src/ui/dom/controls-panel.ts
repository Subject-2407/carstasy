/**
 * Controls cheat-sheet panel and compact top-left quick-hint strip.
 *
 * Adapts to the player's current mode (on foot vs. Manual vs. Auto transmission) and
 * shows both keyboard and standard gamepad bindings so new players can drive smoothly
 * without memorizing keys first.
 */

import {
  getPlayerSettings,
  onPlayerSettingsChange,
  updatePlayerSettings,
  type PlayerSettings,
} from '../../game/player-settings.js';
import { el, Panel, Section } from './overlay.js';

interface ControlRow {
  action: string;
  keys: string;
  gamepad?: string;
}

function drivingRowsFor(settings: Readonly<PlayerSettings>): readonly ControlRow[] {
  const isAuto = settings.transmissionMode === 'auto';
  const isSideView = settings.drivingLayout === 'side_view';
  const primary: ControlRow[] = isSideView
    ? [
        {
          action: isAuto ? 'Drive / Brake & Reverse (by facing)' : 'Drive / Brake (by facing)',
          keys: 'D / A  or  → / ←',
          gamepad: 'RT / LT',
        },
        { action: 'Lane Up / Down', keys: 'W / S  or  ↑ / ↓', gamepad: 'D-Up / D-Down' },
      ]
    : [
        {
          action: isAuto ? 'Throttle / Brake & Reverse' : 'Throttle / Brake',
          keys: 'W / S',
          gamepad: 'RT / LT',
        },
        { action: 'Lane Steer', keys: 'A / D  or  ← / →', gamepad: 'D-Left / D-Right' },
      ];

  const shifting: ControlRow[] = isAuto
    ? [{ action: 'Toggle Reverse (optional)', keys: 'R', gamepad: 'D-Down' }]
    : [
        { action: 'Clutch Pedal', keys: 'Left Shift', gamepad: 'LB' },
        { action: 'Shift Up / Down', keys: 'E / Q', gamepad: 'RB / X' },
        { action: 'Toggle Reverse', keys: 'R', gamepad: 'D-Down' },
      ];

  return [
    ...primary,
    ...shifting,
    { action: 'Handbrake', keys: 'Space', gamepad: 'B' },
    { action: 'Nitrous (if fitted)', keys: 'Left Ctrl', gamepad: 'A' },
    {
      action: 'U-Turn (while moving)',
      keys: isSideView ? 'Alt + W / S' : 'Alt + A / D',
      gamepad: 'L3 + Steer',
    },
    { action: 'Headlights On / Off', keys: 'V' },
    { action: 'High Beam Toggle', keys: 'B' },
    {
      action: 'Ignition / Start Engine',
      keys: isAuto ? 'G' : 'G (in N or Shift)',
      gamepad: 'Start',
    },
    { action: 'Enter / Exit Vehicle', keys: 'F', gamepad: 'Y' },
  ];
}

const ON_FOOT_ROWS: readonly ControlRow[] = [
  { action: 'Move', keys: 'W A S D  or  Arrows', gamepad: 'D-Pad' },
  { action: 'Sprint', keys: 'Left Shift', gamepad: 'LB' },
  { action: 'Board Car / Enter Door', keys: 'F', gamepad: 'Y' },
];

const INTERFACE_ROWS: readonly ControlRow[] = [
  { action: 'Settings (Auto/Manual, VFX)', keys: 'O' },
  { action: 'Inventory / Parts / Tuning', keys: 'I' },
  { action: 'Spawn Cars & Parts', keys: 'P' },
  { action: 'Avatar / Teleport', keys: 'M / T' },
  { action: 'Camera Mode / Free Look', keys: 'C / Right Mouse' },
  { action: 'Hide All HUD', keys: '`' },
  { action: 'Debug Telemetry / Panel', keys: 'F3 / F2' },
  { action: 'Toggle Controls Help', keys: 'H  or  ?' },
];

export class ControlsPanel {
  private readonly panel: Panel;
  private readonly drivingSection: Section;
  private readonly modeNote: HTMLDivElement;
  private readonly unsubscribe: () => void;

  constructor(parent: HTMLElement) {
    this.panel = new Panel(parent, { title: 'Controls', wide: true });

    this.modeNote = el('div', 'cst-note');
    this.modeNote.style.paddingTop = '6px';
    this.panel.body.append(this.modeNote);

    this.drivingSection = new Section(this.panel.body, 'Driving', true);
    const foot = new Section(this.panel.body, 'On Foot', true);
    this.fillRows(foot, ON_FOOT_ROWS);

    const ui = new Section(this.panel.body, 'Camera & Menus', true);
    this.fillRows(ui, INTERFACE_ROWS);

    this.apply(getPlayerSettings());
    this.unsubscribe = onPlayerSettingsChange((next) => this.apply(next));
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  setOpen(open: boolean): void {
    this.panel.setOpen(open);
    if (open) this.apply(getPlayerSettings());
  }

  destroy(): void {
    this.unsubscribe();
    this.panel.destroy();
  }

  private apply(settings: Readonly<PlayerSettings>): void {
    const isAuto = settings.transmissionMode === 'auto';
    const layoutLabel =
      settings.drivingLayout === 'side_view'
        ? 'Side-View (D/A drive, W/S lanes)'
        : 'Pedals (W/S gas/brake, A/D lanes)';
    this.modeNote.textContent = isAuto
      ? `Mode: Auto · ${layoutLabel} (change in O → Settings)`
      : `Mode: Manual · ${layoutLabel} · Clutch + lift + E in green band`;

    const rowsContainer = this.drivingSection.root.querySelector('.cst-section__rows') as HTMLElement;
    rowsContainer.replaceChildren();
    this.fillRows(this.drivingSection, drivingRowsFor(settings));
  }

  private fillRows(section: Section, rows: readonly ControlRow[]): void {
    const container = section.root.querySelector('.cst-section__rows') as HTMLElement;
    for (const item of rows) {
      const row = el('div', 'cst-row');
      const label = el('span', 'cst-row__label', item.action);
      const value = el('span', 'cst-row__value');
      value.textContent = item.gamepad !== undefined ? `${item.keys}  [${item.gamepad}]` : item.keys;
      row.append(label, value);
      container.append(row);
    }
  }
}

/**
 * Compact top-left quick controls hint strip.
 * Automatically updates between On Foot, Manual Driving, and Auto Driving, and stays
 * out of the way when the left-docked Diagnostics panel is open or dismissed.
 */
export class ControlsHintBar {
  private readonly root: HTMLDivElement;
  private readonly textNode: HTMLSpanElement;
  private readonly unsubscribe: () => void;
  private driving = false;
  private leftPanelOpen = false;

  constructor(parent: HTMLElement, onOpenFullControls: () => void) {
    this.root = el('div', 'cst-hint-bar');
    this.textNode = el('span', 'cst-hint-bar__text');

    const actions = el('div', 'cst-hint-bar__actions');
    const helpBtn = el('button', 'cst-choice', '?');
    helpBtn.type = 'button';
    helpBtn.title = 'Full Controls (H or ?)';
    helpBtn.addEventListener('click', onOpenFullControls);

    const hideBtn = el('button', 'cst-choice', '×');
    hideBtn.type = 'button';
    hideBtn.title = 'Hide hint bar (re-enable in Settings)';
    hideBtn.addEventListener('click', () => {
      updatePlayerSettings({ showControlsHint: false });
    });

    actions.append(helpBtn, hideBtn);
    this.root.append(this.textNode, actions);
    parent.append(this.root);

    this.render(getPlayerSettings());
    this.unsubscribe = onPlayerSettingsChange((next) => this.render(next));
  }

  setContext(driving: boolean, leftPanelOpen: boolean): void {
    if (this.driving === driving && this.leftPanelOpen === leftPanelOpen) return;
    this.driving = driving;
    this.leftPanelOpen = leftPanelOpen;
    this.render(getPlayerSettings());
  }

  destroy(): void {
    this.unsubscribe();
    this.root.remove();
  }

  private render(settings: Readonly<PlayerSettings>): void {
    this.root.hidden = !settings.showControlsHint || this.leftPanelOpen;
    if (this.root.hidden) return;

    this.textNode.replaceChildren();
    if (!this.driving) {
      this.textNode.append(
        el('span', 'cst-hint-bar__tag', 'On Foot'),
        document.createTextNode('WASD Walk · Shift Sprint · F Enter/Board · O Settings · I Garage'),
      );
      return;
    }

    const isSideView = settings.drivingLayout === 'side_view';
    const uturnKeys = isSideView ? 'Alt+W/S U-Turn' : 'Alt+A/D U-Turn';

    if (settings.transmissionMode === 'auto') {
      const autoMoveKeys = isSideView
        ? 'D/A Drive/Rev · W/S Lane'
        : 'W/S Gas/Rev · A/D Lane';
      this.textNode.append(
        el('span', 'cst-hint-bar__tag', 'Auto'),
        document.createTextNode(
          `${autoMoveKeys} · Space Handbrake · ${uturnKeys} · V/B Lights · G Start`,
        ),
      );
      return;
    }

    const moveKeys = isSideView ? 'D/A Drive/Brake · W/S Lane' : 'W/S Gas/Brake · A/D Lane';
    this.textNode.append(
      el('span', 'cst-hint-bar__tag', 'Manual'),
      document.createTextNode(
        `${moveKeys} · Shift Clutch · E/Q Shift · R Rev · V/B Lights · ${uturnKeys}`,
      ),
    );
  }
}
