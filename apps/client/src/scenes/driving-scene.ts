/**
 * The Phase 1 test strip.
 *
 * A flat road, one car, and the debug HUD. Deliberately no art: the car is a
 * palette-coloured rectangle until P1-T11 forges the real sprite, because getting the
 * car *feeling* right is the point of this phase and placeholder shapes do not get in
 * the way of that.
 *
 * The important part is the loop. Phaser drives rendering at display rate; the vehicle
 * simulation runs at a fixed 60 Hz through the accumulator, and `@carstasy/physics`
 * never learns that Phaser exists.
 */

import Phaser from 'phaser';
import {
  CHUNK_WIDTH_M,
  FIXED_TIMESTEP_HZ,
  NATIVE_HEIGHT,
  NATIVE_WIDTH,
  PIXELS_PER_METER,
  VEHICLE_SEDAN_001,
  getPaletteColour,
  metresToPixels,
} from '@carstasy/game-data';
import {
  DRY_ASPHALT_ENVIRONMENT,
  createVehicleSimState,
  engineRpmForWheelSpeed,
  stepVehicle,
} from '@carstasy/physics';
import type { StepTelemetry, VehicleEnvironment, VehicleSimState } from '@carstasy/physics';
import { createFixedStep, kphToMetresPerSecond, snapToPixel } from '@carstasy/utilities';
import { Facing } from '@carstasy/shared-types';
import { FollowCamera } from '../game/camera.js';
import { InputManager } from '../input/input-manager.js';
import { EngineAudio } from '../audio/engine-audio.js';
import { registerVehicleDebugSection } from '../ui/vehicle-debug-section.js';
import engineManifest from '../../../../assets/vehicles/vehicle_sedan_001/metadata/audio.json';
import type { EngineAudioManifest } from '@carstasy/audio-forge';

export const DRIVING_SCENE_KEY = 'driving';

/** Length of the test strip, metres. Long enough to reach top speed and stop again. */
const STRIP_LENGTH_M = CHUNK_WIDTH_M * 24;

/**
 * Where the ground line sits *on screen*, in native pixels.
 *
 * The world itself puts the ground at y = 0 and builds upward into negative y. Mixing
 * the two is what put the entire test strip 518 pixels below the viewport on the first
 * run: the road was drawn at screen coordinates, and the camera then treated them as
 * world coordinates and offset them again.
 */
const GROUND_SCREEN_Y = Math.round(NATIVE_HEIGHT * 0.72);

/** Height of the visible ground band below the road surface, native pixels. */
const GROUND_DEPTH_PX = NATIVE_HEIGHT - GROUND_SCREEN_Y;

const colour = (id: string): number => Number.parseInt(getPaletteColour(id).hex.slice(1), 16);

export class DrivingScene extends Phaser.Scene {
  private controls!: InputManager;
  private detachInput: (() => void) | null = null;
  private disposeDebug: (() => void) | null = null;

  private clock = createFixedStep(FIXED_TIMESTEP_HZ);
  private simState!: VehicleSimState;
  private telemetry: StepTelemetry | null = null;
  private environment: VehicleEnvironment = { ...DRY_ASPHALT_ENVIRONMENT };

  private camera = new FollowCamera({ groundAnchorY: GROUND_SCREEN_Y, worldMinM: 0 });

  private road!: Phaser.GameObjects.Graphics;
  private car!: Phaser.GameObjects.Image;
  private markers!: Phaser.GameObjects.Graphics;
  private engineAudio: EngineAudio | null = null;

  constructor() {
    super(DRIVING_SCENE_KEY);
  }

  preload(): void {
    const model = VEHICLE_SEDAN_001;
    /*
     * Loaded straight out of `assets/`, which Vite serves at the root. Same path the
     * validator checks, so what ships is what was validated.
     */
    this.load.image(
      `${model.id}_body`,
      `/vehicles/${model.id}/sprites/base/body_right.png`,
    );
    for (const { key, url } of EngineAudio.preloadKeys(engineManifest as EngineAudioManifest)) {
      this.load.audio(key, url);
    }
  }

