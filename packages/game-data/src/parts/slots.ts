/**
 * What each part slot *is*.
 *
 * The vocabulary lives in `@carstasy/shared-types`; this is the table that says what
 * a slot is called in the garage, which menu it appears under, and — for the slots
 * that draw — where its layer sits in the vehicle's sprite stack.
 *
 * It exists so that nothing else has to know. The garage builds its menu by grouping
 * this table, the renderer orders its layers by sorting it, and the shop decides
 * which tab a part belongs on by looking the part's slot up in it. Adding a slot is
 * an entry here plus a member of `PartSlot`, and every one of those consumers picks
 * it up without an edit.
 *
 * ## Why the layers are spaced
 *
 * `spriteLayer` orders the images *within one vehicle*, not against the rest of the
 * world. Every layer of a car lives in the car's own container, which carries a
 * single world depth, so the ten-deep budget between an entity and the effects above
 * it (`DEPTH_BIAS` in the client's world geometry) is spent once no matter how many
 * parts are fitted. Values are spaced by two so a future slot can slide between two
 * existing ones without renumbering the stack.
 *
 * Anything below `BODY_SPRITE_LAYER` draws *behind* the base body — a diffuser, a
 * splitter, an exhaust tip, underglow — so the body's silhouette wins wherever they
 * overlap, which is what makes a protruding part read as protruding rather than as
 * painted on.
 */

import { PART_SLOTS, PartSlot, PartSlotGroup } from '@carstasy/shared-types';
import type {
  PartCategory,
  PartDamageSubsystem,
  PartImpactZone,
  PartThermalSubsystem,
} from '@carstasy/shared-types';

/**
 * Where the base body sprite sits in the stack.
 *
 * Exported because the vehicle view draws the body itself — it is not a part, it is
 * what parts are bolted to — and it still has to be interleaved with everything that
 * is.
 */
export const BODY_SPRITE_LAYER = 20;

/*
 * Which garage menu a slot appears under.
 *
 * Re-exported rather than declared. It moved into `shared-types` when `VehicleModel`
 * gained `modifiableGroups` — a vehicle declares which groups it will accept a change
 * in, and the type of that field has to live where the model does. Two declarations of
 * the same vocabulary is exactly the second representation the architecture contract forbids.
 */
export { PartSlotGroup } from '@carstasy/shared-types';

export interface PartSlotInfo {
  slot: PartSlot;
  displayName: string;
  group: PartSlotGroup;
  /**
   * The category a part in this slot usually is.
   *
   * Advisory, not enforced: a slot's typical category is what the shop filters
   * default to, but a part declares its own — a lightweight carbon bonnet is a
   * hybrid in a slot most of whose occupants are cosmetic.
   */
  typicalCategory: PartCategory;
  /** Order within the vehicle's own sprite stack, or `null` when the slot never draws. */
  spriteLayer: number | null;
  /**
   * Whether every vehicle must have something here.
   *
   * A car without a gearbox is not a build, it is a bug — so those slots always carry
   * at least the factory item, and the garage refuses to leave them empty. A car
   * without a spoiler is just a car.
   *
   * **Panels are no longer required.** They were, while every car was cut the same way;
   * they stopped being when the Seiran turned out to have one `Widebody` flank and no
   * boot lid at all. Which panels a vehicle has is the vehicle's own business, declared
   * by its attachment points — requiring a slot globally would require every future
   * vehicle to have been drawn the same way as the first one.
   */
  required: boolean;
  /**
   * Vehicle damage channel this slot contributes to when fitted.
   * Omitted on slots that do not accumulate mechanical/cosmetic damage (e.g. paint colour, decals).
   */
  damageSubsystem?: PartDamageSubsystem;
  /**
   * Longitudinal crash zone this part physically occupies (`front`, `middle`, `rear`,
   * `engine` resolved from `powertrain.placement`, or `all` for both-axle running gear).
   */
  impactZone?: PartImpactZone;
  /**
   * True for exterior parts mounted on both flanks of the vehicle (doors, windows, side
   * mirrors, side skirts, fenders, etc.) that track independent left/right side damage.
   */
  bilateral?: boolean;
  /** Thermal subsystem whose physical temperature lives on this component (`engine`, `brakes`, `tyres`). */
  thermalSubsystem?: PartThermalSubsystem;
  /**
   * Newtonian passive cooling rate (`1/s`) toward ambient air while this part sits off-vehicle
   * (in inventory or on the ground). Omitted on non-thermal slots.
   */
  passiveCoolingPerSecond?: number;
  description: string;
}

