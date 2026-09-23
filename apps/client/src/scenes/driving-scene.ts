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
  resolveStaticCollision,
  resolveVehicleCollision,
} from '@carstasy/physics';
import type { CollisionBody, StepTelemetry, VehicleEnvironment, VehicleSimState } from '@carstasy/physics';
import type { Aabb, PartSlot } from '@carstasy/shared-types';
import { createFixedStep, kphToMetresPerSecond, snapToPixel } from '@carstasy/utilities';
import { Facing, PlayerState } from '@carstasy/shared-types';
import { FollowCamera } from '../game/camera.js';
import { InputManager } from '../input/input-manager.js';
import { EngineAudio } from '../audio/engine-audio.js';
import { registerVehicleDebugSection } from '../ui/vehicle-debug-section.js';
import { registerVehicleHudSection } from '../ui/vehicle-hud-section.js';
import { hudTopPx } from '../ui/hud-layout.js';
import { onSurfaceChange, surfaceHeight, surfaceWidth } from '../game/viewport.js';
import engineManifest from '../../../../assets/vehicles/touya/vehicle_sedan_001/metadata/audio.json';
import type { EngineAudioManifest } from '@carstasy/audio-forge';

export const DRIVING_SCENE_KEY = 'driving';

/** Length of the test strip, metres. Long enough to reach top speed and stop again. */
const STRIP_LENGTH_M = CHUNK_WIDTH_M * 24;

/** Height of the visible ground band below the road surface, native pixels. */
const groundDepthPx = (): number => Math.round(surfaceHeight() * 0.25);

/**
 * Where the ground line sits *on screen*, in native pixels.
 *
 * The world itself puts the ground at y = 0 and builds upward into negative y. Mixing
 * the two is what put the entire test strip 518 pixels below the viewport on the first
 * run: the road was drawn at screen coordinates, and the camera then treated them as
 * world coordinates and offset them again.
 *
 * Placed so the ground band bottoms out on the fixed HUD rather than running underneath
 * it — the same rule the world scene follows (`groundScreenYFor`), which is what makes
 * the HUD the floor every scene stands on instead of a strip laid over one.
 */
const groundScreenY = (): number => hudTopPx() - groundDepthPx();

const colour = (id: string): number => Number.parseInt(getPaletteColour(id).hex.slice(1), 16);

/** Wall thickness in metres — thick enough to never tunnel through at any speed. */
const WALL_THICKNESS_M = 3;

/** Wall visible height in metres. */
const WALL_HEIGHT_M = 2;

/** How far ahead of the player the NPC is parked, metres. */
const NPC_OFFSET_M = 80;

export class DrivingScene extends Phaser.Scene {
  private controls!: InputManager;
  private detachInput: (() => void) | null = null;
  private disposeDebug: (() => void) | null = null;
  private disposeHud: (() => void) | null = null;

  private clock = createFixedStep(FIXED_TIMESTEP_HZ);
  private simState!: VehicleSimState;
  private telemetry: StepTelemetry | null = null;
  private environment: VehicleEnvironment = { ...DRY_ASPHALT_ENVIRONMENT };

  private camera = new FollowCamera({ groundAnchorY: groundScreenY(), worldMinM: 0 });


  private road!: Phaser.GameObjects.Graphics;
  private car!: Phaser.GameObjects.Container;
  private markers!: Phaser.GameObjects.Graphics;
  private engineAudio: EngineAudio | null = null;

  /** Immovable walls at both ends of the test strip. */
  private walls: Aabb[] = [];
  private wallGfx!: Phaser.GameObjects.Graphics;

  /** A parked NPC car for vehicle-to-vehicle collision testing. */
  private npcState!: VehicleSimState;
  private npcCar!: Phaser.GameObjects.Container;

  /** Juice / VFX state */
  private smokeEmitter!: Phaser.GameObjects.Particles.ParticleEmitter;
  private lastPerfectShiftCount = 0;
  private lastFrame: import('@carstasy/shared-types').InputFrame | null = null;

  constructor() {
    super(DRIVING_SCENE_KEY);
  }

  /** Mirror or tint a stacked body, which a container does through its children. */
  private static eachPanel(
    body: Phaser.GameObjects.Container,
    apply: (panel: Phaser.GameObjects.Image) => void,
  ): void {
    for (const child of body.list) apply(child as Phaser.GameObjects.Image);
  }