  create(): void {
    const model = VEHICLE_SEDAN_001;

    this.simState = createVehicleSimState(model, this.readStartOverrides(model));
    this.controls = new InputManager();
    this.detachInput = this.controls.attach();

    this.cameras.main.setBackgroundColor(getPaletteColour('sky_day_03').hex);
    this.drawBackdrop();
    this.buildCar();

    this.camera.snapTo(this.simState);

    this.disposeDebug = registerVehicleDebugSection({
      getState: () => this.simState,
      getTelemetry: () => this.telemetry,
      getModel: () => model,
      getAxes: () => this.controls.axes,
      getEnvironment: () => this.environment,
      getClock: () => this.clock,
    });

    // Surface switching, so the grip model can be felt rather than only read about.
    this.setUpSurfaceKeys();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.detachInput?.();
      this.detachInput = null;
      this.disposeDebug?.();
      this.disposeDebug = null;
      this.engineAudio?.destroy();
      this.engineAudio = null;
    });

    this.engineAudio = new EngineAudio(this, engineManifest as EngineAudioManifest);
    this.engineAudio.create();

    this.scene.launch('debug-overlay');
  }

  /**
   * Start state from the query string, for jumping straight to a condition worth
   * looking at: `?kph=120&gear=4` skips the thirty seconds of acceleration it would
   * otherwise take to reach it. Development builds only — it is a debugging affordance,
   * not a way to set your own speed on a server.
   */
  private readStartOverrides(model: typeof VEHICLE_SEDAN_001): Partial<VehicleSimState> {
    const base: Partial<VehicleSimState> = { positionM: 8 };
    if (!import.meta.env.DEV) return base;

    const params = new URLSearchParams(globalThis.location?.search ?? '');
    const kph = Number.parseFloat(params.get('kph') ?? '');
    const gear = Number.parseInt(params.get('gear') ?? '', 10);

    if (!Number.isFinite(kph) || kph <= 0) return base;

    const velocityMs = kphToMetresPerSecond(kph);
    const selectedGear = Number.isFinite(gear) ? gear : 3;
    return {
      ...base,
      velocityMs,
      gear: selectedGear,
      clutchEngagement: 1,
      wheelAngularVelocity: velocityMs / model.tyres.radiusM,
      engineRpm: engineRpmForWheelSpeed(
        model.transmission,
        selectedGear,
        velocityMs / model.tyres.radiusM,
      ),
    };
  }

  /** Number keys swap the surface under the car, for feeling the grip model. */
  private setUpSurfaceKeys(): void {
    const surfaces: VehicleEnvironment[] = [
      { surface: 'asphalt', gripMultiplier: 1, slopeRatio: 0 },
      { surface: 'wet_asphalt', gripMultiplier: 1, slopeRatio: 0 },
      { surface: 'dirt', gripMultiplier: 1, slopeRatio: 0 },
      { surface: 'grass', gripMultiplier: 1, slopeRatio: 0 },
      { surface: 'mud', gripMultiplier: 1, slopeRatio: 0 },
      { surface: 'ice', gripMultiplier: 1, slopeRatio: 0 },
    ];
    const keys = ['ONE', 'TWO', 'THREE', 'FOUR', 'FIVE', 'SIX'];
    surfaces.forEach((environment, index) => {
      this.onShortcut(`keydown-${keys[index] as string}`, () => {
        this.environment = environment;
        this.drawBackdrop();
      });
    });
    // Reset the car where it stands.
    this.onShortcut('keydown-BACKSPACE', () => {
      this.simState = createVehicleSimState(VEHICLE_SEDAN_001, { positionM: 8 });
      this.camera.snapTo(this.simState);
    });
  }

  /**
   * Scene-level shortcut, via Phaser's keyboard plugin.
   *
   * Driving input deliberately does *not* come through here: it goes through
   * `InputManager` so it can be rebound, read analog sources, and latch edges across
   * ticks. These are debug conveniences, not controls.
   */
  private onShortcut(event: string, handler: () => void): void {
    this.input.keyboard?.on(event, handler);
  }

  private drawBackdrop(): void {
    this.road?.destroy();
    this.road = this.add.graphics().setDepth(-10);

    const roadColour = this.environment.surface === 'ice'
      ? colour('snow_ice_01')
      : this.environment.surface === 'grass'
        ? colour('foliage_03')
        : this.environment.surface === 'dirt'
          ? colour('dirt_02')
          : this.environment.surface === 'mud'
            ? colour('mud_02')
            : this.environment.surface === 'wet_asphalt'
              ? colour('asphalt_01')
              : colour('asphalt_02');

    // World space: the ground surface is y = 0 and the world builds upward into
    // negative y. The camera is what places y = 0 on screen.
    const stripPx = metresToPixels(STRIP_LENGTH_M);

    this.road.fillStyle(roadColour, 1);
    this.road.fillRect(0, 0, stripPx, GROUND_DEPTH_PX);

    // A kerb line on the surface itself, so speed is legible.
    this.road.fillStyle(colour('concrete_03'), 1);
    this.road.fillRect(0, 0, stripPx, 1);

    this.markers?.destroy();
    this.markers = this.add.graphics().setDepth(-9);
    // Distance markers every 10 m, taller every 100 m: the cheapest possible speed cue.
    this.markers.fillStyle(colour('white_01'), 1);
    for (let metre = 0; metre < STRIP_LENGTH_M; metre += 10) {
      const tall = metre % 100 === 0;
      const height = tall ? 12 : 5;
      this.markers.fillRect(metresToPixels(metre), -height, 1, height);
    }
  }

  private buildCar(): void {
    const { sprite, id } = VEHICLE_SEDAN_001;

    this.car = this.add.image(0, 0, `${id}_body`).setDepth(5);
    /*
     * The sprite's origin is expressed in the contract as a pixel position, and Phaser
     * wants it as a fraction of the canvas. Converting here rather than hardcoding a
     * fraction means changing the contract moves the art with it.
     */
    this.car.setOrigin(
      sprite.origin.x / sprite.canvasWidth,
      sprite.origin.y / sprite.canvasHeight,
    );
  }

  override update(_time: number, deltaMs: number): void {
    const deltaSeconds = deltaMs / 1000;

    this.controls.update(deltaSeconds);

    const steps = this.clock.advance(deltaSeconds);
    for (let i = 0; i < steps; i++) {
      // Edges are consumed by the first tick of the frame only, so one keypress is one
      // gear change however many ticks this frame happens to run.
      const frame = this.controls.buildFrame(this.clock.tick, i === 0);
      const result = stepVehicle(this.simState, frame, VEHICLE_SEDAN_001, this.environment);
      this.simState = result.state;
      this.telemetry = result.telemetry;
    }

    this.engineAudio?.update(
      {
        rpm: this.simState.engineRpm,
        engineRunning: this.simState.engineRunning,
        throttle: this.simState.effectiveThrottle,
        onLimiter: this.simState.revLimiterLatched,
      },
      deltaSeconds,
    );

    this.render(deltaSeconds);
  }

  private render(deltaSeconds: number): void {
    const state = this.simState;
    const view = this.camera.update(state, deltaSeconds);
    this.cameras.main.setScroll(view.scrollX, view.scrollY);

    const x = snapToPixel(metresToPixels(state.positionM));
    // Ground contact is world y = 0, which is exactly where the sprite's origin sits.
    const groundY = snapToPixel(-metresToPixels(state.altitudeM));

    this.car.setPosition(x, groundY);
    // Left-facing is the mirrored base sprite, not separate artwork (invariant 4).
    this.car.setFlipX(state.facing === Facing.Left);

    /*
     * Paint by runtime tint, so one drawing serves every colour (SRS 43.1) — and the
     * "Carstasy!" cue rides the same channel while a reward is live, which is the
     * cheapest possible version of it until VFX arrive.
     */
    this.car.setTint(
      state.perfectShiftRewardSeconds > 0 ? colour('ui_accent_02') : colour('white_02'),
    );
  }
}

/** Native pixels of world the camera shows. Exported for the HUD. */
export const VIEW_WIDTH_PX = NATIVE_WIDTH;
export const PIXELS_PER_METRE = PIXELS_PER_METER;
