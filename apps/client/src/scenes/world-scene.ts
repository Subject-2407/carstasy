/**
 * The world scene — the Phase 2 exit criterion, running.
 *
 * Walk down a street, go into a garage, come out, get in a car, drive away, park, get
 * out. One scene, one session, no reload between any of it.
 *
 * The scene's job is *wiring*, and almost nothing here decides anything. The region
 * says where the lanes are, `@carstasy/region-schema` answers what is in reach,
 * `@carstasy/physics` moves whatever the player is currently driving — a body or a car
 * — and the views draw what comes out. The one thing the scene genuinely owns is which
 * of the two simulations gets this tick's input, and that is a single branch on the
 * avatar's state.
 *
 * Two things are worth knowing before reading it.
 *
 * **The player is always an avatar.** Getting into a car does not swap the entity for a
 * different one; it moves the avatar to `Driving` and starts feeding input to the
 * vehicle instead. That is why parking and getting out need no special case — the
 * avatar was there the whole time, riding along.
 *
 * **An interior is drawn over the street**, not in a scene of its own, so there is no
 * handover of input, camera or avatar state at the two moments a player is most likely
 * to notice a seam. Both the street and the room are world-space containers placed at
 * the same ground row; only their contents differ.
 */

import Phaser from 'phaser';
import {
  AVATAR_ENTER_SECONDS,
  AVATAR_EXIT_SECONDS,
  AVATAR_INTERACT_SECONDS,
  CHUNK_WIDTH_M,
  FIXED_TIMESTEP_HZ,
  LANE_SPACING_M,
  NATIVE_WIDTH,
  VEHICLE_SEDAN_001,
  getPaletteColour,
} from '@carstasy/game-data';
import {
  DRY_ASPHALT_ENVIRONMENT,
  createAvatarSimState,
  createVehicleSimState,
  disembarkPosition,
  isRiding,
  resolveBoarding,
  stepAvatar,
  stepVehicle,
} from '@carstasy/physics';
import type {
  AvatarEnvironment,
  AvatarSimState,
  BoardableVehicle,
  BoardingOffer,
  StepTelemetry,
  VehicleEnvironment,
  VehicleSimState,
} from '@carstasy/physics';
import {
  arrivalAt,
  clampToInterior,
  doorInReach,
  laneAtPosition,
  laneCentreY,
  laneChangeTargets,
  nearestEntrance,
  pathAt,
  pathsAt,
} from '@carstasy/region-schema';
import type {
  BakedRegion,
  InteriorDefinition,
  Lane,
  RegionDefinition,
  Road,
} from '@carstasy/region-schema';
import { Facing, PlayerState, SeatRole } from '@carstasy/shared-types';
import type { InputFrame } from '@carstasy/shared-types';
import { createFixedStep } from '@carstasy/utilities';

import { FollowCamera } from '../game/camera.js';
import { handoffTarget } from '../game/camera-handoff.js';
import type { CameraTarget } from '../game/camera.js';
import { ChunkStreamer } from '../game/chunk-stream.js';
import { InteriorLoader } from '../game/interior-loader.js';
import { ObjectPool } from '../game/object-pool.js';
import { ParallaxRenderer } from '../game/parallax.js';
import { InputManager } from '../input/input-manager.js';
import {
  InteractionPrompt,
  boardingPrompt,
  entrancePrompt,
  exitPrompt,
} from '../ui/interaction-prompt.js';
import { labelled, registerDebugSection } from '../ui/debug-hud.js';
import { AvatarView, avatarTextureKeys } from '../world/avatar-view.js';
import { InteriorView } from '../world/interior-view.js';
import { STREET_TEXTURES, StreetView } from '../world/street-view.js';
import type { ChunkContent } from '../world/street-view.js';
import { loadInterior, spritePathFor } from '../world/region-source.js';
import { DEPTH_BIAS, GROUND_SCREEN_Y, depthFor, localPosition } from '../world/world-geometry.js';

export const WORLD_SCENE_KEY = 'world';

/** Layers whose contents are positioned in world coordinates. */
const WORLD_SPACE_LAYERS = new Set(['buildings_main', 'gameplay', 'foreground']);

