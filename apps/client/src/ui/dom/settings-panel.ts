/**
 * The Settings menu — Graphics & VFX, HUD, and Audio preferences.
 *
 * Reads and writes directly to the local `player-settings` store so changes take effect
 * immediately across the HUD, VFX layers, and audio mixer without restarting the scene.
 */

import {
  getPlayerSettings,
  onPlayerSettingsChange,
  resetPlayerSettings,
  updatePlayerSettings,
  type DrivingLayout,
  type LightingQuality,
  type MotionBlurQuality,
  type PlayerSettings,
  type SpeedUnit,
  type TransmissionMode,
} from '../../game/player-settings.js';
import { el, Panel, Section } from './overlay.js';

interface ChoiceOption<T extends string> {
  value: T;
  label: string;
}

export class SettingsPanel {
  private readonly panel: Panel;
  private readonly syncControls: Array<(settings: Readonly<PlayerSettings>) => void> = [];
  private readonly unsubscribe: () => void;

  constructor(parent: HTMLElement, onResetNotice?: (message: string) => void) {
    this.panel = new Panel(parent, { title: 'Settings' });

    const driving = new Section(this.panel.body, 'Driving', true);
    const drivingRows = driving.root.querySelector('.cst-section__rows') as HTMLElement;
    this.addChoices<TransmissionMode>(
      drivingRows,
      'Transmission',
      'Manual drives the car gearbox; Auto shifts, clutches & reverses for you',
      [
        { value: 'manual', label: 'Manual' },
        { value: 'auto', label: 'Auto' },
      ],
      (s) => s.transmissionMode,
      (value) => updatePlayerSettings({ transmissionMode: value }),
    );
    this.addChoices<DrivingLayout>(
      drivingRows,
      'Driving Layout',
      'Pedals: W/S gas/brake, A/D lanes · Side-View: D/A drive, W/S lanes',
      [
        { value: 'pedals', label: 'Pedals' },
        { value: 'side_view', label: 'Side-View' },
      ],
      (s) => s.drivingLayout,
      (value) => updatePlayerSettings({ drivingLayout: value }),
    );

    const gfx = new Section(this.panel.body, 'Graphics & VFX', true);
    this.addChoices<LightingQuality>(
      gfx.root.querySelector('.cst-section__rows') as HTMLElement,
      'Dynamic Lighting',
      'Car headlamp cones & streetlamp road glow',
      [
        { value: 'off', label: 'Off' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
      (s) => s.dynamicLighting,
      (value) => updatePlayerSettings({ dynamicLighting: value }),
    );
    this.addToggle(
      gfx.root.querySelector('.cst-section__rows') as HTMLElement,
      'Particles',
      'Tyre smoke, bonnet steam & shift flash',
      (s) => s.particles,
      (value) => updatePlayerSettings({ particles: value }),
    );
    this.addToggle(
      gfx.root.querySelector('.cst-section__rows') as HTMLElement,
      'Camera & Chassis FX',
      'Screen shake & limiter jitter',
      (s) => s.cameraEffects,
      (value) => updatePlayerSettings({ cameraEffects: value }),
    );
    this.addToggle(
      gfx.root.querySelector('.cst-section__rows') as HTMLElement,
      'Speed Streaks',
      'High-speed wind lines in Dynamic camera',
      (s) => s.speedStreaks,
      (value) => updatePlayerSettings({ speedStreaks: value }),
    );
    const gfxRows = gfx.root.querySelector('.cst-section__rows') as HTMLElement;
    this.addToggle(
      gfxRows,
      'Vignette',
      'Subtle edge shading on the game viewport',
      (s) => s.vignette,
      (value) => updatePlayerSettings({ vignette: value }),
    );
    this.addChoices<MotionBlurQuality>(
      gfxRows,
      'Motion Blur',
      'Car-focused horizontal speed blur on passing scenery',
      [
        { value: 'off', label: 'Off' },
        { value: 'low', label: 'Low' },
        { value: 'high', label: 'High' },
      ],
      (s) => s.motionBlur,
      (value) => updatePlayerSettings({ motionBlur: value }),
    );
    this.addToggle(
      gfxRows,
      'Anti-Aliasing',
      'Smooths edges when zoomed out or at fractional browser zoom',
      (s) => s.edgeSmoothing,
      (value) => updatePlayerSettings({ edgeSmoothing: value }),
    );

    const hud = new Section(this.panel.body, 'HUD', true);
    const hudRows = hud.root.querySelector('.cst-section__rows') as HTMLElement;
    this.addChoices<SpeedUnit>(
      hudRows,
      'Speed Units',
      'Speedometer readout on the driving bar',
      [
        { value: 'kph', label: 'KM/H' },
        { value: 'mph', label: 'MPH' },
      ],
      (s) => s.speedUnit,
      (value) => updatePlayerSettings({ speedUnit: value }),
    );
    this.addToggle(
      hudRows,
      'Controls Hint',
      'Compact keybind strip at top-left (H / ? for full list)',
      (s) => s.showControlsHint,
      (value) => updatePlayerSettings({ showControlsHint: value }),
    );
    this.addToggle(
      hudRows,
      'Debug Telemetry (F3)',
      'Left & right telemetry columns on bar',
      (s) => s.debugTelemetry,
      (value) => updatePlayerSettings({ debugTelemetry: value }),
    );

    const audio = new Section(this.panel.body, 'Audio', true);
    const audioRows = audio.root.querySelector('.cst-section__rows') as HTMLElement;
    this.addToggle(
      audioRows,
      'Audio Output',
      'Mute or unmute all game audio',
      (s) => !s.muted,
      (enabled) => updatePlayerSettings({ muted: !enabled }),
      'On',
      'Muted',
    );
    this.addSlider(
      audioRows,
      'Master Volume',
      'Overall loudness',
      (s) => s.masterVolume,
      (value) => updatePlayerSettings({ masterVolume: value }),
    );
    this.addSlider(
      audioRows,
      'Engine Volume',
      'Layered RPM engine loops',
      (s) => s.engineVolume,
      (value) => updatePlayerSettings({ engineVolume: value }),
    );
    this.addSlider(
      audioRows,
      'Driving SFX',
      'Tyres, shifts, turbo, Carstasy & impacts',
      (s) => s.sfxVolume,
      (value) => updatePlayerSettings({ sfxVolume: value }),
    );

    // Footer: Reset defaults button.
    const hint = el('span', 'cst-note', 'Saved automatically (` hides HUD)');
    hint.style.padding = '0';
    const spacer = el('span', 'cst-foot__spacer');
    const resetBtn = el('button', 'cst-btn', 'Reset');
    resetBtn.type = 'button';
    resetBtn.addEventListener('click', () => {
      resetPlayerSettings();
      onResetNotice?.('Settings restored to defaults');
    });
    this.panel.foot.hidden = false;
    this.panel.foot.append(hint, spacer, resetBtn);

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
    for (const sync of this.syncControls) sync(settings);
  }

  private makeRow(parent: HTMLElement, title: string, desc: string): HTMLDivElement {
    const row = el('div', 'cst-setting-row');
    const info = el('div', 'cst-setting-row__info');
    info.append(el('span', 'cst-setting-row__title', title), el('span', 'cst-setting-row__desc', desc));
    row.append(info);
    parent.append(row);
    return row;
  }

  private addToggle(
    parent: HTMLElement,
    title: string,
    desc: string,
    read: (s: Readonly<PlayerSettings>) => boolean,
    write: (value: boolean) => void,
    onLabel = 'On',
    offLabel = 'Off',
  ): void {
    const row = this.makeRow(parent, title, desc);
    const group = el('div', 'cst-choices');
    const offBtn = el('button', 'cst-choice', offLabel);
    offBtn.type = 'button';
    const onBtn = el('button', 'cst-choice', onLabel);
    onBtn.type = 'button';
    offBtn.addEventListener('click', () => write(false));
    onBtn.addEventListener('click', () => write(true));
    group.append(offBtn, onBtn);
    row.append(group);

    this.syncControls.push((s) => {
      const value = read(s);
      onBtn.setAttribute('aria-pressed', String(value));
      offBtn.setAttribute('aria-pressed', String(!value));
    });
  }

  private addChoices<T extends string>(
    parent: HTMLElement,
    title: string,
    desc: string,
    options: readonly ChoiceOption<T>[],
    read: (s: Readonly<PlayerSettings>) => T,
    write: (value: T) => void,
  ): void {
    const row = this.makeRow(parent, title, desc);
    const group = el('div', 'cst-choices');
    const buttons = options.map((option) => {
      const btn = el('button', 'cst-choice', option.label);
      btn.type = 'button';
      btn.addEventListener('click', () => write(option.value));
      group.append(btn);
      return { value: option.value, btn };
    });
    row.append(group);

    this.syncControls.push((s) => {
      const current = read(s);
      for (const item of buttons) {
        item.btn.setAttribute('aria-pressed', String(item.value === current));
      }
    });
  }

  private addSlider(
    parent: HTMLElement,
    title: string,
    desc: string,
    read: (s: Readonly<PlayerSettings>) => number,
    write: (value: number) => void,
  ): void {
    const row = this.makeRow(parent, title, desc);
    const wrap = el('div', 'cst-slider-wrap');
    const input = el('input', 'cst-slider');
    input.type = 'range';
    input.min = '0';
    input.max = '100';
    input.step = '5';
    const val = el('span', 'cst-slider__val', '85%');
    input.addEventListener('input', () => {
      const pct = Number.parseInt(input.value, 10);
      if (!Number.isNaN(pct)) write(pct / 100);
    });
    wrap.append(input, val);
    row.append(wrap);

    this.syncControls.push((s) => {
      const pct = Math.round(read(s) * 100);
      if (input.value !== String(pct)) input.value = String(pct);
      val.textContent = `${pct}%`;
    });
  }
}
