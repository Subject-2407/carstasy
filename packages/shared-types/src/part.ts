/**
 * The shape of a catalogue part.
 *
 * A part never contains logic and never contains a final statistic. It declares
 * **what it changes about a vehicle**, and one resolver in `@carstasy/game-data`
 * folds every fitted part into an effective `VehicleModel` that the physics package
 * then runs unchanged. That separation is the whole design:
 *
 * - the catalogue is data, so a new part is a data edit;
 * - the sim never learns what a turbo is, so `stepVehicle` stays a pure function of
 *   one model;
 * - and "what does this build actually do" has exactly one answer, computed in one
 *   place, which is what §46's warning against "simply summing arbitrary part
 *   bonuses" is asking for.
 *
 * ## How effects compose
 *
 * Three phases, in this fixed order, because they mean different things:
 *
 * 1. **Replace** — a part that *is* the component hands over the whole spec block.
 *    An engine is not a scaled version of the engine it displaces; a gearbox is not
 *    a scaled gearbox. At most one fitted part may replace any given block, and slots
 *    are visited in `PART_SLOTS` order so the result never depends on map insertion
 *    order.
 * 2. **Scale** — bolt-ons multiply. Every fitted part's scales for one quantity are
 *    multiplied together, which is commutative, so the fold is order-independent by
 *    construction rather than by convention.
 * 3. **Delta** — offsets are summed last, on top of the scaled value, for the
 *    quantities where "plus 400 rpm" is the honest description and "times 1.06" is
 *    not.
 *
 * Phases 2 and 3 are what let a clutch and a gearbox both act on `TransmissionSpec`
 * without fighting: the gearbox replaces the block, the clutch scales two fields of
 * whatever block ended up there.
 *
 * ## Mass is not an effect
 *
 * There is deliberately no mass entry in `PartEffects`. A part's `massKg` is its own
 * absolute mass, and the resolver computes the car's mass as its kerb mass plus the
 * difference between what is fitted and what the factory fitted. Every slot has a
 * stock part, so that difference is always well defined — and it is impossible to
 * double-count, which a "+12 kg" effect on a part that also replaces a 30 kg one is
 * not. Stripping the interior is a lighter part in the `interior_gutting` slot, not
 * a negative number.
 */

import type { LicenseId, PartId, Tick, VehicleModelId } from './ids.js';
import type {
  Aspiration,
  DriveType,
  FuelType,
  PanelMaterial,
  PartCategory,
  PartLabel,
  PartSlot,
  PartTier,
  TyreCompound,
  VehicleAudioFamily,
  VehicleSizeClass,
} from './enums.js';
import type {
  DifferentialSpec,
  EngineSpec,
  InductionSpec,
  NitrousSpec,
  PowertrainSpec,
  SetupRange,
  TransmissionSpec,
  TyreSpec,
} from './vehicle.js';

// ---------------------------------------------------------------------------
// Effects
// ---------------------------------------------------------------------------

/**
 * Whole spec blocks handed over by a part that *is* that component.
 *
 * Whole blocks rather than partials, on purpose. A 5.0 V8 shares nothing meaningful
 * with the 2.5 four it replaced — not its curve, not its inertia, not its redline —
 * and letting a part supply half a block invites a definition that is coherent only
 * against the engine it happened to be authored against.
 */
export interface PartReplacements {
  engine?: EngineSpec;
  powertrain?: PowertrainSpec;
  transmission?: TransmissionSpec;
  tyres?: TyreSpec;
  induction?: InductionSpec;
  differential?: DifferentialSpec;
  nitrous?: NitrousSpec;
  /** A drivetrain conversion (§19) — a major change with strict compatibility. */
  driveType?: DriveType;
}

/**
 * Multiplicative effects. `1` is "leaves it alone", and omitting a field means `1`.
 *
 * Every entry names a physical quantity rather than a stat, because a stat is a
 * consequence: nothing here says "acceleration", because acceleration is what falls
 * out of torque, mass, gearing and grip once the resolver is done.
 */
export interface PartScales {
  // Engine
  /** Multiplies the whole torque curve. Intakes, exhausts, headers and tunes. */
  engineTorque?: number;
  /** Lighter internals rev faster and are easier to stall. */
  engineInertia?: number;
  engineBraking?: number;
  /** Below `1` the throttle is sharper. */
  throttleResponseTime?: number;

