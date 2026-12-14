/**
 * What the overlay panels are allowed to know about the game.
 *
 * A deliberately narrow interface between three HTML panels and a two-thousand-line
 * Phaser scene. The panels never hold a reference to the scene, never reach into the
 * simulation, and never touch a display object — they read a handful of values and call
 * a handful of verbs, and everything else is the scene's business.
 *
 * The point is not purity. It is that the panels are the part of this feature most
 * likely to be rewritten — a garage screen, a shop, a tuning page all want the same
 * verbs with different chrome — and an interface this small means rewriting them cannot
 * break the game underneath.
 *
 * It is also what makes the panels testable without a canvas, and what will let the
 * same panels sit on top of a server-authoritative session later: every verb here
 * already returns *what happened* rather than assuming it worked.
 */

import type {
  AreaId,
  AvatarAppearance,
  FittedPartStates,
  FittedParts,
  ItemId,
  PartDamageSubsystem,
  PartId,
  PartSlot,
  RegionId,
  SurfaceType,
  TimeState,
  VehicleModelId,
  VehicleSetup,
  VehicleSetupLimits,
} from '@carstasy/shared-types';
import type { ResolvedVehicle } from '@carstasy/game-data';
import type { StepTelemetry, VehicleSimState } from '@carstasy/physics';
import type { PlayerInventory } from '../../game/player-inventory.js';
import type { CameraMode } from '../../game/camera.js';
import type { VehicleWorkPolicy } from '../../game/vehicle-service.js';

/** A snapshot of the car the panels are currently talking about. */
export interface ActiveVehicleView {
  id: string;
  build: ResolvedVehicle;
  state: VehicleSimState;
  /** `null` on the first frame, before a step has run. */
  telemetry: StepTelemetry | null;
  fitted: FittedParts;
  /** Per-slot live physical state (`damage` + `temperatureC`) for every fitted part. */
  partStates: FittedPartStates;
  setup: VehicleSetup;
  setupLimits: VehicleSetupLimits;
  /** The palette id the body is tinted with, resolved from the fitted colour part. */
  paint: string;
  damage: {
    cosmetic: number;
    engine: number;
    transmission: number;
    brakes: number;
    suspension: number;
    tyres: number;
  };
  mileageM: number;
  /** Whether the player is actually in this car, as opposed to standing next to it. */
  driving: boolean;
}

/** The world as the debug panel reports it. One resolved state, never a second guess. */
export interface WorldSnapshot {
  areaId: string;
  areaName: string;
  regionId: string;
  regionName: string;
  /** Every area this region declares (`Region.areaIds`), in its own order — for the teleport menu. */
  regionAreaIds: readonly AreaId[];
  timeState: TimeState;
  localTimeLabel: string;
  ambientTemperatureC: number;
  surface: SurfaceType;
  gripMultiplier: number;
  /** Simulation ticks since the scene started. Never a wall clock. */
  tick: number;
  fps: number;
  vehicleCount: number;
  worldItemCount: number;
}

/** The verbs. Each reports what happened rather than assuming it worked. */
export interface OverlayContext {
  activeVehicle(): ActiveVehicleView | null;
  world(): WorldSnapshot;
  readonly inventory: PlayerInventory;

  /** What the player looks like now. */
  appearance(): AvatarAppearance;
  /**
   * Change what the player looks like. Returns every reason the appearance was refused,
   * or an empty list when it is now worn — an appearance is checked, not trusted, the same
   * as it will be when the server holds it.
   */
  setAppearance(look: AvatarAppearance): readonly string[];

  /** Put a vehicle on the road beside the player. Returns its instance id. */
  spawnVehicle(modelId: VehicleModelId): string;
  /** Drop a part on the ground in front of the player, for them to pick up. */
  spawnPart(partId: PartId): void;
  /** The same for a consumable or a tool. */
  spawnItem(itemId: ItemId): void;

  /**
   * Jump straight to another area, carrying the ridden vehicle along exactly as
   * crossing a link on the road would. `areaId` omitted means the destination
   * region's own default area — the same arrival a fresh boot into it would use.
   * A no-op on the area already standing in, and refused while inside an interior.
   */
  teleportTo(regionId: RegionId, areaId?: AreaId): void;

  /** Whether the player may currently perform work under `policy` on the target car, and why not if refused. */
  vehicleWorkStatus(policy: VehicleWorkPolicy): { readonly ok: boolean; readonly reason?: string };

  /**
   * Bolt a part from the bag onto the active car.
   *
   * Returns every reason it will not fit, or an empty list when it did. Whatever came
   * off goes back into the bag — that is the caller's job here rather than the panel's,
   * because a part with nowhere to go must not simply vanish.
   */
  fitPart(
    partId: PartId,
    sourceVehicleModelId?: VehicleModelId,
    entryIndex?: number,
  ): { ok: boolean; reasons: readonly string[] };
  /** Take a part off and put it in the bag. Reports refusal reason when blocked. */
  unfitPart(slot: PartSlot): { ok: boolean; removed: PartId | null; reason?: string };

  /** Use a consumable. Returns a message for the player, or `null` if nothing happened. */
  useItem(itemId: ItemId): string | null;
  /** Open a parts kit from the bag, unpacking its parts (dropping any overflow). */
  openKit(kitId: ItemId): string | null;
  /** Put something on the ground at the player's feet. */
  dropItem(
    itemId: ItemId,
    quantity?: number,
    sourceVehicleModelId?: VehicleModelId,
    entryIndex?: number,
  ): void;

  /** Change a tuning value on the active car. Clamped to what the hardware allows. */
  tune(setup: Partial<VehicleSetup>): { ok: boolean; reason?: string };
  /*
   * There is no `setPaint`. Colour is a fitted part, so repainting a car is `fitPart`
   * with a `paint_colour` id — and a second verb that reached the same fact by another
   * route is exactly the duplication that made the colour and the fitted part able to
   * disagree in the first place.
   */

  /** How the camera frames the player: see `game/camera.ts`. Remembered between sessions. */
  cameraMode(): CameraMode;
  setCameraMode(mode: CameraMode): void;
  /** Free look latched on. Holding the right mouse button turns it on regardless. */
  freeLookLatched(): boolean;
  setFreeLookLatched(on: boolean): void;

  /** Debug sandbox mutators for experimenting with damage, fuel, and temperatures. */
  debugSetSubsystemDamage?(subsystem: PartDamageSubsystem, damage: number): void;
  debugRepairAll?(): void;
  debugSetVitals?(patch: {
    fuelFraction?: number;
    engineTemperatureC?: number;
    brakeTemperatureC?: number;
    tyreTemperatureC?: number;
    nitrousCharge?: number;
  }): void;
  /** Temporary collision-test mirror ghost controls. */
  debugSpawnMirrorGhost?(side?: 'opposite' | 'left' | 'right' | 'ahead'): void;
  debugRemoveMirrorGhost?(): void;
  debugHasMirrorGhost?(): boolean;

  /** Say something to the player, briefly, in the middle of the screen. */
  toast(message: string): void;
}
