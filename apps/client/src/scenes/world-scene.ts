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
  NATIVE_HEIGHT,
  FIXED_TIMESTEP_SECONDS,
  LANE_SPACING_M,
  PIXELS_PER_METER,
  VEHICLE_SEDAN_001,
  COOLANT_BOTTLE_DROP_C,
  PART_CATALOGUE,
  REFERENCE_AIR_TEMPERATURE_C,
  REFUEL_ITEM_ENERGY_MJ,
  REPAIR_KIT_STRENGTH,
  VEHICLE_MODELS,
  coolPartState,
  depthShadeFor,
  getItem,
  getPart,
  getPartKit,
  getPartSlotInfo,
  getVehicleModel,
  hasNotablePartState,
  hasPart,
  isFactoryPart,
  lampIntensityForDamage,
  resolveVehicleBuild,
  quantiseRgb,
  sampleLighting,
  skyBlendStep,
  districtAt,
  getGenerationProfile,
  getPaletteColour,
  metresToPixels,
  appearanceProblems,
} from '@carstasy/game-data';
import type { GenerationProfile, LightingProfile } from '@carstasy/game-data';
import {
  DRY_ASPHALT_ENVIRONMENT,
  VEHICLE_DOOR_BOARDING_REACH_M,
  VEHICLE_LATERAL_EXTENT_M,
  avatarCollisionBody,
  computeCurbGrindImpact,
  createAvatarSimState,
  bestSlipstreamFraction,
  createVehicleSimState,
  isEngineMalfunctioned,
  isOnFoot,
  isRiding,
  resolveBoarding,
  resolveDisembarkPosition,
  resolveGroundPlaneCollision,
  resolveVehicleCollision,
  stepAvatar,
  stepVehicle,
  transmissionCanStall,
  vehicleCollisionBody,
  vehicleDoorOffsetM,
  vehicleSeatOffsetM,
} from '@carstasy/physics';
import type {
  AvatarEnvironment,
  AvatarSimState,
  BoardableVehicle,
  BoardingOffer,
  ShiftGrade,
  StepTelemetry,
  VehicleEnvironment,
  VehicleSimState,
} from '@carstasy/physics';
import {
  arrivalAt,
  clampToInterior,
  generateChunkFill,
  doorInReach,
  floorBand,
  laneAtPosition,
  laneCentreY,
  nearestLane,
  nearestSurfaceY,
  resolveLaneChange,
  nearestEntrance,
  pathAt,
  pathsAt,
  roadContainsX,
} from '@carstasy/region-schema';
import type {
  AreaDefinition,
  BakedArea,
  ChunkFill,
  InteriorDefinition,
  Lane,
  ParallaxLayer,
  PedestrianPath,
  Road,
} from '@carstasy/region-schema';
import { Facing, NEUTRAL_INPUT_FRAME, PlayerState, SeatRole, TIME_STATES } from '@carstasy/shared-types';
import type {
  AreaId,
  AreaLink,
  AvatarAppearance,
  InputFrame,
  LightingProfileEntry,
  Region,
  RegionId,
  VehicleId,
} from '@carstasy/shared-types';
import { createFixedStep } from '@carstasy/utilities';

import {
  FollowCamera,
  impactCameraShakeFor,
  zoomHeadroomPx,
  zoomOverscanPx,
} from '../game/camera.js';
import type { CameraState } from '../game/camera.js';
import { handoffTarget } from '../game/camera-handoff.js';
import type { CameraMode, CameraTarget } from '../game/camera.js';
import { loadCameraMode, saveCameraMode } from '../game/camera-mode-store.js';
import { SpeedStreaks } from '../world/speed-streaks.js';
import { ScreenVignette } from '../world/screen-vignette.js';
import { CameraPostFxController } from '../world/camera-postfx.js';
import { computePresentationScale } from '../world/camera-postfx-math.js';
import { ChunkStreamer } from '../game/chunk-stream.js';
import { InteriorLoader } from '../game/interior-loader.js';
import { ObjectPool } from '../game/object-pool.js';
import { ParallaxRenderer } from '../game/parallax.js';
import { InputManager } from '../input/input-manager.js';
import { TimeOfDay, isRealTimeDigit, timeStateForDigit } from '../game/time-of-day.js';
import type { RegionClock } from '../game/time-of-day.js';
import {
  WORK_POLICY,
  checkVehicleWork,
  findNearestVehicleInReach,
  policyForServiceItem,
  policyForSlot,
  policyForTuneSetup,
} from '../game/vehicle-service.js';
import type { VehicleWorkCheck, VehicleWorkPolicy } from '../game/vehicle-service.js';
import { beaconLit, signGlowPulse } from '../world/prop-motion.js';
import { SKY_TEXTURE_KEY, buildSkyTexture, skyZenithHex } from '../rendering/sky-gradient.js';
import {
  InteractionPrompt,
  VehiclePromptTracker,
  boardingPrompt,
  engineStartPrompt,
  entrancePrompt,
  exitPrompt,
} from '../ui/interaction-prompt.js';
import { labelled, registerDebugSection } from '../ui/debug-hud.js';
import {
  advanceHudSlide,
  hudSlidePx,
  hudSlideSettled,
  hudTopPx,
  isHudHidden,
  isHudHiddenByPlayer,
  setHudAutoHidden,
  toggleHud,
} from '../ui/hud-layout.js';
import { onSurfaceChange, renderSurface, surfaceWidth } from '../game/viewport.js';
import {
  registerVehicleHudSection,
  registerVehicleTelemetrySection,
} from '../ui/vehicle-hud-section.js';
import { ShiftCoachingTracker } from '../ui/driving-hud-state.js';
import { VERSION_OVERLAY_SCENE_KEY } from './version-overlay-scene.js';
import { effectiveSfxGain, getPlayerSettings, onPlayerSettingsChange } from '../game/player-settings.js';
import { AutoTransmissionDriver } from '../game/auto-transmission.js';
import { remapDrivingInput } from '../game/driving-input.js';
import { ensureLightTextures } from '../world/light-textures.js';
import {
  createHeadlightControl,
  resolveHeadlightMode,
  toggleHeadlights,
  toggleHighBeam,
  type HeadlightMode,
  type VehicleHeadlightControl,
} from '../world/headlight-state.js';
import { DrivingVfx } from '../world/driving-vfx.js';
import { AVATAR_SHADOW_TEXTURE_KEY, AvatarView } from '../world/avatar-view.js';
import { AvatarArt, opaqueMask } from '../world/avatar-art.js';
import { loadAppearance, saveAppearance } from '../game/appearance-store.js';
import { InteriorView } from '../world/interior-view.js';
import { STREET_TEXTURES, StreetView } from '../world/street-view.js';
import { nextIntersection, signalAt, signalCountdown } from '@carstasy/region-schema';
import { signalViolations } from '../world/signal-watch.js';
import type { SignalViolation } from '../world/signal-watch.js';
import type { ChunkContent } from '../world/street-view.js';
import { loadBakedArea, loadBakedRegion, loadInterior, spritePathFor } from '../world/region-source.js';
import { VehicleView, vehicleTextureKeys } from '../world/vehicle-view.js';
import { wheelTextureKey } from '../world/wheel-motion.js';
import { WorldItemView, PICKUP_TEXTURE_KEYS } from '../world/world-item-view.js';
import { OwnedVehicle } from '../game/owned-vehicle.js';
import { PlayerInventory } from '../game/player-inventory.js';
import { GameOverlay } from '../ui/dom/game-overlay.js';
import { VehicleAudio, type VehicleAudioEvents } from '../audio/vehicle-audio.js';
import { WorldVehicleFoley, vehicleSfxPreloadKeys } from '../audio/sample-audio.js';
import powertrainCatalog from '../../../../assets/audio/powertrains/manifest.json';
import vehicleSfxManifest from '../../../../assets/audio/sfx/manifest.json';
import type { PowertrainAudioCatalog, VehicleSfxManifest } from '@carstasy/audio-forge';
import type { ActiveVehicleView, OverlayContext, WorldSnapshot } from '../ui/dom/overlay-context.js';
import {
  DEPTH_BIAS,
  GROUND_SCREEN_Y,
  depthFor,
  groundScreenYFor,
  interpolatePose,
  localPositionOnCamera,
  localY,
} from '../world/world-geometry.js';
import type { CameraSnapshot, InterpolatablePose } from '../world/world-geometry.js';
import { ITEM_PICKUP_RADIUS_M, VehicleMotionState } from '@carstasy/shared-types';
import type {
  ItemId,
  PartId,
  PartSlot,
  PartState,
  TimeState,
  VehicleModelId,
  VehicleSetup,
  WorldItem,
} from '@carstasy/shared-types';

export const WORLD_SCENE_KEY = 'world';

/** A colour as a packed `0xrrggbb` tint, which is what Phaser's `setTint` wants. */
function packTint(colour: { r: number; g: number; b: number }): number {
  return (colour.r << 16) | (colour.g << 8) | colour.b;
}

/** Layers whose contents are positioned in world coordinates. */
const WORLD_SPACE_LAYERS = new Set(['buildings_main', 'gameplay', 'foreground']);

/*
 * How far above its feet a body's visual middle is, metres — what the zoomed camera
 * centres on vertically. Roughly half an adult and half a saloon's roofline; the camera
 * only needs "the middle of the thing", not its exact bounds.
 */
const AVATAR_CAMERA_CENTRE_M = 0.9;
const VEHICLE_CAMERA_CENTRE_M = 0.7;

/** Escalating camera impulse kick per positive shift grade (`good` -> `perfect` -> `carstasy`). */
const SHIFT_GRADE_CAMERA_KICK: Partial<
  Readonly<Record<ShiftGrade, { amplitudePx: number; durationS: number }>>
> = {
  good: { amplitudePx: 5.2, durationS: 0.19 },
  perfect: { amplitudePx: 6.8, durationS: 0.24 },
  carstasy: { amplitudePx: 8, durationS: 0.28 },
};

/** Keys the prompts name. These match the default bindings. */
const USE_KEY = 'F';
const START_KEY = 'G';

/**
 * Paint tints for the parked cars, so more than one on screen reads as distinct
 * vehicles rather than the same car twice. Cycled by spawn order rather than tied to a
 * spawn point, because the paint is cosmetic and the spawn point is not.
 *
 * Runtime tint rather than a second sprite: the body is drawn once, in the neutral
 * `bodybase` ramp, and recoloured per instance.
 */
/**
 * What the cars standing around an area are wearing, as `paint_colour` part ids.
 *
 * Part ids rather than palette ids since colour became something you fit: a street of
 * parked cars is dressed out of the same catalogue the player buys from, so anything
 * they can paint their own car is a colour they will already have seen on the road.
 */
const PARKED_CAR_PAINTS = [
  'part_paint_colour_silver',
  'part_paint_colour_navy',
  'part_paint_colour_crimson',
  'part_paint_colour_graphite',
  'part_paint_colour_racing',
  'part_paint_colour_pearl',
  'part_paint_colour_sand',
  'part_paint_colour_obsidian',
] as const;

/**
 * What a car with nobody driving it feels, every tick.
 *
 * Not simply neutral: a parked car has its handbrake set, the way leaving one
 * actually works, and that is what stops a car a collision has just shoved from
 * coasting for a suspiciously long time on rolling resistance and drag alone. The
 * handbrake torque is the same one the player's own handbrake applies — grip- and
 * load-limited per axle (`computeBrakeTorques`), so heavier cars and lower-grip
 * surfaces still take a moment longer to stop, exactly as pressing it while driving
 * would.
 */
/**
 * The player's bag, and what is lying about in each area.
 *
 * Module-level rather than scene fields, because `WorldScene.create()` re-runs on every
 * area crossing (`scene.restart`) and anything held on the scene is destroyed with it.
 * A player whose inventory emptied itself at a boulevard junction would be a memorable
 * bug for the wrong reasons.
 *
 * Keyed by area for the dropped items: a bumper left in Hollywood is still in Hollywood
 * when you come back, and is not also in Venice.
 */
const PLAYER_INVENTORY = new PlayerInventory();
const AREA_WORLD_ITEMS = new Map<string, WorldItem[]>();

/** Monotonic, so two items dropped on the same tick get different ids. */
let worldItemSequence = 0;

/**
 * Every texture any build of any vehicle could need.
 *
 * Walks the catalogue rather than a fitted configuration, because Phaser's loader does
 * not run after `create()` and a part fitted from the inventory an hour later still has
 * to have somewhere to get its picture from. Cheap: a part sprite is a mostly-transparent
 * 128 x 64, and the whole set is about a hundred of them.
 */
function allVehicleTextureKeys(): readonly string[] {
  const keys = new Set<string>();
  for (const model of VEHICLE_MODELS) {
    for (const key of vehicleTextureKeys(resolveVehicleBuild(model))) keys.add(key);
    for (const part of PART_CATALOGUE) {
      if (part.sprite === null) continue;
      if (model.sprite.attachmentPoints[part.slot] === undefined) continue;
      /*
       * Only what this vehicle will actually accept.
       *
       * `modifiableGroups` shuts a group off until artwork exists for it, and the
       * Seiran's bodywork is shut — there is no aftermarket bumper cut from its
       * drawing. Queueing those keys anyway asks the browser for eighty PNGs that were
       * deleted along with the old procedural body, which is a console full of 404s on
       * every boot for textures nothing can ever fit.
       */
      const groups = model.modifiableGroups;
      if (
        groups !== undefined &&
        !groups.includes(getPartSlotInfo(part.slot).group) &&
        model.stockParts[part.slot] !== part.id
      ) {
        continue;
      }
      if (part.slot === 'wheel') {
        // One texture per rim now, not one per rotation frame.
        keys.add(wheelTextureKey(model, part.sprite.variant));
        continue;
      }
      keys.add(`${model.id}_${part.slot}_${part.sprite.variant}`);
    }
  }
  return [...keys];
}

/**
 * Air temperature by hour of the region's day, °C.
 *
 * A stand-in for the live weather that arrives at P4-T2, and deliberately shaped like
 * one: a table keyed by the region's own time state, read through the same clock
 * everything else in the world reads, so replacing it with a real `WeatherState` is a
 * change of *source* rather than of every call site.
 *
 * The spread matters more than the absolute values. Fourteen degrees between a cold
 * dawn and a hot afternoon is worth about five percent of a naturally aspirated
 * engine's torque through air density, and it changes how long tyres take to reach
 * their window — enough that a player notices the car feels different in the morning
 * without ever being told why.
 */
const AMBIENT_TEMPERATURE_C: Readonly<Record<TimeState, number>> = Object.freeze({
  dawn: 14,
  morning: 19,
  noon: 26,
  afternoon: 28,
  sunset: 24,
  evening: 20,
  night: 17,
  midnight: 15,
});

const PARKED_INPUT_FRAME: Readonly<InputFrame> = Object.freeze({
  ...NEUTRAL_INPUT_FRAME,
  handbrake: true,
});

/**
 * A parked or driven car.
 *
 * Three things and no more: what the car *is* (`OwnedVehicle` — its parts, its damage,
 * its fuel and its live simulation state), where it was last tick so the renderer has
 * something to interpolate from, and the display objects drawing it. The model, the
 * resolved build and the derated simulation model all live inside `owned` and are kept
 * in step there, because three of them are derived from the first and a stale one is a
 * car that drives like the parts it used to have.
 */
interface VehicleInstance {
  /** Distinct per instance. Parking-spot ids for the area's cars, minted for spawns. */
  id: VehicleId;
  owned: OwnedVehicle;
  /** Pose as of the tick before this one, for render-time interpolation. */
  previousPose: InterpolatablePose;
  view: VehicleView;
  /** Manual vs automatic headlight switch (`off`, `low`, `high`). */
  headlightControl: VehicleHeadlightControl;
}

/**
 * Where to place the player on arrival, when they got here by crossing an `AreaLink`
 * rather than starting fresh (P2A-T4/T14). Absent means "use the area's own default
 * spawn," exactly as booting into the region for the first time does.
 */
export interface AreaArrival {
  positionM: number;
  lateralM: number;
  facing: Facing;
  /**
   * Present when the player crossed while driving — the car comes with them.
   *
   * The whole `OwnedVehicle`, not just its physics state. A crossing that carried only
   * the state would arrive with the parts, the damage and the fuel level reset to
   * factory, which is a fairly dramatic thing for a boulevard to do to a car.
   */
  vehicle?: { id: VehicleId; owned: OwnedVehicle; headlightControl?: VehicleHeadlightControl };
}

export interface WorldSceneData {
  regionId: RegionId;
  baked: BakedArea;
  arrival?: AreaArrival;
  /**
   * The region this area belongs to, when the boot scene has it in hand.
   *
   * Its *clock* picks the sky profile and its *lighting profile* decides how dark the
   * world is and whether the streetlights are on — the region's own timezone, latitude
   * and lighting, never the player's machine's.
   * One region resolves both for every area inside it.
   *
   * Optional because an area is still fully playable without its region loaded; the sky
   * then falls back to an afternoon and the lights stay off.
   */
  region?: Region;
}

/**
 * The clock the traffic signals run on: seconds since the Unix epoch.
 *
 * Deliberately **not** the scene's `elapsedSeconds`, which is what the clouds and the
 * palms use. That one restarts at zero every time an area is entered, so every light in
 * the region would jump mid-phase on an area crossing — and, more importantly, it is
 * private to this client. A signal has to agree with the server once P3 lands
 * (invariant 1), and the only clock both ends already share is the wall clock, which is
 * also what the region's own time of day is read from (invariant 6: one world state).
 *
 * Reading it here rather than inside `signalAt` is what keeps that function pure and
 * lets the server substitute its own tick timestamp without touching the schema.
 */
/**
 * How long a frame may spend continuing part-built chunks, milliseconds.
 *
 * Two and a half of a sixteen-and-two-thirds millisecond frame — small enough that
 * spending all of it is invisible, large enough that a chunk finishes long before it is
 * needed. The preload margin is a whole chunk, which at 100 km/h is four and a half
 * seconds of warning; a chunk costing ten milliseconds of build is done in four frames
 * and has two hundred and seventy to spare.
 *
 * Deliberately a budget rather than a count of objects. The items differ by an order of
 * magnitude in cost — a twenty-storey frontage against a litter decal — so a count that
 * suited one would either stall on the other or overrun the frame.
 */
const CHUNK_BUILD_BUDGET_MS = 2.5;

/**
 * Milliseconds a frame spent drawing avatar art. An avatar frame is about 20 ms, so this
 * is one frame per render frame while a new appearance fills in — the whole set in about
 * half a second at 60 Hz — and nothing at all once it has.
 */
const AVATAR_ART_BUDGET_MS = 4;

function signalClock(): number {
  return Date.now() / 1000;
}

export class WorldScene extends Phaser.Scene {
  private regionId!: RegionId;
  private baked!: BakedArea;
  private definition!: AreaDefinition;
  /** The area's generation profile, for the district readout in the debug overlay. */
  private generationProfile!: GenerationProfile;
  private arrival: AreaArrival | null = null;
  private region: Region | null = null;
  /** The area's own visual horizon: the row the sky's brightest step lands on. */
  private skyHorizonBakedPx = Math.round(NATIVE_HEIGHT * 0.25);
  /**
   * The region clock, plus the developer override the digit keys set.
   *
   * Built once in the constructor rather than in `create()` for the same reason
   * `InputManager` is: `create()` re-runs on every area crossing, and a forced time
   * state has to survive one — being dropped back to real time halfway through tuning
   * a night scene because you drove into Sunset Strip would be its own small bug.
   */
  private readonly timeOfDay = new TimeOfDay(null);
  /**
   * What the world is currently drawn at, so an unchanged frame can be skipped.
   *
   * Two keys rather than one time state, because the light is continuous now and the
   * two expensive consumers stop being worth repeating at different moments. The sky is
   * a texture repaint and only changes when its dither step does; everything tinted is a
   * walk over every resident object and only changes when the quantised ambient does.
   * Everything else — eight layer tints — is cheap enough to write every frame and is
   * not gated at all.
   */
  private drawnSkyKey: string | null = null;
  private drawnLightKey: string | null = null;
  /**
   * Whether artificial lights are on right now, kept for `updateBeacon` — which runs
   * every frame and needs an answer `applyTimeState` only recomputes when the light has
   * actually moved.
   */
  private lightsOn = false;
  /**
   * The region's own artificial-light level right now, `0..1`, kept for
   * `updateSignGlow` — which runs every frame and needs an answer `applyTimeState`
   * only recomputes when the light has actually moved.
   */
  private artificialLight = 0;
  private detachTimeKeys: (() => void) | null = null;
  private detachHudKey: (() => void) | null = null;
  private detachVehicleLightKeys: (() => void) | null = null;
  /**
   * Screen row this area's ground plane sits on, fitted to the area's own depth so its
   * nearest surface meets the top of the fixed HUD (`groundScreenYFor`).
   */
  private groundY = GROUND_SCREEN_Y;
  /** Guards against triggering the same crossing twice while its area is loading. */
  private pendingAreaTransition = false;

  /*
   * Built once in the constructor, not in `create()`. `create()` re-runs on every
   * `scene.restart()` — crossing an `AreaLink` (P2A-T4/T14) — and a fresh
   * `InputManager` there would start with empty `heldKeys`: a key already held when
   * the new instance attaches its listeners produces no keydown event at all (the
   * browser's repeat events are deliberately filtered, see `InputManager.onKeyDown`),
   * so a player holding throttle through a crossing would have to release and
   * re-press it. The instance persisting across restarts is what carries a held key
   * (and its ramped axis position) straight through instead.
   */
  private readonly controls = new InputManager();
  private detachInput: (() => void) | null = null;
  private disposeDebug: (() => void) | null = null;