  // Driveline
  clutchTorqueCapacity?: number;
  /** Below `1` the clutch grabs faster — quicker shifts, less forgiving launches. */
  clutchEngagementTime?: number;
  drivetrainEfficiency?: number;
  drivelineInertia?: number;
  /** Scales every forward ratio together. Below `1` is taller gearing. */
  gearRatios?: number;
  finalDrive?: number;

  // Tyres, wheels and brakes
  tyreGrip?: number;
  tyrePeakSlip?: number;
  tyreFalloffSharpness?: number;
  rollingResistance?: number;
  wheelInertia?: number;
  brakeTorque?: number;
  handbrakeTorque?: number;

  // Body
  dragArea?: number;
  /** How well the vehicle survives impacts. Carbon is light and brittle. */
  toughness?: number;

  // Energy
  energyCapacity?: number;
  /** Scales both efficiency figures together. */
  efficiency?: number;
  idleDraw?: number;

  // Heat
  engineHeatCapacity?: number;
  engineCooling?: number;
  brakeHeatCapacity?: number;
  brakeCooling?: number;
  /** Raises both fade thresholds. Race pads take far more heat before letting go. */
  brakeFadeThreshold?: number;
  tyreHeatCapacity?: number;
  tyreCooling?: number;
  /** Widens the tyre's usable temperature window. */
  tyreWindow?: number;

  /**
   * Widens or narrows the "Carstasy!" perfect-shift window.
   *
   * The one place a part is allowed to touch the signature mechanic, and it may only
   * change how *forgiving* the window is — never how much it pays out. A part that
   * increased the reward would be buying skill, which is the opposite of the point.
   */
  shiftWindow?: number;
}

/** Additive effects, applied last. Omitting a field means `0`. */
export interface PartDeltas {
  redlineRpm?: number;
  maxRpm?: number;
  idleRpm?: number;
  /** Downforce coefficient. Wings, splitters and diffusers. */
  downforceCoefficient?: number;
  /** Frontal drag area, m². Almost everything that makes downforce also costs this. */
  dragAreaM2?: number;
  centreOfGravityHeightM?: number;
  /** Shifts static weight toward the driven axle. `+0.02` is two percent forward. */
  drivenAxleWeightFraction?: number;
  /** Gauge boost, bar. A tune turning the wick up on an already-fitted turbo. */
  boostBar?: number;
  boostSpoolSeconds?: number;
  /** Passenger seats gained or lost. Interior gutting takes the back seats out. */
  passengerSeats?: number;
}

/**
 * Setup ranges unlocked by hardware.
 *
 * Ride height is the clearest case: how low the car can go is a property of the
 * suspension bolted to it, not a slider the player is free to drag. Declaring the
 * range on the part is what keeps that rule in data instead of in a UI condition.
 */
export interface PartSetupLimits {
  rideHeightM?: SetupRange;
  tyrePressureBar?: SetupRange;
  aeroBalance?: SetupRange;
  finalDriveTrim?: SetupRange;
}

/** Everything one part does to a vehicle. Every phase is optional. */
export interface PartEffects {
  replace?: PartReplacements;
  scale?: PartScales;
  delta?: PartDeltas;
  setupLimits?: PartSetupLimits;
  /** Clears the engine's factory electronic top-speed governor (e.g. aftermarket ECU tunes). */
  removeSpeedLimiter?: boolean;
}

// ---------------------------------------------------------------------------
// Compatibility
// ---------------------------------------------------------------------------

/**
 * What a part will and will not go on.
 *
 * Every field is a *restriction*, and omitting one means "no restriction on this
 * axis". Stated that way round because the common case — a set of tyres, a paint —
 * fits everything, and a scheme where the permissive case has to enumerate the world
 * rots the moment a new vehicle is added.
 *
 * §48's fuel matrix falls entirely out of `fuelTypes`: an exhaust lists petrol and
 * diesel, a motor controller lists electric, and the shop filter that never shows an
 * EV an exhaust is one predicate rather than a table someone has to maintain.
 */
export interface PartCompatibility {
  fuelTypes?: readonly FuelType[];
  /** Restricts by canvas class, which is what makes a sedan part fit every sedan. */
  sizeClasses?: readonly VehicleSizeClass[];
  /** Last resort: a part authored for one specific car. */
  modelIds?: readonly VehicleModelId[];
  driveTypes?: readonly DriveType[];
  /** An intercooler is meaningless without something forcing air through it. */
  aspirations?: readonly Aspiration[];
  /** Slots that must already hold a part of at least the given tier. */
  requires?: readonly PartRequirement[];
  /** Parts this one refuses to sit alongside, in any slot. */
  conflictsWith?: readonly PartId[];
  /** Gated behind a licence. */
  requiresLicense?: LicenseId;
}