const SLOT_INFO: Readonly<Record<PartSlot, PartSlotInfo>> = Object.freeze({
  // --- Structure and panels ------------------------------------------------
  [PartSlot.Chassis]: {
    slot: PartSlot.Chassis,
    displayName: 'Chassis',
    group: PartSlotGroup.Body,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'Mass, rigidity and how much of a crash the car walks away from.',
  },
  [PartSlot.FrontBumper]: {
    slot: PartSlot.FrontBumper,
    displayName: 'Front Bumper',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 24,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'front',
    description: 'The nose. An aggressive one moves air; all of them change the face.',
  },
  [PartSlot.RearBumper]: {
    slot: PartSlot.RearBumper,
    displayName: 'Rear Bumper',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 26,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'rear',
    description: 'The tail, and where a diffuser has something to bolt to.',
  },
  [PartSlot.SideSkirt]: {
    slot: PartSlot.SideSkirt,
    displayName: 'Side Skirts',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 22,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'Seals the air under the car. Looks lower even when it is not.',
  },
  [PartSlot.Hood]: {
    slot: PartSlot.Hood,
    displayName: 'Hood',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 32,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'front',
    description: 'Material decides mass and toughness; vents decide how hot it stays.',
  },
  [PartSlot.Roof]: {
    slot: PartSlot.Roof,
    displayName: 'Roof',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 34,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    description: 'The highest mass on the car, so the one that most moves its centre.',
  },
  [PartSlot.Fender]: {
    slot: PartSlot.Fender,
    displayName: 'Fenders',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 28,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'front',
    bilateral: true,
    description: 'What a wide wheel needs before it will fit under the arch.',
  },
  /*
   * Same layer as `Fender`, and that is the point: on a car whose flank is one pressing
   * the two are alternatives, not neighbours. A vehicle declares one or the other by
   * which attachment point it has.
   */
  [PartSlot.Widebody]: {
    slot: PartSlot.Widebody,
    displayName: 'Widebody',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 28,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'The whole flank, arch lips included. What a flare bulges out of.',
  },
  [PartSlot.Grille]: {
    slot: PartSlot.Grille,
    displayName: 'Grille',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 25,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'front',
    description: 'The front intake. Black on a red car, and how much air gets in.',
  },
  [PartSlot.Pillar]: {
    slot: PartSlot.Pillar,
    displayName: 'Pillars',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 35,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'Gloss black uprights and window frames. Not the painted surround.',
  },
  [PartSlot.Door]: {
    slot: PartSlot.Door,
    displayName: 'Doors',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 30,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'Heavy, and full of things a racer takes out.',
  },
  [PartSlot.RearQuarter]: {
    slot: PartSlot.RearQuarter,
    displayName: 'Rear Quarter',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 27,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'rear',
    bilateral: true,
    description: 'The wing over the back wheel, and the C-pillar that lands on it.',
  },
  [PartSlot.Boot]: {
    slot: PartSlot.Boot,
    displayName: 'Boot Lid',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 29,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'rear',
    description: 'The rear deck. Where a ducktail goes, and where weight comes off.',
  },
  [PartSlot.Rocker]: {
    slot: PartSlot.Rocker,
    displayName: 'Rocker',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 21,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'The sill between the arches — structure, not trim. A skirt bolts to it.',
  },
  [PartSlot.BodyKit]: {
    slot: PartSlot.BodyKit,
    displayName: 'Body Kit',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 36,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    description: 'A matched set, bought once. Resolves into the panels it replaces.',
  },
  [PartSlot.Spoiler]: {
    slot: PartSlot.Spoiler,
    displayName: 'Spoiler',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 48,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'rear',
    description: 'Rear downforce, bought with drag. Stability at the cost of top end.',
  },
  [PartSlot.FrontSplitter]: {
    slot: PartSlot.FrontSplitter,
    displayName: 'Front Splitter',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 12,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'front',
    description: 'Front downforce. Balances a big wing, and hates a high kerb.',
  },
  [PartSlot.RearDiffuser]: {
    slot: PartSlot.RearDiffuser,
    displayName: 'Rear Diffuser',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 10,
    required: false,
    damageSubsystem: 'cosmetic',
    impactZone: 'rear',
    description: 'Downforce with far less drag than a wing, and far less of it.',
  },
  [PartSlot.Mirror]: {
    slot: PartSlot.Mirror,
    displayName: 'Side Mirrors',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 46,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'Almost entirely a look. The cheapest change to a silhouette.',
  },
  [PartSlot.Seat]: {
    slot: PartSlot.Seat,
    displayName: 'Seats',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: null,
    required: true,
    description: 'A bucket saves real weight high up in the car.',
  },
  [PartSlot.Window]: {
    slot: PartSlot.Window,
    displayName: 'Windows',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 38,
    required: true,
    damageSubsystem: 'cosmetic',
    impactZone: 'middle',
    bilateral: true,
    description: 'Tint and material. Polycarbonate is light and scratches.',
  },
  [PartSlot.WindowTint]: {
    slot: PartSlot.WindowTint,
    displayName: 'Window Tint',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    /*
     * No layer of its own: a film is not a thing you can see the edge of, it is what
     * colour the glass already in the car is. It speaks to the `glass` tint channel and
     * the glazing layer wears the answer.
     */
    spriteLayer: null,
    required: false,
    description: 'A film over whatever glass is fitted. Hue and darkness, bought together.',
  },
  [PartSlot.Headlight]: {
    slot: PartSlot.Headlight,
    displayName: 'Headlights',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 62,
    required: true,
    damageSubsystem: 'headlight',
    impactZone: 'front',
    description: 'Colour and throw. The lens lights over the housing, day or night.',
  },
  [PartSlot.Taillight]: {
    slot: PartSlot.Taillight,
    displayName: 'Tail Lights',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 60,
    required: true,
    damageSubsystem: 'taillight',
    impactZone: 'rear',
    description: 'What the car behind sees of your braking.',
  },
  [PartSlot.Decal]: {
    slot: PartSlot.Decal,
    displayName: 'Decals',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 40,
    required: false,
    description: 'Stripes, numbers, liveries. No effect but recognition.',
  },
  [PartSlot.Neon]: {
    slot: PartSlot.Neon,
    displayName: 'Underglow',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 0,
    required: false,
    description: 'Drawn behind the car so the glow spills onto the road, not the sill.',
  },
  [PartSlot.BrakeCaliper]: {
    slot: PartSlot.BrakeCaliper,
    displayName: 'Brake Calipers',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: 44,
    required: false,
    description: 'A few pixels of colour inside the rim, and everybody notices.',
  },
  [PartSlot.Accessory]: {
    slot: PartSlot.Accessory,
    displayName: 'Accessories',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 50,
    required: false,
    description: 'Roll cages, guards, racks. Weight and toughness, or utility.',
  },
  [PartSlot.InteriorGutting]: {
    slot: PartSlot.InteriorGutting,
    displayName: 'Interior',
    group: PartSlotGroup.Body,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'How much of the car you kept. Weight, traded for seats and comfort.',
  },
  [PartSlot.Paint]: {
    slot: PartSlot.Paint,
    displayName: 'Finish',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    spriteLayer: null,
    required: true,
    description: 'Gloss, matte, metallic, pearl or chrome. How the colour is laid on.',
  },
  [PartSlot.PaintColour]: {
    slot: PartSlot.PaintColour,
    displayName: 'Colour',
    group: PartSlotGroup.Body,
    typicalCategory: 'cosmetic',
    /*
     * No layer, for the same reason the finish has none: a colour is not drawn, it is a
     * runtime tint on every panel that takes the paint. It speaks to the `body` channel
     * and the whole silhouette wears the answer at once, which is what keeps a repaint
     * from being a hundred and sixty copies of the artwork.
     */
    spriteLayer: null,
    required: true,
    description: 'What colour the car is. A tint on the neutral bodywork, never a repaint.',
  },
  [PartSlot.Wheel]: {
    slot: PartSlot.Wheel,
    displayName: 'Wheels',
    group: PartSlotGroup.Body,
    typicalCategory: 'hybrid',
    spriteLayer: 42,
    required: true,
    description: 'Rim and rubber as one sprite. Unsprung mass you can see.',
  },

  // --- Powertrain and running gear -----------------------------------------
  [PartSlot.Engine]: {
    slot: PartSlot.Engine,
    displayName: 'Engine',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    damageSubsystem: 'engine',
    impactZone: 'engine',
    thermalSubsystem: 'engine',
    passiveCoolingPerSecond: 0.008,
    description: 'The torque curve itself, and half of what the car sounds like.',
  },
  [PartSlot.Intake]: {
    slot: PartSlot.Intake,
    displayName: 'Intake',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'Airflow and throttle response, and the induction noise with it.',
  },
  [PartSlot.Exhaust]: {
    slot: PartSlot.Exhaust,
    displayName: 'Exhaust',
    group: PartSlotGroup.Performance,
    typicalCategory: 'hybrid',
    spriteLayer: 14,
    required: true,
    description: 'Backpressure, weight, and the loudest decision on the car.',
  },
  [PartSlot.Headers]: {
    slot: PartSlot.Headers,
    displayName: 'Headers',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'Where in the rev range the exhaust actually helps.',
  },
  [PartSlot.Ecu]: {
    slot: PartSlot.Ecu,
    displayName: 'ECU / Tune',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'The cheapest power on the car, and the easiest to overcook.',
  },
  [PartSlot.ForcedInduction]: {
    slot: PartSlot.ForcedInduction,
    displayName: 'Forced Induction',
    group: PartSlotGroup.Performance,
    typicalCategory: 'hybrid',
    spriteLayer: 33,
    required: false,
    description: 'Boost, and the wait for it. Empty on a naturally aspirated car.',
  },
  [PartSlot.Intercooler]: {
    slot: PartSlot.Intercooler,
    displayName: 'Intercooler',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: false,
    description: 'Keeps boost making power on the fourth lap as well as the first.',
  },
  [PartSlot.FuelSystem]: {
    slot: PartSlot.FuelSystem,
    displayName: 'Fuel System',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'Injectors, pump and lines as one thing. What caps your power.',
  },
  [PartSlot.EngineInternals]: {
    slot: PartSlot.EngineInternals,
    displayName: 'Engine Internals',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    damageSubsystem: 'engine',
    impactZone: 'engine',
    description: 'Pistons, rods and crank. What the engine will survive.',
  },
  [PartSlot.Clutch]: {
    slot: PartSlot.Clutch,
    displayName: 'Clutch',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    damageSubsystem: 'transmission',
    impactZone: 'engine',
    description: 'How much torque holds and how quickly. The manual mechanic, in a part.',
  },
  [PartSlot.Gearbox]: {
    slot: PartSlot.Gearbox,
    displayName: 'Gearbox',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    damageSubsystem: 'transmission',
    impactZone: 'engine',
    description: 'Ratios, and therefore where every shift leaves the engine.',
  },
  [PartSlot.Differential]: {
    slot: PartSlot.Differential,
    displayName: 'Differential',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'How much of the grip under the driven axle reaches the road.',
  },
  [PartSlot.Drivetrain]: {
    slot: PartSlot.Drivetrain,
    displayName: 'Drivetrain',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    description: 'Which wheels are driven. A conversion, not an upgrade.',
  },
  [PartSlot.Suspension]: {
    slot: PartSlot.Suspension,
    displayName: 'Suspension',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    damageSubsystem: 'suspension',
    impactZone: 'all',
    description: 'Stiffness, and how low the car is allowed to go.',
  },
  [PartSlot.Brakes]: {
    slot: PartSlot.Brakes,
    displayName: 'Brakes',
    group: PartSlotGroup.Performance,
    typicalCategory: 'hybrid',
    spriteLayer: 43,
    required: true,
    damageSubsystem: 'brakes',
    impactZone: 'all',
    thermalSubsystem: 'brakes',
    passiveCoolingPerSecond: 0.022,
    description: 'Stopping force, and how many stops before it goes away.',
  },
  [PartSlot.Tyre]: {
    slot: PartSlot.Tyre,
    displayName: 'Tyres',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: true,
    damageSubsystem: 'tyres',
    impactZone: 'all',
    thermalSubsystem: 'tyres',
    passiveCoolingPerSecond: 0.018,
    description: 'Compound, not tier. The one part with no universally right answer.',
  },
  [PartSlot.Nitrous]: {
    slot: PartSlot.Nitrous,
    displayName: 'Nitrous',
    group: PartSlotGroup.Performance,
    typicalCategory: 'performance',
    spriteLayer: null,
    required: false,
    description: 'The only part whose advantage runs out, which makes timing it a skill.',
  },
});