  /**
   * The stock body panels this rig stacks to make a car.
   *
   * There is no base body sprite any more — a vehicle is the sum of its panels, which
   * is what lets a fitted part *replace* bodywork instead of sitting on top of it. This
   * scene is a physics bench, so it loads the stock cuts and stacks them; `VehicleView`
   * is what assembles a built car with its fitted parts and paint.
   */
  private static readonly PANEL_SLOTS: readonly PartSlot[] = [
    'rocker',
    'front_bumper',
    'rear_bumper',
    'rear_quarter',
    'boot',
    'fender',
    'door',
    'roof',
    'hood',
  ];

  private panelKey(slot: PartSlot): string {
    return `${VEHICLE_SEDAN_001.id}_${slot}_stock`;
  }

  /**
   * Stack the stock panels into one container, positioned as a single car would be.
   *
   * Every panel is on the shared canvas at the shared origin, so they compose with no
   * offset arithmetic at all — that is the entire purpose of the canvas contract, and
   * the reason this is nine lines rather than a layout table.
   */
  private buildBody(depth: number): Phaser.GameObjects.Container {
    const { sprite } = VEHICLE_SEDAN_001;
    /*
     * The sprite's origin is expressed in the contract as a pixel position, and Phaser
     * wants it as a fraction of the canvas. Converting here rather than hardcoding a
     * fraction means changing the contract moves the art with it.
     */
    const originX = sprite.origin.x / sprite.canvasWidth;
    const originY = sprite.origin.y / sprite.canvasHeight;

    const body = this.add.container(0, 0).setDepth(depth);
    for (const slot of DrivingScene.PANEL_SLOTS) {
      body.add(this.add.image(0, 0, this.panelKey(slot)).setOrigin(originX, originY));
    }
    return body;
  }