export interface PartRequirement {
  slot: PartSlot;
  minTier: PartTier;
}

/** Why a part cannot be fitted. Ordered so the UI can show the first blocker. */
export const PartFitProblem = {
  WrongSlotForVehicle: 'wrong_slot_for_vehicle',
  /**
   * The vehicle does not accept a change in this part's group yet.
   *
   * Distinct from `WrongSlotForVehicle`, which means the car has no such mount at all.
   * This one means the mount is there and occupied by the factory item, and no
   * replacement for it has been drawn for *this* car. Told apart because the two want
   * different words in front of the player: one is "that doesn't go on this car", the
   * other is "not yet".
   */
  GroupNotModifiable: 'group_not_modifiable',
  IncompatibleFuelType: 'incompatible_fuel_type',
  IncompatibleSizeClass: 'incompatible_size_class',
  IncompatibleModel: 'incompatible_model',
  IncompatibleDriveType: 'incompatible_drive_type',
  IncompatibleAspiration: 'incompatible_aspiration',
  MissingRequirement: 'missing_requirement',
  Conflict: 'conflict',
  MissingLicense: 'missing_license',
} as const;
export type PartFitProblem = (typeof PartFitProblem)[keyof typeof PartFitProblem];

/** One reason a fit was refused, with enough detail to say so in words. */
export interface PartFitIssue {
  problem: PartFitProblem;
  /** Human-readable explanation, already phrased for the player. */
  message: string;
  /** The slot or part the problem is about, when there is one. */
  relatedSlot?: PartSlot;
  relatedPartId?: PartId;
}

// ---------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------

/**
 * How a part draws.
 *
 * There is no position here, and that is the payoff of the shared canvas contract
 *: every part sprite is authored on the *vehicle's* canvas at the
 * vehicle's origin, so composing it is adding an image at the same coordinates as
 * the body. The anchor names the attachment point the artist aligned to — it is what
 * the validator checks and what the prompt pack tells a generator, not a translate
 * the renderer applies.
 */
/**
 * A surface a fitted part can recolour without drawing anything.
 *
 * Two, and both exist because the alternative is a combinatorial catalogue. `body` is
 * every panel that takes the paint, so one colour repaints the whole car; `glass` is the
 * glazing, so one film suits whatever windows happen to be in it. Thirty-two colours and
 * five finishes is a hundred and sixty looks out of thirty-seven catalogue entries.
 */
export const TintChannel = {
  /** Every panel whose sprite says `tintable`. The car's colour. */
  Body: 'body',
  /** The glazing. A film colour, and how much of the cabin it lets through. */
  Glass: 'glass',
} as const;
export type TintChannel = (typeof TintChannel)[keyof typeof TintChannel];

/** What a fitted part contributes to one tint channel. */
export interface PartTintSpec {
  channel: TintChannel;
  /**
   * The palette entry the channel's layers are multiplied by.
   *
   * A palette id rather than a hex, for the same reason everything else in the game is:
   * the colour is data, the validator can check it exists, and a colour nobody put on
   * the palette cannot be referenced.
   */
  paletteId: string;
  /**
   * How opaque the channel's layers are drawn, `0..1`. Omitted leaves them as authored.
   *
   * Only the glass uses it, and it is the second of a film's two dials: the palette id
   * is the hue, this is how much of the cabin still shows through. Bodywork is opaque,
   * and a paint that changed that would be a hole in the car.
   */
  opacity?: number;
}

