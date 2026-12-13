/**
 * The categorised debug panel.
 *
 * Eight collapsible sections over one car and one world, refreshed ten times a second.
 * It exists because the pixel HUD deliberately cannot grow: the driving HUD is six
 * lines on the world's floor and adding a seventh silently clips it and moves the ground
 * row of every area. Telemetry that a developer needs and a player does not belongs
 * somewhere that can scroll.
 *
 * ## Why the rows are written, not rebuilt
 *
 * Every row is created once and only its *value* is written afterwards. A panel that
 * rebuilt its DOM at 10 Hz would drop frames on the very thing it exists to measure,
 * and would throw away the user's text selection every time they tried to read a number
 * off it.
 *
 * ## Why sections can collapse
 *
 * Because they are a *filter*, not decoration. Somebody tuning a turbo wants Engine and
 * Thermal open and nothing else, and a closed section costs nothing to skip — the
 * provider for it is never called.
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
  tyreThermalBand,
} from '@carstasy/game-data';
import { metresPerSecondToKph } from '@carstasy/utilities';
import { Meter, Panel, Section } from './overlay.js';
import type { OverlayContext } from './overlay-context.js';

/** How often the panel reads the game. Ten times a second is legible and cheap. */
const REFRESH_MS = 100;

const n = (value: number, places = 1): string => value.toFixed(places);
const pct = (value: number): string => `${Math.round(value * 100)}%`;