/**
 * Look up a slot. Throws rather than returning undefined: an unknown slot is a bug,
 * and the same discipline `getVehicleModel` and `getVehicleBrand` already keep.
 */
export function getPartSlotInfo(slot: PartSlot): PartSlotInfo {
  const info = SLOT_INFO[slot];
  if (info === undefined) {
    throw new Error(`Unknown part slot "${slot}". Known slots: ${PART_SLOTS.join(', ')}`);
  }
  return info;
}

/** Every slot's metadata, in `PART_SLOTS` order. */
export const PART_SLOT_INFO: readonly PartSlotInfo[] = Object.freeze(
  PART_SLOTS.map((slot) => SLOT_INFO[slot]),
);

/** The slots in one garage menu group, in declaration order. */
export function partSlotsInGroup(group: PartSlotGroup): readonly PartSlot[] {
  return PART_SLOT_INFO.filter((info) => info.group === group).map((info) => info.slot);
}

/**
 * Slots that draw, ordered back to front, with the base body interleaved.
 *
 * `null` marks where the body sprite itself goes. The vehicle view walks this list
 * once and adds an image per entry, which is the entire layering algorithm — there is
 * no per-slot special case anywhere in the renderer.
 */
export const VEHICLE_SPRITE_STACK: readonly (PartSlot | null)[] = Object.freeze(
  [
    ...PART_SLOT_INFO.filter((info) => info.spriteLayer !== null).map((info) => ({
      slot: info.slot as PartSlot | null,
      layer: info.spriteLayer as number,
    })),
    { slot: null, layer: BODY_SPRITE_LAYER },
  ]
    .sort((a, b) => a.layer - b.layer)
    .map((entry) => entry.slot),
);

/** Slots a vehicle must never leave empty. */
export const REQUIRED_PART_SLOTS: readonly PartSlot[] = Object.freeze(
  PART_SLOT_INFO.filter((info) => info.required).map((info) => info.slot),
);

/** Display names for the five part tiers. */
export const PART_TIER_NAMES: Readonly<Record<1 | 2 | 3 | 4 | 5, string>> = Object.freeze({
  1: 'Stock',
  2: 'Street',
  3: 'Sport',
  4: 'Race',
  5: 'Extreme',
});