export interface PartSpriteSpec {
  /**
   * Variant name, not a finished asset id.
   *
   * The id is composed with whichever vehicle the part is fitted to —
   * `<model_id>_<slot>_<variant>` — because the same catalogue entry looks different
   * on different cars. A ducktail spoiler is one part the player buys once and one
   * shape on every car it fits, and baking a single asset id into the definition would
   * have meant either one spoiler that only suits one car, or a separate catalogue
   * entry per car for what is obviously the same thing.
   *
   * Draw order is deliberately **not** here. It is a property of the slot, and lives
   * once in `PART_SLOT_INFO` — a part that could choose its own layer could put a
   * bumper in front of a headlight.
   */
  variant: string;
  /** Attachment point on `VehicleSpriteSpec.attachmentPoints` this aligns to. */
  anchor: PartSlot;
  /** Whether the vehicle's paint tint applies. Chrome, rubber and glass say no. */
  tintable: boolean;
  /**
   * Which tint channel colours this layer, when it is not the paint.
   *
   * `tintable` is the `body` channel seen from the layer's side — "does the paint reach
   * this?" — and for a drawn panel that is the whole story. Glass is a second material
   * with dials of its own, a film colour and a darkness, that a player sets
   * independently of the body colour, so it needs a channel rather than a boolean.
   * `null` means the layer is drawn as authored.
   *
   * What *fills* a channel is a fitted part's `tint` (see `PartTintSpec`); this is the
   * other end of the same wire, naming which layers listen.
   *
   * The glazing sprite is drawn **neutral** for the same reason the bodywork ramp is
   * neutral: the tint is a multiply, so any colour left in the sprite is a ceiling the
   * tint can never get past. A blue-grey sheet tinted amber comes out olive.
   */
  tintChannel?: TintChannel | null;
  /**
   * The palette entry this layer's own tint channel multiplies by.
   *
   * A palette id rather than a number, for the same reason paint is: the colour is data,
   * the validator can check it exists, and a film nobody drew cannot be referenced.
   * Ignored unless `tintChannel` says there is a channel to tint.
   */
  tintPaletteId?: string;
  /**
   * How opaque this layer is drawn, `0..1`. Absent means fully opaque.
   *
   * Authored in the *file* would have been wrong twice: `PixelCanvas` holds binary
   * alpha on purpose, so that a generator cannot author an anti-aliased edge by
   * accident, and the opacity is one of the two things a glazing part exists to change.
   */
  opacity?: number;
  /**
   * Drawn additively and exempt from the ambient darkening.
   *
   * A lamp multiplied by the night it is pushing back is dimmest at midnight, which
   * is exactly backwards. Emissive layers must be declared, never inferred at tint
   * time from a skip-list somebody has to remember to update.
   */
  emissive: boolean;
  /**
   * Whether this layer covers stock artwork baked into the body sprite.
   *
   * The stock body draws its own exhaust tip, mirror and lamps. An aftermarket part
   * that does not fully cover what it replaces leaves the factory item poking out
   * from behind it, so this is declared and checked rather than hoped for.
   */
  coversStock: boolean;
}

/**
 * How a part sounds.
 *
 * A part never ships a finished vehicle sound. It names the layer family it speaks
 * through and how it colours it, and the audio director mixes the families into one
 * identity — which is what §42 means by "do not generate each sound independently".
 */
export interface PartAudioSpec {
  family: VehicleAudioFamily;
  /** Identity token folded into the vehicle's composed audio profile name. */
  profile: string;
  /**
   * Optional acoustic sample bank identifier (e.g. `'i4_25'`, `'i4_20'`, `'v6_35'`, `'v8_50'`).
   *
   * Lets any engine or sound-producing part declare its own sample bank directly in data
   * so vehicle audio comes from the fitted parts rather than the car chassis. When omitted,
   * the resolver falls back to the fitted engine's bank or powertrain token.
   */
  bankId?: string;
  /** Linear gain on that family. `1` leaves it where the base vehicle had it. */
  gain: number;
  /** Playback-rate bias on that family. Above `1` is brighter and busier. */
  pitchScale: number;
  /**
   * Low-pass corner for the family, Hz.
   *
   * The single most legible dial for exhaust character: a stock silencer is a low
   * corner, a straight-through system is a high one, and the difference is audible
   * without either of them being louder.
   */
  brightnessHz: number;
}

/**
 * Vehicle damage channel a part slot contributes to when fitted.
 *
 * Declared once per slot in `@carstasy/game-data` so wear routing, collision damage,
 * and swapping damaged parts stay completely data-driven without slot switch-lists.
 */
export type PartDamageSubsystem =
  | 'engine'
  | 'transmission'
  | 'brakes'
  | 'suspension'
  | 'tyres'
  | 'cosmetic'
  | 'headlight'
  | 'taillight';

/** Thermal subsystem a part slot physically owns when fitted. */
export type PartThermalSubsystem = 'engine' | 'brakes' | 'tyres';