  private readonly clock = createFixedStep(FIXED_TIMESTEP_HZ);
  /**
   * Seconds since this area was entered, for the things that move on their own.
   *
   * Accumulated from the render delta rather than read from `Date.now()`, so it is a
   * scene clock rather than a wall clock and a paused scene stays put. It drives the
   * cloud drift and the prop sway and glow — all three of which are pure functions of
   * it, snapped to whole pixels or discrete steps at the point of use.
   *
   * Explicitly *not* the physics clock: `createFixedStep` above is the simulation's, it
   * must stay deterministic, and decoration must never be able to influence it.
   */
  private elapsedSeconds = 0;
  /**
   * Where the ridden car was last frame, for the stop-line crossing test.
   *
   * `null` on foot and immediately after boarding or a teleport, so the first frame in
   * a car never reports a violation for the whole distance between wherever the car was
   * parked and wherever the player just appeared.
   */
  /**
   * Frame timing for the debug overlay's `PERF` line.
   *
   * `worst` is over a rolling window rather than all time — a stutter is an outlier, and
   * an all-time worst would just report whatever happened during the first load forever.
   */
  private frameMsLast = 0;
  private frameMsWorst = 0;
  private frameWindowStartMs = 0;
  private lastFrameStartMs = 0;
  private lastRiddenPositionM: number | null = null;
  /** The most recent red or amber the player drove through, for the debug readout. */
  private lastViolation: SignalViolation | null = null;
  private avatar!: AvatarSimState;
  /** The avatar's pose as of the tick before this one, for render-time interpolation. */
  private previousAvatarPose!: InterpolatablePose;
  private vehicles: VehicleInstance[] = [];
  private vehicleTelemetry: StepTelemetry | null = null;
  private parallax!: ParallaxRenderer;
  private streamer!: ChunkStreamer<ChunkContent>;
  private street!: StreetView;
  /** Two views of the same avatar: one in the street, one in the room. */
  private outdoorAvatar!: AvatarView;
  private indoorAvatar!: AvatarView;
  /** Draws the player's appearance into textures, a few frames at a time. */
  private avatarArt!: AvatarArt;
  /** What the player looks like. Saved locally until persistence (P8) holds it. */
  private appearance!: AvatarAppearance;
  private interiorView!: InteriorView;
  private prompt!: InteractionPrompt;
  private promptInOverlay = false;
  private readonly vehiclePrompt = new VehiclePromptTracker();
  private readonly shiftCoaching = new ShiftCoachingTracker();
  private readonly autoTransmission = new AutoTransmissionDriver();
  private drivingVfx!: DrivingVfx;
  private disposeSettings: (() => void) | null = null;
  private pendingImpacts: Array<{
    xM: number;
    lateralM: number;
    altitudeM: number;
    severity: number;
    isSide: boolean;
    scrapeDirection: -1 | 1;
    scrapeSpeedMs: number;
  }> = [];
  private pendingAudioEvents: VehicleAudioEvents = {};
  /** Per-vehicle-pair cooldown (ticks) preventing continuous side-rubbing from firing damage 60x/s. */
  private readonly sideImpactCooldownTicks = new Map<string, number>();
  /** Cooldown ticks throttling continuous curb-grind VFX sparks and scrape SFX. */
  private curbScrapeVfxCooldownTicks = 0;
  private curbScrapeAudioCooldownTicks = 0;
  /** Temporary mirror/cruise ghost vehicles for testing moving collisions (`K` toggles). */
  private readonly testGhosts = new Map<
    string,
    { mode: 'mirror' | 'cruise'; auto: AutoTransmissionDriver }
  >();
  /** Requires releasing the ignition key after a blocked press so holding through cooldown never double-toggles. */
  private ignitionMustRelease = false;
  private lastHandbrakeHeld = false;
  private lastAppliedThrottle = 0;
  private lastAppliedClutch = 0;
  private lastAppliedSteer = 0;
  private shiftUpFlashS = 0;
  private shiftDownFlashS = 0;
  /**
   * The ambient multiply the street is currently painted with.
   *
   * A field rather than a local, because `applyTimeState` only runs when the hour has
   * moved far enough to be worth a repaint, while cars are drawn every frame and spawned
   * at any moment — one created between two of those walks still has to be able to ask
   * what colour the world is right now.
   */
  private ambientVehicleTint = 0xffffff;
  /** Parts and items lying in this area. Drawn by `worldItems`, owned by the module map. */
  private items: WorldItem[] = [];
  private worldItems!: WorldItemView;
  /** The HTML panels. `null` until `create()` has run. */
  private overlay: GameOverlay | null = null;
  /** Spawned cars need ids that cannot collide with a parking spot's or the carried one's. */
  private spawnSequence = 0;
  /**
   * The engine note of whichever car the player is in.
   *
   * One director rather than one per vehicle. Every parked car in the area is simulated,
   * but only the one being driven is worth a set of Web Audio nodes — the design specification is explicit
   * that sources are pooled rather than instantiated freely, and eight idling saloons
   * would be eight silent loops each holding five of them.
   */
  private vehicleAudio: VehicleAudio | null = null;
  /** Persistent scene foley (car doors, high-speed wind & wind-shake gusts). */
  private vehicleFoley: WorldVehicleFoley | null = null;
  /** Which car the director is currently voicing, so it is rebuilt only on a change. */
  private voicedVehicleId: string | null = null;

  /*
   * The zoom pivots on the world's floor, the HUD top, so a zoom never slides the road
   * under the bar. A getter because the bar slides away when hidden.
   */
  private readonly camera = new FollowCamera({ floorY: hudTopPx });
  private streaks!: SpeedStreaks;
  private vignette!: ScreenVignette;
  private cameraPostFx!: CameraPostFxController;
  /** Free look latched on from the toolbar. The right mouse button holds it on as well. */
  private freeLookLatched = false;
  /** The right mouse button is down, having been pressed on the game. */
  private freeLookHeld = false;
  /** The background colour last handed to the main camera, so it is only set on a change. */
  private shownZenithHex: string | null = null;
  private detachCameraInput: (() => void) | null = null;
  private interiors!: InteriorLoader;
  private activeInterior: InteriorDefinition | null = null;
  private pendingInterior: string | null = null;
  private boardingOffer: BoardingOffer | null = null;
  /** Tracks `(targetId, modifyReason, serviceReason)` so an open Inventory panel refreshes live. */
  private lastWorkSignature = '';

  constructor() {
    super(WORLD_SCENE_KEY);
  }

  init(data: WorldSceneData): void {
    this.regionId = data.regionId;
    this.baked = data.baked;
    this.definition = data.baked.definition;
    this.arrival = data.arrival ?? null;
    // On foot the bar is put away; arriving on foot, it starts away, with no slide.
    setHudAutoHidden(this.arrival?.vehicle === undefined, true);
    this.region = data.region ?? null;
    this.timeOfDay.setRegion(this.region as RegionClock | null);
    // Force a re-apply: `create()` is about to build a sky, and after an area crossing
    // the horizon row may have moved even if the hour has not.
    this.drawnSkyKey = null;
    this.drawnLightKey = null;
    this.groundY = groundScreenYFor(nearestSurfaceY(this.definition));
    this.pendingAreaTransition = false;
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

    // The avatar itself is drawn from the player's appearance at runtime (`AvatarArt`);
    // its ground shadow is the one avatar file, shared by every look.
    queue(AVATAR_SHADOW_TEXTURE_KEY);

    for (const value of Object.values(STREET_TEXTURES)) {
      if (Array.isArray(value)) for (const key of value) queue(key);
      else queue(value);
    }

    /*
     * Everything else comes from the baked manifest, which is the one place that knows
     * what an area can draw.
     *
     * This used to walk `definition.buildings` and `definition.props` and expand a
     * style list by hand. That worked while the bake merged generated fill into the
     * package, and it stopped working the moment fill became per-chunk
     * (`generateChunkFill`): the skeleton lists a dozen authored frontages and no
     * furniture at all, so the walk would preload almost nothing and the street would
     * assemble itself out of missing textures. The manifest is built from the area's
     * *profile* instead — every style it can weight and every asset its districts can
     * scatter — which is a small fixed set however wide the area is (see
     * `collectAreaAssetIds` in `tools/region-builder/src/bake.ts`).
     */
    /*
     * Sway frames and emissive overlays are in there too, because the scatter that
     * places a prop declares whether its art has them (`PropScatter.sways`/`glows`) and
     * the bake expands the names. Deriving them here instead was the first attempt: it
     * meant speculatively queueing three extra keys for every one of the manifest's
     * eighty-odd ids and taking a 404 on almost all of them, which is a browser console
     * full of failed requests on every boot.
     */
    for (const assetId of this.baked.manifest.assetIds) queue(assetId);

    /*
     * Every texture any build of any vehicle could need, not just the stock one.
     *
     * Phaser's loader does not run after `create()`, so a part fitted at runtime whose
     * sprite was never queued is a silent missing texture. Resolving each model against
     * the whole catalogue here is the only place that can be answered — and it is cheap,
     * because a part sprite is a mostly-transparent 128 x 64 and there are about a
     * hundred of them.
     */
    for (const key of allVehicleTextureKeys()) queue(key, VEHICLE_SEDAN_001.manufacturer);
    for (const key of PICKUP_TEXTURE_KEYS) queue(key);

    /*
     * Modular powertrain audio stems (`engine`, `exhaust`, `intake`) for every engine
     * configuration in the catalogue. Queued here because Phaser's loader does not run
     * after `create()`, so engine swaps and aftermarket exhaust/intake parts work live.
     */
    for (const layer of VehicleAudio.preloadKeys(powertrainCatalog as PowertrainAudioCatalog)) {
      this.load.audio(layer.key, layer.url);
    }
    for (const clip of vehicleSfxPreloadKeys(vehicleSfxManifest as VehicleSfxManifest)) {
      this.load.audio(clip.key, clip.url);
    }
  }

