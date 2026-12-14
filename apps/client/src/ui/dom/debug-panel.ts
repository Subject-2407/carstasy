/**
 * The categorised debug & sandbox panel.
 *
 * Collapsible sections over one car and one world, refreshed ten times a second.
 * All directional telemetry (acceleration, drag, speed) is projected into **car-relative**
 * coordinates so driving left reads identically to driving right, and interactive sliders
 * let you dial part damage, fuel, nitrous, and temperatures live to test failure modes.
 *
 * ## Why rows and sliders are updated in place, not rebuilt
 *
 * Every row and slider is created once and only its value is written at 10 Hz (and
 * sliders never overwrite while actively dragged), keeping DOM cost negligible and
 * interaction rock-solid.
 */

import {
  EnergyStatus,
  FUEL_UNITS,
  brakeThermalBand,
  conditionOf,
  energyFraction,
  energyStatusOf,
  energyToUnits,
  engineThermalBand,
  partConditionLabel,
  resolveFrontWeightFraction,
  tyreThermalBand,
} from '@carstasy/game-data';
import { computeAeroDownforceN, isEngineMalfunctioned } from '@carstasy/physics';
import type { PartDamageSubsystem, PartSlot } from '@carstasy/shared-types';
import { metresPerSecondToKph } from '@carstasy/utilities';
import { Meter, Panel, Section, el } from './overlay.js';
import type { ActiveVehicleView, OverlayContext } from './overlay-context.js';

/** How often the panel reads the game. Ten times a second is legible and cheap. */
const REFRESH_MS = 100;

type ValueTone = 'plain' | 'good' | 'warn' | 'bad';

const n = (value: number, places = 1): string => value.toFixed(places);
const signedN = (value: number, places = 2): string =>
  `${value > 0.005 ? '+' : ''}${value.toFixed(places)}`;
const pct = (value: number): string => `${Math.round(Math.max(0, Math.min(1, value)) * 100)}%`;

/** Reusable live-synced slider row that never fights the user while dragging. */
class DebugSlider {
  readonly row: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly valueNode: HTMLSpanElement;
  private dragging = false;

  constructor(
    parent: HTMLElement,
    options: {
      label: string;
      min: number;
      max: number;
      step: number;
      onChange: (value: number) => void;
    },
  ) {
    this.row = el('div', 'cst-dbg-slider');
    const labelNode = el('span', 'cst-dbg-slider__label', options.label);
    this.input = el('input', 'cst-slider');
    this.input.type = 'range';
    this.input.min = String(options.min);
    this.input.max = String(options.max);
    this.input.step = String(options.step);
    this.input.value = String(options.min);
    this.valueNode = el('span', 'cst-dbg-slider__val', '—');

    this.input.addEventListener('pointerdown', () => {
      this.dragging = true;
    });
    const endDrag = (): void => {
      this.dragging = false;
    };
    this.input.addEventListener('pointerup', endDrag);
    this.input.addEventListener('pointercancel', endDrag);
    this.input.addEventListener('blur', endDrag);
    this.input.addEventListener('input', () => {
      options.onChange(Number(this.input.value));
    });

    this.row.append(labelNode, this.input, this.valueNode);
    parent.append(this.row);
  }

  sync(value: number, text: string, tone: ValueTone = 'plain'): void {
    if (!this.dragging) {
      this.input.value = String(value);
    }
    this.valueNode.textContent = text;
    this.valueNode.className =
      tone === 'plain' ? 'cst-dbg-slider__val' : `cst-dbg-slider__val cst-dbg-slider__val--${tone}`;
  }

  setVisible(visible: boolean): void {
    this.row.style.display = visible ? '' : 'none';
  }
}

interface DamageSliderEntry {
  subsystem: PartDamageSubsystem;
  label: string;
  sampleSlot: PartSlot;
  slider: DebugSlider;
}

const DAMAGE_SLIDER_SPECS: ReadonlyArray<{
  subsystem: PartDamageSubsystem;
  label: string;
  sampleSlot: PartSlot;
}> = [
  { subsystem: 'engine', label: 'Engine', sampleSlot: 'engine' },
  { subsystem: 'transmission', label: 'Transmission', sampleSlot: 'gearbox' },
  { subsystem: 'brakes', label: 'Brakes', sampleSlot: 'brakes' },
  { subsystem: 'suspension', label: 'Suspension', sampleSlot: 'suspension' },
  { subsystem: 'tyres', label: 'Tyres', sampleSlot: 'tyre' },
  { subsystem: 'cosmetic', label: 'Bodywork', sampleSlot: 'front_bumper' },
  { subsystem: 'headlight', label: 'Headlights', sampleSlot: 'headlight' },
  { subsystem: 'taillight', label: 'Taillights', sampleSlot: 'taillight' },
];