/** Building styles the kit ships, so the scene can preload all of them. */
const BUILDING_STYLES = ['stucco', 'brick', 'office'] as const;
const BUILDING_PIECES = ['ground_01', 'door_01', 'floor_01', 'floor_02', 'roof_01'] as const;

/** Keys the prompts name. These match the default bindings. */
const USE_KEY = 'F';
const START_KEY = 'G';

export interface WorldSceneData {
  baked: BakedRegion;
}

export class WorldScene extends Phaser.Scene {
  private baked!: BakedRegion;
  private definition!: RegionDefinition;

  private controls!: InputManager;
  private detachInput: (() => void) | null = null;
  private disposeDebug: (() => void) | null = null;

  private readonly clock = createFixedStep(FIXED_TIMESTEP_HZ);
  private avatar!: AvatarSimState;
  private vehicle!: VehicleSimState;
  private vehicleTelemetry: StepTelemetry | null = null;

  private parallax!: ParallaxRenderer;
  private streamer!: ChunkStreamer<ChunkContent>;
  private street!: StreetView;
  /** Two views of the same avatar: one in the street, one in the room. */
  private outdoorAvatar!: AvatarView;
  private indoorAvatar!: AvatarView;
  private interiorView!: InteriorView;
  private car!: Phaser.GameObjects.Image;
  private prompt!: InteractionPrompt;

  private readonly camera = new FollowCamera();
  private interiors!: InteriorLoader;
  private activeInterior: InteriorDefinition | null = null;
  private pendingInterior: string | null = null;
  private boardingOffer: BoardingOffer | null = null;

  constructor() {
    super(WORLD_SCENE_KEY);
  }

  init(data: WorldSceneData): void {
    this.baked = data.baked;
    this.definition = data.baked.definition;
  }

  preload(): void {
    /*
     * Individual images, not the packed atlases. The atlases are built and tested, and
     * they are gitignored build artifacts — a client that needs `pnpm assets:atlas`
     * before `pnpm dev` will run is a client that fails on a fresh checkout. Consuming
     * them is a texture-bind optimisation and belongs with the performance pass.
     */
    const queue = (assetId: string, vehicleBrandId?: string): void => {
      const path = spritePathFor(assetId, vehicleBrandId);
      if (path !== null) this.load.image(assetId, path);
    };

    for (const { key } of avatarTextureKeys()) queue(key);

    for (const value of Object.values(STREET_TEXTURES)) {
      if (Array.isArray(value)) for (const key of value) queue(key);
      else queue(value);
    }

    for (const style of BUILDING_STYLES) {
      for (const piece of BUILDING_PIECES) queue(`building_${style}_${piece}`);
    }

    for (const layer of this.definition.parallaxLayers) {
      if (layer.assetId !== undefined) queue(layer.assetId);
    }

    queue(`${VEHICLE_SEDAN_001.id}_body_right`, VEHICLE_SEDAN_001.manufacturer);
  }