  create(): void {
    this.detachInput = this.controls.attach();

    /*
     * The sky.
     *
     * It was a single flat swatch — `setBackgroundColor(getPaletteColour('sky_day_02'))`
     * — across the largest area of the screen, while `palette.json` carried two unused
     * six-stop sky ramps, one of them taken off the Los Angeles skyline reference. It is
     * now a dithered vertical gradient over one of those ramps, built as a four-pixel
     * wide texture and tiled across the viewport (`rendering/sky-gradient.ts`).
     *
     * Generated at runtime rather than forged to a file, and that is the invariant
     * rather than an optimisation: a baked sky means a dawn copy, a noon copy and a dusk
     * copy of one asset. The ramp comes from the *region's* own
     * local time, and the horizon from the area's own sky layer.
     */
    const sky = this.definition.parallaxLayers.find((layer) => layer.factor === 0);
    this.skyHorizonBakedPx = sky?.gradientHorizonPx ?? Math.round(NATIVE_HEIGHT * 0.25);
    buildSkyTexture(this, { phase: this.timeOfDay.phase(Date.now()), horizonPx: this.skyHorizonPx() });
    /*
     * Behind the gradient: the rows the tile does not cover on an odd viewport, and
     * everything above it when the camera zooms out. The sky's own zenith, kept current
     * by `applyCameraView`, so the sky simply carries on upward.
     */
    this.cameras.main.setBackgroundColor(skyZenithHex() ?? getPaletteColour('ink_01').hex);

    /*
     * How far this area's own ground row sits from the one its baked screen offsets were
     * computed against (`GROUND_SCREEN_Y`). A background layer's `yOffsetPx` is authored
     * as "the facade line, minus this panel's height" — an absolute screen row derived
     * from the reference ground row at bake time — so shifting all of them by the same
     * difference is what keeps a skyline bottomed out on the street it stands behind
     * instead of floating over it or sinking into it.
     */
    this.parallax = new ParallaxRenderer(this, this.definition.parallaxLayers, {
      /*
       * The sky layer's artwork is the runtime gradient, which has no asset id and no
       * file. Naming its texture here rather than in the layer data is what keeps the
       * area definition honest: an `assetId` for the sky would be an id no bake could
       * resolve and no validator could check.
       */
      textureFor: (layer) =>
        layer.factor === 0 && this.textures.exists(SKY_TEXTURE_KEY)
          ? SKY_TEXTURE_KEY
          : (layer.assetId ?? null),
      /*
       * Every world-space layer puts the ground plane on the same screen row. Without
       * this a building stands beside its own pavement rather than on it: the two are
       * positioned in world metres and drawn in different containers.
       */
      baseYFor: (layer) => this.layerBaseY(layer),
      // Drawn past the frame so a camera zoomed out below 1:1 does not see the tiles end.
      overscanPx: zoomOverscanPx(),
    });

    const gameplay = this.parallax.view('gameplay');
    if (gameplay === null) throw new Error('region declares no gameplay layer');

    /*
     * The area's generation profile, resolved once. `generateChunkFill` is pure and the
     * streamer calls it as chunks load, so this is the only place the profile is looked
     * up and the only state involved is the memo inside the generator.
     */
    const profile = getGenerationProfile(this.definition.area.generation.profile);
    this.generationProfile = profile;

    // Procedural light cones, road pools, and particle puffs must exist before chunks load.
    ensureLightTextures(this);

    this.street = new StreetView({
      scene: this,
      definition: this.definition,
      container: gameplay.container,
      fill: (index) => this.chunkFill(profile, index),
      /*
       * The screen row the world container sits on, so the renderer can tell which of a
       * building's storeys are above the top of the frame and skip them. Fixed per area
       * (`groundScreenYFor`), and passed rather than recomputed so there is one answer.
       * Measured from the top of what the camera can show rather than the top of the
       * frame — see `storeyCullRowPx`.
       */
      groundScreenY: this.storeyCullRowPx(),
      // Which kerb a junction's signal heads stand on. A region property, not an area
      // one, so it comes from here rather than out of the baked area package.
      ...(this.region === null ? {} : { driveSide: this.region.driveSide }),
      pools: {
        tiles: new ObjectPool({
          create: () => this.add.tileSprite(0, 0, 1, 1, '__MISSING'),
          /*
           * Every property any borrower sets, put back — not just the ones today's
           * borrowers happen to set.
           *
           * The blend mode is the one that bit: a building's lit-window overlay borrows
           * a tile and makes it additive, and when that tile came back and was handed
           * out again as a road surface it was *still* additive. Dark asphalt drawn
           * additively over a dark background is invisible, and a building tile drawn
           * that way looks half transparent — which is why it appeared only after
           * driving far enough for a glow tile to be recycled into an ordinary slot,
           * and why it looked like missing artwork rather than like a pooling bug.
           *
           * This class's own doc names that failure ("still invisible, still tinted");
           * the lesson is that `reset` has to be exhaustive by construction rather than
           * a list of what the current callers remember to undo.
           */
          reset: (tile) =>
            tile
              .setVisible(false)
              .setAlpha(1)
              .setBlendMode(Phaser.BlendModes.NORMAL)
              .setTint(0xffffff)
              .setFlipX(false)
              .setFlipY(false)
              .setTilePosition(0, 0)
              .setTileScale(1, 1),
          dispose: (tile) => tile.destroy(),
          /*
           * Sized for the *resident set*, not for a screenful.
           *
           * 48 was a screenful and it was the wrong unit: three chunks are resident
           * before the player has moved, and the busiest of them carries something like
           * ninety tile sprites of road, pavement, frontage and lit windows. Prewarming
           * under a chunk's worth meant every one of the first few chunk loads
           * allocated real Phaser objects mid-frame, which is a stutter in the first
           * seconds of play and again at every boundary until the pool caught up.
           *
           * `maxIdle` is the other half: a chunk that unloads hands back ~90 objects,
           * and a cap below the resident set's own size would destroy them just before
           * the next chunk asked for the same number back.
           */
          prewarm: 288,
          maxIdle: 512,
        }),
        images: new ObjectPool({
          create: () => this.add.image(0, 0, '__MISSING'),
          // Same exhaustive reset as the tiles above, and for the same reason.
          reset: (image) =>
            image
              .setVisible(false)
              .setAlpha(1)
              .setBlendMode(Phaser.BlendModes.NORMAL)
              .setTint(0xffffff)
              .setFlipX(false)
              .setFlipY(false),
          dispose: (image) => image.destroy(),
          /*
           * Sized for the densest district rather than for the old prototype corridor.
           * The busiest chunk of the freeway underpass carries 97 props — fence
           * sections on both pavements, scrub, decals — where the 1,280 m corridor had
           * a streetlight every 32 m and little else, so 32 prewarmed images meant the
           * first second of play in those districts was also a second of allocation.
           */
          prewarm: 128,
          maxIdle: 512,
        }),
      },
    });

    /*
     * One chunk further than the area's own manifest at either end an `AreaLink` is
     * anchored to (P2A-T4/T14). The link itself resolves elsewhere in the ring, so
     * nothing real lives past this area's true edge — but the tiled road, pavement
     * and marking artwork repeats seamlessly regardless of what data backs it, and
     * that phantom chunk is what keeps the street looking continuous out to the
     * camera's look-ahead distance instead of a rendered void appearing before the
     * crossing actually triggers.
     */
    const { widthM, links } = this.definition.area;
    const startsLinked = links.some((link) => link.atM <= 0);
    const endsLinked = links.some((link) => link.atM >= widthM);
    /*
     * The `StreetView` itself, not an adapter object around it.
     *
     * It was an adapter — three arrow functions forwarding `load`, `unload` and
     * `setVisible` — and the day `ChunkSource` grew an optional fourth method that
     * adapter kept compiling and quietly dropped it. `advance` is where every display
     * object is now created, so the whole world rendered as empty space with nothing to
     * report it. A source that implements the interface directly cannot be half-wired.
     */
    this.streamer = new ChunkStreamer<ChunkContent>(
      this.street,
      {
        firstChunk: startsLinked ? -1 : 0,
        lastChunk: this.baked.manifest.chunkCount - 1 + (endsLinked ? 1 : 0),
      },
    );

    this.interiors = new InteriorLoader({
      fetch: (id) => loadInterior(this.regionId, this.definition.area.id, id),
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
    this.appearance = loadAppearance();
    this.avatarArt = new AvatarArt(this);
    this.avatarArt.prefetch(this.appearance);
    this.outdoorAvatar = new AvatarView(this, gameplay.container, this.avatarArt, this.appearance, poses);
    this.indoorAvatar = new AvatarView(this, this.interiorView.root, this.avatarArt, this.appearance, poses);

    // Host the prompt & vignette on the always-active overlay scene so WorldScene's camera
    // zoom and motion-blur PostFX never blur prompts and the vignette never darkens cars
    // before the PostFX vehicle silhouette mask compares RGB.
    const overlayScene = this.scene.get(VERSION_OVERLAY_SCENE_KEY);
    const uiScene = overlayScene?.sys?.isActive() ? overlayScene : this;
    this.promptInOverlay = uiScene !== this;
    this.prompt = new InteractionPrompt(uiScene);
    this.streaks = new SpeedStreaks(this);
    this.vignette = new ScreenVignette(uiScene, this.promptInOverlay ? 0 : undefined);
    this.cameraPostFx = new CameraPostFxController(this);
    this.drivingVfx = new DrivingVfx(this, gameplay.container);
    this.vehicleFoley = new WorldVehicleFoley(this);

    const initialSettings = getPlayerSettings();
    this.camera.shakeEnabled = initialSettings.cameraEffects;
    this.street.setDynamicLightsEnabled(
      this.streamer.residentContents,
      initialSettings.dynamicLighting === 'high',
    );
    this.disposeSettings = onPlayerSettingsChange((next) => {
      this.camera.shakeEnabled = next.cameraEffects;
      this.street.setDynamicLightsEnabled(
        this.streamer.residentContents,
        next.dynamicLighting === 'high',
      );
    });

    this.worldItems = new WorldItemView(this, gameplay.container);
    this.items = AREA_WORLD_ITEMS.get(this.definition.area.id) ?? [];
    AREA_WORLD_ITEMS.set(this.definition.area.id, this.items);

    this.buildVehicles(gameplay.container);
    this.spawnPlayer();
    // Before the overlay, whose camera button reports the mode it finds on construction.
    this.camera.mode = loadCameraMode();
    this.overlay = new GameOverlay(this.overlayContext(), (suspended) =>
      this.controls.setSuspended(suspended),
    );

    this.camera.snapTo(this.cameraTarget());
    this.detachCameraInput = this.attachCameraInput();
    this.detachTimeKeys = this.attachTimeKeys();
    this.detachHudKey = this.attachHudKey();
    this.detachVehicleLightKeys = this.attachVehicleLightKeys();
    // Paint the world at whatever hour it is before the first frame, or the opening
    // frame of a night session is a lit sky over a daylit street. Zero delta, so the
    // cursor snaps to the hour rather than easing into it from the ring's zero.
    this.applyTimeState(0, true);
    this.disposeDebug = this.registerDebug();

    /*
     * The frame follows the window, so a resize moves the HUD, and with it the ground
     * row every other row on screen is measured from. Subscribed to the surface itself
     * rather than to Phaser's resize event because the surface is what the layouts read,
     * and it is published before Phaser is told (`attachViewportScaling`).
     */
    const detachResize = onSurfaceChange(() => {
      this.handleSurfaceResize();
    });

    this.events.once(Phaser.Scenes.Events.SHUTDOWN, () => {
      detachResize();
      this.detachInput?.();
      this.detachInput = null;
      this.detachTimeKeys?.();
      this.detachTimeKeys = null;
      this.detachHudKey?.();
      this.detachHudKey = null;
      this.detachVehicleLightKeys?.();
      this.detachVehicleLightKeys = null;
      this.detachCameraInput?.();
      this.detachCameraInput = null;
      this.disposeDebug?.();
      this.disposeDebug = null;
      this.disposeSettings?.();
      this.disposeSettings = null;
      this.streamer.clear();
      this.outdoorAvatar.destroy();
      this.indoorAvatar.destroy();
      this.interiorView.destroy();
      this.prompt.destroy();
      this.streaks.destroy();
      this.vignette.destroy();
      this.cameraPostFx.destroy();
      this.drivingVfx.destroy();
      this.parallax.destroy();
      this.worldItems.destroy();
      this.vehicleAudio?.destroy();
      this.vehicleAudio = null;
      this.vehicleFoley?.destroy();
      this.vehicleFoley = null;
      this.voicedVehicleId = null;
      this.overlay?.destroy();
      this.overlay = null;
    });

    this.scene.launch('debug-overlay');
    this.exposeDevProbe();
  }

  /**
   * What the HTML panels are allowed to see and do.
   *
   * Built once and handed to the overlay, which passes it to three panels that between
   * them never hold a reference to this scene. Every verb reports what happened rather
   * than assuming it worked, which is the shape a server-authoritative session needs
   * anyway — today the client is standing in for that authority, and the call
   * sites will not change when it stops.
   */
  private overlayContext(): OverlayContext {
    const active = (): VehicleInstance | null => this.describedVehicle();

    return {
      inventory: PLAYER_INVENTORY,

      appearance: (): AvatarAppearance => this.appearance,
      setAppearance: (look: AvatarAppearance): readonly string[] => {
        const problems = appearanceProblems(look);
        if (problems.length > 0) return problems;
        this.appearance = look;
        saveAppearance(look);
        this.outdoorAvatar.setLook(look);
        this.indoorAvatar.setLook(look);
        // The old look's frames are dropped: a wardrobe session would otherwise leave a
        // texture set behind for every outfit tried on.
        this.avatarArt.keepOnly([look]);
        return [];
      },

      activeVehicle: (): ActiveVehicleView | null => {
        const instance = active();
        if (instance === null) return null;
        const { owned } = instance;
        return {
          id: instance.id,
          build: owned.build,
          state: owned.state,
          telemetry: this.vehicleTelemetry,
          fitted: owned.vehicle.fitted,
          partStates: owned.livePartStates(this.clock.tick),
          setup: owned.vehicle.setup,
          setupLimits: owned.build.setupLimits,
          paint: owned.paint,
          damage: {
            cosmetic: owned.vehicle.damage.cosmetic,
            engine: owned.vehicle.damage.engine,
            transmission: owned.vehicle.damage.transmission,
            brakes: owned.vehicle.damage.brakes,
            suspension: owned.vehicle.damage.suspension,
            tyres: owned.vehicle.damage.tyres,
          },
          mileageM: owned.vehicle.mileageM,
          driving: this.avatar.vehicleId === instance.id && isRiding(this.avatar.state),
        };
      },

      world: (): WorldSnapshot => {
        const now = Date.now();
        return {
          areaId: this.definition.area.id,
          areaName: this.definition.area.displayName,
          regionId: this.regionId,
          regionName: this.region?.name ?? this.regionId,
          regionAreaIds: this.region?.areaIds ?? [this.definition.area.id],
          timeState: this.timeOfDay.resolve(now),
          localTimeLabel: this.timeOfDay.label(now),
          ambientTemperatureC: this.ambientTemperatureC(),
          surface: this.describedVehicle()?.owned.state.surface ?? 'asphalt',
          gripMultiplier: this.describedVehicle()?.owned.state.gripCoefficient ?? 1,
          tick: this.clock.tick,
          fps: this.game.loop.actualFps,
          vehicleCount: this.vehicles.length,
          worldItemCount: this.items.length,
        };
      },

      spawnVehicle: (modelId: VehicleModelId): string => this.spawnVehicle(modelId),
      spawnPart: (partId: PartId): void => this.dropWorldItem(partId, 1),
      spawnItem: (itemId: ItemId): void => this.dropWorldItem(itemId, 1),

      teleportTo: (regionId: RegionId, areaId?: AreaId): void => {
        void this.teleportTo(regionId, areaId);
      },

      vehicleWorkStatus: (policy: VehicleWorkPolicy) => {
        const result = this.checkVehicleWork(policy);
        return result.ok ? { ok: true } : { ok: false, reason: result.reason };
      },

      fitPart: (
        partId: PartId,
        sourceVehicleModelId?: VehicleModelId,
        entryIndex?: number,
      ) => {
        if (!hasPart(partId)) {
          return { ok: false, reasons: ['Unknown part.'] };
        }
        const part = getPart(partId);
        const check = this.checkVehicleWork(policyForSlot(part.slot));
        if (!check.ok) {
          return { ok: false, reasons: [check.reason] };
        }
        const instance = check.vehicle;
        if (PLAYER_INVENTORY.count(partId) === 0) {
          return { ok: false, reasons: ['You are not carrying one.'] };
        }
        const ambientC = this.ambientTemperatureC();
        const currentTick = this.clock.tick;

        // Read the exact carried entry's condition & temperature (cooled up to this tick).
        const selectedEntry =
          entryIndex !== undefined && PLAYER_INVENTORY.lines[entryIndex]?.itemId === partId
            ? PLAYER_INVENTORY.lines[entryIndex]
            : PLAYER_INVENTORY.lines.find(
                (line) =>
                  line.itemId === partId &&
                  (sourceVehicleModelId === undefined ||
                    line.sourceVehicleModelId === sourceVehicleModelId),
              );
        const incomingState = coolPartState(
          selectedEntry?.partState,
          part.slot,
          ambientC,
          currentTick,
        );

        const result = instance.owned.fit(part, {
          ...(incomingState !== undefined ? { incomingState } : {}),
          ambientTemperatureC: ambientC,
          currentTick,
        });
        if (!result.ok) return { ok: false, reasons: result.issues.map((issue) => issue.message) };

        PLAYER_INVENTORY.remove(partId, 1, sourceVehicleModelId, entryIndex);
        /*
         * Whatever came off goes straight back into the bag with its real wear and live
         * temperature. A part with nowhere to go must not simply vanish, and if the bag
         * will not take it the difference is put on the ground rather than destroyed.
         */
        if (result.removed !== null) {
          const removedOrigin = isFactoryPart(getPart(result.removed))
            ? instance.owned.baseModel.id
            : undefined;
          const taken = PLAYER_INVENTORY.add(
            result.removed,
            1,
            removedOrigin,
            result.removedState,
          );
          if (taken.added === 0) {
            this.dropWorldItem(result.removed, 1, removedOrigin, result.removedState);
          }
        }
        instance.view.rebuild(instance.owned.build);
        if (instance.id === this.voicedVehicleId) {
          this.vehicleAudio?.rebuild(instance.owned.build);
        }
        this.overlay?.vehicleChanged();
        return { ok: true, reasons: [] };
      },

      unfitPart: (slot: PartSlot) => {
        const check = this.checkVehicleWork(policyForSlot(slot));
        if (!check.ok) return { ok: false, removed: null, reason: check.reason };
        const instance = check.vehicle;
        const result = instance.owned.unfit(slot, {
          ambientTemperatureC: this.ambientTemperatureC(),
          currentTick: this.clock.tick,
        });
        if (result === null) return { ok: false, removed: null, reason: 'That has to stay on.' };
        const removedOrigin = isFactoryPart(getPart(result.removed))
          ? instance.owned.baseModel.id
          : undefined;
        const taken = PLAYER_INVENTORY.add(
          result.removed,
          1,
          removedOrigin,
          result.removedState,
        );
        if (taken.added === 0) {
          this.dropWorldItem(result.removed, 1, removedOrigin, result.removedState);
        }
        instance.view.rebuild(instance.owned.build);
        if (instance.id === this.voicedVehicleId) {
          this.vehicleAudio?.rebuild(instance.owned.build);
        }
        this.overlay?.vehicleChanged();
        return { ok: true, removed: result.removed };
      },

      useItem: (itemId: ItemId): string | null => this.useItem(itemId),
      openKit: (kitId: ItemId): string | null => this.openKit(kitId),
      dropItem: (
        itemId: ItemId,
        quantity = 1,
        sourceVehicleModelId?: VehicleModelId,
        entryIndex?: number,
      ): void => {
        const taken = PLAYER_INVENTORY.take(itemId, quantity, sourceVehicleModelId, entryIndex);
        if (taken.removed > 0) {
          this.dropWorldItem(
            itemId,
            taken.removed,
            taken.removedEntry?.sourceVehicleModelId ?? sourceVehicleModelId,
            taken.removedEntry?.partState,
          );
        }
      },

      tune: (setup: Partial<VehicleSetup>) => {
        const check = this.checkVehicleWork(policyForTuneSetup(setup));
        if (!check.ok) return { ok: false, reason: check.reason };
        const instance = check.vehicle;
        instance.owned.tune(setup);
        instance.view.rebuild(instance.owned.build);
        this.overlay?.vehicleChanged();
        return { ok: true };
      },

      cameraMode: (): CameraMode => this.camera.mode,
      setCameraMode: (mode: CameraMode): void => this.setCameraMode(mode),
      freeLookLatched: (): boolean => this.freeLookLatched,
      setFreeLookLatched: (on: boolean): void => {
        this.freeLookLatched = on;
      },

      debugSetSubsystemDamage: (subsystem, damage): void => {
        const instance = this.describedVehicle();
        if (instance === null) return;
        instance.owned.setSubsystemDamage(subsystem, damage);
        this.overlay?.vehicleChanged();
      },
      debugRepairAll: (): void => {
        const instance = this.describedVehicle();
        if (instance === null) return;
        instance.owned.repair(1);
        this.overlay?.vehicleChanged();
      },
      debugSetVitals: (patch): void => {
        const instance = this.describedVehicle();
        if (instance === null) return;
        instance.owned.setDebugVitals(patch);
      },
      debugSpawnMirrorGhost: (side = 'opposite'): void => {
        this.spawnMirrorGhost(side);
      },
      debugRemoveMirrorGhost: (): void => {
        this.removeMirrorGhost();
      },
      debugHasMirrorGhost: (): boolean => this.testGhosts.size > 0,

      toast: (message: string): void => this.overlay?.say(message),
    };
  }

  /**
   * Put a car on the road next to the player.
   *
   * Ids are minted from a sequence rather than from a spawn point, because a spawned
   * car has no parking spot and colliding with one — or with the reserved carried-car id
   * — is the documented "teleported into another car" bug waiting to happen again.
   */
  private spawnVehicle(modelId: VehicleModelId): string {
    const gameplay = this.parallax.view('gameplay');
    if (gameplay === null) throw new Error('region declares no gameplay layer');
    const container = gameplay.container;
    const model = getVehicleModel(modelId);
    const id = `spawn_${this.spawnSequence++}`;
    const paint = PARKED_CAR_PAINTS[this.vehicles.length % PARKED_CAR_PAINTS.length] as string;

    const owned = new OwnedVehicle({
      id,
      model,
      paint,
      state: {
        positionM: this.avatar.positionM + 6 * this.avatar.facing,
        lateralM: this.avatar.lateralM,
        targetLateralM: this.avatar.lateralM,
        facing: this.avatar.facing,
        engineRunning: false,
        engineRpm: 0,
      },
    });

    this.vehicles.push({
      id,
      owned,
      previousPose: {
        positionM: owned.state.positionM,
        lateralM: owned.state.lateralM,
        altitudeM: owned.state.altitudeM,
      },
      view: new VehicleView(this, container, owned.build),
      headlightControl: createHeadlightControl(),
    });
    return id;
  }

  /**
   * Temporary testing helper: spawn a translucent mirror-ghost car alongside the player's
   * vehicle (in the opposite lane or on a chosen flank) that drives in the same direction
   * and mirrors steering (`left` <-> `right`) for testing moving side collisions.
   */
  private spawnMirrorGhost(side: 'opposite' | 'left' | 'right' | 'ahead' = 'opposite'): void {
    const isCruiseAhead = side === 'ahead';
    if (!isCruiseAhead) {
      // Keep at most one mirror ghost at a time, while allowing multiple cruise-ahead cars.
      for (const [ghostId, info] of this.testGhosts) {
        if (info.mode === 'mirror') this.removeGhostById(ghostId);
      }
    }
    const host = this.riddenVehicle() ?? this.describedVehicle();
    if (host === null) {
      this.overlay?.say('Get into a vehicle first to spawn a test ghost.');
      return;
    }
    const gameplay = this.parallax.view('gameplay');
    if (gameplay === null) return;

    const hostState = host.owned.state;
    const curbs = this.roadCurbBounds(host);
    const band =
      curbs !== null
        ? { lateralMinY: curbs.minY, lateralMaxY: curbs.maxY }
        : { lateralMinY: -LANE_SPACING_M * 1.5, lateralMaxY: LANE_SPACING_M * 1.5 };
    const midLat = (band.lateralMinY + band.lateralMaxY) / 2;
    const clampRoad = (y: number): number =>
      Math.min(Math.max(y, band.lateralMinY), band.lateralMaxY);

    // Resolve lateral position strictly inside curb-to-curb road bounds:
    // - 'ahead': same lane, 10 m ahead of the player, cruising straight with auto gears
    // - 'opposite': mirror across the carriageway (top lane <-> bottom lane)
    // - 'left' / 'right': relative to the vehicle's own left/right flank (falling back to
    //   the opposite flank if the host is already pinned against that curb)
    const minSeparation = VEHICLE_LATERAL_EXTENT_M + 0.65;
    let ghostLat: number;
    if (isCruiseAhead) {
      ghostLat = hostState.lateralM;
    } else if (side === 'opposite') {
      ghostLat = hostState.lateralM <= midLat ? band.lateralMaxY : band.lateralMinY;
    } else {
      // Facing right (+1): right flank is +lateralM (bottom), left flank is -lateralM (top).
      // Facing left (-1): left flank is +lateralM (bottom), right flank is -lateralM (top).
      const latSign = (side === 'right' ? 1 : -1) * hostState.facing;
      const roomOnWantedSide =
        latSign > 0
          ? band.lateralMaxY - hostState.lateralM
          : hostState.lateralM - band.lateralMinY;
      if (roomOnWantedSide >= minSeparation) {
        ghostLat = clampRoad(hostState.lateralM + latSign * Math.max(LANE_SPACING_M, minSeparation));
      } else {
        // Host is already against that curb — place ghost on the opposite side, strictly on-road.
        ghostLat = clampRoad(hostState.lateralM - latSign * Math.max(LANE_SPACING_M, minSeparation));
      }
    }
    ghostLat = clampRoad(ghostLat);

    const stockModel = getVehicleModel(host.owned.build.model.id);
    const id = `mirror_ghost_${this.spawnSequence++}`;
    const paint = isCruiseAhead
      ? (PARKED_CAR_PAINTS[Math.floor(Math.random() * PARKED_CAR_PAINTS.length)] as string)
      : 'part_paint_cobalt_blue';
    const initialVelocityMs = isCruiseAhead
      ? Math.max(8, Math.abs(hostState.velocityMs)) * hostState.facing
      : hostState.velocityMs;
    const initialGear = isCruiseAhead
      ? Math.max(1, Math.min(hostState.gear, stockModel.transmission.forwardRatios.length))
      : Math.min(hostState.gear, stockModel.transmission.forwardRatios.length);
    const owned = new OwnedVehicle({
      id,
      model: stockModel,
      paint,
      state: {
        positionM: isCruiseAhead ? hostState.positionM + 10 * hostState.facing : hostState.positionM,
        lateralM: ghostLat,
        targetLateralM: ghostLat,
        altitudeM: hostState.altitudeM,
        velocityMs: initialVelocityMs,
        facing: hostState.facing,
        gear: initialGear,
        engineRunning: isCruiseAhead ? true : hostState.engineRunning,
        electricalOn: isCruiseAhead ? true : hostState.electricalOn,
        engineRpm: isCruiseAhead
          ? Math.max(stockModel.engine.idleRpm + 800, Math.min(hostState.engineRpm, stockModel.engine.redlineRpm))
          : Math.min(hostState.engineRpm, stockModel.engine.redlineRpm),
        wheelAngularVelocity: hostState.wheelAngularVelocity,
      },
    });

    const view = new VehicleView(this, gameplay.container, owned.build);
    if (!isCruiseAhead) view.setAlpha(0.78);
    this.vehicles.push({
      id,
      owned,
      previousPose: {
        positionM: owned.state.positionM,
        lateralM: owned.state.lateralM,
        altitudeM: owned.state.altitudeM,
      },
      view,
      headlightControl: { ...host.headlightControl },
    });
    this.testGhosts.set(id, {
      mode: isCruiseAhead ? 'cruise' : 'mirror',
      auto: new AutoTransmissionDriver(),
    });
    this.overlay?.say(
      isCruiseAhead
        ? `Cruise car spawned ahead (${this.testGhosts.size} active, press K to clear)`
        : 'Mirror ghost spawned (press K to remove)',
    );
  }

  private removeGhostById(ghostId: string): void {
    const idx = this.vehicles.findIndex((v) => v.id === ghostId);
    if (idx >= 0) {
      const [ghost] = this.vehicles.splice(idx, 1);
      if (ghost !== undefined) {
        ghost.view.destroy();
        this.drivingVfx.removeVehicle(ghost.id);
      }
    }
    this.testGhosts.delete(ghostId);
  }

  /** Remove all temporary test ghost vehicles if present. */
  private removeMirrorGhost(): void {
    if (this.testGhosts.size === 0) return;
    for (const ghostId of [...this.testGhosts.keys()]) {
      this.removeGhostById(ghostId);
    }
    this.overlay?.say('Test ghosts removed');
  }

  /**
   * Use a consumable on the car in front of you.
   *
   * Returns the message the player sees, so the panel does not have to work out what a
   * jerry can does to an electric vehicle — the one place that knows is the one place
   * that acts.
   */
  private openKit(kitId: ItemId): string | null {
    const kit = getPartKit(kitId);
    if (kit === null) return 'That cannot be opened.';
    const result = PLAYER_INVENTORY.openKit(kitId);
    if (!result.opened) return 'You are not carrying one.';
    for (const partId of result.overflow) {
      this.dropWorldItem(partId, 1);
    }
    const total = result.added.length + result.overflow.length;
    if (result.overflow.length > 0) {
      return `Opened ${kit.displayName} (${result.added.length} in bag, ${result.overflow.length} dropped).`;
    }
    return `Opened ${kit.displayName} (${total} parts added to bag).`;
  }

  private useItem(itemId: ItemId): string | null {
    if (PLAYER_INVENTORY.count(itemId) === 0) return 'You are not carrying one.';
    const check = this.checkVehicleWork(policyForServiceItem(itemId));
    if (!check.ok) return check.reason;
    const instance = check.vehicle;

    const { owned } = instance;
    const electric = owned.simModel.powertrain.fuelType === 'electric';

    if (itemId === 'item_fuel_can' || itemId === 'item_charge_pack') {
      const wantsCharge = itemId === 'item_charge_pack';
      if (wantsCharge !== electric) {
        return electric ? 'That car needs charge, not petrol.' : 'That car does not take a charge.';
      }
      const added = owned.refuel(REFUEL_ITEM_ENERGY_MJ[itemId] ?? 0);
      if (added <= 0) return 'It is already full.';
      PLAYER_INVENTORY.remove(itemId, 1);
      return 'Topped it up.';
    }

    if (itemId === 'item_repair_kit') {
      owned.repair(REPAIR_KIT_STRENGTH);
      PLAYER_INVENTORY.remove(itemId, 1);
      return 'Patched up the worst of it.';
    }

    if (itemId === 'item_coolant_bottle') {
      owned.cool(COOLANT_BOTTLE_DROP_C);
      PLAYER_INVENTORY.remove(itemId, 1);
      return 'Brought the temperature down.';
    }

    if (itemId === 'item_nitrous_refill') {
      if (!owned.refillNitrous()) return 'There is no bottle to fill.';
      PLAYER_INVENTORY.remove(itemId, 1);
      return 'Bottle refilled.';
    }

    if (itemId === 'item_tool_tyre_warmer') {
      // A tool, so it is used rather than consumed.
      owned.state.tyreTemperatureC = owned.simModel.thermal.tyreOptimalC;
      return 'Tyres up to temperature.';
    }

    return 'Nothing to use it on.';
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
      vehicles: () => this.vehicles.map((vehicle) => ({ id: vehicle.id, ...vehicle.owned.state })),
      build: () => this.describedVehicle()?.owned.build.specLine ?? null,
      inventory: () => PLAYER_INVENTORY.lines.map((entry) => ({ ...entry })),
      worldItems: () => this.items.map((item) => ({ ...item })),
      interiorId: () => this.activeInterior?.id ?? null,
      /** Where this area's ground plane was fitted, and how deep the area is. */
      ground: () => ({
        groundY: this.groundY,
        nearestSurfaceYM: nearestSurfaceY(this.definition),
        hudTopPx: hudTopPx(),
      }),
      /*
       * The HUD bar's own state. Worth exposing beside `ground` because the two are the
       * same fact: the bar is the world's floor, so "is the bar hidden" and "where is the
       * ground" are one question, and a hide that silently did not take is invisible in a
       * screenshot taken after the slide has finished.
       */
      hud: () => ({ topPx: hudTopPx(), slidePx: hudSlidePx(), hidden: isHudHidden() }),
      band: () => this.walkableBand(this.avatar.positionM, this.avatar.lateralM),
      walkableAt: (lateralM: number) => this.isWalkable(this.avatar.positionM, lateralM),
      residentChunks: () => [...this.streamer.residentChunks],
      boarding: () => this.boardingOffer,
      /** The main camera as Phaser holds it: the zoom and shake the follow camera handed over. */
      camera: () => {
        const main = this.cameras.main;
        return {
          mode: this.camera.mode,
          freeLook: this.camera.freeLook,
          zoom: main.zoom,
          /** The zoom window's top-left in layout pixels, recovered from the origin. */
          viewX: (main.originX * main.width * (main.zoom - 1)) / main.zoom,
          viewY: (main.originY * main.height * (main.zoom - 1)) / main.zoom,
        };
      },
    };
  }

  /**
   * The screen row one parallax layer's contents sit on.
   *
   * Recomputed from `this.groundY` on every call rather than closed over, because the
   * ground row is measured down from the HUD and the HUD is pinned to the bottom of a
   * frame that follows the window (`game/viewport.ts`). A value captured when the scene
   * was created would leave the skyline at the old window's height after a resize.
   *
   * `bakedOffsetShift` is how far this area's ground row sits from the one its baked
   * screen offsets were computed against (`GROUND_SCREEN_Y`). A background layer's
   * `yOffsetPx` is authored as "the facade line, minus this panel's height" — an
   * absolute screen row derived from the reference ground row at bake time — so shifting
   * all of them by the same difference is what keeps a skyline bottomed out on the street
   * it stands behind instead of floating over it or sinking into it.
   */
  /**
   * Where the sky gradient's brightest band lands, in this frame's rows.
   *
   * `gradientHorizonPx` is baked as an absolute screen row — the hills' crest, derived
   * from the reference ground row at bake time (`crossSectionFor`) — so it carries the
   * same offset every other baked row does and needs the same shift. Without it the
   * gradient stays where the bake put it while the ridge in front of it moves, and the
   * brightest band slides out from behind the crest and shows as a flat slab of sky
   * above the hills. That was already true area to area, since every area fits its own
   * ground row; a frame that follows the window makes it move as you resize.
   */
  private skyHorizonPx(): number {
    return this.skyHorizonBakedPx + (this.groundY - GROUND_SCREEN_Y);
  }

  private layerBaseY(layer: ParallaxLayer): number {
    if (WORLD_SPACE_LAYERS.has(layer.id)) return this.groundY;
    // A layer declaring no offset of its own is pinned to the top of the viewport and
    // has no ground row baked into it to shift — the sky, which starts there whatever
    // the street below is doing.
    if (layer.yOffsetPx === undefined) return 0;
    return layer.yOffsetPx + (this.groundY - GROUND_SCREEN_Y);
  }

  /**
   * Re-fit the whole scene to a frame that changed size.
   *
   * Everything here is a consequence of one thing moving: the HUD sits at the bottom of
   * the frame, the world's nearest surface sits on top of the HUD, and every other row
   * on screen is measured from there. So a window resize moves the ground, and the sky,
   * the skyline, the street and the camera all have to be told.
   *
   * Cheaper than restarting the scene and, more to the point, non-destructive: a restart
   * would put the car back at the area's spawn, and resizing a window is not a reason to
   * lose where you had driven to.
   */
  private handleSurfaceResize(): void {
    if (this.parallax === undefined) return;

    this.groundY = groundScreenYFor(nearestSurfaceY(this.definition));

    /*
     * The sky is a canvas texture sized to the frame, so a wider window needs a wider
     * one. `buildSkyTexture` recreates it when the size changes and the tile has to be
     * pointed at the new frame afterwards — the same dance `applyTimeState` does, and
     * for the same reason (see `ParallaxRenderer.refreshLayerTexture`).
     */
    this.drawnSkyKey = null;
    this.drawnLightKey = null;
    buildSkyTexture(this, {
      phase: this.timeOfDay.phase(Date.now()),
      horizonPx: this.skyHorizonPx(),
    });
    this.parallax.refreshLayerTexture('sky');

    const surface = renderSurface();
    this.parallax.resize(
      surface.width,
      surface.height,
      (layer) => this.layerBaseY(layer),
      zoomOverscanPx(surface.width),
    );

    /*
     * The street renderer culls a building's storeys against the ground row, so it needs
     * the new one — and the chunks it already built were culled against the old one.
     * Handing them all back is the honest fix: the streamer rebuilds them on the next
     * update from the same seed, so nothing about the street changes except how much of
     * it is drawn.
     */
    this.street.setGroundScreenY(this.storeyCullRowPx());
    this.streamer.clear();
  }

  /**
   * Re-fit the world to a HUD bar that is part-way through sliding.
   *
   * The same idea as `handleSurfaceResize` and deliberately a fraction of the work,
   * because this runs every frame of the animation rather than once at the end of a
   * drag. What actually has to move is the ground row and the rows every parallax layer
   * hangs off it — both a number, both re-read on the next `update`.
   *
   * What is *not* done per frame: the sky texture is not repainted (it is a full-frame
   * canvas, and its gradient shifting under a ridge that is sliding is imperceptible
   * over a fifth of a second), and the streamed chunks are not handed back. Both wait
   * for the slide to settle, which is what `hudSlideSettled` is for.
   */
  private handleHudSlide(): void {
    if (this.parallax === undefined) return;

    this.groundY = groundScreenYFor(nearestSurfaceY(this.definition));
    this.parallax.reseat((layer) => this.layerBaseY(layer));
    this.street.setGroundScreenY(this.storeyCullRowPx());

    if (!hudSlideSettled()) return;

    /*
     * Settled: now pay for the two expensive parts. The sky's brightest band is baked
     * against the ground row (`skyHorizonPx`), and the street culls a building's storeys
     * against it — so both are wrong by the height of the bar until this runs.
     */
    this.drawnSkyKey = null;
    this.drawnLightKey = null;
    buildSkyTexture(this, {
      phase: this.timeOfDay.phase(Date.now()),
      horizonPx: this.skyHorizonPx(),
    });
    this.parallax.refreshLayerTexture('sky');
    this.streamer.clear();
  }

  /**
   * The HUD's own hide key.
   *
   * Attached the same way, and for the same reasons, as the time-of-day digits above:
   * this is not a player action, it is not rebindable, and offering it in the binding
   * table would put "hide the speedometer" next to "clutch".
   */
  /**
   * Whether the bottom bar belongs on screen: only with a car to read out. It starts
   * coming up as the player begins to get in and goes as they begin to get out, so it
   * has finished moving by the time they are seated or standing.
   */
  private wantsHud(): boolean {
    const state = this.avatar.state;
    return state === PlayerState.Driving || state === PlayerState.Passenger || state === PlayerState.Entering;
  }

  private attachHudKey(): () => void {
    const keyboard = this.input.keyboard;
    if (keyboard === null || keyboard === undefined) return () => undefined;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (event.code !== 'Backquote' && event.key !== '`') return;
      event.preventDefault();
      toggleHud();
      this.overlay?.setHidden(isHudHiddenByPlayer());
    };

    keyboard.on('keydown', onKeyDown);
    return () => keyboard.off('keydown', onKeyDown);
  }