export class DebugPanel {
  private readonly panel: Panel;
  private readonly sections: Record<string, Section>;
  private readonly rpmMeter: Meter;
  private readonly clutchMeter: Meter;
  private readonly gripMeter: Meter;
  private readonly energyMeter: Meter;
  private readonly heatMeter: Meter;

  private readonly damageSliders: DamageSliderEntry[] = [];
  private readonly fuelSlider: DebugSlider;
  private readonly nitrousSlider: DebugSlider;
  private readonly engineTempSlider: DebugSlider;
  private readonly brakeTempSlider: DebugSlider;
  private readonly tyreTempSlider: DebugSlider;

  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    parent: HTMLElement,
    private readonly context: OverlayContext,
  ) {
    this.panel = new Panel(parent, { title: 'Diagnostics & Sandbox', wide: true, left: true });

    this.sections = {
      condition: new Section(this.panel.body, 'Condition & Damage Sandbox', true),
      physics: new Section(this.panel.body, 'Physics & Aero', true),
      engine: new Section(this.panel.body, 'Engine', true),
      driveline: new Section(this.panel.body, 'Drivetrain', false),
      thermal: new Section(this.panel.body, 'Thermal Sandbox', false),
      energy: new Section(this.panel.body, 'Energy & Fuel', false),
      build: new Section(this.panel.body, 'Build & Weight', false),
      world: new Section(this.panel.body, 'World Environment', false),
    };

    // Visual live meters
    this.rpmMeter = new Meter(this.sections.engine!.root);
    this.clutchMeter = new Meter(this.sections.driveline!.root);
    this.gripMeter = new Meter(this.sections.physics!.root);
    this.energyMeter = new Meter(this.sections.energy!.root);
    this.heatMeter = new Meter(this.sections.thermal!.root);

    // --- Condition & Damage Sandbox controls ---
    const dmgControls = el('div', 'cst-dbg-controls');
    const dmgPresets = el('div', 'cst-dbg-presets');
    const addPresetBtn = (label: string, onClick: () => void, danger = false): void => {
      const btn = el('button', danger ? 'cst-btn cst-btn--danger' : 'cst-btn', label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        onClick();
        this.refresh();
      });
      dmgPresets.append(btn);
    };
    addPresetBtn('Repair All', () => this.context.debugRepairAll?.());
    addPresetBtn('Worn 40%', () => this.applyAllDamage(0.4));
    addPresetBtn('Critical 80%', () => this.applyAllDamage(0.8));
    addPresetBtn('Wreck 100%', () => this.applyAllDamage(1), true);
    dmgControls.append(dmgPresets);

    const ghostPresets = el('div', 'cst-dbg-presets');
    const addGhostBtn = (label: string, onClick: () => void, danger = false): void => {
      const btn = el('button', danger ? 'cst-btn cst-btn--danger' : 'cst-btn', label);
      btn.type = 'button';
      btn.addEventListener('click', () => {
        onClick();
        this.refresh();
      });
      ghostPresets.append(btn);
    };
    addGhostBtn('Ghost: Opposite (K)', () => this.context.debugSpawnMirrorGhost?.('opposite'));
    addGhostBtn('Ghost: Left', () => this.context.debugSpawnMirrorGhost?.('left'));
    addGhostBtn('Ghost: Right', () => this.context.debugSpawnMirrorGhost?.('right'));
    addGhostBtn('Ghost: Ahead (Auto)', () => this.context.debugSpawnMirrorGhost?.('ahead'));
    addGhostBtn('Remove Ghost', () => this.context.debugRemoveMirrorGhost?.(), true);
    dmgControls.append(ghostPresets);

    for (const spec of DAMAGE_SLIDER_SPECS) {
      const slider = new DebugSlider(dmgControls, {
        label: spec.label,
        min: 0,
        max: 100,
        step: 1,
        onChange: (val) => {
          this.context.debugSetSubsystemDamage?.(spec.subsystem, val / 100);
          this.refresh();
        },
      });
      this.damageSliders.push({ ...spec, slider });
    }
    this.sections.condition!.root.append(dmgControls);

    // --- Thermal Sandbox sliders ---
    const thermalControls = el('div', 'cst-dbg-controls');
    const thermalPresets = el('div', 'cst-dbg-presets');
    const coolBtn = el('button', 'cst-btn', 'Cool All to Ambient');
    coolBtn.type = 'button';
    coolBtn.addEventListener('click', () => {
      const ambient = this.context.world().ambientTemperatureC;
      this.context.debugSetVitals?.({
        engineTemperatureC: ambient,
        brakeTemperatureC: ambient,
        tyreTemperatureC: ambient,
      });
      this.refresh();
    });
    thermalPresets.append(coolBtn);
    thermalControls.append(thermalPresets);

    this.engineTempSlider = new DebugSlider(thermalControls, {
      label: 'Engine °C',
      min: 20,
      max: 145,
      step: 1,
      onChange: (val) => {
        this.context.debugSetVitals?.({ engineTemperatureC: val });
        this.refresh();
      },
    });
    this.brakeTempSlider = new DebugSlider(thermalControls, {
      label: 'Brakes °C',
      min: 20,
      max: 600,
      step: 5,
      onChange: (val) => {
        this.context.debugSetVitals?.({ brakeTemperatureC: val });
        this.refresh();
      },
    });
    this.tyreTempSlider = new DebugSlider(thermalControls, {
      label: 'Tyres °C',
      min: 10,
      max: 140,
      step: 1,
      onChange: (val) => {
        this.context.debugSetVitals?.({ tyreTemperatureC: val });
        this.refresh();
      },
    });
    this.sections.thermal!.root.append(thermalControls);

    // --- Energy / Fuel Sandbox sliders ---
    const energyControls = el('div', 'cst-dbg-controls');
    this.fuelSlider = new DebugSlider(energyControls, {
      label: 'Fuel Level',
      min: 0,
      max: 100,
      step: 1,
      onChange: (val) => {
        this.context.debugSetVitals?.({ fuelFraction: val / 100 });
        this.refresh();
      },
    });
    this.nitrousSlider = new DebugSlider(energyControls, {
      label: 'Nitrous',
      min: 0,
      max: 100,
      step: 1,
      onChange: (val) => {
        this.context.debugSetVitals?.({ nitrousCharge: val / 100 });
        this.refresh();
      },
    });
    this.sections.energy!.root.append(energyControls);
  }

  private applyAllDamage(value: number): void {
    for (const spec of DAMAGE_SLIDER_SPECS) {
      this.context.debugSetSubsystemDamage?.(spec.subsystem, value);
    }
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  setOpen(open: boolean): void {
    this.panel.setOpen(open);
    if (open && this.timer === null) {
      this.refresh();
      this.timer = setInterval(() => this.refresh(), REFRESH_MS);
    } else if (!open && this.timer !== null) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  destroy(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.panel.destroy();
  }

  private refresh(): void {
    this.refreshWorld();

    const vehicle = this.context.activeVehicle();
    if (vehicle === null) {
      this.sections.engine!.set('vehicle', 'none in range');
      return;
    }

    this.panel.setTitle(`Diagnostics — ${vehicle.build.displayName}`);
    this.refreshCondition(vehicle);
    this.refreshPhysics(vehicle);
    this.refreshEngine(vehicle);
    this.refreshDriveline(vehicle);
    this.refreshThermal(vehicle);
    this.refreshEnergy(vehicle);
    this.refreshBuild(vehicle);
  }

  private refreshWorld(): void {
    const section = this.sections.world!;
    if (!section.isOpen) return;
    const world = this.context.world();
    section.set('area', `${world.areaName} (${world.regionId})`);
    section.set('local time', `${world.localTimeLabel}  ${world.timeState}`);
    section.set('ambient', `${n(world.ambientTemperatureC)} °C`);
    section.set('surface', `${world.surface}  ×${n(world.gripMultiplier, 2)}`);
    section.set('tick / fps', `${world.tick}  (${n(world.fps, 0)} fps)`);
    section.set('vehicles / items', `${world.vehicleCount} / ${world.worldItemCount}`);
  }

  private refreshCondition(vehicle: ActiveVehicleView): void {
    const section = this.sections.condition!;
    if (!section.isOpen) return;
    const { damage, partStates, mileageM } = vehicle;

    const overall = conditionOf({ ...damage, brokenLights: [] });
    section.set(
      'overall',
      overall.toUpperCase(),
      overall === 'healthy' ? 'good' : overall === 'worn' ? 'warn' : 'bad',
    );
    section.set('odometer', `${n(mileageM / 1000, 2)} km`);

    const subsystemDamage = (subsystem: PartDamageSubsystem): number => {
      switch (subsystem) {
        case 'engine':
          return damage.engine;
        case 'transmission':
          return damage.transmission;
        case 'brakes':
          return damage.brakes;
        case 'suspension':
          return damage.suspension;
        case 'tyres':
          return damage.tyres;
        case 'cosmetic':
          return damage.cosmetic;
        case 'headlight':
          return partStates.headlight?.damage ?? 0;
        case 'taillight':
          return partStates.taillight?.damage ?? 0;
      }
    };

    for (const entry of this.damageSliders) {
      const dmg = subsystemDamage(entry.subsystem);
      const label = partConditionLabel(entry.sampleSlot, dmg);
      const tone: ValueTone = dmg >= 0.65 ? 'bad' : dmg >= 0.12 ? 'warn' : 'good';
      entry.slider.sync(Math.round(dmg * 100), `${Math.round(dmg * 100)}% ${label}`, tone);
    }
  }

  private refreshPhysics(vehicle: ActiveVehicleView): void {
    const section = this.sections.physics!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;
    const facing = state.facing;
    const forwardMs = state.velocityMs * facing;
    const dirLabel = Math.abs(forwardMs) < 0.1 ? 'STOPPED' : forwardMs > 0 ? 'FWD' : 'REV';

    section.set('facing', facing === 1 ? 'Right (+x)' : 'Left (-x)');
    section.set('speed', `${n(metresPerSecondToKph(Math.abs(state.velocityMs)))} km/h  (${dirLabel})`);
    section.set('motion', state.motionState);
    section.set('position', `x ${n(state.positionM)} m  ·  lane ${n(state.lateralM, 2)} m`);

    if (telemetry !== null) {
      // Car-relative acceleration: always + when pulling forward, - when braking/decelerating.
      const localAccel = telemetry.accelerationMs2 * facing;
      section.set(
        'acceleration',
        `${signedN(localAccel, 2)} m/s²`,
        localAccel > 0.2 ? 'good' : localAccel < -0.5 ? 'warn' : 'plain',
      );

      const gripTone: ValueTone =
        telemetry.gripUtilisation > 1 ? 'bad' : telemetry.gripUtilisation > 0.85 ? 'warn' : 'good';
      section.set(
        'tyre grip',
        `μ ${n(state.gripCoefficient, 2)}  ·  ${pct(telemetry.gripUtilisation)} used`,
        gripTone,
      );
      this.gripMeter.set(telemetry.gripUtilisation, gripTone === 'good' ? 'plain' : gripTone);

      section.set(
        'wheel slip',
        `${signedN(state.slipRatio, 3)}  (${state.slipRatio > 0.08 ? 'wheelspin' : state.slipRatio < -0.08 ? 'lockup' : 'gripping'})`,
        Math.abs(state.slipRatio) > build.model.tyres.peakSlipRatio ? 'warn' : 'plain',
      );

      // Drag is always shown as a positive resistive magnitude, regardless of facing direction.
      const dragN = Math.abs(telemetry.dragForceN);
      const downforceN = computeAeroDownforceN(
        build.model.chassis,
        state.velocityMs,
        telemetry.slipstreamFraction,
      );
      section.set('aero drag', `${n(dragN, 0)} N resisting`);
      section.set(
        'downforce',
        downforceN > 1 ? `${n(downforceN, 0)} N` : '0 N (no aero)',
        downforceN > 100 ? 'good' : 'plain',
      );
      section.set(
        'slipstream',
        telemetry.slipstreamFraction > 0.01 ? `${pct(telemetry.slipstreamFraction)} drag cut` : 'clean air',
        telemetry.slipstreamFraction > 0.01 ? 'good' : 'plain',
      );

      const frontWeight = resolveFrontWeightFraction(
        build.model.chassis,
        build.model.driveType,
        build.model.powertrain.placement,
      );
      section.set(
        'weight balance',
        `${Math.round(frontWeight * 100)}% F / ${Math.round((1 - frontWeight) * 100)}% R`,
      );
      section.set(
        'axle load',
        `${n(telemetry.drivenAxleLoadN, 0)} N driven  /  ${n(telemetry.nonDrivenAxleLoadN, 0)} N free`,
      );
      const instability = build.model.chassis.handlingInstability ?? 0;
      section.set(
        'alignment pull',
        instability > 0.01 ? `${pct(instability)} unstable` : 'straight',
        instability > 0.35 ? 'bad' : instability > 0.01 ? 'warn' : 'good',
      );
    }
  }

  private refreshEngine(vehicle: ActiveVehicleView): void {
    const section = this.sections.engine!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;
    const dead = isEngineMalfunctioned(build.model.engine);

    section.set('identity', build.identity);
    section.set(
      'status',
      dead ? 'MALFUNCTIONED' : state.engineRunning ? 'RUNNING' : 'STALLED / OFF',
      dead ? 'bad' : state.engineRunning ? 'good' : 'warn',
    );
    section.set('rpm', `${n(state.engineRpm, 0)} / ${build.model.engine.redlineRpm}`);
    const rpmFrac = state.engineRpm / Math.max(1, build.model.engine.redlineRpm);
    this.rpmMeter.set(rpmFrac, rpmFrac > 0.92 ? 'bad' : rpmFrac > 0.78 ? 'warn' : 'plain');

    section.set('throttle', pct(state.effectiveThrottle));
    if (telemetry !== null) {
      section.set('drive torque', `${n(telemetry.engineDriveTorqueNm)} N·m`);
      section.set('engine braking', `${n(Math.abs(telemetry.engineBrakingNm))} N·m`);
      section.set(
        'torque scale',
        `×${n(telemetry.engineTorqueScale, 3)}`,
        telemetry.engineTorqueScale < 0.75 ? 'bad' : telemetry.engineTorqueScale < 0.95 ? 'warn' : 'good',
      );
    }
    if (build.model.induction.peakBoostBar > 0) {
      section.set(
        'boost',
        `${n(state.boostBar, 2)} / ${n(build.model.induction.peakBoostBar, 2)} bar`,
      );
    }
    if (build.model.nitrous !== null) {
      section.set(
        'nitrous',
        `${pct(state.nitrousCharge)}${state.nitrousActive ? '  ACTIVE' : ''}`,
        state.nitrousActive ? 'good' : 'plain',
      );
    }
  }

  private refreshDriveline(vehicle: ActiveVehicleView): void {
    const section = this.sections.driveline!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;

    const gear = state.gear === 0 ? 'N' : state.gear === -1 ? 'R' : String(state.gear);
    section.set('gear', `${gear} of ${build.model.transmission.forwardRatios.length}`);
    section.set('clutch', `${pct(state.clutchEngagement)}  (${state.drivelineState})`);
    this.clutchMeter.set(
      state.clutchEngagement,
      state.drivelineState === 'slipping' ? 'warn' : 'plain',
    );
    section.set('drivetrain', `${build.model.driveType.toUpperCase()}  ·  ${build.model.differential.type} diff`);
    section.set('efficiency', pct(build.model.transmission.drivetrainEfficiency));
    if (telemetry !== null) {
      section.set('clutch torque', `${n(telemetry.clutchTorqueNm)} N·m`);
      section.set('wheel torque', `${n(telemetry.wheelTorqueNm)} N·m`);
    }
    section.set('carstasy shifts', String(state.carstasyCount));
  }

  private refreshThermal(vehicle: ActiveVehicleView): void {
    const section = this.sections.thermal!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;
    const thermal = build.model.thermal;

    const engineBand = engineThermalBand(state.engineTemperatureC, thermal);
    const engTone: ValueTone =
      engineBand === 'heat_soak' ? 'bad' : engineBand === 'hot' ? 'warn' : 'good';
    this.heatMeter.set(
      (state.engineTemperatureC - 20) / Math.max(1, thermal.engineDerateFullC - 20),
      engTone === 'good' ? 'plain' : engTone,
    );

    const brakeBand = brakeThermalBand(state.brakeTemperatureC, thermal);
    const brkTone: ValueTone =
      brakeBand === 'heat_soak' ? 'bad' : brakeBand === 'hot' ? 'warn' : 'plain';

    const tyreBand = tyreThermalBand(state.tyreTemperatureC, thermal);
    const tyrTone: ValueTone =
      tyreBand === 'normal' ? 'good' : tyreBand === 'heat_soak' ? 'bad' : 'warn';

    this.engineTempSlider.sync(
      Math.round(state.engineTemperatureC),
      `${Math.round(state.engineTemperatureC)} °C ${engineBand}`,
      engTone,
    );
    this.brakeTempSlider.sync(
      Math.round(state.brakeTemperatureC),
      `${Math.round(state.brakeTemperatureC)} °C ${brakeBand}`,
      brkTone,
    );
    this.tyreTempSlider.sync(
      Math.round(state.tyreTemperatureC),
      `${Math.round(state.tyreTemperatureC)} °C ${tyreBand}`,
      tyrTone,
    );

    if (telemetry !== null) {
      section.set(
        'heat derates',
        `eng ×${n(telemetry.engineHeatDerate, 2)} · brk ×${n(telemetry.brakeFadeScale, 2)} · tyr ×${n(telemetry.tyreTemperatureGrip, 2)}`,
        telemetry.engineHeatDerate < 1 || telemetry.brakeFadeScale < 1 ? 'warn' : 'plain',
      );
    }
  }

  private refreshEnergy(vehicle: ActiveVehicleView): void {
    const section = this.sections.energy!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;
    const spec = build.model.energy;
    const unit = FUEL_UNITS[build.model.powertrain.fuelType];

    const fraction = energyFraction(state.energyMj, spec);
    const status = energyStatusOf(state.energyMj, spec);
    const tone: ValueTone =
      status === EnergyStatus.Empty || status === EnergyStatus.Limp
        ? 'bad'
        : status === EnergyStatus.Reserve
          ? 'warn'
          : 'good';

    this.energyMeter.set(fraction, tone === 'good' ? 'plain' : tone);
    this.fuelSlider.sync(
      Math.round(fraction * 100),
      `${n(energyToUnits(state.energyMj, build.model.powertrain.fuelType), unit.decimals)} ${unit.shortLabel} (${pct(fraction)})`,
      tone,
    );

    const hasNitrous = build.model.nitrous !== null;
    this.nitrousSlider.setVisible(hasNitrous);
    if (hasNitrous) {
      this.nitrousSlider.sync(
        Math.round(state.nitrousCharge * 100),
        `${pct(state.nitrousCharge)}${state.nitrousActive ? ' ON' : ''}`,
        state.nitrousActive ? 'good' : 'plain',
      );
    }

    section.set('status', status, tone);
    if (telemetry !== null) {
      const perHour = telemetry.energyDrawMjPerSecond * 3600;
      section.set(
        'burn / eff',
        `${n(energyToUnits(perHour, build.model.powertrain.fuelType), 2)} ${unit.shortLabel}/h  ·  ${pct(telemetry.energyEfficiency)}`,
      );
    }
  }

  private refreshBuild(vehicle: ActiveVehicleView): void {
    const section = this.sections.build!;
    if (!section.isOpen) return;
    const { build, setup } = vehicle;
    const placement = build.model.powertrain.placement ?? 'front';
    const frontWeight = resolveFrontWeightFraction(
      build.model.chassis,
      build.model.driveType,
      placement,
    );

    section.set('spec', build.specLine);
    section.set('class', `${build.model.vehicleClass}  (${build.model.ratings.total}/100)`);
    section.set(
      'ratings',
      `SPD ${build.model.ratings.topSpeed} · ACC ${build.model.ratings.acceleration} · HAN ${build.model.ratings.handling} · BRK ${build.model.ratings.braking}`,
    );
    section.set('mass / layout', `${n(build.model.chassis.massKg, 0)} kg  ·  ${placement}-engine ${build.model.driveType.toUpperCase()}`);
    section.set(
      'balance / CG',
      `${Math.round(frontWeight * 100)}/${Math.round((1 - frontWeight) * 100)} F/R  ·  CG ${n(build.model.chassis.centreOfGravityHeightM * 100, 1)} cm`,
    );
    section.set(
      'aero',
      `CdA ${n(build.model.chassis.dragAreaM2, 3)} m²  ·  Cl ${n(build.model.chassis.liftCoefficient, 2)}`,
    );
    section.set(
      'setup',
      `ride ${n(setup.rideHeightM * 100, 1)} cm  ·  ${n(setup.tyrePressureBar, 2)} bar  ·  diff ${pct(setup.differentialLock)}`,
    );
  }
}