  create(): void {
    this.cameras.main.setBackgroundColor(getPaletteColour('sky_day_02').hex);

    this.controls = new InputManager();
    this.detachInput = this.controls.attach();

    this.parallax = new ParallaxRenderer(this, this.definition.parallaxLayers, {
      /*
       * Every world-space layer puts the ground plane on the same screen row. Without
       * this a building stands beside its own pavement rather than on it: the two are
       * positioned in world metres and drawn in different containers.
       */
      baseYFor: (layer) =>
        WORLD_SPACE_LAYERS.has(layer.id) ? GROUND_SCREEN_Y : (layer.yOffsetPx ?? 0),
    });

    const gameplay = this.parallax.view('gameplay');
    if (gameplay === null) throw new Error('region declares no gameplay layer');

    this.street = new StreetView({
      scene: this,
      definition: this.definition,
      container: gameplay.container,
      pools: {
        tiles: new ObjectPool({
          create: () => this.add.tileSprite(0, 0, 1, 1, '__MISSING'),
          reset: (tile) => tile.setVisible(false).setAlpha(1),
          dispose: (tile) => tile.destroy(),
          // Roughly a screenful, so the first second of play is not also the first
          // second of allocation.
          prewarm: 48,
          maxIdle: 256,
        }),
        images: new ObjectPool({
          create: () => this.add.image(0, 0, '__MISSING'),
          reset: (image) => image.setVisible(false).setAlpha(1).setFlipX(false),
          dispose: (image) => image.destroy(),
          prewarm: 32,
          maxIdle: 192,
        }),
      },
    });

    this.streamer = new ChunkStreamer<ChunkContent>(
      {
        load: (index, bounds) => this.street.load(index, bounds),
        unload: (index, content) => this.street.unload(index, content),
        setVisible: (index, content, visible) => this.street.setVisible(index, content, visible),
      },
      { firstChunk: 0, lastChunk: this.baked.manifest.chunkCount - 1 },
    );

    this.interiors = new InteriorLoader({
      fetch: (id) => loadInterior(this.definition.region.id, id),
    });

    this.interiorView = new InteriorView(this);

    const poses = {
      enterSeconds: AVATAR_ENTER_SECONDS,
      exitSeconds: AVATAR_EXIT_SECONDS,
      interactSeconds: AVATAR_INTERACT_SECONDS,
    };
    /*
     * Two views rather than one that moves between containers. Reparenting a display
     * object is where Phaser's transform and depth bookkeeping is easiest to get
     * subtly wrong, and five extra images cost nothing next to a bug that only appears
     * on the second time you walk into a shop.
     */
    this.outdoorAvatar = new AvatarView(this, gameplay.container, poses);
    this.indoorAvatar = new AvatarView(this, this.interiorView.root, poses);

    this.prompt = new InteractionPrompt(this);

    this.buildCar(gameplay.container);
    this.spawnPlayer();
    this.spawnParkedCar();

    this.camera.snapTo(this.cameraTarget());
    this.disposeDebug = this.registerDebug();

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      this.detachInput?.();
      this.detachInput = null;
      this.disposeDebug?.();
      this.disposeDebug = null;
      this.streamer.clear();
      this.outdoorAvatar.destroy();
      this.indoorAvatar.destroy();
      this.interiorView.destroy();
      this.prompt.destroy();
      this.parallax.destroy();
    });

    this.scene.launch('debug-overlay');
    this.exposeDevProbe();
  }

  /**
   * A read-only view of the live state, on `window`, in development builds only.
   *
   * The same kind of affordance as the driving scene's `?kph=` override, and it exists
   * for the same reason: driving the real game to a specific situation is the only way
   * to know it works, and doing that on timed key presses is guesswork that breaks the
   * moment a walking speed changes. It reads; it cannot set anything, so it is not a
   * way to move your own car on a server.
   */
  private exposeDevProbe(): void {
    if (!import.meta.env.DEV) return;
    (globalThis as unknown as { carstasy?: unknown }).carstasy = {
      avatar: () => ({ ...this.avatar }),
      vehicle: () => ({ ...this.vehicle }),
      interiorId: () => this.activeInterior?.id ?? null,
      residentChunks: () => [...this.streamer.residentChunks],
      boarding: () => this.boardingOffer,
    };
  }

  // -------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------

  private buildCar(container: Phaser.GameObjects.Container): void {
    const { sprite, id } = VEHICLE_SEDAN_001;
    const key = `${id}_body_right`;
    this.car = this.add
      .image(0, 0, key)
      /*
       * The contract states the origin in pixels and Phaser wants a fraction of the
       * canvas. Converting here rather than hardcoding a fraction means changing the
       * contract moves the art with it.
       */
      .setOrigin(sprite.origin.x / sprite.canvasWidth, sprite.origin.y / sprite.canvasHeight);
    container.add(this.car);
  }

  /** Put the player where the region says a player with no saved position starts. */
  private spawnPlayer(): void {
    const spawn =
      this.definition.spawnPoints.find((point) => point.kind === 'player_default') ??
      this.definition.spawnPoints[0];
    const lateralM = spawn?.yM ?? 0;

    this.avatar = createAvatarSimState({
      positionM: spawn?.xM ?? this.definition.region.defaultSpawnM,
      lateralM,
      targetLateralM: lateralM,
      facing: spawn?.facing ?? Facing.Right,
    });
  }

  /** Park a car at the region's first parking spot, so there is one to get into. */
  private spawnParkedCar(): void {
    const spot = this.definition.spawnPoints.find((point) => point.kind === 'vehicle_parking');
    const placement = spot?.laneId === undefined ? null : this.findLane(spot.laneId);
    const lateralM = placement === null ? 0 : laneCentreY(placement.road, placement.lane);

    this.vehicle = createVehicleSimState(VEHICLE_SEDAN_001, {
      positionM: spot?.xM ?? this.definition.region.defaultSpawnM + 12,
      lateralM,
      targetLateralM: lateralM,
      facing: spot?.facing ?? Facing.Right,
      // Parked and cold: the player has to start it, which is what the clutch and the
      // starter are for.
      engineRunning: false,
      engineRpm: 0,
    });
  }

  private findLane(laneId: string): { road: Road; lane: Lane } | null {
    for (const road of this.definition.roads) {
      for (const lane of road.lanes) {
        if (lane.id === laneId) return { road, lane };
      }
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Environments — the resolved answers each simulation is handed
  // -------------------------------------------------------------------------

  /** What the car can see: its lane, and where a change either way would land. */
  private vehicleEnvironment(): VehicleEnvironment {
    const placement = laneAtPosition(this.definition, this.vehicle.positionM, this.vehicle.lateralM);
    if (placement === null) return DRY_ASPHALT_ENVIRONMENT;

    const targets = laneChangeTargets({
      from: placement,
      handling: VEHICLE_SEDAN_001.ratings.handling,
      category: VEHICLE_SEDAN_001.category,
      travelDirection: this.vehicle.velocityMs >= 0 ? 1 : -1,
    });

    return {
      ...DRY_ASPHALT_ENVIRONMENT,
      surface: placement.lane.surface ?? placement.road.surface,
      lane: {
        currentLaneY: laneCentreY(placement.road, placement.lane),
        laneUpY: targets.upY,
        laneDownY: targets.downY,
      },
    };
  }

  /** What the avatar can see: the surface under it, and anything in reach. */
  private avatarEnvironment(): AvatarEnvironment {
    if (this.activeInterior !== null) return this.interiorEnvironment(this.activeInterior);

    const path = pathAt(this.definition, this.avatar.positionM, this.avatar.lateralM);

    /*
     * A sideways step moves one lane spacing, not one surface.
     *
     * The first version jumped to the centre of whatever other surface the avatar was
     * standing on, and it was wrong in both directions: stepping onto a crossing put
     * the player in the middle of the road in a single move, and stepping onto the far
     * pavement from a crossing landed them deep in it rather than at the kerb — far
     * enough from a car parked in the near lane that they could never reach it.
     *
     * One lane at a time also makes crossing a road *feel* like crossing a road, and it
     * is the same movement a vehicle's lane change is, which is why they share an input.
     */
    const step = (direction: -1 | 1): number | null => {
      const candidate = this.avatar.lateralM + direction * LANE_SPACING_M;
      return this.isWalkable(this.avatar.positionM, candidate) ? candidate : null;
    };
    const up = step(-1);
    const down = step(1);

    const door = nearestEntrance(this.definition, this.avatar.positionM);
    // Fetch a room while the player is still walking up to it, so the door does not
    // pause on the way through.
    if (door?.entrance.interiorId !== undefined) {
      void this.interiors.prefetch(door.entrance.interiorId);
    }

    this.boardingOffer = resolveBoarding(
      { positionM: this.avatar.positionM, lateralM: this.avatar.lateralM },
      [this.boardableVehicle()],
    );

    const beside = disembarkPosition(this.vehicle);
    // Put the player down on a pavement beside the car, not in the lane it is parked in.
    const pavement = pathAt(this.definition, beside.positionM, beside.lateralM);

    return {
      // Off a pavement the whole region is walkable along x; the road has no ends.
      surfaceMinM: path?.startM ?? 0,
      surfaceMaxM: path?.endM ?? this.definition.region.widthM,
      surfaceUpY: up,
      surfaceDownY: down,
      vehicleInReach: this.boardingOffer?.vehicleId ?? null,
      seatInReach: this.boardingOffer?.role ?? null,
      interiorInReach: door?.entrance.interiorId ?? null,
      disembarkM: beside.positionM,
      disembarkY: pavement?.centreY ?? beside.lateralM,
    };
  }

  /**
   * Whether an avatar could stand here.
   *
   * A pedestrian surface, or a traffic lane. Roads count deliberately: an invisible
   * wall at the kerb would be worse than the risk of standing in one, this is an open
   * world, and a player has to be able to walk out to a car parked in the near lane.
   * A vehicle on a *pavement* is a different question, and `vehicleTrespass` answers it.
   */
  private isWalkable(xM: number, lateralM: number): boolean {
    if (pathsAt(this.definition, xM, lateralM).length > 0) return true;
    return laneAtPosition(this.definition, xM, lateralM) !== null;
  }

  /** Inside a room, the walls are the only thing in reach except the way out. */
  private interiorEnvironment(interior: InteriorDefinition): AvatarEnvironment {
    const door = doorInReach(interior, this.avatar.positionM);
    const exitSpawn =
      door === null
        ? null
        : (this.definition.spawnPoints.find((point) => point.id === door.exitsToSpawnPointId) ??
          null);
    // A fallback that is on a pavement rather than at world y zero, which is the middle
    // of the road: a door with a broken link should put a player somewhere survivable.
    const fallback = this.definition.spawnPoints.find((point) => point.kind === 'player_default');

    return {
      surfaceMinM: interior.startM,
      surfaceMaxM: interior.endM,
      surfaceUpY: null,
      surfaceDownY: null,
      vehicleInReach: null,
      seatInReach: null,
      interiorInReach: null,
      // Only at the door, so the prompt and the action agree.
      exitInReach: door !== null,
      disembarkM: exitSpawn?.xM ?? fallback?.xM ?? this.definition.region.defaultSpawnM,
      disembarkY: exitSpawn?.yM ?? fallback?.yM ?? 0,
    };
  }

  private boardableVehicle(): BoardableVehicle {
    return {
      id: VEHICLE_SEDAN_001.id,
      positionM: this.vehicle.positionM,
      lateralM: this.vehicle.lateralM,
      seats: VEHICLE_SEDAN_001.seats,
      occupancy: isRiding(this.avatar.state)
        ? [{ seatIndex: 0, role: SeatRole.Driver, playerId: 'local' }]
        : [],
    };
  }

  // -------------------------------------------------------------------------
  // Loop
  // -------------------------------------------------------------------------

  override update(_time: number, deltaMs: number): void {
    const deltaSeconds = deltaMs / 1000;
    this.controls.update(deltaSeconds);

    const steps = this.clock.advance(deltaSeconds);
    for (let step = 0; step < steps; step++) {
      // Edges are consumed by the first tick of the frame only, so one keypress is one
      // gear change however many ticks this frame runs to catch up.
      this.tick(this.controls.buildFrame(this.clock.tick, step === 0));
    }

    this.render(deltaSeconds);
  }

  /** One fixed-step tick. Whichever body the player is driving gets the input. */
  private tick(frame: InputFrame): void {
    if (isRiding(this.avatar.state)) {
      const result = stepVehicle(this.vehicle, frame, VEHICLE_SEDAN_001, this.vehicleEnvironment());
      this.vehicle = result.state;
      this.vehicleTelemetry = result.telemetry;
      /*
       * The avatar rides along. Keeping it in step with the car is what makes getting
       * out work with no special case: the state machine puts the player down relative
       * to wherever the car ended up, which is the entire point of parking somewhere.
       */
      this.avatar.positionM = this.vehicle.positionM;
      this.avatar.lateralM = this.vehicle.lateralM;
      this.avatar.targetLateralM = this.vehicle.lateralM;
      this.avatar.facing = this.vehicle.facing;
    }

    const before = this.avatar.state;
    const result = stepAvatar(this.avatar, frame, this.avatarEnvironment());
    this.avatar = result.state;

    if (result.telemetry.enteredInterior) void this.enterInterior();
    /*
     * Leaving is handled *before* the clamp, and the order is load-bearing. The step
     * that finishes an exit is also the step that moves the avatar out to the street,
     * and clamping first drags it straight back inside the room it just left — which
     * presents as the door putting you down twenty metres from where it should.
     */
    if (result.telemetry.exitedInterior) this.leaveInterior();

    if (this.activeInterior !== null) {
      const clamped = clampToInterior(
        this.activeInterior,
        this.avatar.positionM,
        this.avatar.lateralM,
      );
      this.avatar.positionM = clamped.xM;
      this.avatar.lateralM = clamped.yM;
      this.avatar.targetLateralM = clamped.yM;
    }

    /*
     * Getting in turns the key. A player who has just walked across a road to reach a
     * car should not then have to discover a second button to make it go — and the
     * starter still exists on its own control for the far more interesting case, which
     * is recovering from a stall.
     */
    if (result.telemetry.enteredVehicle && !this.vehicle.engineRunning) {
      this.vehicle.engineRunning = true;
      this.vehicle.engineRpm = VEHICLE_SEDAN_001.engine.idleRpm;
    }

    // Getting out leaves the car where it stands rather than idling away without a
    // driver. The engine keeps running; that is the player's business.
    if (result.telemetry.exitedVehicle) {
      this.vehicle.velocityMs = 0;
      this.vehicle.targetLateralM = this.vehicle.lateralM;
    }

    // Taking the wheel of a cold car snaps the camera rather than sweeping the length
    // of the street to reach it.
    if (before !== this.avatar.state && this.avatar.state === PlayerState.Entering) {
      this.camera.snapTo(this.cameraTarget());
    }
  }

  /**
   * Walk into a room.
   *
   * Asynchronous because the room may not have arrived yet — the prefetch on approach
   * usually means it has. `pendingInterior` guards the case where a second door opens
   * while the first is still loading; the later request wins, and the earlier one drops
   * its result rather than putting the player in the wrong building.
   */
  private async enterInterior(): Promise<void> {
    const id = this.avatar.interiorId;
    if (id === null) return;
    this.pendingInterior = id;

    const interior = this.interiors.peek(id) ?? (await this.interiors.load(id).catch(() => null));
    if (interior === null || this.pendingInterior !== id) return;

    this.interiors.pin(id);
    this.activeInterior = interior;
    this.interiorView.show(interior);

    const door = arrivalAt(interior);
    this.avatar.positionM = door?.xM ?? interior.startM + 2;
    this.avatar.lateralM = interior.floorY;
    this.avatar.targetLateralM = interior.floorY;
    this.avatar.velocityMs = 0;

    // The street is not drawn while inside, so it need not be streamed either.
    this.streamer.clear();
  }

  private leaveInterior(): void {
    this.pendingInterior = null;
    this.activeInterior = null;
    this.interiors.pin(null);
    this.interiorView.hide();
    this.camera.snapTo(this.cameraTarget());
  }

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  private cameraTarget(): CameraTarget {
    return handoffTarget({
      playerState: this.avatar.state,
      transitionRemainingSeconds: this.avatar.transitionRemainingSeconds,
      avatar: {
        positionM: this.avatar.positionM,
        velocityMs: this.avatar.velocityMs,
        altitudeM: this.avatar.altitudeM,
        facing: this.avatar.facing,
      },
      vehicle: {
        positionM: this.vehicle.positionM,
        velocityMs: this.vehicle.velocityMs,
        altitudeM: this.vehicle.altitudeM,
        facing: this.vehicle.facing,
      },
    });
  }

  private render(deltaSeconds: number): void {
    const inside = this.activeInterior !== null;
    const view = this.camera.update(this.cameraTarget(), deltaSeconds);
    const scrollX = inside ? this.interiorView.cameraScrollX(NATIVE_WIDTH) : view.scrollX;

    /*
     * The main camera stays at the origin and every layer is positioned by hand. Phaser
     * would happily scroll for us, and it is not asked to: its scroll multiplies into
     * fractional positions, and the whole parallax chain exists to keep the one rounding
     * step at the end.
     */
    this.cameras.main.setScroll(0, 0);
    this.parallax.update(scrollX, 0);

    for (const layer of this.parallax.layers) {
      layer.container.setVisible(!inside);
      layer.tile?.setVisible(!inside);
    }
    this.car.setVisible(!inside);

    if (inside) {
      this.interiorView.setView(scrollX, GROUND_SCREEN_Y);
      this.indoorAvatar.update(this.avatar);
      this.outdoorAvatar.update({ ...this.avatar, state: PlayerState.Driving });
    } else {
      const visible = this.camera.visibleRangeM(scrollX);
      this.streamer.update(visible.fromM, visible.toM);
      this.outdoorAvatar.update(this.avatar);
      this.indoorAvatar.update({ ...this.avatar, state: PlayerState.Driving });
      this.renderCar();
      /*
       * Last, and every frame. Depth *is* lateral position here, so a car changing lane
       * changes its depth continuously — and the container ignores depth entirely until
       * it is asked to sort.
       */
      this.parallax.sortByDepth('gameplay');
    }

    this.renderPrompt();
  }

  private renderCar(): void {
    const at = localPosition({
      xM: this.vehicle.positionM,
      lateralM: this.vehicle.lateralM,
      altitudeM: this.vehicle.altitudeM,
    });
    this.car.setPosition(at.x, at.y);
    // Left-facing is the mirrored base sprite, not separate artwork (invariant 4).
    this.car.setFlipX(this.vehicle.facing === Facing.Left);
    this.car.setDepth(depthFor(this.vehicle.lateralM, DEPTH_BIAS.entity));
  }

  /** What pressing use would do, right now. */
  private renderPrompt(): void {
    if (isRiding(this.avatar.state)) {
      // A stalled engine is the one thing more urgent than the door.
      this.prompt.set(
        this.vehicle.engineRunning
          ? exitPrompt(USE_KEY, 'CAR')
          : { kind: 'vehicle', binding: START_KEY, action: 'START', subject: 'ENGINE' },
      );
      return;
    }

    if (this.activeInterior !== null) {
      const door = doorInReach(this.activeInterior, this.avatar.positionM);
      this.prompt.set(door === null ? null : exitPrompt(USE_KEY, 'STREET'));
      return;
    }

    // Mid-animation there is nothing to offer, and a prompt that flickers through a
    // transition reads as a bug.
    if (this.avatar.state !== PlayerState.Idle && this.avatar.state !== PlayerState.Walking) {
      this.prompt.set(null);
      return;
    }

    const boarding = boardingPrompt(this.boardingOffer, USE_KEY);
    this.prompt.set(
      boarding ?? entrancePrompt(nearestEntrance(this.definition, this.avatar.positionM), USE_KEY),
    );
  }

  // -------------------------------------------------------------------------

  private registerDebug(): () => void {
    return registerDebugSection('world', () => {
      const lane = laneAtPosition(this.definition, this.vehicle.positionM, this.vehicle.lateralM);
      return [
        labelled('STATE', this.avatar.state),
        labelled(
          'POS',
          `${this.avatar.positionM.toFixed(1)}m LAT ${this.avatar.lateralM.toFixed(2)}`,
        ),
        labelled(
          'CHUNK',
          `${Math.floor(this.avatar.positionM / CHUNK_WIDTH_M)} OF ${this.streamer.residentChunks.join(',')}`,
        ),
        labelled('LANE', lane?.lane.id ?? '-'),
        labelled('INSIDE', this.activeInterior?.displayName ?? '-'),
        labelled(
          'CAR',
          `${(Math.abs(this.vehicle.velocityMs) * 3.6).toFixed(0)}kph G${this.vehicle.gear}${
            this.vehicleTelemetry?.laneChangeStarted === true ? ' LANE' : ''
          }`,
        ),
      ];
    });
  }
}