  /**
   * Bind `V` (Lights On/Off) and `B` (High Beam toggle) for the vehicle the player is driving.
   * Mirrors `attachHudKey` so text inputs never trigger lamp toggles.
   */
  private attachVehicleLightKeys(): () => void {
    const keyboard = this.input.keyboard;
    if (keyboard === null || keyboard === undefined) return () => undefined;

    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat) return;
      if (
        event.target instanceof HTMLInputElement ||
        event.target instanceof HTMLTextAreaElement ||
        event.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (event.code === 'KeyK') {
        event.preventDefault();
        if (this.testGhosts.size > 0) this.removeMirrorGhost();
        else this.spawnMirrorGhost('opposite');
        return;
      }
      if (event.code !== 'KeyV' && event.code !== 'KeyB') return;
      const ridden = this.riddenVehicle();
      if (ridden === null) return;
      event.preventDefault();
      const powered = ridden.owned.state.electricalOn;
      ridden.headlightControl =
        event.code === 'KeyV'
          ? toggleHeadlights(ridden.headlightControl, powered, this.lightsOn)
          : toggleHighBeam(ridden.headlightControl, powered, this.lightsOn);
      this.applyVehicleLighting();
    };

    keyboard.on('keydown', onKeyDown);
    return () => keyboard.off('keydown', onKeyDown);
  }

  /** Effective headlight mode for a vehicle instance (`off`, `low`, or `high`). */
  private vehicleHeadlightMode(vehicle: VehicleInstance | null): HeadlightMode {
    if (vehicle === null) return 'off';
    return resolveHeadlightMode(
      vehicle.headlightControl,
      vehicle.owned.state.electricalOn,
      this.lightsOn,
    );
  }

  // -------------------------------------------------------------------------
  // Setup
  // -------------------------------------------------------------------------

  /**
   * Park a car at every parking spot the area declares, so there is more than one to
   * get into. Plus one more, unparked, if the player crossed into this area still
   * driving one (P2A-T4/T14) — carried over from the area they just left, not built
   * fresh, so its speed, gear and RPM survive the crossing.
   */
  private buildVehicles(container: Phaser.GameObjects.Container): void {
    const spots = this.definition.spawnPoints.filter((point) => point.kind === 'vehicle_parking');
    this.vehicles = spots.map((spot, index) => this.buildVehicleAt(container, spot, index));

    const carried = this.arrival?.vehicle;
    if (carried !== undefined) {
      this.vehicles.push(this.buildCarriedVehicle(container, carried));
    }
  }

  private buildCarriedVehicle(
    container: Phaser.GameObjects.Container,
    carried: NonNullable<AreaArrival['vehicle']>,
  ): VehicleInstance {
    // The car itself came across the boundary intact; only its pictures are new.
    const view = new VehicleView(this, container, carried.owned.build);

    return {
      id: carried.id,
      owned: carried.owned,
      previousPose: {
        positionM: carried.owned.state.positionM,
        lateralM: carried.owned.state.lateralM,
        altitudeM: carried.owned.state.altitudeM,
      },
      view,
      headlightControl: createHeadlightControl(carried.headlightControl?.override ?? null),
    };
  }

  private buildVehicleAt(
    container: Phaser.GameObjects.Container,
    spot: AreaDefinition['spawnPoints'][number],
    index: number,
  ): VehicleInstance {
    const placement = spot.laneId === undefined ? null : this.findLane(spot.laneId);
    const lateralM = placement === null ? 0 : laneCentreY(placement.road, placement.lane);
    const paintId = PARKED_CAR_PAINTS[index % PARKED_CAR_PAINTS.length] as string;

    const owned = new OwnedVehicle({
      id: spot.id,
      model: VEHICLE_SEDAN_001,
      paint: paintId,
      state: {
        positionM: spot.xM,
        lateralM,
        targetLateralM: lateralM,
        facing: spot.facing,
        // Parked and cold: the player has to start it, which is what the clutch and the
        // starter are for.
        engineRunning: false,
        engineRpm: 0,
      },
    });

    return {
      id: spot.id,
      owned,
      // Same as the state at spawn, so the first frame has nothing to interpolate from.
      previousPose: {
        positionM: owned.state.positionM,
        lateralM: owned.state.lateralM,
        altitudeM: owned.state.altitudeM,
      },
      view: new VehicleView(this, container, owned.build),
      headlightControl: createHeadlightControl(),
    };
  }

  /**
   * Put the player where the area says a player with no saved position starts — or,
   * having just crossed an `AreaLink`, exactly where that link said to arrive
   * (P2A-T4/T14), still driving if that is how they crossed.
   */
  private spawnPlayer(): void {
    const arrival = this.arrival;
    if (arrival !== null) {
      this.avatar = createAvatarSimState({
        positionM: arrival.positionM,
        lateralM: arrival.lateralM,
        targetLateralM: arrival.lateralM,
        facing: arrival.facing,
        ...(arrival.vehicle === undefined
          ? {}
          : { state: PlayerState.Driving, vehicleId: arrival.vehicle.id, seatRole: SeatRole.Driver }),
      });
      this.previousAvatarPose = {
        positionM: this.avatar.positionM,
        lateralM: this.avatar.lateralM,
        altitudeM: this.avatar.altitudeM,
      };
      return;
    }

    const spawn =
      this.definition.spawnPoints.find((point) => point.kind === 'player_default') ??
      this.definition.spawnPoints[0];
    const lateralM = spawn?.yM ?? 0;
    // `?at=780` starts the avatar that many metres along the area, the companion of
    // `?area=` for reaching one stretch of a long area without walking there.
    const requestedAt = Number(new URLSearchParams(globalThis.location?.search ?? '').get('at') ?? '');
    const atM =
      Number.isFinite(requestedAt) && requestedAt > 0 && requestedAt < this.definition.area.widthM
        ? requestedAt
        : null;

    this.avatar = createAvatarSimState({
      positionM: atM ?? spawn?.xM ?? this.definition.area.defaultSpawnM,
      lateralM,
      targetLateralM: lateralM,
      facing: spawn?.facing ?? Facing.Right,
    });
    // Same as `avatar` at spawn, so the first frame has nothing to interpolate from.
    this.previousAvatarPose = {
      positionM: this.avatar.positionM,
      lateralM: this.avatar.lateralM,
      altitudeM: this.avatar.altitudeM,
    };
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

  /**
   * What a car can see: the lane it is in, how far across it may go, how warm the air
   * is and whether it is sheltering behind anybody.
   *
   * Every one of those is *resolved here* and handed to the sim as a number. The
   * simulation never reads a weather state, never looks at the other vehicles, and
   * therefore cannot disagree with the renderer or the audio about any of it
   *.
   */
  private vehicleEnvironment(instance: VehicleInstance): VehicleEnvironment {
    const vehicle = instance.owned.state;
    const placement = laneAtPosition(this.definition, vehicle.positionM, vehicle.lateralM);
    const roadBounds = this.roadBounds();
    const ambientTemperatureC = this.ambientTemperatureC();
    const slipstreamFraction = this.slipstreamFor(instance);

    if (placement === null) {
      return { ...DRY_ASPHALT_ENVIRONMENT, roadBounds, ambientTemperatureC, slipstreamFraction };
    }

    return {
      ...DRY_ASPHALT_ENVIRONMENT,
      surface: placement.lane.surface ?? placement.road.surface,
      lane: {
        currentLaneY: laneCentreY(placement.road, placement.lane),
        ...this.drivableBand(placement, instance),
      },
      roadBounds,
      ambientTemperatureC,
      slipstreamFraction,
    };
  }

  /**
   * The air temperature the whole area is running at, °C.
   *
   * Derived from the region's own clock rather than from the player's machine, and from
   * one place so the thermal model, the debug panel and eventually the weather VFX all
   * quote the same number. A real `WeatherState` replaces the day curve at P4-T2; the
   * shape of the call site does not change when it does.
   */
  private ambientTemperatureC(): number {
    return AMBIENT_TEMPERATURE_C[this.timeOfDay.resolve(Date.now())] ?? REFERENCE_AIR_TEMPERATURE_C;
  }

  /**
   * How much of this car's drag another car is taking off it (§38).
   *
   * Resolved here because only the scene knows the other vehicles exist. The sim is
   * handed a fraction and never asks where it came from, which is what keeps one step
   * replayable on its own.
   */
  private slipstreamFor(instance: VehicleInstance): number {
    const follower = {
      positionM: instance.owned.state.positionM,
      lateralM: instance.owned.state.lateralM,
      velocityMs: instance.owned.state.velocityMs,
      bodyLengthM: instance.owned.simModel.chassis.bodyLengthM,
      dragAreaM2: instance.owned.simModel.chassis.dragAreaM2,
    };
    const others = this.vehicles
      .filter((other) => other !== instance)
      .map((other) => ({
        positionM: other.owned.state.positionM,
        lateralM: other.owned.state.lateralM,
        velocityMs: other.owned.state.velocityMs,
        bodyLengthM: other.owned.simModel.chassis.bodyLengthM,
        dragAreaM2: other.owned.simModel.chassis.dragAreaM2,
      }));
    return bestSlipstreamFraction(follower, others);
  }

  /**
   * How far along the road the car may travel before a barrier stops it, world metres.
   *
   * Bounded by the vehicle's own half-length rather than the bare area width, so it
   * is the car's *front* that stops at the barrier rather than its centreline passing
   * through it — the origin is the ground-contact centreline, not the
   * bumper.
   */
  private roadBounds(): { minM: number; maxM: number } {
    const halfLengthM = VEHICLE_SEDAN_001.chassis.bodyLengthM / 2;
    return {
      minM: halfLengthM,
      maxM: this.definition.area.widthM - halfLengthM,
    };
  }

  /**
   * How far across the carriageway the car may go, world metres.
   *
   * The outer edges of the lanes it is *permitted* to reach, walked outward from where
   * it is. Permission is still `region-schema`'s to grant — every step out asks
   * `laneChangeTargets` the same question a discrete lane change used to — but the
   * answer is turned into a continuous band rather than a destination, so a car can
   * stop anywhere inside it, straddling a line included.
   *
   * Walking lane by lane rather than taking the road's full extent is what keeps a
   * barred lane barred: a bus lane or a link the car does not handle well enough still
   * stops the band there, and no amount of holding the key slides past it.
   */
  private drivableBand(
    from: { road: Road; lane: Lane },
    instance: VehicleInstance,
  ): {
    lateralMinY: number;
    lateralMaxY: number;
  } {
    const vehicle = instance.owned.state;
    const reach = (travelDirection: -1 | 1, towards: -1 | 1): number => {
      // The *fitted* car's built handling (before damage derating): a set of slicks and a
      // stiffer chassis decide road-link eligibility, while damage degrades agility and
      // stability inside `stepVehicle` without erecting an invisible wall across the road.
      const request = {
        handling: instance.owned.build.model.ratings.handling,
        category: instance.owned.simModel.category,
        travelDirection,
      };
      let placement = from;
      let edge = laneCentreY(placement.road, placement.lane);
      // Bounded by the lane count: a road cannot offer more steps than it has lanes.
      for (let step = 0; step < placement.road.lanes.length; step++) {
        const next = resolveLaneChange({ from: placement, towards, ...request });
        if (!next.ok) break;
        placement = next.target;
        edge = next.targetY;
      }
      /*
       * Half a lane past the last centreline, so the outermost lane is fully usable —
       * less half the vehicle's own lateral extent, but only on the far (top) side.
       * Without that allowance the clamp lets the centreline all the way out to the
       * road's physical edge, and the sprite's roofline, drawn upward from a ground
       * point that close to the kerb, visibly reaches into the pavement standing right
       * behind it — the far pavement sits *above* the car on screen, where the overlap
       * is obvious. The near side has nothing standing over it that way, so a car
       * pulling up to the near kerb is meant to look like it has stopped right at the
       * corner, not short of it.
       */
      const farSideClearance = towards === -1 ? VEHICLE_LATERAL_EXTENT_M / 2 : 0;
      return edge + towards * (LANE_SPACING_M / 2 - farSideClearance);
    };

    /*
     * A turnaround gets both carriageways' lanes at once, because crossing between them
     * is the entire manoeuvre. Resolving only the live travel direction re-grants
     * permissions the instant the flip reverses the velocity sign — mid-crossing — and
     * the band it hands back excludes where the car was heading, so the clamp drags it
     * straight back toward the lane it was in the act of leaving. The road tearing the
     * manoeuvre in half is not a lane rule doing its job; the car is *allowed* to be on
     * the other side, that is what it is turning around to do.
     */
    const turningAround =
      vehicle.direction.turnaroundArcRemainingSeconds > 0 ||
      vehicle.direction.turnaroundSlipRemainingSeconds > 0;
    const travelDirections: readonly (-1 | 1)[] = turningAround
      ? [1, -1]
      : [vehicle.velocityMs >= 0 ? 1 : -1];

    const min = Math.min(...travelDirections.map((direction) => reach(direction, -1)));
    const max = Math.max(...travelDirections.map((direction) => reach(direction, 1)));
    // Never exclude where the car already is, or a car nudged outside its band by a
    // collision could never steer back in.
    return {
      lateralMinY: Math.min(min, vehicle.lateralM),
      lateralMaxY: Math.max(max, vehicle.lateralM),
    };
  }

  /** What the avatar can see: the surface under it, and anything in reach. */
  private avatarEnvironment(): AvatarEnvironment {
    if (this.activeInterior !== null) return this.interiorEnvironment(this.activeInterior);

    const path = pathAt(this.definition, this.avatar.positionM, this.avatar.lateralM);

    const band = this.walkableBand(this.avatar.positionM, this.avatar.lateralM);

    const door = nearestEntrance(this.definition, this.avatar.positionM);
    // Fetch a room while the player is still walking up to it, so the door does not
    // pause on the way through.
    if (door?.entrance.interiorId !== undefined) {
      void this.interiors.prefetch(door.entrance.interiorId);
    }

    this.boardingOffer = resolveBoarding(
      { positionM: this.avatar.positionM, lateralM: this.avatar.lateralM },
      this.boardableVehicles(),
      { reachM: VEHICLE_DOOR_BOARDING_REACH_M },
    );

    // Beside the driver's seat of whichever car is actually being left (falling back to
    // opposite side, diagonals, or nearest empty space if blocked by cars or road edges).
    const described = this.describedVehicle();
    const surfaceMinM = path?.startM ?? 0;
    const surfaceMaxM = path?.endM ?? this.definition.area.widthM;
    const beside =
      described === null
        ? { positionM: this.avatar.positionM, lateralM: this.avatar.lateralM }
        : resolveDisembarkPosition(
            {
              positionM: described.owned.state.positionM,
              lateralM: described.owned.state.lateralM,
              altitudeM: described.owned.state.altitudeM,
              facing: described.owned.state.facing,
              bodyLengthM: described.owned.simModel.chassis.bodyLengthM,
              driverSeatOffsetM: vehicleSeatOffsetM(described.owned.simModel.sprite),
              ...(described.owned.simModel.driverSide !== undefined
                ? { driverSide: described.owned.simModel.driverSide }
                : {}),
            },
            this.vehicles.map((v) =>
              vehicleCollisionBody(v.owned.state, v.owned.simModel.chassis, { pedestrian: true }),
            ),
            {
              minX: surfaceMinM,
              maxX: surfaceMaxM,
              minLateral: band.minM ?? Number.NEGATIVE_INFINITY,
              maxLateral: band.maxM ?? Number.POSITIVE_INFINITY,
            },
          );

    return {
      // Off a pavement the whole area is walkable along x; the road has no ends.
      surfaceMinM,
      surfaceMaxM,
      depthMinM: band.minM,
      depthMaxM: band.maxM,
      vehicleInReach: this.boardingOffer?.vehicleId ?? null,
      seatInReach: this.boardingOffer?.role ?? null,
      interiorInReach: door?.entrance.interiorId ?? null,
      disembarkM: beside.positionM,
      disembarkY: beside.lateralM,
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

  /**
   * How far across the scene the avatar may walk from where it stands.
   *
   * Found by probing outward from the current position rather than by unioning every
   * surface, which is the point: the answer is the *contiguous* stretch the avatar can
   * actually reach on foot. A pavement across an unwalkable gap is not somewhere you can
   * walk to, and unioning would say it was — then the glide would sail over the gap.
   *
   * Probed at a fraction of a lane, fine enough that no real surface edge is missed and
   * coarse enough to stay cheap at sixty ticks a second.
   *
   * A kerb-sized gap is stepped over rather than treated as a wall. Between a pavement's
   * edge and the carriageway sits the kerb face — a quarter-metre strip that is neither
   * pedestrian surface nor lane — and stopping at it walls the player onto the pavement
   * they spawned on, unable to reach a car parked at that very kerb. People step off
   * kerbs; the probe has to know that. The tolerance is deliberately far narrower than a
   * lane, so it bridges a kerb and never a genuinely separate surface across a gap.
   */
  private walkableBand(xM: number, fromLateralM: number): { minM: number | null; maxM: number | null } {
    const PROBE_M = LANE_SPACING_M / 8;
    const KERB_STEP_TOLERANCE_M = 0.4;
    const LIMIT = 96;
    const tolerated = Math.ceil(KERB_STEP_TOLERANCE_M / PROBE_M);

    const edge = (direction: -1 | 1): number => {
      let last = fromLateralM;
      let gap = 0;
      for (let step = 1; step <= LIMIT; step++) {
        const candidate = fromLateralM + direction * PROBE_M * step;
        if (this.isWalkable(xM, candidate)) {
          gap = 0;
          last = candidate;
          continue;
        }
        // Keep looking a little further: ground may resume just past a kerb.
        gap++;
        if (gap > tolerated) break;
      }
      return last;
    };

    /*
     * The scan runs from wherever the avatar is, walkable or not.
     *
     * Mid-stride off a kerb the avatar is *standing on the gap*, and bailing out there
     * collapsed the band to nothing and stranded them: the step down was reachable, and
     * taking it was a one-way trip. Crossing a gap means occupying it for a few ticks,
     * so a position inside one has to be a legitimate transient rather than a wall.
     */
    const minM = edge(-1);
    const maxM = edge(1);
    if (minM === fromLateralM && maxM === fromLateralM && !this.isWalkable(xM, fromLateralM)) {
      return { minM: null, maxM: null };
    }
    return { minM, maxM };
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
      // A room is drawn flat on: there is no depth to walk into.
      depthMinM: null,
      depthMaxM: null,
      vehicleInReach: null,
      seatInReach: null,
      interiorInReach: null,
      // Only at the door, so the prompt and the action agree.
      exitInReach: door !== null,
      disembarkM: exitSpawn?.xM ?? fallback?.xM ?? this.definition.area.defaultSpawnM,
      disembarkY: exitSpawn?.yM ?? fallback?.yM ?? 0,
    };
  }

  private boardableVehicles(): BoardableVehicle[] {
    return this.vehicles.map((vehicle) => ({
      id: vehicle.id,
      positionM: vehicle.owned.state.positionM,
      lateralM: vehicle.owned.state.lateralM,
      doorOffsetM: vehicleDoorOffsetM(vehicle.owned.simModel.sprite),
      facing: vehicle.owned.state.facing,
      seats: vehicle.owned.simModel.seats,
      occupancy:
        this.avatar.vehicleId === vehicle.id && isRiding(this.avatar.state)
          ? [{ seatIndex: 0, role: SeatRole.Driver, playerId: 'local' }]
          : [],
    }));
  }

  /**
   * Country, region, area and district — the four levels of the world hierarchy a
   * position falls under, read together because a bug report that says "district is
   * wrong" is useless without the other three to say wrong *relative to what*.
   *
   * District comes from the same `GenerationProfile` the chunk streamer already
   * resolved once at scene creation (`generationProfile`) — looking it up again here
   * would risk disagreeing with what actually generated the street underfoot.
   */
  /** Seconds of frames kept in the worst-frame window. */
  private static readonly FRAME_WINDOW_MS = 3000;

  /**
   * Time since the last frame started, and the worst of the last few seconds.
   *
   * Measured here rather than taken from Phaser's own delta because this is meant to
   * catch the frame the *streamer* made expensive, and it should read the same clock the
   * build budget is spent against.
   */
  private measureFrame(): void {
    const at = performance.now();
    if (this.lastFrameStartMs !== 0) {
      this.frameMsLast = at - this.lastFrameStartMs;
      if (this.frameMsLast > this.frameMsWorst) this.frameMsWorst = this.frameMsLast;
    }
    this.lastFrameStartMs = at;
    if (at - this.frameWindowStartMs > WorldScene.FRAME_WINDOW_MS) {
      this.frameWindowStartMs = at;
      this.frameMsWorst = this.frameMsLast;
    }
  }

  /**
   * Frame cost, as the thing the stutter hunt actually needs to see.
   *
   * The worst frame in a rolling window rather than an average, because a stutter *is*
   * the outlier — an average of 8 ms hides a 40 ms hitch every few seconds, which is
   * precisely the complaint. Reset with the window so a single bad frame at load does
   * not sit in the readout for the rest of the session.
   *
   * `BUILD` is how many resident chunks are still part-built: it should flick up to one
   * or two as you drive and settle back to zero, and a number that stays high means the
   * budget is too small for the speed you are going.
   */
  private perfReadout(): string {
    let building = 0;
    for (const content of this.streamer.residentContents) if (content.build !== null) building++;
    return (
      `${this.frameMsWorst.toFixed(1)}ms WORST ` +
      `${this.frameMsLast.toFixed(1)} NOW  BUILD ${building}  ` +
      `OBJ ${this.residentObjectCount()}`
    );
  }

  /** Display objects the resident chunks are holding, which is what the pools sized for. */
  private residentObjectCount(): number {
    let total = 0;
    for (const content of this.streamer.residentContents) {
      total += content.tiles.length + content.images.length;
    }
    return total;
  }

  private placeReadout(): string {
    const district = districtAt(this.generationProfile, this.avatar.positionM).id;
    const region = this.region;
    const country = region?.country ?? '-';
    const regionName = region?.name ?? this.regionId;
    return `${country} / ${regionName} / ${this.definition.area.displayName} / ${district}`;
  }

  /**
   * The nearest junction ahead and what it is showing, plus the last light run.
   *
   * Here rather than in a HUD widget because it is the only way to *see* that the
   * signals and the violation hook work — the lights change on screen, but "the car
   * ahead of you is on a 42 s green with 9 s left" is not readable from a lens.
   */
  private signalReadout(): string {
    const junctions = this.definition.intersections;
    if (junctions.length === 0) return '-';
    const ridden = this.riddenVehicle();
    const atM = ridden?.owned.state.positionM ?? this.avatar.positionM;
    const facing: Facing = ridden === undefined || ridden === null
      ? 1
      : ridden.owned.state.velocityMs >= 0
        ? 1
        : -1;

    const ahead = nextIntersection(junctions, atM, facing);
    const signal = ahead?.signal;
    const reading = signal === undefined ? null : signalAt(signal, signalClock());
    const label =
      ahead === null
        ? 'none ahead'
        : reading === null
          ? `${Math.round(ahead.xM - atM)}m unsignalled`
          : `${Math.round(ahead.xM - atM)}m ${reading.aspect.toUpperCase()} ${signalCountdown(reading)}s`;

    const ran = this.lastViolation;
    return ran === null ? label : `${label} | RAN ${ran.aspect.toUpperCase()} @${Math.round(ran.atM)}m`;
  }

  /**
   * Report the player crossing a stop line against the light.
   *
   * Nothing listens yet. It is a scene event and a debug line, which is the whole
   * deliverable: the *detection* belongs with the junction geometry, and the
   * consequence belongs with whatever eventually wants one. When that lands it
   * subscribes to `signal.violation` rather than re-deriving where a stop line is.
   *
   * Only the ridden car. A parked car does not move, and an NPC obeying a signal is
   * P10-T7's job — it will use the same `signalAt` the renderer and this both call,
   * which is the reason that function is pure and lives in the schema package.
   */
  private watchSignals(): void {
    const ridden = this.riddenVehicle();
    if (ridden === null || this.activeInterior !== null) {
      this.lastRiddenPositionM = null;
      return;
    }

    const fromM = this.lastRiddenPositionM;
    const toM = ridden.owned.state.positionM;
    this.lastRiddenPositionM = toM;
    if (fromM === null) return;

    for (const violation of signalViolations(this.definition.intersections, {
      fromM,
      toM,
      facing: ridden.owned.state.velocityMs >= 0 ? 1 : -1,
      speedKph: Math.abs(ridden.owned.state.velocityMs) * 3.6,
      seconds: signalClock(),
    })) {
      this.lastViolation = violation;
      this.events.emit('signal.violation', violation);
    }
  }

  /** Whichever car the avatar is currently entering, driving, or leaving — or `null` on foot. */
  private riddenVehicle(): VehicleInstance | null {
    return this.vehicles.find((vehicle) => vehicle.id === this.avatar.vehicleId) ?? null;
  }

  /**
   * The ridden car, or an arbitrary parked one when the avatar is on foot — for
   * readouts that need *some* vehicle to describe and are correct either way: the
   * on-foot HUD fallback compares this id against the (null) ridden id and loses, and
   * disembarking lands beside whichever car was actually left. `null` when the area
   * has no vehicles at all to fall back on (i10: no `vehicle_parking` spawns) — a real
   * case, not a defensive-for-no-reason check: this used to read `.state` off
   * `undefined` there and throw on the very first tick, which is what "the HUD
   * disappears in i10" actually was — an uncaught exception halting the whole scene's
   * update loop, not a HUD-sizing issue.
   */
  /** Project scene vehicles into the pure shape expected by `vehicle-service`. */
  private serviceableVehicles(): {
    readonly id: string;
    readonly positionM: number;
    readonly lateralM: number;
    readonly velocityMs: number;
    readonly engineRunning: boolean;
    readonly instance: VehicleInstance;
  }[] {
    return this.vehicles.map((instance) => ({
      id: instance.id,
      positionM: instance.owned.state.positionM,
      lateralM: instance.owned.state.lateralM,
      velocityMs: instance.owned.state.velocityMs,
      engineRunning: instance.owned.state.engineRunning,
      instance,
    }));
  }

  /** Generalized check for whether the player may perform work under `policy` on a vehicle. */
  private checkVehicleWork(policy: VehicleWorkPolicy): VehicleWorkCheck<VehicleInstance> {
    const result = checkVehicleWork(this.avatar, this.serviceableVehicles(), policy);
    if (!result.ok) return result;
    return { ok: true, vehicle: result.vehicle.instance };
  }

  private describedVehicle(): VehicleInstance | null {
    const ridden = this.riddenVehicle();
    if (ridden !== null) return ridden;
    const nearby = findNearestVehicleInReach(this.avatar, this.serviceableVehicles());
    return nearby?.instance ?? this.vehicles[0] ?? null;
  }

  // -------------------------------------------------------------------------
  // Loop
  // -------------------------------------------------------------------------

  override update(_time: number, deltaMs: number): void {
    const deltaSeconds = deltaMs / 1000;
    /*
     * Before the tick, because the HUD's slide moves the world's floor and everything
     * below reads `this.groundY`. Half a frame of the street on the old row and half on
     * the new is exactly the kind of tear that is invisible in a screenshot and obvious
     * in motion.
     */
    setHudAutoHidden(!this.wantsHud());
    if (advanceHudSlide(deltaMs)) this.handleHudSlide();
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
    /*
     * Captured before anything this tick moves, so `render()` has a genuine "before"
     * to interpolate from. Read off `this.avatar` directly rather than kept as a
     * reference to it: the avatar-sync block below mutates that same object in place,
     * and a reference would silently become the "after" too.
     */
    const previousAvatarPose: InterpolatablePose = {
      positionM: this.avatar.positionM,
      lateralM: this.avatar.lateralM,
      altitudeM: this.avatar.altitudeM,
    };

    /*
     * Captured before the avatar steps, because exiting clears `avatar.vehicleId` in
     * the same call that reports it — by the time `stepAvatar` returns, looking the
     * vehicle back up by id is too late. Every other use below reads it fresh instead.
     */
    const ridden = this.riddenVehicle();

    /*
     * Every vehicle is stepped every tick, not just the one being driven — a parked car
     * that a collision has just shoved has to actually roll to a stop under its own
     * brakes rather than coasting for a suspiciously long time on rolling resistance and
     * drag alone. Only the vehicle actually being driven, and only while the avatar is
     * really in the driving seat rather than still climbing in, feels the player's own
     * input; every other car gets `PARKED_INPUT_FRAME`, handbrake set, which is a no-op
     * for one genuinely at rest and a proper mass- and grip-limited stop for one that
     * has just been hit.
     */
    const isDriving = isRiding(this.avatar.state);
    if (!isDriving) this.autoTransmission.reset();
    const settings = getPlayerSettings();

    // Compute the player's driven input frame once before stepping so a mirror-ghost
    // vehicle gets the exact same tick's throttle/gear/brake with inverted steering.
    let drivenInputFrame: InputFrame | null = null;
    if (isDriving && ridden !== null) {
      const remapped = remapDrivingInput(
        frame,
        ridden.owned.state.facing,
        settings.drivingLayout,
      );
      let applied = this.autoTransmission.apply(
        remapped,
        ridden.owned.state,
        ridden.owned.simModel,
        settings.transmissionMode === 'auto',
        FIXED_TIMESTEP_SECONDS,
      );
      const ignitionBusy =
        (this.vehicleAudio?.isIgnitionTransitioning() ?? false) ||
        this.pendingAudioEvents.engineStarted === true ||
        this.pendingAudioEvents.engineCrankAttempted === true ||
        this.pendingAudioEvents.engineStopped === true;
      const continuingCrank =
        !this.ignitionMustRelease &&
        ridden.owned.state.ignitionCranking &&
        !ridden.owned.state.engineRunning;
      if (!applied.startEngine) {
        this.ignitionMustRelease = false;
      } else if (!continuingCrank && (ignitionBusy || this.ignitionMustRelease)) {
        this.ignitionMustRelease = true;
        applied = { ...applied, startEngine: false };
      }
      drivenInputFrame = applied;
    }

    for (const vehicle of this.vehicles) {
      vehicle.previousPose = {
        positionM: vehicle.owned.state.positionM,
        lateralM: vehicle.owned.state.lateralM,
        altitudeM: vehicle.owned.state.altitudeM,
      };

      const driven = isDriving && vehicle === ridden;
      const ghostInfo = this.testGhosts.get(vehicle.id);
      const isMirrorGhost = ghostInfo !== undefined;
      const isCruiseGhost = ghostInfo?.mode === 'cruise';
      const handbrake = driven
        ? frame.handbrake
        : isCruiseGhost
          ? false
          : isMirrorGhost && drivenInputFrame !== null
            ? drivenInputFrame.handbrake
            : true;
      vehicle.view.advance(vehicle.owned.state, handbrake, FIXED_TIMESTEP_SECONDS);

      /*
       * `simModel` rather than the base model: parts folded in, damage taken off. It is
       * cached on the owned car and only rebuilt when the configuration or the damage
       * actually moves, because resolving a build allocates a whole `VehicleModel` and
       * doing that per vehicle per tick at 60 Hz is exactly the cost the cache exists
       * to avoid.
       */
      const previousPositionM = vehicle.owned.state.positionM;
      let vehicleFrame: InputFrame = PARKED_INPUT_FRAME;
      if (driven && drivenInputFrame !== null) {
        vehicleFrame = drivenInputFrame;
      } else if (isCruiseGhost) {
        const cruiseRaw: InputFrame = {
          ...NEUTRAL_INPUT_FRAME,
          throttle: 1.0,
          startEngine: !vehicle.owned.state.engineRunning,
        };
        vehicleFrame = ghostInfo.auto.apply(
          cruiseRaw,
          vehicle.owned.state,
          vehicle.owned.simModel,
          true,
          FIXED_TIMESTEP_SECONDS,
        );
      } else if (isMirrorGhost && drivenInputFrame !== null) {
        vehicleFrame = {
          ...drivenInputFrame,
          steer: -drivenInputFrame.steer,
          turnaroundModifier: false,
        };
      }
      const previousGear = vehicle.owned.state.gear;
      const result = stepVehicle(
        vehicle.owned.state,
        vehicleFrame,
        vehicle.owned.simModel,
        this.vehicleEnvironment(vehicle),
      );
      vehicle.owned.state = result.state;
      /*
       * Wear is folded in here rather than by the sim, which only ever *measures*
       * stress. Deciding what that stress costs is the authority's call, and on a
       * client-only build the client is standing in for it.
       */
      vehicle.owned.wear(result.telemetry.wear, FIXED_TIMESTEP_SECONDS);
      vehicle.owned.addMileage(Math.abs(result.state.positionM - previousPositionM));
      // Self-grinding into the physical road curb while steering into the edge at speed.
      if (result.telemetry.laneChangeRefused && Math.abs(vehicle.owned.state.velocityMs) >= 2.0) {
        const curbs = this.roadCurbBounds(vehicle);
        if (curbs !== null) {
          const nearTop = Math.abs(vehicle.owned.state.lateralM - curbs.minY) <= 0.03;
          const nearBottom = Math.abs(vehicle.owned.state.lateralM - curbs.maxY) <= 0.03;
          if (nearTop || nearBottom) {
            const curbDir: -1 | 1 = nearTop ? -1 : 1;
            const steerIntoCurb = vehicleFrame.steer * vehicle.owned.state.facing * curbDir > 0.1;
            if (steerIntoCurb) {
              this.applyCurbGrind(vehicle, curbDir, 0.7 * Math.abs(vehicleFrame.steer));
            }
          }
        }
      }
      if (driven) {
        this.lastHandbrakeHeld = vehicleFrame.handbrake;
        this.lastAppliedThrottle = vehicleFrame.throttle;
        this.lastAppliedClutch = vehicleFrame.clutch;
        this.lastAppliedSteer = vehicleFrame.steer;
        if (vehicleFrame.shiftUp) this.shiftUpFlashS = 0.2;
        else this.shiftUpFlashS = Math.max(0, this.shiftUpFlashS - FIXED_TIMESTEP_SECONDS);
        if (vehicleFrame.shiftDown) this.shiftDownFlashS = 0.2;
        else this.shiftDownFlashS = Math.max(0, this.shiftDownFlashS - FIXED_TIMESTEP_SECONDS);
        this.vehicleTelemetry = result.telemetry;
        if (settings.transmissionMode === 'manual') {
          this.shiftCoaching.update(
            result.telemetry.shift.grade,
            result.telemetry.shift.carstasyMissReason,
            result.state.carstasyRewardSeconds,
            FIXED_TIMESTEP_SECONDS,
          );
          if (result.telemetry.shift.carstasyAwarded) {
            this.pendingAudioEvents.carstasyLanded = true;
          }
          const shiftGrade = result.telemetry.shift.carstasyAwarded
            ? 'carstasy'
            : result.telemetry.shift.grade;
          if (shiftGrade !== null) {
            this.pendingAudioEvents.shiftGrade = shiftGrade;
            const kick = SHIFT_GRADE_CAMERA_KICK[shiftGrade];
            if (kick !== undefined) {
              this.camera.addImpulseShake(kick.amplitudePx, kick.durationS);
            }
          }
          if (result.telemetry.shift.grade === 'rev_match') {
            this.pendingAudioEvents.revMatched = true;
          }
        } else {
          this.shiftCoaching.reset();
        }
        if (result.telemetry.gearChanged) {
          this.pendingAudioEvents.gearChanged = true;
          const nextGear = result.state.gear;
          this.pendingAudioEvents.shiftDirection =
            nextGear < 0
              ? 'reverse'
              : nextGear === 0
                ? 'neutral'
                : nextGear > previousGear
                  ? 'up'
                  : 'down';
          if (result.telemetry.gearChangeCrunched) this.pendingAudioEvents.gearCrunched = true;
        }
        if (result.telemetry.started) this.pendingAudioEvents.engineStarted = true;
        if (result.telemetry.crankAttempted) this.pendingAudioEvents.engineCrankAttempted = true;
        if (result.telemetry.stopped) this.pendingAudioEvents.engineStopped = true;
        if (result.telemetry.blowOff) this.pendingAudioEvents.blowOff = true;
        if (result.telemetry.stalled) this.pendingAudioEvents.stalled = true;
      }
    }

    if (isDriving && ridden !== null) {
      /*
       * The avatar rides along. Keeping it in step with the car is what makes getting
       * out work with no special case: the state machine puts the player down relative
       * to wherever the car ended up, which is the entire point of parking somewhere.
       */
      this.avatar.positionM = ridden.owned.state.positionM;
      this.avatar.lateralM = ridden.owned.state.lateralM;
      this.avatar.targetLateralM = ridden.owned.state.lateralM;
      this.avatar.facing = ridden.owned.state.facing;
    }

    // Two cars occupying the same stretch of road push each other apart, driven or not.
    this.resolveVehicleCollisions();

    const before = this.avatar.state;
    const result = stepAvatar(this.avatar, frame, this.avatarEnvironment());
    this.avatar = result.state;
    this.resolveAvatarVehicleCollisions();
    this.collectWorldItems();

    // Deterministically cool off-vehicle hot parts (carried in bag or dropped on street) once per sim second.
    if (this.clock.tick % FIXED_TIMESTEP_HZ === 0) {
      this.coolStoredParts();
    }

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

    // Getting in preserves the car's current engine state — if the engine is off, it stays
    // off until the player cranks the ignition themselves.

    // Getting out leaves the car where it stands rather than idling away without a
    // driver. The engine keeps running; that is the player's business.
    if (result.telemetry.exitedVehicle && ridden !== null) {
      ridden.owned.state.velocityMs = 0;
      ridden.owned.state.targetLateralM = ridden.owned.state.lateralM;
    }

    // Vehicle door open/close foley on entering or exiting a car.
    if (before !== this.avatar.state) {
      if (this.avatar.state === PlayerState.Entering) {
        this.vehicleFoley?.setMasterLevel(effectiveSfxGain(getPlayerSettings()));
        this.vehicleFoley?.triggerVehicleDoor('enter');
        this.camera.snapTo(this.cameraTarget());
      } else if (this.avatar.state === PlayerState.Exiting) {
        this.vehicleFoley?.setMasterLevel(effectiveSfxGain(getPlayerSettings()));
        this.vehicleFoley?.triggerVehicleDoor('exit');
      }
    }

    // Reached with the interior clamp already applied above, so a door right at an
    // area's edge cannot trigger both at once.
    if (this.activeInterior === null) this.checkAreaLinks();

    this.previousAvatarPose = previousAvatarPose;
  }

  // -------------------------------------------------------------------------
  // Area links (P2A-T4/T14)
  // -------------------------------------------------------------------------

  /**
   * How close to an edge triggers the crossing, in metres. Comfortably more than the
   * sedan's own half-length, so this always fires before `roadBounds`'s hard clamp
   * would otherwise stop the car dead at the edge of a through-road.
   */
  private static readonly LINK_TRIGGER_MARGIN_M = 4;

  /**
   * The id a carried vehicle takes on arrival, always — never the parking-spot id it
   * actually had (P2A bugfix).
   *
   * A parked `VehicleInstance`'s id is its spawn point's id (`buildVehicleAt`), which
   * is only unique *within* one area's own list. Carrying that id across a link is
   * fine the first time, but the moment a player loops back to an area they already
   * drove away from, `buildVehicles()` rebuilds that same area's own parked cars —
   * including a fresh one at the very spot the player originally boarded — and the
   * carried vehicle collides with it: two `VehicleInstance`s share one id, and
   * `riddenVehicle()`'s `.find()` returns whichever was pushed first (the freshly
   * parked one, since `buildVehicles` pushes the carried vehicle last), not the one
   * actually being driven. `tick()` then syncs the avatar to *that* car's position —
   * "teleported to another car" is exactly what a stale spot id colliding with a live
   * one looks like. A fixed, reserved id no parking spot ever uses removes the
   * collision entirely rather than papering over one instance of it.
   */
  private static readonly CARRIED_VEHICLE_ID: VehicleId = 'player_vehicle';

  /** Whether the avatar has reached the edge one of this area's links is anchored to. */
  private checkAreaLinks(): void {
    if (this.pendingAreaTransition) return;
    const widthM = this.definition.area.widthM;
    const margin = WorldScene.LINK_TRIGGER_MARGIN_M;

    for (const link of this.definition.area.links) {
      const atStart = link.atM <= 0 && this.avatar.positionM <= margin;
      const atEnd = link.atM >= widthM && this.avatar.positionM >= widthM - margin;
      if (atStart || atEnd) {
        void this.crossAreaLink(link);
        return;
      }
    }
  }

  /**
   * Leave the current area and arrive in the one a link points to.
   *
   * Phase 2A is client-only — there is no room handoff yet, so "crossing" is
   * a scene restart with the new area's baked package already in hand: `init`/`create`
   * run again exactly as they do on first boot, `arrival` standing in for the area's
   * own default spawn. Driving across carries the vehicle's live state along rather
   * than rebuilding it parked, so speed, gear and RPM survive the crossing; a player
   * on foot just walks over the border.
   */
  private async crossAreaLink(link: AreaLink): Promise<void> {
    this.pendingAreaTransition = true;

    const driving = isRiding(this.avatar.state);
    const ridden = driving ? this.riddenVehicle() : null;

    let baked: BakedArea;
    try {
      baked = await loadBakedArea(this.regionId, link.toAreaId);
    } catch (cause) {
      // Stay put rather than getting stuck on a load that will never finish — the
      // usual cause is the destination area not having been baked yet.
      console.error(`could not load area "${link.toAreaId}"`, cause);
      this.pendingAreaTransition = false;
      return;
    }

    const lateralM =
      ridden === null
        ? this.remapWalkingLateralM(baked.definition)
        : this.remapDrivingLateralM(ridden.owned.state.lateralM, baked.definition, link.arrivalM);

    const arrival: AreaArrival = {
      positionM: link.arrivalM,
      lateralM,
      facing: this.avatar.facing,
      ...(ridden === null
        ? {}
        : {
            vehicle: {
              id: WorldScene.CARRIED_VEHICLE_ID,
              /*
               * The car object itself crosses, not a copy of its physics. Its state is
               * moved to the arrival point in place, which is safe precisely because this
               * scene is about to be destroyed — there is nobody left to observe the
               * mutation.
               */
              owned: this.relocateCarried(ridden, link.arrivalM, lateralM),
              headlightControl: { ...ridden.headlightControl },
            },
          }),
    };

    const data: WorldSceneData = {
      regionId: this.regionId,
      baked,
      arrival,
      // Carried across the crossing: one region owns the clock and the lighting every
      // area inside it runs on, so arriving in Sunset Strip must not reset the sky.
      ...(this.region === null ? {} : { region: this.region }),
    };
    this.scene.restart(data);
  }

  /**
   * Move a car to where it will arrive, and hand the whole thing over.
   *
   * Mutating the state in place is safe here and only here: this scene is being torn
   * down on the next line, so there is nobody left to observe the car in an inconsistent
   * position. Committing first is what persists the fuel level across the crossing —
   * without it the arriving car would report whatever was last written to `Vehicle`.
   */
  private relocateCarried(
    ridden: VehicleInstance,
    arrivalM: number,
    lateralM: number,
  ): OwnedVehicle {
    ridden.owned.commit();
    ridden.owned.state.positionM = arrivalM;
    ridden.owned.state.lateralM = lateralM;
    ridden.owned.state.targetLateralM = lateralM;
    return ridden.owned;
  }

  /**
   * Jump straight to another area — of this region or a different one entirely —
   * bypassing the link or the border crossing that would normally lead there (a
   * debug/dev convenience; the real travel system, with region and arrival choice
   * presented to the player, is P7-T9, well after multiplayer). Shares
   * `crossAreaLink`'s restart mechanism, the only difference being the arrival point:
   * a link supplies `arrivalM`, here it is the destination area's own `defaultSpawnM`
   * — the same arrival a fresh boot into it would use. `areaId` omitted means "that
   * region's own default area," for jumping to a region with no area of it in hand.
   */
  private async teleportTo(regionId: RegionId, areaId?: AreaId): Promise<void> {
    if (this.pendingAreaTransition) return;
    if (regionId === this.regionId && areaId === this.definition.area.id) {
      this.overlay?.say(`Already in ${this.definition.area.displayName}.`);
      return;
    }
    if (this.activeInterior !== null) {
      this.overlay?.say('Leave the interior first.');
      return;
    }

    this.pendingAreaTransition = true;

    const driving = isRiding(this.avatar.state);
    const ridden = driving ? this.riddenVehicle() : null;
    const crossingRegion = regionId !== this.regionId;

    let region = this.region;
    let baked: BakedArea;
    try {
      if (crossingRegion) region = (await loadBakedRegion(regionId)).region;
      const targetAreaId = areaId ?? region?.defaultAreaId;
      if (targetAreaId === undefined) {
        throw new Error(`region "${regionId}" declares no default area`);
      }
      baked = await loadBakedArea(regionId, targetAreaId);
    } catch (cause) {
      // Stay put rather than getting stuck on a load that will never finish — the
      // usual cause is the destination not having been baked yet.
      console.error(`could not load "${regionId}"/"${areaId ?? '(default)'}"`, cause);
      this.overlay?.say(`Could not load "${regionId}" — has it been built?`);
      this.pendingAreaTransition = false;
      return;
    }

    const arrivalM = baked.definition.area.defaultSpawnM;
    const lateralM =
      ridden === null
        ? this.remapWalkingLateralM(baked.definition)
        : this.remapDrivingLateralM(ridden.owned.state.lateralM, baked.definition, arrivalM);

    const arrival: AreaArrival = {
      positionM: arrivalM,
      lateralM,
      facing: this.avatar.facing,
      ...(ridden === null
        ? {}
        : {
            vehicle: {
              id: WorldScene.CARRIED_VEHICLE_ID,
              owned: this.relocateCarried(ridden, arrivalM, lateralM),
              headlightControl: { ...ridden.headlightControl },
            },
          }),
    };

    const data: WorldSceneData = {
      regionId,
      baked,
      arrival,
      ...(region === null ? {} : { region }),
    };
    this.scene.restart(data);
  }

  /**
   * Where a carried vehicle should land laterally in the destination area (P2A
   * bugfix).
   *
   * A raw `lateralM` carried straight across assumes the destination has at least as
   * many lanes on that side as the departure did — true whenever two areas share a
   * lane count, false the moment they do not (Hollywood's 4 lanes into Venice's 2), at
   * which point the number no longer names a real lane there. `vehicleEnvironment`
   * then finds no lane under the car at all, and the reported "lateral position
   * glitches/overflows crossing into fewer lanes" is what that degraded environment
   * looks like from the driver's seat.
   *
   * Every area's road is built to one convention — `Lane.index` counting outward from
   * the baseline, `0..laneCount-1`, direction flipping at the halfway point
   * (`symmetricCarriageway` for the generated areas; Hollywood by hand, to the
   * identical rule, since it predates that helper) — so the departure lane's position
   * as a *fraction* of its own road's lane count is what carries across cleanly, not
   * the absolute metres.
   */
  private remapDrivingLateralM(
    fromLateralM: number,
    toDefinition: AreaDefinition,
    arrivalM: number,
  ): number {
    const fromRoad = this.definition.roads[0];
    const toRoad =
      toDefinition.roads.find((road) => roadContainsX(road, arrivalM)) ?? toDefinition.roads[0];
    if (fromRoad === undefined || toRoad === undefined || toRoad.lanes.length === 0) {
      return fromLateralM;
    }

    const fromLane = nearestLane(fromRoad, fromLateralM);
    const fraction = fromRoad.lanes.length <= 1 ? 0 : fromLane.index / (fromRoad.lanes.length - 1);

    const toLanes = [...toRoad.lanes].sort((a, b) => a.index - b.index);
    const position = Math.round(fraction * (toLanes.length - 1));
    const toLane = toLanes[Math.min(Math.max(position, 0), toLanes.length - 1)] as Lane;
    return laneCentreY(toRoad, toLane);
  }

  /**
   * Where a walker should land laterally in the destination area (P2A bugfix).
   *
   * Previously always `0` — the road's own centreline, i.e. mid-traffic — regardless
   * of which pavement the player actually crossed on, because the expression this
   * replaced (`ridden?.owned.state.lateralM ?? 0`) was written for the driving case and
   * never handled `ridden === null` beyond that fallback. This instead keeps the same
   * *side*: whichever of the departure area's sidewalks the avatar was on maps to the
   * same relative sidewalk (far stays far, near stays near) in the destination, so a
   * walker arrives on a pavement rather than in the street.
   */
  private remapWalkingLateralM(toDefinition: AreaDefinition): number {
    const sidewalksOf = (definition: AreaDefinition): readonly PedestrianPath[] =>
      [...definition.pedestrianPaths]
        .filter((path) => path.kind === 'sidewalk')
        .sort((a, b) => a.centreY - b.centreY);

    const fromSidewalks = sidewalksOf(this.definition);
    const currentPath = pathAt(this.definition, this.avatar.positionM, this.avatar.lateralM);
    const fromIndex =
      currentPath === null ? -1 : fromSidewalks.findIndex((path) => path.id === currentPath.id);

    const toSidewalks = sidewalksOf(toDefinition);
    if (fromIndex === -1 || toSidewalks.length === 0) return this.avatar.lateralM;

    const clampedIndex = Math.min(fromIndex, toSidewalks.length - 1);
    return (toSidewalks[clampedIndex] as PedestrianPath).centreY;
  }

  /**
   * Physical curb-to-curb lateral bounds of the road a vehicle is currently on.
   * Matches `drivableBand`'s exact far/near curb geometry so side collisions never push
   * a car past the curb onto the sidewalk.
   */
  private roadCurbBounds(vehicle: VehicleInstance): { minY: number; maxY: number } | null {
    const state = vehicle.owned.state;
    const placement = laneAtPosition(this.definition, state.positionM, state.lateralM);
    if (placement === null || placement.road.lanes.length === 0) return null;
    let minLaneY = Number.POSITIVE_INFINITY;
    let maxLaneY = Number.NEGATIVE_INFINITY;
    for (const lane of placement.road.lanes) {
      const y = laneCentreY(placement.road, lane);
      if (y < minLaneY) minLaneY = y;
      if (y > maxLaneY) maxLaneY = y;
    }
    return {
      minY: minLaneY - (LANE_SPACING_M / 2 - VEHICLE_LATERAL_EXTENT_M / 2),
      maxY: maxLaneY + LANE_SPACING_M / 2,
    };
  }

  /**
   * Apply gradual curb-friction damage, concrete-scrape drag, sparks VFX, and scrape SFX
   * on the curb-facing flank of a vehicle being pressed against the top (`-1`) or bottom
   * (`+1`) road curb.
   */
  private applyCurbGrind(
    vehicle: VehicleInstance,
    curbDirection: -1 | 1,
    pushForceFactor: number,
  ): void {
    const state = vehicle.owned.state;
    const grind = computeCurbGrindImpact({
      velocityMs: state.velocityMs,
      facing: state.facing,
      curbDirection,
      pushForceFactor,
      deltaSeconds: FIXED_TIMESTEP_SECONDS,
    });
    if (grind === null) return;

    // Concrete curb friction slows the scraping vehicle slightly without reversing sign.
    const speedSign = Math.sign(state.velocityMs);
    const nextSpeed = Math.max(0, Math.abs(state.velocityMs) - grind.dragDecelMs2 * FIXED_TIMESTEP_SECONDS);
    state.velocityMs = speedSign * nextSpeed;

    // Apply gradual per-tick wear strictly onto the curb-facing flank.
    const { stalled } = vehicle.owned.impact(grind.impact);
    const riddenId = this.avatar.vehicleId;
    if (vehicle.id === riddenId && stalled) {
      this.pendingAudioEvents.stalled = true;
    }

    const scrapeSpeedMs = Math.abs(state.velocityMs);
    const visualIntensity = Math.min(0.65, 0.14 + (scrapeSpeedMs / 35) * 0.32 * Math.min(1.6, pushForceFactor));

    // Stream sparks from the curb-facing flank (throttled to ~10 bursts/sec for a crisp ribbon).
    if (this.curbScrapeVfxCooldownTicks <= 0) {
      this.curbScrapeVfxCooldownTicks = 5;
      const curbContactLat = state.lateralM + curbDirection * (VEHICLE_LATERAL_EXTENT_M * 0.55);
      this.pendingImpacts.push({
        xM: state.positionM,
        lateralM: curbContactLat,
        altitudeM: state.altitudeM,
        severity: visualIntensity,
        isSide: true,
        scrapeDirection: state.velocityMs >= 0 ? -1 : 1,
        scrapeSpeedMs,
      });
    }

    // Play curb-scrape SFX, subtle micro-shake, and adaptive vignette pulse for the player's car.
    if (vehicle.id === riddenId && this.curbScrapeAudioCooldownTicks <= 0) {
      this.curbScrapeAudioCooldownTicks = 14;
      const shake = impactCameraShakeFor(visualIntensity * 0.5);
      this.camera.addImpulseShake(shake.amplitudePx, shake.durationS);
      this.vignette.triggerImpact(visualIntensity * 0.45);
      if (visualIntensity >= (this.pendingAudioEvents.collisionSeverity ?? 0)) {
        this.pendingAudioEvents.collisionSeverity = visualIntensity;
        this.pendingAudioEvents.collisionIsSide = true;
        this.pendingAudioEvents.collisionScrapeSpeedMs = scrapeSpeedMs;
      }
    }
  }

  /**
   * Two cars occupying the same stretch of road push each other apart rather than pass
   * through — the same solver a multiplayer room would run between two players' cars,
   * run here against the region's own parked traffic. Cheap when they are nowhere near
   * each other: the AABB test fails immediately and nothing else runs.
   */
  private resolveVehicleCollisions(): void {
    // Tick down per-pair side-impact and curb-scrape cooldowns.
    if (this.curbScrapeVfxCooldownTicks > 0) this.curbScrapeVfxCooldownTicks--;
    if (this.curbScrapeAudioCooldownTicks > 0) this.curbScrapeAudioCooldownTicks--;
    for (const [pairKey, remaining] of this.sideImpactCooldownTicks) {
      if (remaining <= 1) this.sideImpactCooldownTicks.delete(pairKey);
      else this.sideImpactCooldownTicks.set(pairKey, remaining - 1);
    }

    const impactedPairsThisTick = new Set<string>();
    const MAX_SOLVER_ITERATIONS = 3;

    for (let iter = 0; iter < MAX_SOLVER_ITERATIONS; iter++) {
      let anyCollided = false;
      for (let i = 0; i < this.vehicles.length; i++) {
        for (let j = i + 1; j < this.vehicles.length; j++) {
          const a = this.vehicles[i] as VehicleInstance;
          const b = this.vehicles[j] as VehicleInstance;
          // Each car's *own* chassis: mass and body length are build-dependent now, and a
          // stripped shell being shoved by a truck should not be resolved as two saloons.
          const bodyA = vehicleCollisionBody(a.owned.state, a.owned.simModel.chassis);
          const bodyB = vehicleCollisionBody(b.owned.state, b.owned.simModel.chassis);
          const result = resolveVehicleCollision(bodyA, bodyB);
          if (!result.collided) continue;
          anyCollided = true;
        a.owned.state.positionM += result.separationA;
        b.owned.state.positionM += result.separationB;

        const clampToCurb = (
          y: number,
          curbs: { minY: number; maxY: number } | null,
        ): { clamped: number; blocked: number } => {
          if (curbs === null) return { clamped: y, blocked: 0 };
          const clamped = Math.min(Math.max(y, curbs.minY), curbs.maxY);
          return { clamped, blocked: y - clamped };
        };

        const curbsA = result.isSideCollision ? this.roadCurbBounds(a) : null;
        const curbsB = result.isSideCollision ? this.roadCurbBounds(b) : null;
        let hitCurbA: -1 | 0 | 1 = 0;
        let hitCurbB: -1 | 0 | 1 = 0;

        if (result.separationLateralA !== 0 || result.separationLateralB !== 0) {
          const resA = clampToCurb(a.owned.state.lateralM + result.separationLateralA, curbsA);
          const resB = clampToCurb(b.owned.state.lateralM + result.separationLateralB, curbsB);
          hitCurbA = resA.blocked < 0 ? -1 : resA.blocked > 0 ? 1 : 0;
          hitCurbB = resB.blocked < 0 ? -1 : resB.blocked > 0 ? 1 : 0;

          // If one car is pinned against the curb, transfer its unapplied separation back
          // onto the other car so neither car clips past the curb or overlaps.
          const finalA =
            resB.blocked !== 0 ? clampToCurb(resA.clamped - resB.blocked, curbsA).clamped : resA.clamped;
          const finalB =
            resA.blocked !== 0 ? clampToCurb(resB.clamped - resA.blocked, curbsB).clamped : resB.clamped;

          a.owned.state.lateralM = finalA;
          a.owned.state.targetLateralM = finalA;
          b.owned.state.lateralM = finalB;
          b.owned.state.targetLateralM = finalB;
        }
        const scrapeSpeedMs = Math.abs(a.owned.state.velocityMs - b.owned.state.velocityMs);
        const avgVel = (a.owned.state.velocityMs + b.owned.state.velocityMs) / 2;
        const scrapeDirection: -1 | 1 = avgVel >= 0 ? -1 : 1;
        a.owned.state.velocityMs = result.velocityA;
        b.owned.state.velocityMs = result.velocityB;
        if (result.isSideCollision) {
          const kbA = Math.max(-3.2, Math.min(3.2, result.lateralVelocityA));
          const kbB = Math.max(-3.2, Math.min(3.2, result.lateralVelocityB));
          // Zero knockback that would drive a pinned car through the curb, and apply
          // gradual curb-friction damage/VFX/SFX on the curb-facing flank.
          a.owned.state.lateralKnockbackMs = hitCurbA !== 0 ? 0 : kbA;
          b.owned.state.lateralKnockbackMs = hitCurbB !== 0 ? 0 : kbB;
          a.owned.state.lateralVelocityMs = a.owned.state.lateralKnockbackMs;
          b.owned.state.lateralVelocityMs = b.owned.state.lateralKnockbackMs;
          if (hitCurbA !== 0) {
            const pressureA =
              (b.owned.simModel.chassis.massKg / Math.max(1, a.owned.simModel.chassis.massKg)) *
              (1 + Math.min(1.2, Math.abs(result.lateralVelocityA) / 4));
            this.applyCurbGrind(a, hitCurbA, pressureA);
          }
          if (hitCurbB !== 0) {
            const pressureB =
              (a.owned.simModel.chassis.massKg / Math.max(1, b.owned.simModel.chassis.massKg)) *
              (1 + Math.min(1.2, Math.abs(result.lateralVelocityB) / 4));
            this.applyCurbGrind(b, hitCurbB, pressureB);
          }
        }
        /*
         * The solver returns a severity and leaves the consequences to whoever owns the
         * cars — exactly as `collision.ts` documents, and exactly where the server will
         * take over. Toughness is what decides how much of it lands, so a roll cage and a
         * carbon door genuinely produce different outcomes from the same impact.
         */
        // Prevent continuous side-grinding against a flank (or multi-pass settlement in
        // 3+ car pile-ups) from applying full impact damage multiple times per contact.
        const pairKey = a.id < b.id ? `${a.id}|${b.id}` : `${b.id}|${a.id}`;
        if (impactedPairsThisTick.has(pairKey)) continue;
        impactedPairsThisTick.add(pairKey);

        const sideOnCooldown =
          result.isSideCollision && (this.sideImpactCooldownTicks.get(pairKey) ?? 0) > 0;
        const appliedImpactA = sideOnCooldown ? null : result.impactA;
        const appliedImpactB = sideOnCooldown ? null : result.impactB;
        if (result.isSideCollision && !sideOnCooldown && (appliedImpactA !== null || appliedImpactB !== null)) {
          this.sideImpactCooldownTicks.set(pairKey, 22);
        }

        // `null` when the contact was too gentle (or on side-scrape cooldown) to count as a new impact.
        const impactAStalled =
          appliedImpactA !== null ? a.owned.impact(appliedImpactA).stalled : false;
        const impactBStalled =
          appliedImpactB !== null ? b.owned.impact(appliedImpactB).stalled : false;
        const riddenId = this.avatar.vehicleId;
        if (
          (a.id === riddenId && impactAStalled) ||
          (b.id === riddenId && impactBStalled)
        ) {
          this.pendingAudioEvents.stalled = true;
        }
        const severity = Math.max(appliedImpactA?.severity ?? 0, appliedImpactB?.severity ?? 0);
        const playerImpact =
          a.id === riddenId ? appliedImpactA : b.id === riddenId ? appliedImpactB : null;
        if (severity > 0.04) {
          const midX = (a.owned.state.positionM + b.owned.state.positionM) / 2;
          const midLat = (a.owned.state.lateralM + b.owned.state.lateralM) / 2;
          const midAlt = (a.owned.state.altitudeM + b.owned.state.altitudeM) / 2;
          this.pendingImpacts.push({
            xM: midX,
            lateralM: midLat,
            altitudeM: midAlt,
            severity,
            isSide: result.isSideCollision,
            scrapeDirection,
            scrapeSpeedMs,
          });
          if (a.id === riddenId || b.id === riddenId) {
            const playerSeverity = playerImpact?.severity ?? severity;
            const shake = impactCameraShakeFor(playerSeverity);
            this.camera.addImpulseShake(shake.amplitudePx, shake.durationS);
            this.vignette.triggerImpact(playerSeverity);
            if (playerSeverity >= (this.pendingAudioEvents.collisionSeverity ?? 0)) {
              this.pendingAudioEvents.collisionSeverity = playerSeverity;
              this.pendingAudioEvents.collisionIsSide = result.isSideCollision;
              this.pendingAudioEvents.collisionScrapeSpeedMs = scrapeSpeedMs;
            }
          }
        } else if (
          result.isSideCollision &&
          sideOnCooldown &&
          (a.id === riddenId || b.id === riddenId) &&
          this.clock.tick % 4 === 0
        ) {
          // Subtle continuous camera rumble while trading paint door-to-door, scaled by
          // the opponent's received impact power and scrape speed.
          const rawPlayerImpact = a.id === riddenId ? result.impactA : result.impactB;
          const grindPower = Math.max(
            rawPlayerImpact?.severity ?? 0,
            Math.min(0.4, scrapeSpeedMs / 45),
          );
          if (grindPower > 0.04) {
            const rumble = impactCameraShakeFor(grindPower * 0.45);
            this.camera.addImpulseShake(rumble.amplitudePx, Math.min(0.12, rumble.durationS));
            this.vignette.triggerImpact(grindPower * 0.35);
          }
        }
        }
      }
      if (!anyCollided) break;
    }
  }

  /**
   * Solid ground-plane collisions between an on-foot avatar and every vehicle in the
   * area, so walking into a car's bumper or side blocks cleanly instead of clipping.
   */
  private resolveAvatarVehicleCollisions(): void {
    if (this.activeInterior !== null || !isOnFoot(this.avatar.state)) return;
    for (const vehicle of this.vehicles) {
      const avatarBody = avatarCollisionBody(this.avatar);
      const vehicleBody = vehicleCollisionBody(vehicle.owned.state, vehicle.owned.simModel.chassis, {
        pedestrian: true,
      });
      const resolved = resolveGroundPlaneCollision(avatarBody, vehicleBody);
      if (!resolved.collided) continue;
      this.avatar.positionM += resolved.separationX;
      if (resolved.separationLateral !== 0) {
        this.avatar.lateralM += resolved.separationLateral;
        this.avatar.targetLateralM = this.avatar.lateralM;
      }
      this.avatar.velocityMs = resolved.velocityMs;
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

  /**
   * The ground row as the street's storey cull should see it.
   *
   * The cull skips storeys above the top of the frame, and a camera zoomed out below 1:1
   * shows above the top of the frame — a tower would end in a flat cut halfway up the
   * view. So the cull is told the ground sits lower by the zoom's headroom, which is
   * exactly how much taller than the frame the view can get. It costs the storeys that
   * headroom holds on every chunk, zoomed out or not: a cull that changed with the zoom
   * would rebuild chunks mid-drive, which is the stutter the cull exists to prevent.
   */
  private storeyCullRowPx(): number {
    return this.groundY + zoomHeadroomPx(hudTopPx());
  }

  /**
   * Hand the camera's zoom window to Phaser's main camera.
   *
   * Following along the street stays with the hand-positioned layers (see `render`);
   * what the main camera carries is only the zoom and where the zoomed window sits
   * inside the laid-out frame, shake included.
   *
   * The window is placed with the camera's **origin, never its scroll**. Most layers
   * are screen-fixed (scroll factor 0) and ignore scroll entirely, while the gameplay
   * entities do not — a scrolled window moved the car and left the street behind it.
   * Zoom and origin apply to everything alike. Phaser draws a point `p` at
   * `o + zoom * (p - o)` about origin `o`; for that to equal `zoom * (p - view)`, the
   * window's top-left, `o = zoom * view / (zoom - 1)`. The window's own clamp keeps `o`
   * inside the frame. At 1:1 the window cannot move and the origin is moot.
   *
   * Indoors the room camera is fixed, and `null` puts the main camera back to 1:1.
   */
  private applyCameraView(view: CameraState | null): void {
    const main = this.cameras.main;
    const zenith = skyZenithHex();
    if (zenith !== null && zenith !== this.shownZenithHex) {
      this.shownZenithHex = zenith;
      main.setBackgroundColor(zenith);
    }
    if (view === null) {
      main.setZoom(1).setOrigin(0, 0).setScroll(0, 0);
      if (!this.promptInOverlay) this.prompt.pinToScreen(1, 0, 0);
      return;
    }
    const spare = view.zoom - 1;
    // Either side of 1: below it `spare` and the window's offset are both negative.
    const origin = (offset: number): number => (Math.abs(spare) > 1e-6 ? (view.zoom * offset) / spare : 0);
    const originX = origin(view.viewX);
    const originY = origin(view.viewY);
    main
      .setScroll(0, 0)
      .setZoom(view.zoom)
      .setOrigin(originX / Math.max(1, main.width), originY / Math.max(1, main.height));
    // Only counter-scale the prompt if it fell back onto the world camera; normally it
    // renders 1:1 on the un-postfx overlay scene.
    if (!this.promptInOverlay) {
      this.prompt.pinToScreen(view.zoom, view.viewX, view.viewY);
    }
  }

  /**
   * The mouse, for the cursor mode: where it is across the frame, and the wheel for
   * zoom. Listened for on the canvas only, so scrolling a DOM panel never zooms.
   */
  private attachCameraInput(): () => void {
    const onMove = (pointer: Phaser.Input.Pointer): void => {
      // Vertically across the world above the HUD, not the whole canvas.
      this.camera.setCursor(
        (pointer.x / Math.max(1, surfaceWidth())) * 2 - 1,
        (pointer.y / Math.max(1, hudTopPx())) * 2 - 1,
      );
    };
    const onWheel = (_pointer: Phaser.Input.Pointer, _over: unknown, _dx: number, dy: number): void => {
      if (dy === 0) return;
      // Ignored unless free look is on, which `stepManualZoom` checks for itself.
      // Wheel forward (negative) zooms in, as it does in every map viewer.
      this.camera.stepManualZoom(dy < 0 ? 1 : -1);
    };
    /*
     * The right button is free look, not a context menu. Tracked with DOM events rather
     * than Phaser's pointer: held means pressed *on the game*, and let go means let go
     * anywhere — over a panel, outside the window — or the window losing focus, which a
     * pointer polled per frame misses and leaves the view stuck leaning.
     */
    this.input.mouse?.disableContextMenu();
    const canvas = this.game.canvas;
    const onDown = (event: PointerEvent): void => {
      if (event.button === 2) this.freeLookHeld = true;
    };
    const onUp = (event: PointerEvent): void => {
      if (event.button === 2) this.freeLookHeld = false;
    };
    const onBlur = (): void => {
      this.freeLookHeld = false;
    };
    canvas.addEventListener('pointerdown', onDown);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('blur', onBlur);
    this.input.on(Phaser.Input.Events.POINTER_MOVE, onMove);
    this.input.on(Phaser.Input.Events.POINTER_WHEEL, onWheel);
    return () => {
      canvas.removeEventListener('pointerdown', onDown);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('blur', onBlur);
      this.freeLookHeld = false;
      this.input.off(Phaser.Input.Events.POINTER_MOVE, onMove);
      this.input.off(Phaser.Input.Events.POINTER_WHEEL, onWheel);
    };
  }

  private setCameraMode(mode: CameraMode): void {
    this.camera.mode = mode;
    saveCameraMode(mode);
  }

  private cameraTarget(): CameraTarget {
    // Interpolated, like everything else the render side reads — the camera chasing
    // a position that itself steps at 60 Hz would still look stepped even though the
    // car and the avatar no longer do.
    const avatarPose = interpolatePose(this.previousAvatarPose, this.avatar, this.clock.alpha);
    const ridden = this.riddenVehicle();
    const riddenPose =
      ridden === null ? null : interpolatePose(ridden.previousPose, ridden.owned.state, this.clock.alpha);

    return handoffTarget({
      playerState: this.avatar.state,
      transitionRemainingSeconds: this.avatar.transitionRemainingSeconds,
      avatar: {
        positionM: avatarPose.positionM,
        velocityMs: this.avatar.velocityMs,
        altitudeM: avatarPose.altitudeM,
        facing: this.avatar.facing,
        vehicleWeight: 0,
        dynamics: null,
        screenYPx: this.groundY + localY({ ...avatarPose, altitudeM: avatarPose.altitudeM + AVATAR_CAMERA_CENTRE_M }),
      },
      // `null` on foot, same as no car to look at at all — `handoffTarget` already
      // falls back to the avatar in exactly that case.
      vehicle:
        ridden === null || riddenPose === null
          ? null
          : {
              positionM: riddenPose.positionM,
              velocityMs: ridden.owned.state.velocityMs,
              altitudeM: riddenPose.altitudeM,
              facing: ridden.owned.state.facing,
              vehicleWeight: 1,
              screenYPx:
                this.groundY +
                localY({ ...riddenPose, altitudeM: riddenPose.altitudeM + VEHICLE_CAMERA_CENTRE_M }),
              dynamics: {
                engineRpm: ridden.owned.state.engineRpm,
                redlineRpm: ridden.owned.baseModel.engine.redlineRpm,
                throttle: ridden.owned.state.effectiveThrottle,
                clutchEngagement: ridden.owned.state.clutchEngagement,
                slipRatio: ridden.owned.state.slipRatio,
                gear: ridden.owned.state.gear,
              },
            },
    });
  }

  /**
   * The generated fill for one chunk.
   *
   * A thin wrapper so `StreetView` needs no opinion about profiles, and so the chunk
   * index it asks for is the only thing that varies. `generateChunkFill` is pure and
   * memoises its own district marches, so a chunk that streams in twice costs the
   * second time roughly nothing.
   */
  private chunkFill(profile: Parameters<typeof generateChunkFill>[1], index: number): ChunkFill {
    return generateChunkFill(this.definition, profile, index);
  }

  /**
   * Bind the digit keys that force a time of day.
   *
   * Attached directly to Phaser's keyboard rather than going through `InputManager`,
   * because these are not player actions: they are not rebindable, they are not part of
   * the input frame the simulation consumes, and putting them in the binding table
   * would offer them for remapping onto a pedal. `bindings.ts` uses letters, arrows and
   * modifiers, so the digits collide with nothing.
   */
  private attachTimeKeys(): () => void {
    const keyboard = this.input.keyboard;
    if (keyboard === null || keyboard === undefined) return () => undefined;

    const onKeyDown = (event: KeyboardEvent): void => {
      // `event.key` rather than `code`, so the digit row and the numeric keypad both
      // work and a non-QWERTY layout still produces the digit it is printed with.
      const digit = Number(event.key);
      if (!Number.isInteger(digit)) return;

      /*
       * The key only names a destination. `render` is already calling `applyTimeState`
       * every frame, and the cursor eases there over `FORCED_TRANSITION_SECONDS` — so
       * there is deliberately no apply here, and adding one back would put a single
       * frame of the destination on screen before the transition started from where the
       * light actually was.
       */
      if (isRealTimeDigit(digit)) {
        this.timeOfDay.set(null);
        return;
      }
      const state = timeStateForDigit(digit);
      if (state === null) return;
      this.timeOfDay.set(state);
    };

    keyboard.on('keydown', onKeyDown);
    return () => keyboard.off('keydown', onKeyDown);
  }

  /**
   * The region's eight lighting keyframes, or a neutral daylight stand-in.
   *
   * The whole profile rather than one entry, because the light is now sampled *between*
   * two of them and `sampleLighting` wants both ends. No region in hand means full
   * daylight with the lamps off, so an area loaded on its own looks like an ordinary
   * afternoon rather than an unlit void — missing region data should cost the sky its
   * accuracy and nothing else.
   */
  private lightingProfile(): LightingProfile {
    const profile = this.region?.lightingProfile;
    if (profile !== undefined) return profile;
    const daylight: LightingProfileEntry = {
      ambientColour: '#ffffff',
      ambientIntensity: 1,
      worldLightColour: '#ffffff',
      worldLightIntensity: 1,
      artificialLightsOn: false,
    };
    return Object.fromEntries(TIME_STATES.map((state) => [state, daylight])) as LightingProfile;
  }

  /**
   * Move the day's cursor and redraw whatever the move actually changed.
   *
   * Called every frame rather than on a time-state edge, because the light is a position
   * on the day ring now and not one of eight values (`TimeOfDay`, `sampleLighting`).
   * Everything time-dependent still comes from this one place and from one
   * `LightingSample`: the sky, the cloud bank, every background panel's tint and
   * emissive level, and the street. Four places would be four chances for the sky and
   * the streetlights to disagree about the hour, which is exactly what invariant 6
   * exists to prevent.
   *
   * ## What "every frame" costs
   *
   * Almost nothing, because the two expensive things are gated on their own output
   * rather than on the clock:
   *
   * - **The sky** is a texture repaint, and the crossfade only has `SKY_BLEND_STEPS`
   *   distinct images per keyframe interval — finer than that is literally the same
   *   pixels. So it repaints on a step change, a few dozen times across a whole dusk.
   *   (It is also about eighty times cheaper than it was; see the fill in
   *   `rendering/sky-gradient.ts`.)
   * - **The street** is a walk over every object in every resident chunk, gated on the
   *   quantised ambient (`AMBIENT_QUANTUM`) so it runs when the colour has visibly
   *   moved and not when it has drifted a part in a thousand.
   *
   * Gating on the *output* rather than on a clock tick is the part worth keeping: two
   * keyframes that happen to share an ambient cost nothing to cross, and a forced jump
   * straight through several of them still only repaints when the light really moves.
   *
   * The background layers ride on the street’s gate rather than getting their own, even
   * though eight `setTint` calls would be cheap enough to make unconditionally. They
   * have to: the hills and the pavement in front of them are lit from the same quantised
   * colour, and letting one of the two update a step ahead of the other is a seam
   * between them for exactly one frame.
   */
  private applyTimeState(deltaSeconds: number, force = false): void {
    const phase = this.timeOfDay.advance(Date.now(), deltaSeconds);
    const sample = sampleLighting(this.lightingProfile(), phase);
    /*
     * Quantised once, here, and used by everything below — the street, the layers and
     * the clouds all take the same rounded colour. Rounding only the gate and tinting
     * with the exact value would let the street sit a step behind the hills it is
     * standing in front of.
     */
    const ambient = quantiseRgb(sample.ambient);
    const ambientTint = packTint(ambient);
    this.ambientVehicleTint = ambientTint;
    const lightsOn = sample.artificialLight > 0;
    this.lightsOn = lightsOn;

    const skyKey = `${phase.from}:${phase.to}:${skyBlendStep(phase.blend)}`;
    if (force || skyKey !== this.drawnSkyKey) {
      this.drawnSkyKey = skyKey;
      buildSkyTexture(this, { phase, horizonPx: this.skyHorizonPx() });
      // The canvas was repainted under the tile sprite, which caches its own pattern —
      // without this the sky keeps drawing whatever hour the scene started at.
      this.parallax.refreshLayerTexture('sky');
    }

    // The lamps' level is quantised too, on the same principle: a glow alpha a
    // thirty-second apart from the last one is not worth a walk over the district.
    const light = Math.round(sample.artificialLight * 32) / 32;
    this.artificialLight = light;
    const lightKey = `${ambientTint}:${light}`;
    if (!force && lightKey === this.drawnLightKey) return;
    this.drawnLightKey = lightKey;

    const cloudTint = packTint(quantiseRgb(sample.cloudTint));
    for (const view of this.parallax.layers) {
      const { id, factor } = view.layer;
      // The sky is its own gradient and the clouds carry their own per-hour colour;
      // neither wants the ambient multiply on top of what it already encodes.
      if (factor === 0) continue;
      if (id === 'clouds') {
        view.tile?.setTint(cloudTint);
        continue;
      }
      // The transmitter's beacon runs on its own blink clock (`updateBeacon`), not the
      // shared day/night gate every other emissive companion answers to.
      if (id === 'skyline_far_beacon') continue;
      // The sign's halo only ever shows through `updateSignGlow`'s pulse — the flat
      // day/night level would leave it permanently on top of the sign's own core.
      if (id === 'skyline_far_halo') continue;
      /*
       * Further layers take less of the ambient once it gets dark. The street has lamps
       * on it and the hills behind it have nothing, so lighting both by one number left
       * a hillside at midnight as bright as the pavement under a streetlight.
       */
      const shade = depthShadeFor(sample.entry, factor);
      this.parallax.setLayerTint(
        id,
        packTint({
          r: Math.round(ambient.r * shade),
          g: Math.round(ambient.g * shade),
          b: Math.round(ambient.b * shade),
        }),
      );
      // The sign's own glow runs on its own pulse clock (`updateSignGlow`), not the
      // flat day/night level every other emissive companion is set to.
      if (id !== 'skyline_far') this.parallax.setLayerEmissive(id, light);
    }

    this.street.setLighting(this.streamer.residentContents, {
      ambient: ambientTint,
      lightsOn,
      artificialLight: light,
    });
  }

  /**
   * Flash the Mt Lee transmitter's obstruction beacon.
   *
   * Called every frame, unlike everything else `applyTimeState` drives — a blink is
   * defined by never settling, so it cannot be gated behind "did the light change"
   * the way a tint or a texture repaint is. What keeps that cheap is that there is
   * exactly one of these in the region: one `Date.now()`-free arithmetic check and one
   * `setVisible` call, well under anything worth a change-guard.
   */
  private updateBeacon(elapsedSeconds: number): void {
    const emissive = this.parallax.view('skyline_far_beacon')?.emissive;
    if (emissive === null || emissive === undefined) return;
    emissive.setVisible(this.lightsOn && beaconLit(elapsedSeconds));
  }

  /**
   * Breathe the Hollywood Sign's own floodlighting.
   *
   * `signGlowPulse` is a slow continuous sine, not `glowAlpha`'s short stepped ladder —
   * a sign floodlit by old lamps drifts smoothly, and a fixture that visibly stair-steps
   * every fraction of a second reads as neon signage rather than floodlighting.
   *
   * The core stays at a flat `artificialLight` — the same fade in at dusk and out at
   * dawn every other emissive companion gets, and nothing more, so the sign never goes
   * dimmer than the hour already says it should. The halo is the whole of the breath:
   * `0` at its bottom, which is the core alone — smaller than the sign has ever read
   * before this — up to `1` at its peak, which sums with the core back into exactly the
   * fixed glow this pair replaces (`forgeRidgeFarGlowHalo` builds the two to add up with
   * nothing double-counted). The pixels lit at the top of a breath are a strict superset
   * of the pixels lit at the bottom of one, which is what makes it read as the glow
   * growing and shrinking rather than one fixed shape turned up and down.
   *
   * Called every frame for the same reason `updateBeacon` is: a pulse is defined by
   * never settling, so it cannot be gated behind "did the light change" the way a tint
   * or a texture repaint is.
   */
  private updateSignGlow(elapsedSeconds: number): void {
    const core = this.parallax.view('skyline_far')?.emissive;
    const halo = this.parallax.view('skyline_far_halo')?.emissive;

    if (core !== null && core !== undefined) {
      core.setVisible(this.artificialLight > 0).setAlpha(this.artificialLight);
    }
    if (halo !== null && halo !== undefined) {
      const level = this.artificialLight * signGlowPulse(elapsedSeconds);
      halo.setVisible(level > 0).setAlpha(level);
    }
  }

  private render(deltaSeconds: number): void {
    this.measureFrame();
    const inside = this.activeInterior !== null;
    const target = this.cameraTarget();
    this.camera.freeLook = this.freeLookLatched || this.freeLookHeld;
    const view = this.camera.update(target, deltaSeconds);
    const scrollX = inside ? this.interiorView.cameraScrollX(surfaceWidth()) : view.scrollX;

    /*
     * The main camera stays at the origin and every layer is positioned by hand. Phaser
     * would happily scroll for us, and it is not asked to: its scroll multiplies into
     * fractional positions, and the whole parallax chain exists to keep the one rounding
     * step at the end.
     */
    this.applyCameraView(inside ? null : view);
    const settings = getPlayerSettings();
    const screenView = inside ? { zoom: 1, viewX: 0, viewY: 0 } : view;
    const floorY = hudTopPx();
    const streaksEnabled = !inside && settings.speedStreaks;
    this.streaks.setVisible(streaksEnabled);
    this.streaks.update(
      streaksEnabled ? view.wind : 0,
      target.velocityMs,
      screenView,
      floorY,
      deltaSeconds,
    );
    this.vignette.setVisible(settings.vignette);
    const vignetteView = this.promptInOverlay ? { zoom: 1, viewX: 0, viewY: 0 } : screenView;
    this.vignette.update(vignetteView, floorY, inside ? 0 : view.wind, deltaSeconds);

    if (this.vehicleFoley !== null) {
      this.vehicleFoley.setMasterLevel(effectiveSfxGain(getPlayerSettings()));
      const shakeFactor = inside ? 0 : Math.min(1, Math.hypot(view.shakeX, view.shakeY) / 10);
      this.vehicleFoley.updateWind(
        inside ? 0 : view.wind,
        shakeFactor,
        target.velocityMs,
        inside,
        deltaSeconds,
      );
    }
    this.elapsedSeconds += deltaSeconds;
    /*
     * Every frame, because the light moves every frame now. It is not the per-second
     * poll it replaced with the guard taken off: `applyTimeState` advances the day's
     * cursor by this frame's delta and then does only the work the move actually
     * changed, which on most frames is eight tint writes. The region clock underneath it
     * is still read about once a second — `TimeOfDay` caches it, because resolving one
     * costs an `Intl` format and a solar solve.
     */
    this.applyTimeState(deltaSeconds);
    this.updateBeacon(this.elapsedSeconds);
    this.updateSignGlow(this.elapsedSeconds);
    this.parallax.update(scrollX, 0, this.elapsedSeconds);
    // Street furniture that moves: palm crowns swapping sway frames, marquee and lamp
    // glows stepping down their alpha ladder. Only the resident chunks, and only the
    // props inside them that actually have the artwork for it.
    this.street.animate(this.streamer.residentContents, this.elapsedSeconds, signalClock());
    this.watchSignals();

    /*
     * What a *moving* entity places itself against, as opposed to the static world.
     * Vertical scroll is not actually applied to the parallax above (it is always
     * called with `0`), so this carries `0` on that axis too rather than inventing an
     * offset nothing else respects. Indoors, the room camera does not move at all —
     * `targetX` equal to `scrollX` makes the relative rounding below collapse back to
     * an ordinary single snap, which is all a stationary camera ever needed.
     */
    const entityCamera: CameraSnapshot = inside
      ? { targetX: scrollX, targetY: 0, scrollX, scrollY: 0 }
      : { targetX: view.targetX, targetY: 0, scrollX: view.scrollX, scrollY: 0 };

    for (const layer of this.parallax.layers) {
      layer.container.setVisible(!inside);
      layer.tile?.setVisible(!inside);
    }
    for (const vehicle of this.vehicles) vehicle.view.setVisible(!inside);
    this.worldItems.setVisible(!inside);

    /*
     * Blended between the last two ticks rather than read off `this.avatar` outright,
     * for the same reason the car is: the simulation moves in 60 Hz steps and the
     * display does not, and drawing the latest tick's position verbatim holds the
     * avatar still for however many render frames land between ticks and then jumps
     * it — visibly stepped motion at any refresh rate above 60 Hz. Every field beside
     * position stays the current tick's — `state`, `facing` and `walkPhase` are not
     * positions and blending them would not mean anything.
     */
    const avatarPose = interpolatePose(this.previousAvatarPose, this.avatar, this.clock.alpha);
    const renderAvatar: AvatarSimState = { ...this.avatar, ...avatarPose };

    /*
     * A few milliseconds a frame for drawing avatar art. A new appearance appears at once
     * in its first frame and fills in over the next few; the budget is what keeps putting
     * on a new jacket from being a half-second hitch.
     */
    this.avatarArt.pump(AVATAR_ART_BUDGET_MS);
    // Lit by the street outside, and by nothing but the room's own light indoors.
    this.outdoorAvatar.setLighting(this.ambientVehicleTint);
    this.indoorAvatar.setLighting(0xffffff);

    if (inside) {
      /*
       * A room stands on the HUD exactly as the street does, fitted to its own floor
       * rather than to the street's surfaces: a garage two metres deep drawn on the
       * boulevard's six-lane ground row would sit with its floor halfway up the screen
       * and its ceiling off the top of it.
       */
      const room = this.interiorView.interior;
      this.interiorView.setView(
        scrollX,
        room === null ? this.groundY : groundScreenYFor(floorBand(room).bottomY),
      );
      this.indoorAvatar.update(renderAvatar, entityCamera, deltaSeconds);
      this.outdoorAvatar.update({ ...renderAvatar, state: PlayerState.Driving }, entityCamera);
    } else {
      const visible = this.camera.visibleRangeM(scrollX, view);
      this.streamer.update(visible.fromM, visible.toM, CHUNK_BUILD_BUDGET_MS);
      this.outdoorAvatar.update(renderAvatar, entityCamera, deltaSeconds);
      this.indoorAvatar.update({ ...renderAvatar, state: PlayerState.Driving }, entityCamera);
      this.seatOccupants();
      this.renderCars(entityCamera, deltaSeconds);
      /*
       * Last, and every frame. Depth *is* lateral position here, so a car changing lane
       * changes its depth continuously — and the container ignores depth entirely until
       * it is asked to sort.
       */
      this.parallax.sortByDepth('gameplay');
    }

    this.renderWorldItems(view, deltaSeconds);
    this.updateVehicleAudio(deltaSeconds);
    this.renderPrompt(deltaSeconds);

    // Run camera PostFX last so `gameplay.container` and every vehicle are in their final
    // frame positions for the pixel-exact occlusion-aware relative-speed vehicle mask.
    const ridden = isRiding(this.avatar.state) ? this.riddenVehicle() : null;
    const surface = renderSurface();
    const carFocusPos = localPositionOnCamera(
      { xM: target.positionM, lateralM: 0, altitudeM: target.altitudeM },
      entityCamera,
    );
    const maskVehicles =
      !inside && settings.motionBlur !== 'off'
        ? this.vehicles.map((vehicle) => {
            const sprite = vehicle.owned.build.model.sprite;
            return {
              container: vehicle.view.displayContainer,
              canvasWidth: sprite.canvasWidth,
              canvasHeight: sprite.canvasHeight,
              originX: sprite.origin.x,
              originY: sprite.origin.y,
              velocityMs: vehicle.owned.state.velocityMs,
              isFocused: ridden !== null && vehicle.id === ridden.id,
            };
          })
        : [];
    this.cameraPostFx.update({
      view: screenView,
      surfaceW: surface.width,
      surfaceH: surface.height,
      presentationScale: computePresentationScale(
        surface.displayWidth,
        surface.width,
        typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1,
      ),
      hudTopPx: floorY,
      horizonY: this.skyHorizonPx(),
      groundY: this.groundY,
      velocityMs: target.velocityMs,
      carFocusX: carFocusPos.x - scrollX,
      carFocusY: target.screenYPx ?? floorY * 0.75,
      motionBlur: settings.motionBlur,
      edgeSmoothing: settings.edgeSmoothing,
      carstasyActive:
        ridden !== null && this.shiftCoaching.isCarstasyActive(ridden.owned.state.carstasyRewardSeconds),
      inside,
      gameplayContainer: inside ? null : (this.parallax.view('gameplay')?.container ?? null),
      vehicles: maskVehicles,
    });
  }

  /**
   * Give the car the player is in a voice, and take it away again when they get out.
   *
   * The director is built lazily and rebuilt only when the *identity* of the driven car
   * changes, not when its build does — fitting an exhaust calls `rebuild`, which changes
   * the family gains while the loops keep playing. Tearing the loops down and starting
   * them again would click, which is the one thing the whole layered arrangement is
   * built to avoid.
   */
  private updateVehicleAudio(deltaSeconds: number): void {
    const ridden = isRiding(this.avatar.state) ? this.riddenVehicle() : null;

    if (ridden === null) {
      if (this.vehicleAudio !== null) {
        this.vehicleAudio.destroy();
        this.vehicleAudio = null;
        this.voicedVehicleId = null;
      }
      return;
    }

    if (this.voicedVehicleId !== ridden.id) {
      this.vehicleAudio?.destroy();
      this.vehicleAudio = new VehicleAudio(
        this,
        ridden.owned.build,
        powertrainCatalog as PowertrainAudioCatalog,
      );
      this.vehicleAudio.create();
      this.voicedVehicleId = ridden.id;
    } else {
      this.vehicleAudio?.rebuild(ridden.owned.build);
    }

    const skid = ridden.view.skidding;
    const events = this.pendingAudioEvents;
    this.pendingAudioEvents = {};
    const dirState = ridden.owned.state.direction;
    this.vehicleAudio?.update(
      {
        state: ridden.owned.state,
        telemetry: this.vehicleTelemetry,
        revLimiterLatched: ridden.owned.state.revLimiterLatched,
        ignitionCranking: ridden.owned.state.ignitionCranking,
        skidding: skid.front || skid.rear,
        handbrakeHeld: this.lastHandbrakeHeld,
        turnaroundActive:
          dirState.turnaroundArcRemainingSeconds > 0 ||
          dirState.turnaroundSlipRemainingSeconds > 0,
        local: true,
        events,
      },
      deltaSeconds,
    );
  }

  /**
   * Light the cars with the same ambient the street is using.
   *
   * Vehicles were not ambient-lit at all before this: a car drove through midnight at
   * full daylight brightness while every building around it darkened. Paint and ambient
   * are pre-multiplied inside the view, because an `Image` has one tint channel and the
   * two would otherwise overwrite each other.
   */
  private applyVehicleLighting(): void {
    const tint = this.ambientVehicleTint;
    for (const vehicle of this.vehicles) {
      vehicle.view.setLighting(tint);
      /*
       * Every lamp on a car runs off that car's own electrics, so all three ask the same
       * question first. They did not before, and it showed twice: switching the engine
       * off left the headlights burning, and every parked, empty car in the area lit up
       * at dusk along with the street lights — because `lightsOn` is a fact about the
       * *hour*, and nothing was asking whether the car it was being applied to had any
       * power. The hour decides whether you would want your headlights on; the car
       * decides whether it can oblige.
       */
      const powered = vehicle.owned.state.electricalOn;
      const headlightMode = resolveHeadlightMode(vehicle.headlightControl, powered, this.lightsOn);
      const partStates = vehicle.owned.vehicle.partStates;
      const headlightDamage = partStates?.headlight?.damage ?? 0;
      const taillightDamage = partStates?.taillight?.damage ?? 0;
      vehicle.view.setLights({
        headlights: headlightMode !== 'off',
        highBeams: headlightMode === 'high',
        brakeLights:
          powered && vehicle.owned.state.motionState === VehicleMotionState.Braking,
        underglow: powered,
        headlightIntensity: lampIntensityForDamage(headlightDamage),
        taillightIntensity: lampIntensityForDamage(taillightDamage),
      });
    }
  }

  /**
   * Draw whatever is lying in the street.
   *
   * Reconciled against the list rather than rebuilt, and placed through the same
   * camera-relative rounding every other moving thing uses — an item that rounded its
   * own position independently of the camera's would visibly shiver against a road that
   * did not.
   */
  private renderWorldItems(camera: CameraSnapshot, deltaSeconds: number): void {
    this.worldItems.advance(deltaSeconds);
    this.worldItems.sync(this.items);
    for (const item of this.items) {
      const at = localPositionOnCamera(
        { xM: item.positionM, lateralM: item.lateralM, altitudeM: 0 },
        camera,
      );
      /*
       * Bobbing out of phase with each other, seeded from the item's own sequence number
       * rather than from a random: two parts dropped together should not pulse in
       * lockstep, and nothing in this scene may be non-deterministic.
       */
      this.worldItems.place(item.id, at.x, at.y, depthFor(item.lateralM, DEPTH_BIAS.prop), item.droppedAtTick % 16);
    }
  }

  /**
   * Walk over something and it goes in the bag.
   *
   * Deliberately automatic rather than prompted. The interaction prompt already carries
   * boarding, doors and exits, and a fourth verb competing for the same key would make
   * standing next to a car with a bumper at your feet ambiguous. Picking things up by
   * walking over them is unambiguous, and a full bag says so out loud rather than
   * silently refusing.
   */
  private collectWorldItems(): void {
    if (isRiding(this.avatar.state)) return;

    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i] as WorldItem;
      if (Math.abs(item.positionM - this.avatar.positionM) > ITEM_PICKUP_RADIUS_M) continue;
      if (Math.abs(item.lateralM - this.avatar.lateralM) > ITEM_PICKUP_RADIUS_M) continue;

      const cooledState =
        item.partState !== undefined && hasPart(item.itemId)
          ? coolPartState(
              item.partState,
              getPart(item.itemId).slot,
              this.ambientTemperatureC(),
              this.clock.tick,
            )
          : item.partState;
      const result = PLAYER_INVENTORY.add(
        item.itemId,
        item.quantity,
        item.sourceVehicleModelId,
        cooledState,
      );
      if (result.added === 0) {
        this.overlay?.say('Your hands are full.');
        return;
      }
      if (result.overflow > 0) {
        item.quantity = result.overflow;
        this.overlay?.say(`Took what would fit of ${WorldItemView.describe(item)}`);
        return;
      }
      this.items.splice(i, 1);
      this.overlay?.say(`Picked up ${WorldItemView.describe(item)}`);
    }
  }

  /** Passively cool carried & dropped thermal parts toward the current area ambient temperature. */
  private coolStoredParts(): void {
    const ambientC = this.ambientTemperatureC();
    const tick = this.clock.tick;
    PLAYER_INVENTORY.coolParts(ambientC, tick);
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i]!;
      if (item.partState?.temperatureC === undefined || !hasPart(item.itemId)) continue;
      const cooled = coolPartState(item.partState, getPart(item.itemId).slot, ambientC, tick);
      if (cooled === item.partState) continue;
      if (hasNotablePartState(cooled, ambientC) && cooled !== undefined) {
        item.partState = cooled;
      } else {
        delete item.partState;
      }
    }
  }

  /** Put something on the ground where the player is standing. */
  private dropWorldItem(
    itemId: ItemId,
    quantity: number,
    sourceVehicleModelId?: VehicleModelId,
    partState?: PartState,
  ): void {
    const at = this.dropPosition();
    const preservedState = hasNotablePartState(partState, this.ambientTemperatureC())
      ? { ...partState! }
      : undefined;
    const dropped: WorldItem = {
      id: `world_item_${worldItemSequence++}`,
      itemId,
      kind: hasPart(itemId) ? 'part' : (getItem(itemId)?.kind ?? 'material'),
      quantity,
      areaId: this.definition.area.id,
      positionM: at.positionM,
      lateralM: at.lateralM,
      droppedAtTick: this.clock.tick,
      ...(sourceVehicleModelId !== undefined ? { sourceVehicleModelId } : {}),
      ...(preservedState !== undefined ? { partState: preservedState } : {}),
    };
    this.items.push(dropped);
  }

  /**
   * Where a dropped thing lands.
   *
   * A pace in front of the avatar rather than under it, so it does not immediately walk
   * back into the pickup radius and take the thing it just put down.
   */
  private dropPosition(): { positionM: number; lateralM: number } {
    const ahead = ITEM_PICKUP_RADIUS_M + 0.4;
    return {
      positionM: this.avatar.positionM + ahead * this.avatar.facing,
      lateralM: this.avatar.lateralM,
    };
  }

  /**
   * Put the player in the seat of the car they are riding in, and nobody in any other.
   *
   * Only once they are in: getting in and out are drawn standing, by the avatar view, and
   * the seated figure takes over when the door shuts. Drawn on the car's own canvas,
   * masked to its glass, because the glass is the only place an occupant can be seen.
   */
  private seatOccupants(): void {
    const riding = isRiding(this.avatar.state) ? this.avatar.vehicleId : null;
    for (const vehicle of this.vehicles) {
      if (vehicle.id !== riding) {
        vehicle.view.setOccupants([]);
        continue;
      }
      const role = this.avatar.seatRole === SeatRole.Passenger ? 'passenger' : 'driver';
      const glassKey = vehicle.view.glassTextureKey;
      const mask = glassKey === null ? null : opaqueMask(this, glassKey);
      const key = this.avatarArt.occupant(this.appearance, vehicle.view.model, role, mask);
      vehicle.view.setOccupants(key === null ? [] : [key]);
    }
  }

  private renderCars(camera: CameraSnapshot, deltaSeconds: number): void {
    this.applyVehicleLighting();
    const settings = getPlayerSettings();
    const lightingEnabled = settings.dynamicLighting !== 'off';
    const particlesEnabled = settings.particles;
    const cameraFx = settings.cameraEffects;
    const riddenId = isRiding(this.avatar.state) ? this.avatar.vehicleId : null;

    this.drivingVfx.update(deltaSeconds, particlesEnabled);

    if (this.pendingImpacts.length > 0) {
      for (const impact of this.pendingImpacts) {
        const pt = localPositionOnCamera(
          { xM: impact.xM, lateralM: impact.lateralM, altitudeM: impact.altitudeM },
          camera,
        );
        this.drivingVfx.triggerCollisionSparks(
          pt.x,
          pt.y - 24,
          impact.severity,
          depthFor(impact.lateralM, DEPTH_BIAS.effect),
          particlesEnabled,
          {
            isSide: impact.isSide,
            scrapeDirection: impact.scrapeDirection,
            scrapeSpeedMs: impact.scrapeSpeedMs,
          },
        );
      }
      this.pendingImpacts.length = 0;
    }

    for (const vehicle of this.vehicles) {
      // Blended between the last two ticks, same reasoning as the avatar above: a
      // car's own position steps at 60 Hz, and drawing it straight holds the car (and
      // the wheels, which are placed from this same point) still between ticks and
      // then jumps it, which reads as stuttering at any higher refresh rate.
      const pose = interpolatePose(vehicle.previousPose, vehicle.owned.state, this.clock.alpha);
      const at = localPositionOnCamera({ xM: pose.positionM, lateralM: pose.lateralM, altitudeM: pose.altitudeM }, camera);
      /*
       * The same point again with the altitude taken out: where the road is under the
       * car. The shadow is drawn there rather than under the car, which is the one thing
       * that makes it a mark on the tarmac instead of a decal on the sills — a car on a
       * ramp rises and the shadow stays down.
       */
      const ground = localPositionOnCamera(
        { xM: pose.positionM, lateralM: pose.lateralM, altitudeM: 0 },
        camera,
      );

      // Subtle rev-limiter jitter on the active vehicle.
      const isRiddenCar = vehicle.id === riddenId;
      let renderX = at.x;
      const renderY = at.y;
      if (cameraFx && isRiddenCar && vehicle.owned.state.revLimiterLatched) {
        renderX += Math.round((Math.random() - 0.5) * 2);
      }

      const carDepth = depthFor(vehicle.owned.state.lateralM, DEPTH_BIAS.entity);
      const groundDepth = depthFor(vehicle.owned.state.lateralM, DEPTH_BIAS.shadow);
      const effectDepth = depthFor(vehicle.owned.state.lateralM, DEPTH_BIAS.effect);

      /*
       * One call, one depth. Every layer of the car lives in the car's own container, so
       * the ten-deep budget between an entity and the effects above it is spent once
       * however many parts are bolted on — and the layers order themselves by insertion
       * rather than by competing for integers with the car in the next lane.
       */
      vehicle.view.render(
        renderX,
        renderY,
        carDepth,
        vehicle.owned.state.facing,
        { y: ground.y, depth: groundDepth },
      );

      // Dynamic headlamp cone, road illumination, brake glow, and exhaust flash anchor.
      const turn = vehicle.view.turnPose;
      this.drivingVfx.syncVehicleLight({
        id: vehicle.id,
        x: renderX,
        y: renderY + turn.bodyOffsetY,
        groundY: ground.y,
        carDepth,
        groundDepth,
        facing: turn.visualFacing,
        headlightBeam: vehicle.view.headlightBeamProfile,
        headlightTint: vehicle.view.headlightTint,
        taillightOffsetPx: vehicle.view.taillightOffsetPx,
        lights: vehicle.view.lightState,
        hasUnderglow: vehicle.view.hasUnderglow,
        ambientTint: this.ambientVehicleTint,
        lightingEnabled,
        particlesEnabled,
        yawLightFactor: turn.lightFactor,
        yawScaleX: turn.scaleX,
      });

      if (particlesEnabled) {
        const state = vehicle.owned.state;
        const dir = turn.visualFacing === -1 ? -1 : 1;

        // Brief natural-lit car afterimages while a Carstasy surge is active,
        // or a subtle 1–2 frame motion smear right across a whip-turn flip.
        const carstasyTrail =
          isRiddenCar &&
          this.shiftCoaching.isCarstasyActive(state.carstasyRewardSeconds) &&
          Math.abs(state.velocityMs) > 3;
        if (carstasyTrail) {
          this.drivingVfx.emitCarstasyAfterimage(
            renderX,
            renderY + vehicle.view.bodyDropPx + turn.bodyOffsetY,
            turn.visualFacing,
            carDepth,
            vehicle.view.afterimageLayers,
            deltaSeconds,
            turn.scaleX,
          );
        } else if (turn.smearActive) {
          this.drivingVfx.emitAfterimage(
            renderX,
            renderY + vehicle.view.bodyDropPx + turn.bodyOffsetY,
            turn.visualFacing,
            carDepth,
            vehicle.view.afterimageLayers,
            deltaSeconds,
            {
              intervalS: 0.025,
              lifeS: 0.1,
              startAlpha: 0.28,
              scaleX: turn.scaleX,
            },
          );
        }

        const wheelHalfSpanPx =
          metresToPixels(vehicle.owned.simModel.chassis.bodyLengthM / 3) * turn.scaleX;
        const speedPxS = state.velocityMs * PIXELS_PER_METER;
        if (vehicle.view.consumeTurnApexBurst() && Math.abs(state.velocityMs) > 2) {
          this.drivingVfx.triggerTyreSmokeBurst(
            renderX - wheelHalfSpanPx * dir,
            ground.y,
            speedPxS,
            effectDepth,
            3,
            this.ambientVehicleTint,
          );
          this.drivingVfx.triggerTyreSmokeBurst(
            renderX + wheelHalfSpanPx * dir,
            ground.y,
            speedPxS,
            effectDepth,
            2,
            this.ambientVehicleTint,
          );
        }
        const skid = vehicle.view.skidding;
        const drivenSlip = Math.abs(state.slipRatio) > 0.15 && Math.abs(state.wheelAngularVelocity) > 2;
        const handbrakeSlide = isRiddenCar && this.lastHandbrakeHeld && Math.abs(state.velocityMs) > 2;
        const turnScrub = turn.scrubIntensity > 0.25;

        if (skid.front || turnScrub || (drivenSlip && vehicle.owned.simModel.driveType !== 'rwd')) {
          this.drivingVfx.emitTyreSmoke(
            renderX + wheelHalfSpanPx * dir,
            ground.y,
            speedPxS,
            effectDepth,
            Math.max(
              turnScrub ? turn.scrubIntensity * 0.65 : 0,
              Math.min(1, Math.abs(state.slipRatio) + 0.3),
            ),
            deltaSeconds,
            this.ambientVehicleTint,
          );
        }
        if (
          skid.rear ||
          handbrakeSlide ||
          turnScrub ||
          (drivenSlip && vehicle.owned.simModel.driveType !== 'fwd')
        ) {
          this.drivingVfx.emitTyreSmoke(
            renderX - wheelHalfSpanPx * dir,
            ground.y,
            speedPxS,
            effectDepth,
            handbrakeSlide
              ? 0.85
              : Math.max(
                  turnScrub ? turn.scrubIntensity * 0.75 : 0,
                  Math.min(1, Math.abs(state.slipRatio) + 0.3),
                ),
            deltaSeconds,
            this.ambientVehicleTint,
          );
        }

        const overheatStart = vehicle.owned.simModel.thermal.engineDerateStartC;
        const overheatSeverity = Math.max(
          0,
          (state.engineTemperatureC - overheatStart) / 25,
          vehicle.owned.vehicle.damage.engine > 0.65
            ? (vehicle.owned.vehicle.damage.engine - 0.65) / 0.35
            : 0,
        );
        if (overheatSeverity > 0.05) {
          const bonnet = vehicle.view.bonnetOffsetPx;
          this.drivingVfx.emitBonnetSteam(
            renderX + bonnet.x * dir,
            renderY + bonnet.y,
            speedPxS,
            effectDepth,
            Math.min(1, overheatSeverity),
            deltaSeconds,
            this.ambientVehicleTint,
          );
        }
      }
    }
  }

  /** What pressing use would do, right now. */
  private renderPrompt(deltaSeconds: number): void {
    const riding = isRiding(this.avatar.state);
    this.overlay?.setDrivingContext(riding);
    // Keep an open Inventory/Tuning panel in sync when proximity, boarding, speed, or engine state changes.
    const strictCheck = this.checkVehicleWork(WORK_POLICY.outsideEngineOff);
    const outsideCheck = this.checkVehicleWork(WORK_POLICY.outsideAnyEngine);
    const cabinCheck = this.checkVehicleWork(WORK_POLICY.cabinOrOutside);
    const workSignature = `${this.describedVehicle()?.id ?? ''}|${strictCheck.ok ? '1' : strictCheck.reason}|${outsideCheck.ok ? '1' : outsideCheck.reason}|${cabinCheck.ok ? '1' : cabinCheck.reason}`;
    if (workSignature !== this.lastWorkSignature) {
      this.lastWorkSignature = workSignature;
      this.overlay?.vehicleChanged();
    }
    const vehicle = riding ? this.riddenVehicle() : null;
    const showExitPrompt = this.vehiclePrompt.update(
      riding && (vehicle?.owned.state.engineRunning ?? false),
      vehicle?.owned.state.velocityMs ?? 0,
      deltaSeconds,
    );

    if (isHudHiddenByPlayer()) {
      this.prompt.set(null, true);
      return;
    }

    if (riding) {
      // A stalled engine is the one thing more urgent than the door.
      if (!(vehicle?.owned.state.engineRunning ?? false)) {
        const gear = vehicle?.owned.state.gear ?? 0;
        const canStall = vehicle
          ? transmissionCanStall(vehicle.owned.simModel.transmission.type)
          : true;
        const engineDead = vehicle ? isEngineMalfunctioned(vehicle.owned.simModel.engine) : false;
        this.prompt.set(
          engineStartPrompt(
            START_KEY,
            gear,
            getPlayerSettings().transmissionMode,
            canStall,
            engineDead,
            USE_KEY,
          ),
        );
      } else {
        this.prompt.set(showExitPrompt ? exitPrompt(USE_KEY, 'CAR') : null);
      }
      this.prompt.update(deltaSeconds);
      return;
    }

    if (this.activeInterior !== null) {
      const door = doorInReach(this.activeInterior, this.avatar.positionM);
      this.prompt.set(door === null ? null : exitPrompt(USE_KEY, 'STREET'));
      this.prompt.update(deltaSeconds);
      return;
    }

    // Mid-animation there is nothing to offer, and a prompt that flickers through a
    // transition reads as a bug.
    if (this.avatar.state !== PlayerState.Idle && this.avatar.state !== PlayerState.Walking) {
      this.prompt.set(null);
      this.prompt.update(deltaSeconds);
      return;
    }

    const boarding = boardingPrompt(this.boardingOffer, USE_KEY);
    this.prompt.set(
      boarding ?? entrancePrompt(nearestEntrance(this.definition, this.avatar.positionM), USE_KEY),
    );
    this.prompt.update(deltaSeconds);
  }

  // -------------------------------------------------------------------------

  private registerDebug(): () => void {
    // Left column: world/pedestrian context. Ordered ahead of `core`'s FPS line (order
    // 50 in debug-overlay-scene.ts), so this survives first if the bar is too short for
    // both — the lane and chunk a player is standing in matter more than frame rate.
    const disposeWorld = registerDebugSection(
      'world',
      () => {
        const lane = laneAtPosition(this.definition, this.avatar.positionM, this.avatar.lateralM);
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
          labelled('PLACE', this.placeReadout()),
          labelled('PERF', this.perfReadout()),
          // 1-8 force a time state, 9 hands the clock back to the region (`time-of-day.ts`).
          labelled('TIME', this.timeOfDay.label(Date.now())),
          labelled('SIGNAL', this.signalReadout()),
        ];
      },
      5,
      'left',
    );

    // Centre column: the always-on driving HUD, gated on which vehicle (if any) the
    // avatar is actually in rather than on the F3 toggle.
    const disposeVehicleHud = registerVehicleHudSection({
      getState: () => this.describedVehicle()?.owned.state ?? null,
      getTelemetry: () => this.vehicleTelemetry,
      getModel: () => this.describedVehicle()?.owned.simModel ?? VEHICLE_SEDAN_001,
      getVehicleId: () => this.describedVehicle()?.id ?? null,
      getRiddenVehicleId: () => this.avatar.vehicleId,
      getAvatarState: () => this.avatar.state,
      getAvatarPositionM: () => this.avatar.positionM,
      getAvatarSpeedMs: () => this.avatar.velocityMs,
      getThrottleAxis: () => this.lastAppliedThrottle,
      getClutchAxis: () => this.lastAppliedClutch,
      getShiftUpFlashS: () => this.shiftUpFlashS,
      getShiftDownFlashS: () => this.shiftDownFlashS,
      getHeldShiftFeedback: () => this.shiftCoaching.currentFeedback,
      isCarstasyActive: () =>
        this.shiftCoaching.isCarstasyActive(
          this.describedVehicle()?.owned.state.carstasyRewardSeconds ?? 0,
        ),
      getHeadlightMode: () => this.vehicleHeadlightMode(this.describedVehicle()),
    });

    // Right column: tyre and steering detail, the same "which vehicle" gate as centre.
    const disposeVehicleTelemetry = registerVehicleTelemetrySection({
      getState: () => this.describedVehicle()?.owned.state ?? null,
      getVehicleId: () => this.describedVehicle()?.id ?? null,
      getRiddenVehicleId: () => this.avatar.vehicleId,
      getSteerAxis: () => this.lastAppliedSteer,
      getGripUtilisation: () => this.vehicleTelemetry?.gripUtilisation ?? 0,
      getLateralSpeedMs: () => this.vehicleTelemetry?.lateralSpeedMs ?? 0,
    });

    return () => {
      disposeWorld();
      disposeVehicleHud();
      disposeVehicleTelemetry();
    };
  }
}