/**
 * Longitudinal crash zone a part slot physically occupies on the vehicle.
 *
 * `'engine'` resolves dynamically from the vehicle's `powertrain.placement`
 * (`'front'`, `'mid'`, or `'rear'`). `'all'` covers components mounted across both
 * axles (suspension, brakes, tyres).
 */
export type PartImpactZone = 'front' | 'middle' | 'rear' | 'engine' | 'all';

/**
 * Per-side physical damage (`0..1`) for bilateral exterior parts that appear on both
 * flanks of a vehicle (doors, windows, side mirrors, side skirts, fenders, etc.).
 *
 * `left` and `right` are always in the vehicle's own reference frame (driver/passenger
 * side), independent of which way the sprite is currently facing on screen.
 */
export interface PartSideDamage {
  /** `0..1` damage on the vehicle's left flank. */
  left: number;
  /** `0..1` damage on the vehicle's right flank. */
  right: number;
}

/**
 * Mutable condition & thermal state carried by one physical part instance.
 *
 * Travels with the part everywhere it goes — bolted onto a vehicle (`Vehicle.partStates`),
 * carried in the player's bag (`InventoryEntry.partState`), or lying on the street
 * (`WorldItem.partState`). Swapping an engine, gearbox, clutch, brakes, suspension, tyres,
 * headlight, or body panel immediately applies that part's own condition and temperature
 * to the vehicle and preserves the displaced part's real state.
 */
export interface PartState {
  /** `0..1` physical wear/damage on this specific component (`0` = pristine, `1` = destroyed). */
  damage: number;
  /**
   * Optional per-side damage (`0..1`) for bilateral exterior slots (`Door`, `Window`,
   * `Mirror`, `SideSkirt`, etc.) so left-side and right-side impacts damage each flank
   * independently.
   */
  sideDamage?: PartSideDamage;
  /**
   * Physical component temperature in °C (for thermal slots: engine, brakes, tyres).
   * Omitted on non-thermal parts and on fresh parts sitting at ambient temperature.
   */
  temperatureC?: number;
  /**
   * Simulation tick at which `temperatureC` was last updated while off-vehicle (in bag
   * or on the ground), enabling deterministic passive cooling without a wall clock.
   */
  lastThermalTick?: Tick;
}

// ---------------------------------------------------------------------------
// The part
// ---------------------------------------------------------------------------

/**
 * One entry in the catalogue.
 *
 * `identity` is the fragment this part contributes to the vehicle's composed name
 * (§5) — "Twin Turbo", "6-Speed Close-Ratio" — and is deliberately shorter than
 * `displayName`, because the identity line has to stay readable when four parts
 * contribute to it and the shop list does not.
 */
export interface PartDefinition {
  id: PartId;
  slot: PartSlot;
  category: PartCategory;
  tier: PartTier;
  labels: readonly PartLabel[];
  identity: string;
  displayName: string;
  description: string;
  priceCredits: number;
  /**
   * Absolute mass of the component, kg.
   *
   * Absolute rather than a delta — see this module's header. It is also what the
   * inventory weighs when the part is in the player's hands rather than on a car.
   */
  massKg: number;
  effects: PartEffects;
  compatibility: PartCompatibility;
  sprite: PartSpriteSpec | null;
  audio: PartAudioSpec | null;
  /** Inventory/shop icon asset id. `null` only for parts with no item form. */
  iconAssetId: string | null;
  /**
   * Set on parts that recolour the car rather than adding anything to it.
   *
   * A paint colour and a window film have no artwork of their own: each is a colour and
   * a strength applied to panels that are already there. Its own field rather than a
   * `sprite` with the image left out, because a `PartSpriteSpec` is a *drawing* — it
   * carries a variant name and an attachment point, and both are meaningless for
   * something that never lands anywhere.
   *
   * Absent on every part that draws something. Follows `tyreCompound` and
   * `panelMaterial`: a field only the slots that need it carry.
   */
  tint?: PartTintSpec;
  /** Set on `tyre` parts. What decides wet, dirt and drift behaviour (§15). */
  tyreCompound?: TyreCompound;
  /** Set on panel parts. Drives the mass-versus-toughness trade (§12.2). */
  panelMaterial?: PanelMaterial;
  /**
   * Optional emitted light colour palette id (e.g. on aftermarket `headlight` bulb/lens
   * parts such as yellow JDM, warm halogen, or ice-blue xenon). Drives beam cone, lens
   * halo, and road reflection tint from one canonical palette entry.
   */
  lightColourPaletteId?: string;
}