  preload(): void {
    const model = VEHICLE_SEDAN_001;
    /*
     * Loaded straight out of `assets/`, which Vite serves at the root. Same path the
     * validator checks, so what ships is what was validated.
     */
    for (const slot of DrivingScene.PANEL_SLOTS) {
      this.load.image(
        this.panelKey(slot),
        `/vehicles/${model.manufacturer}/${model.id}/sprites/components/${slot}/stock.png`,
      );
    }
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
    this.buildWalls();
    this.buildNpc(model);
    this.buildVfx();

    this.camera.snapTo(this.simState);

    this.disposeDebug = registerVehicleDebugSection({
      getState: () => this.simState,
      getTelemetry: () => this.telemetry,
      getModel: () => model,
      getAxes: () => this.controls.axes,
      getEnvironment: () => this.environment,
      getClock: () => this.clock,
    });

    // Centre column: always-on driving HUD with shift coaching overlay.
    // The test strip has one car and the player is always in it, so the vehicle-id
    // gate passes trivially with a fixed string on both sides.
    const testCarId = 'test-car';
    this.disposeHud = registerVehicleHudSection({
      getState: () => this.simState,
      getModel: () => model,
      getVehicleId: () => testCarId,
      getRiddenVehicleId: () => testCarId,
      getAvatarState: () => PlayerState.Driving,
      getAvatarPositionM: () => this.simState.positionM,
      getAvatarSpeedMs: () => this.simState.velocityMs,
      getThrottleAxis: () => this.controls.axes.throttle,
      getClutchAxis: () => this.controls.axes.clutch,
    });

    // Surface switching, so the grip model can be felt rather than only read about.
    this.setUpSurfaceKeys();

    /*
     * The strip is drawn once into a `Graphics` against the frame's own rows, so a frame
     * that changed size wants it drawn again. Restarting outright rather than re-fitting
     * in place, which the world scene does and this does not need to: this is the tuning
     * rig, its state is a query string, and losing a run to a window resize costs
     * nothing here.
     */
    const detachResize = onSurfaceChange(() => {
      this.scene.restart();
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      detachResize();
      this.detachInput?.();
      this.detachInput = null;
      this.disposeDebug?.();
      this.disposeDebug = null;
      this.disposeHud?.();
      this.disposeHud = null;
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
    const base: Partial<VehicleSimState> = { positionM: STRIP_LENGTH_M / 2 };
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
      this.simState = createVehicleSimState(VEHICLE_SEDAN_001, { positionM: STRIP_LENGTH_M / 2 });
      this.npcState = createVehicleSimState(VEHICLE_SEDAN_001, {
        positionM: STRIP_LENGTH_M / 2 + NPC_OFFSET_M,
        facing: Facing.Left,
      });
      this.npcState.engineRunning = false;
      this.npcState.engineRpm = 0;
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
    this.road.fillRect(0, 0, stripPx, groundDepthPx());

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
    this.car = this.buildBody(5);
  }

  private buildWalls(): void {
    const wallHeightPx = metresToPixels(WALL_HEIGHT_M);
    const wallThicknessPx = metresToPixels(WALL_THICKNESS_M);

    // Left wall: sits just before x = 0.
    const leftWall: Aabb = {
      x: -WALL_THICKNESS_M,
      y: -WALL_HEIGHT_M,
      width: WALL_THICKNESS_M,
      height: WALL_HEIGHT_M,
    };
    // Right wall: sits just past the end of the strip.
    const rightWall: Aabb = {
      x: STRIP_LENGTH_M,
      y: -WALL_HEIGHT_M,
      width: WALL_THICKNESS_M,
      height: WALL_HEIGHT_M,
    };
    this.walls = [leftWall, rightWall];

    this.wallGfx = this.add.graphics().setDepth(4);
    this.wallGfx.fillStyle(colour('ui_accent_01'), 1);
    // Left wall
    this.wallGfx.fillRect(
      metresToPixels(leftWall.x),
      -wallHeightPx,
      wallThicknessPx,
      wallHeightPx,
    );
    // Right wall
    this.wallGfx.fillRect(
      metresToPixels(rightWall.x),
      -wallHeightPx,
      wallThicknessPx,
      wallHeightPx,
    );
  }

  private buildNpc(model: typeof VEHICLE_SEDAN_001): void {
    const { sprite, id } = model;

    // Parked NPC, facing left, a bit ahead of centre.
    this.npcState = createVehicleSimState(model, {
      positionM: STRIP_LENGTH_M / 2 + NPC_OFFSET_M,
      facing: Facing.Left,
    });
    this.npcState.engineRunning = false;
    this.npcState.engineRpm = 0;

    this.npcCar = this.buildBody(5);
    // Give it a distinct tint so it is visually distinguishable.
    DrivingScene.eachPanel(this.npcCar, (panel) => panel.setTint(colour('dirt_02')));
  }

  private buildVfx(): void {
    // Generate a simple 1x1 white pixel for particles to save loading an asset
    const gfx = this.add.graphics();
    gfx.fillStyle(0xffffff, 1);
    gfx.fillRect(0, 0, 2, 2);
    gfx.generateTexture('smoke_particle', 2, 2);
    gfx.destroy();

    this.smokeEmitter = this.add.particles(0, 0, 'smoke_particle', {
      lifespan: 600,
      speed: { min: 10, max: 40 },
      angle: { min: 240, max: 300 }, // Pluming upwards
      scale: { start: 1, end: 4 },
      alpha: { start: 0.6, end: 0 },
      blendMode: 'NORMAL',
      emitting: false,
    }).setDepth(6);
  }

  /** Build a CollisionBody from a sim state and the shared vehicle model. */
  private toCollisionBody(state: VehicleSimState): CollisionBody {
    const { chassis } = VEHICLE_SEDAN_001;
    return {
      positionM: state.positionM,
      altitudeM: state.altitudeM,
      velocityMs: state.velocityMs,
      massKg: chassis.massKg,
      bodyLengthM: chassis.bodyLengthM,
      bodyHeightM: chassis.bodyHeightM,
      facing: state.facing,
    };
  }

  override update(_time: number, deltaMs: number): void {
    const deltaSeconds = deltaMs / 1000;

    this.controls.update(deltaSeconds);

    const steps = this.clock.advance(deltaSeconds);
    for (let i = 0; i < steps; i++) {
      // Edges are consumed by the first tick of the frame only, so one keypress is one
      // gear change however many ticks this frame happens to run.
      const frame = this.controls.buildFrame(this.clock.tick, i === 0);
      this.lastFrame = frame;
      const result = stepVehicle(this.simState, frame, VEHICLE_SEDAN_001, this.environment);
      this.simState = result.state;
      this.telemetry = result.telemetry;

      // --- Collision resolution (after physics, before next tick) ---

      // Walls
      for (const wall of this.walls) {
        const wallResult = resolveStaticCollision(this.toCollisionBody(this.simState), wall);
        if (wallResult.collided) {
          this.simState.velocityMs = wallResult.velocityMs;
          this.simState.positionM += wallResult.separationM;
          if (wallResult.impact && wallResult.impact.severity > 0.05) {
            this.cameras.main.shake(150, wallResult.impact.severity * 0.03);
          }
        }
      }

      // Vehicle-to-vehicle with the NPC
      const vehResult = resolveVehicleCollision(
        this.toCollisionBody(this.simState),
        this.toCollisionBody(this.npcState),
      );
      if (vehResult.collided) {
        this.simState.velocityMs = vehResult.velocityA;
        this.simState.positionM += vehResult.separationA;
        this.npcState.velocityMs = vehResult.velocityB;
        this.npcState.positionM += vehResult.separationB;
        if (vehResult.impactA && vehResult.impactA.severity > 0.05) {
          this.cameras.main.shake(150, vehResult.impactA.severity * 0.02);
        }
      }

      // Let NPC coast with basic drag (it is not simulated, just pushed by collisions).
      if (Math.abs(this.npcState.velocityMs) > 0.01) {
        this.npcState.positionM += this.npcState.velocityMs * (1 / FIXED_TIMESTEP_HZ);
        // Simple drag to slow it down after being hit.
        this.npcState.velocityMs *= 0.98;

        // NPC also bounces off walls.
        for (const wall of this.walls) {
          const npcWallResult = resolveStaticCollision(this.toCollisionBody(this.npcState), wall);
          if (npcWallResult.collided) {
            this.npcState.velocityMs = npcWallResult.velocityMs;
            this.npcState.positionM += npcWallResult.separationM;
          }
        }
      } else {
        this.npcState.velocityMs = 0;
      }
    }

    // Perfect Shift Screen Shake
    if (this.simState.perfectShiftCount > this.lastPerfectShiftCount) {
      this.cameras.main.shake(80, 0.005);
      this.lastPerfectShiftCount = this.simState.perfectShiftCount;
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

    // Chassis Dive (squats on acceleration, dives on braking)
    // Only dive if the car is actually moving, to prevent the chassis from shifting
    // when pressing the brake while parked or shivering at rest.
    const accelMs2 = Math.abs(state.velocityMs) > 0.5 ? (this.telemetry?.accelerationMs2 ?? 0) : 0;
    // Positive acceleration -> squat (car drops slightly at the rear, but we just move it down)
    // Negative acceleration -> dive (front drops, so we also move it down slightly)
    // We'll just drop the car by up to 2 pixels based on longitudinal g-force magnitude
    const diveOffset = Math.min(2, Math.abs(accelMs2) * 0.15);

    // Rev Limiter Jitter
    const jitterOffset = state.revLimiterLatched ? (Math.random() - 0.5) * 1.5 : 0;

    const x = snapToPixel(metresToPixels(state.positionM) + jitterOffset);
    // Ground contact is world y = 0, which is exactly where the sprite's origin sits.
    const groundY = snapToPixel(-metresToPixels(state.altitudeM) + diveOffset);

    this.car.setPosition(x, groundY);
    // Left-facing is the mirrored panels, not separate artwork (invariant 4).
    DrivingScene.eachPanel(this.car, (panel) => panel.setFlipX(state.facing === Facing.Left));

    // Tyre Smoke
    // Driven axle slip (burnouts, heavy braking on the driven wheels)
    if (Math.abs(state.slipRatio) > 0.15 && Math.abs(state.wheelAngularVelocity) > 2) {
      // For FWD, this is the front wheels. Front wheels are ~bodyLengthM/3 AHEAD of centre.
      const wheelOffsetM = (VEHICLE_SEDAN_001.chassis.bodyLengthM / 3) * state.facing;
      this.smokeEmitter.setPosition(
        metresToPixels(state.positionM + wheelOffsetM),
        -metresToPixels(state.altitudeM),
      );
      this.smokeEmitter.emitParticle(1);
    }
    // Handbrake slide (locks the rear wheels)
    if (this.lastFrame?.handbrake && Math.abs(state.velocityMs) > 2) {
      // Rear wheels are ~bodyLengthM/3 BEHIND the centre.
      const rearWheelOffsetM = -(VEHICLE_SEDAN_001.chassis.bodyLengthM / 3) * state.facing;
      this.smokeEmitter.setPosition(
        metresToPixels(state.positionM + rearWheelOffsetM),
        -metresToPixels(state.altitudeM),
      );
      this.smokeEmitter.emitParticle(1);
    }

    /*
     * Paint by runtime tint, so one drawing serves every colour (SRS 43.1) — and the
     * "Carstasy!" cue rides the same channel while a reward is live, which is the
     * cheapest possible version of it until VFX arrive.
     */
    const cue = state.perfectShiftRewardSeconds > 0 ? colour('ui_accent_02') : colour('white_02');
    DrivingScene.eachPanel(this.car, (panel) => panel.setTint(cue));

    // NPC car
    const npcX = snapToPixel(metresToPixels(this.npcState.positionM));
    const npcY = snapToPixel(-metresToPixels(this.npcState.altitudeM));
    this.npcCar.setPosition(npcX, npcY);
    DrivingScene.eachPanel(this.npcCar, (panel) =>
      panel.setFlipX(this.npcState.facing === Facing.Left),
    );
  }
}

/** Native pixels of world the camera shows. Exported for the HUD. */
export const viewWidthPx = (): number => surfaceWidth();
export const PIXELS_PER_METRE = PIXELS_PER_METER;