export class DebugPanel {
  private readonly panel: Panel;
  private readonly sections: Record<string, Section>;
  private readonly energyMeter: Meter;
  private readonly heatMeter: Meter;
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    parent: HTMLElement,
    private readonly context: OverlayContext,
  ) {
    this.panel = new Panel(parent, { title: 'Diagnostics', wide: true, left: true });

    this.sections = {
      world: new Section(this.panel.body, 'World Environment'),
      engine: new Section(this.panel.body, 'Engine'),
      driveline: new Section(this.panel.body, 'Drivetrain'),
      physics: new Section(this.panel.body, 'Physics'),
      thermal: new Section(this.panel.body, 'Thermal', false),
      energy: new Section(this.panel.body, 'Energy'),
      condition: new Section(this.panel.body, 'Condition', false),
      build: new Section(this.panel.body, 'Build', false),
    };

    this.energyMeter = new Meter(this.sections.energy!.root);
    this.heatMeter = new Meter(this.sections.thermal!.root);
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
    this.refreshEngine(vehicle);
    this.refreshDriveline(vehicle);
    this.refreshPhysics(vehicle);
    this.refreshThermal(vehicle);
    this.refreshEnergy(vehicle);
    this.refreshCondition(vehicle);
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
    section.set('tick', String(world.tick));
    section.set('fps', n(world.fps, 0));
    section.set('vehicles / items', `${world.vehicleCount} / ${world.worldItemCount}`);
  }

  private refreshEngine(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.engine!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;

    section.set('identity', build.identity);
    const engineAudio = build.audio.find((a) => a.family === 'engine');
    const exhaustAudio = build.audio.find((a) => a.family === 'exhaust');
    if (engineAudio !== undefined) {
      section.set(
        'audio bank',
        `${engineAudio.bankId} (${engineAudio.profiles.join(', ') || engineAudio.profile})`,
      );
    }
    if (exhaustAudio !== undefined) {
      section.set(
        'exhaust voice',
        `${exhaustAudio.profiles.join(' + ') || exhaustAudio.profile}  ${Math.round(exhaustAudio.brightnessHz)} Hz`,
      );
    }
    section.set('rpm', `${n(state.engineRpm, 0)} / ${build.model.engine.redlineRpm}`);
    section.set('running', state.engineRunning ? 'yes' : 'STALLED', state.engineRunning ? 'plain' : 'bad');
    section.set('throttle', pct(state.effectiveThrottle));
    if (telemetry !== null) {
      section.set('drive torque', `${n(telemetry.engineDriveTorqueNm)} N·m`);
      section.set('engine braking', `${n(telemetry.engineBrakingNm)} N·m`);
      section.set('idle governor', `${n(telemetry.idleGovernorNm)} N·m`);
      /*
       * The single most useful number in the panel while tuning: it is every reason the
       * engine is not making what its curve says, multiplied into one figure. Anything
       * below one means heat, altitude, an empty tank or a turbo still spooling.
       */
      section.set(
        'torque scale',
        `×${n(telemetry.engineTorqueScale, 3)}`,
        telemetry.engineTorqueScale < 0.95 ? 'warn' : 'plain',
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

  private refreshDriveline(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.driveline!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;

    const gear = state.gear === 0 ? 'N' : state.gear === -1 ? 'R' : String(state.gear);
    section.set('gear', `${gear} of ${build.model.transmission.forwardRatios.length}`);
    section.set('clutch', `${pct(state.clutchEngagement)}  ${state.drivelineState}`);
    section.set('final drive', n(build.model.transmission.finalDriveRatio, 3));
    section.set('efficiency', pct(build.model.transmission.drivetrainEfficiency));
    section.set('differential', `${build.model.differential.type}  ×${n(build.model.differential.tractionFraction, 3)}`);
    if (telemetry !== null) {
      section.set('clutch torque', `${n(telemetry.clutchTorqueNm)} N·m`);
      section.set('clutch slip', `${n(telemetry.clutchSlipRad, 2)} rad/s`);
      section.set('wheel torque', `${n(telemetry.wheelTorqueNm)} N·m`);
    }
    section.set('carstasy', String(state.carstasyCount));
  }

  private refreshPhysics(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.physics!;
    if (!section.isOpen) return;
    const { state, telemetry } = vehicle;

    section.set('speed', `${n(metresPerSecondToKph(Math.abs(state.velocityMs)))} km/h`);
    section.set('position', `${n(state.positionM)} m  lat ${n(state.lateralM, 2)}`);
    section.set('motion', state.motionState);
    section.set('slip ratio', n(state.slipRatio, 3));
    section.set('grip', n(state.gripCoefficient, 3));
    if (telemetry !== null) {
      section.set('acceleration', `${n(telemetry.accelerationMs2, 2)} m/s²`);
      section.set(
        'grip used',
        pct(telemetry.gripUtilisation),
        telemetry.gripUtilisation > 1 ? 'bad' : telemetry.gripUtilisation > 0.9 ? 'warn' : 'plain',
      );
      section.set('traction limit', `${n(telemetry.tractionLimitN, 0)} N`);
      section.set('drag', `${n(telemetry.dragForceN, 0)} N`);
      section.set(
        'slipstream',
        pct(telemetry.slipstreamFraction),
        telemetry.slipstreamFraction > 0 ? 'good' : 'plain',
      );
      section.set('axle load', `${n(telemetry.drivenAxleLoadN, 0)} / ${n(telemetry.nonDrivenAxleLoadN, 0)} N`);
    }
  }

  private refreshThermal(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.thermal!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;
    const thermal = build.model.thermal;

    const engineBand = engineThermalBand(state.engineTemperatureC, thermal);
    const hot = engineBand === 'hot' || engineBand === 'heat_soak';
    section.set(
      'engine',
      `${n(state.engineTemperatureC)} °C  ${engineBand}`,
      hot ? (engineBand === 'heat_soak' ? 'bad' : 'warn') : 'plain',
    );
    this.heatMeter.set(
      (state.engineTemperatureC - 20) / Math.max(1, thermal.engineDerateFullC - 20),
      hot ? (engineBand === 'heat_soak' ? 'bad' : 'warn') : 'plain',
    );

    const brakeBand = brakeThermalBand(state.brakeTemperatureC, thermal);
    section.set(
      'brakes',
      `${n(state.brakeTemperatureC)} °C  ${brakeBand}`,
      brakeBand === 'heat_soak' ? 'bad' : brakeBand === 'hot' ? 'warn' : 'plain',
    );

    const tyreBand = tyreThermalBand(state.tyreTemperatureC, thermal);
    section.set(
      'tyres',
      `${n(state.tyreTemperatureC)} °C  ${tyreBand}`,
      tyreBand === 'normal' ? 'good' : tyreBand === 'cold' ? 'warn' : 'plain',
    );
    section.set('tyre window', `${n(thermal.tyreOptimalC, 0)} ±${n(thermal.tyreWindowC, 0)} °C`);

    if (telemetry !== null) {
      section.set('heat in', `${n(telemetry.engineHeatW / 1000)} / ${n(telemetry.brakeHeatW / 1000)} / ${n(telemetry.tyreHeatW / 1000)} kW`);
      section.set('power derate', `×${n(telemetry.engineHeatDerate, 3)}`, telemetry.engineHeatDerate < 1 ? 'warn' : 'plain');
      section.set('brake fade', `×${n(telemetry.brakeFadeScale, 3)}`, telemetry.brakeFadeScale < 1 ? 'warn' : 'plain');
      section.set('tyre grip', `×${n(telemetry.tyreTemperatureGrip, 3)}`, telemetry.tyreTemperatureGrip < 0.95 ? 'warn' : 'plain');
    }
  }

  private refreshEnergy(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.energy!;
    if (!section.isOpen) return;
    const { state, telemetry, build } = vehicle;
    const spec = build.model.energy;
    const unit = FUEL_UNITS[build.model.powertrain.fuelType];

    const fraction = energyFraction(state.energyMj, spec);
    const status = energyStatusOf(state.energyMj, spec);
    const tone =
      status === EnergyStatus.Empty || status === EnergyStatus.Limp
        ? 'bad'
        : status === EnergyStatus.Reserve
          ? 'warn'
          : 'plain';

    section.set(
      'level',
      `${n(energyToUnits(state.energyMj, build.model.powertrain.fuelType), unit.decimals)} ${unit.shortLabel}  ${pct(fraction)}`,
      tone,
    );
    section.set('status', status, tone);
    this.energyMeter.set(fraction, tone === 'plain' ? 'plain' : tone);

    if (telemetry !== null) {
      const perHour = telemetry.energyDrawMjPerSecond * 3600;
      section.set(
        'burn',
        `${n(energyToUnits(perHour, build.model.powertrain.fuelType), 2)} ${unit.shortLabel}/h`,
      );
      section.set('efficiency', pct(telemetry.energyEfficiency));
      /*
       * Range at the current burn rate rather than an averaged one. It swings wildly,
       * and that is the honest answer: the number a player wants is "at this pace", and
       * seeing it collapse under full throttle is exactly the feedback the model is for.
       */
      if (telemetry.energyDrawMjPerSecond > 0) {
        const seconds = state.energyMj / telemetry.energyDrawMjPerSecond;
        const km = (seconds * Math.abs(state.velocityMs)) / 1000;
        section.set('range at this pace', km > 0.1 ? `${n(km)} km` : `${n(seconds / 60)} min idling`);
      }
    }
  }

  private refreshCondition(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.condition!;
    if (!section.isOpen) return;
    const { damage, mileageM } = vehicle;

    const overall = conditionOf({ ...damage, brokenLights: [] });
    section.set('overall', overall, overall === 'healthy' ? 'good' : overall === 'worn' ? 'plain' : 'warn');
    for (const [label, value] of [
      ['engine', damage.engine],
      ['transmission', damage.transmission],
      ['brakes', damage.brakes],
      ['suspension', damage.suspension],
      ['tyres', damage.tyres],
      ['cosmetic', damage.cosmetic],
    ] as const) {
      section.set(label, pct(value), value > 0.35 ? 'bad' : value > 0.12 ? 'warn' : 'plain');
    }
    section.set('odometer', `${n(mileageM / 1000, 2)} km`);
  }

  private refreshBuild(vehicle: ReturnType<OverlayContext['activeVehicle']> & object): void {
    const section = this.sections.build!;
    if (!section.isOpen) return;
    const { build, setup } = vehicle;

    section.set('spec', build.specLine);
    section.set('class', `${build.model.vehicleClass}  (${build.model.ratings.total}/100)`);
    section.set('mass', `${n(build.model.chassis.massKg)} kg`);
    section.set(
      'ratings',
      `spd ${build.model.ratings.topSpeed} acc ${build.model.ratings.acceleration} han ${build.model.ratings.handling} brk ${build.model.ratings.braking}`,
    );
    section.set('drag area', `${n(build.model.chassis.dragAreaM2, 3)} m²`);
    section.set('downforce', n(build.model.chassis.liftCoefficient, 3));
    section.set('toughness', n(build.model.chassis.structuralToughness, 2));
    section.set('ride height', `${n(setup.rideHeightM * 100)} cm`);
    section.set('tyre pressure', `${n(setup.tyrePressureBar, 2)} bar`);
    section.set('diff lock', pct(setup.differentialLock));
    section.set('final drive trim', `×${n(setup.finalDriveTrim, 3)}`);
    section.set('parts value', `${build.partsValueCredits} cr`);
  }
}
