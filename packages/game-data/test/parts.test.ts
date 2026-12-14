/**
 * The catalogue, and the resolver that folds it into a car.
 *
 * Two kinds of assertion here, and the second kind is the interesting one. The first is
 * ordinary integrity — ids, labels, slots, stock loadouts — and it exists because a
 * hundred and sixty hand-authored entries drift.
 *
 * The second is **design**. §7A says there must be no universally best build, and that
 * is a property of the *data*, not of the code: a T5 part that is better than a T4 at
 * everything satisfies every type in the system and quietly ruins the game. So the rules
 * that make the catalogue interesting are checked here, where breaking one fails a build
 * rather than being noticed by a player three months later.
 */

import { describe, expect, it } from 'vitest';
import {
  PART_CATALOGUE,
  PART_SLOT_INFO,
  REQUIRED_PART_SLOTS,
  VEHICLE_SEDAN_001,
  VEHICLE_SPRITE_STACK,
  checkPartFit,
  clampSetup,
  composeEngineIdentity,
  coolPartState,
  createInitialPartStates,
  deriveVehicleDamageFromParts,
  fitPart,
  getPart,
  lampIntensityForDamage,
  partConditionLabel,
  partsForSlot,
  removePart,
  repairPartStates,
  resolveSetupLimits,
  resolveVehicleBuild,
  validatePartCatalogue,
} from '../src/index.js';
import {
  addToInventory,
  coolInventoryEntries,
  getItem,
  inventoryMassKg,
  removeFromInventory,
} from '../src/items.js';
import { getPaletteColour } from '../src/palette.js';

const stock = resolveVehicleBuild(VEHICLE_SEDAN_001);

describe('catalogue integrity', () => {
  it('has no problems at all', () => {
    // The validator reports every problem rather than the first; print them if it fails.
    expect(validatePartCatalogue()).toEqual([]);
  });

  it('offers something for every required slot', () => {
    for (const slot of REQUIRED_PART_SLOTS) {
      expect(partsForSlot(slot).length, slot).toBeGreaterThan(0);
    }
  });

  it('draws every slot exactly once, in a stable order, with the body among them', () => {
    // The renderer walks this list and adds one image per entry. A slot appearing twice
    // would draw a part twice; the body missing would draw a car with no car in it.
    const drawn = VEHICLE_SPRITE_STACK.filter((slot) => slot !== null);
    expect(new Set(drawn).size).toBe(drawn.length);
    expect(VEHICLE_SPRITE_STACK).toContain(null);
    expect(drawn.length).toBe(PART_SLOT_INFO.filter((info) => info.spriteLayer !== null).length);
  });
});

describe("the Seiran's body lock is about artwork, not the menu", () => {
  /*
   * `VEHICLE_SEDAN_001.modifiableGroups` shuts the whole `body` garage group, because
   * every drawn panel on this car is cut from one reference and no aftermarket cut
   * exists yet. That rule used to be checked against the *group label*, which happened
   * to also cover paint colour, window tint, the finish, the chassis, the seats and the
   * interior — none of which draw a panel, so none of them could possibly be the thing
   * the lock exists to catch. Regressing this means a colour or a tint the player has
   * bought and paid for silently refuses to fit.
   */
  it.each([
    'part_paint_colour_scarlet',
    'part_window_tint_bronze_medium',
    'part_paint_matte',
    'part_chassis_lightweight',
    'part_seat_bucket',
    'part_interior_gutting_stripped',
  ])('lets %s fit despite the body lock', (partId) => {
    expect(checkPartFit(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts, getPart(partId))).toEqual(
      [],
    );
  });

  it.each(['part_front_bumper_street', 'part_spoiler_gt_wing', 'part_headlight_led'])(
    'still refuses %s, which is a panel with no art for this car',
    (partId) => {
      const issues = checkPartFit(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts, getPart(partId));
      expect(issues.some((issue) => issue.problem === 'group_not_modifiable')).toBe(true);
    },
  );
});

describe('recolouring a car', () => {
  const colours = partsForSlot('paint_colour');
  const films = partsForSlot('window_tint');

  it('offers a colour in every family and a film in every hue', () => {
    // Not a count for its own sake: the point of splitting colour from finish was that
    // the two multiply, and a catalogue with three colours in it would not have been
    // worth the second slot.
    expect(colours.length).toBeGreaterThanOrEqual(24);
    expect(new Set(colours.map((part) => getPaletteColour(part.tint!.paletteId).ramp)).size)
      .toBeGreaterThanOrEqual(6);
    expect(films.length).toBeGreaterThanOrEqual(9);
  });

  it('never draws anything', () => {
    /*
     * The whole mechanism in one assertion. A colour and a film recolour layers that are
     * already there; the moment one of them carries a sprite it is a second copy of the
     * artwork, which is the thing the design specification exists to prevent.
     */
    for (const part of [...colours, ...films]) {
      expect(part.sprite, part.id).toBeNull();
      expect(part.tint, part.id).toBeDefined();
    }
  });

  it('paints the car whatever colour is fitted', () => {
    const red = getPart('part_paint_colour_scarlet');
    const built = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, red),
    );
    expect(built.paintPaletteId).toBe(red.tint?.paletteId);
    expect(built.paintPaletteId).not.toBe(stock.paintPaletteId);
  });

  it('leaves the finish alone when the colour changes, and the other way round', () => {
    /*
     * The reason there are two slots. A hundred and sixty looks out of thirty-seven
     * entries only works if the two are genuinely independent — if choosing matte cost
     * you your colour, the split would be an inconvenience rather than a multiplication.
     */
    let fitted = fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_paint_colour_teal'));
    fitted = fitPart(fitted, getPart('part_paint_matte'));
    const built = resolveVehicleBuild(VEHICLE_SEDAN_001, fitted);

    expect(built.paintPaletteId).toBe(getPart('part_paint_colour_teal').tint?.paletteId);
    expect(built.fitted.paint).toBe('part_paint_matte');
  });

  it('tints whatever glass is in the car, not one particular sheet', () => {
    /*
     * Why the film is its own slot. Folded into `window` it would have needed a part for
     * every material times every colour times every level, and "bronze tint" and
     * "polycarbonate" would have been mutually exclusive for no reason anybody could
     * defend.
     */
    const film = getPart('part_window_tint_bronze_limo');
    for (const glass of ['part_window_stock', 'part_window_polycarbonate']) {
      let fitted = fitPart(VEHICLE_SEDAN_001.stockParts, getPart(glass));
      fitted = fitPart(fitted, film);
      const glazing = resolveVehicleBuild(VEHICLE_SEDAN_001, fitted).spriteLayers.find(
        (layer) => layer.tintChannel === 'glass',
      );
      expect(glazing?.tintPaletteId, glass).toBe(film.tint?.paletteId);
      expect(glazing?.opacity, glass).toBe(film.tint?.opacity);
    }
  });

  it('goes back to the factory glass when the film comes off', () => {
    const stockGlazing = stock.spriteLayers.find((layer) => layer.tintChannel === 'glass');
    const fitted = fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_window_tint_ruby_light'));
    const tinted = resolveVehicleBuild(VEHICLE_SEDAN_001, fitted);
    expect(tinted.spriteLayers.find((l) => l.tintChannel === 'glass')?.tintPaletteId).not.toBe(
      stockGlazing?.tintPaletteId,
    );

    const stripped = resolveVehicleBuild(VEHICLE_SEDAN_001, removePart(fitted, 'window_tint').fitted);
    expect(stripped.spriteLayers.find((l) => l.tintChannel === 'glass')?.tintPaletteId).toBe(
      stockGlazing?.tintPaletteId,
    );
  });

  it('gets darker as the film gets darker', () => {
    // The two dials move together: a limo film is a darker hue *and* lets less of the
    // cabin through, and a level that got darker on one dial and lighter on the other
    // would read as a different colour rather than as a darker one.
    const levels = ['light', 'medium', 'limo'].map((level) =>
      getPart(`part_window_tint_smoke_${level}`),
    );
    for (let i = 1; i < levels.length; i++) {
      const previous = getPaletteColour(levels[i - 1]!.tint!.paletteId);
      const current = getPaletteColour(levels[i]!.tint!.paletteId);
      expect(current.r + current.g + current.b).toBeLessThan(previous.r + previous.g + previous.b);
      expect(levels[i]!.tint!.opacity!).toBeGreaterThan(levels[i - 1]!.tint!.opacity!);
    }
  });
});

describe('no universally best build (§7A)', () => {
  it('gives every T3-and-above part a downside as well as a gain', () => {
    /*
     * The single most important assertion in the repository's data layer. "Higher tier is
     * always better" is the one thing §7A forbids outright, and it is invisible to every
     * type in the system — a part with nothing but gains compiles perfectly.
     *
     * A downside is any of: costing something a scale reduces, adding something a delta
     * makes worse, or simply weighing more than the factory item it displaces.
     */
    const worseWhenLower = new Set([
      'engineTorque', 'clutchTorqueCapacity', 'drivetrainEfficiency', 'tyreGrip',
      'brakeTorque', 'handbrakeTorque', 'toughness', 'energyCapacity', 'efficiency',
      'engineCooling', 'brakeCooling', 'brakeFadeThreshold', 'brakeHeatCapacity',
      'engineHeatCapacity', 'tyreHeatCapacity', 'tyreCooling', 'tyreWindow', 'shiftWindow',
      'tyrePeakSlip', 'engineBraking',
    ]);
    const worseWhenHigher = new Set([
      'rollingResistance', 'wheelInertia', 'drivelineInertia', 'engineInertia',
      'throttleResponseTime', 'clutchEngagementTime', 'dragArea', 'idleDraw',
    ]);

    for (const part of PART_CATALOGUE) {
      if (part.tier < 3) continue;

      const scale = part.effects.scale ?? {};
      const delta = part.effects.delta ?? {};
      const stockPart = VEHICLE_SEDAN_001.stockParts[part.slot];
      const stockMass = stockPart === undefined ? 0 : getPart(stockPart).massKg;

      const hasScaleCost = Object.entries(scale).some(
        ([key, value]) =>
          typeof value === 'number' &&
          ((worseWhenLower.has(key) && value < 1) || (worseWhenHigher.has(key) && value > 1)),
      );
      const hasDeltaCost =
        (delta.dragAreaM2 ?? 0) > 0 ||
        (delta.centreOfGravityHeightM ?? 0) > 0 ||
        (delta.passengerSeats ?? 0) < 0 ||
        (delta.idleRpm ?? 0) > 0;
      const heavier = stockMass > 0 && part.massKg > stockMass;
      // Replacing a whole block is its own kind of trade: an engine, a gearbox or a tyre
      // is a different envelope rather than a strictly larger one, and the balance of it
      // is in the numbers the block itself carries.
      const replaces = part.effects.replace !== undefined;

      expect(
        hasScaleCost || hasDeltaCost || heavier || replaces,
        `${part.id} (T${part.tier}) has no downside`,
      ).toBe(true);
    }
  });

  it('makes downforce cost drag, every time', () => {
    // Aero is the clearest trade in the game and the easiest to author wrongly. A part
    // that made grip out of nothing would be free speed, which is exactly the shape §7A
    // forbids — except a diffuser, whose whole point is a better ratio, not a free one.
    for (const part of PART_CATALOGUE) {
      const downforce = part.effects.delta?.downforceCoefficient ?? 0;
      if (downforce <= 0) continue;
      /*
       * Skirts are the documented exception. They make downforce by *sealing* the air
       * under the car rather than by turning it, so they reduce drag at the same time —
       * ground effect really is the cheapest downforce there is. What they pay instead is
       * ground clearance, which is why the rule for them is a toughness cost rather than
       * a drag one.
       */
      if (part.slot === 'side_skirt') {
        expect(part.effects.scale?.toughness ?? 1, `${part.id} seals for free`).toBeLessThan(1);
        continue;
      }
      const drag = part.effects.delta?.dragAreaM2 ?? 0;
      expect(drag, `${part.id} adds downforce for free`).toBeGreaterThan(0);
    }
  });

  it('never lets a part pay out more for a Carstasy shift', () => {
    // A part may make the window easier to *find* and never more rewarding to hit; buying
    // the payout would be buying skill.
    for (const part of PART_CATALOGUE) {
      const effects = part.effects as { scale?: Record<string, number> };
      expect(effects.scale?.torqueRecoveryFraction, part.id).toBeUndefined();
    }
  });
});

describe('resolving a build', () => {
  it('leaves a stock car exactly as its model describes it', () => {
    // Stock parts carry no effects, so the fold must be the identity — otherwise every
    // derived figure in the game is wrong from the moment a car is created.
    expect(stock.model.chassis.massKg).toBe(VEHICLE_SEDAN_001.chassis.massKg);
    expect(stock.model.engine.redlineRpm).toBe(VEHICLE_SEDAN_001.engine.redlineRpm);
    expect(stock.model.transmission.forwardRatios).toEqual(
      VEHICLE_SEDAN_001.transmission.forwardRatios,
    );
    expect(stock.model.ratings).toEqual(VEHICLE_SEDAN_001.ratings);
  });

  it('does not depend on the order the parts were fitted in', () => {
    /*
     * The property the whole fold is built around. Scales multiply and deltas sum, both
     * commutative, and replacements are visited in `PART_SLOTS` order — so two clients
     * handed the same configuration produce the same model, which is what lets the
     * result be handed to a simulation that has to agree across a network.
     */
    const a = fitPart(fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_exhaust_sport')), getPart('part_intake_cold_air'));
    const b = fitPart(fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_intake_cold_air')), getPart('part_exhaust_sport'));
    expect(resolveVehicleBuild(VEHICLE_SEDAN_001, a).model).toEqual(
      resolveVehicleBuild(VEHICLE_SEDAN_001, b).model,
    );
  });

  it('counts mass as the difference from the factory, never twice', () => {
    const carbon = getPart('part_hood_carbon');
    const factory = getPart('part_hood_stock');
    const built = resolveVehicleBuild(VEHICLE_SEDAN_001, fitPart(VEHICLE_SEDAN_001.stockParts, carbon));
    expect(built.model.chassis.massKg).toBeCloseTo(
      VEHICLE_SEDAN_001.chassis.massKg - (factory.massKg - carbon.massKg),
      6,
    );
  });

  it('re-rates the car when the parts change it', () => {
    // The garage screen stops lying only because the ratings are derived from the fitted
    // spec rather than stored beside it.
    const fitted = fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_engine_5_0_v8'));
    const built = resolveVehicleBuild(VEHICLE_SEDAN_001, fitted);
    expect(built.model.chassis.massKg).toBeGreaterThan(stock.model.chassis.massKg);
    expect(built.model.ratings).not.toEqual(stock.model.ratings);
  });

  it('does not let the biggest engine win on a front-drive chassis (§7A)', () => {
    /*
     * The catalogue's sharpest anti-meta claim, checked rather than asserted in a comment.
     * The V8 makes a hundred and eighty newton-metres more than the V6 and *launches
     * worse* on this car, because it sits behind the front axle line and takes weight off
     * the wheels that have to put the power down. Two engines, two right answers, and
     * which is right depends on the chassis — which is exactly the shape §7A asks for.
     *
     * If this ever inverts, either the weight distribution has drifted or somebody has
     * quietly made the V8 a straight upgrade, and both are worth failing a build over.
     */
    const v6 = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_engine_3_5_v6')),
    );
    const v8 = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_engine_5_0_v8')),
    );

    const peak = (build: typeof v6): number =>
      Math.max(...build.model.engine.torqueCurve.map((point) => point.torqueNm));
    expect(peak(v8)).toBeGreaterThan(peak(v6));
    expect(v6.model.ratings.acceleration).toBeGreaterThan(v8.model.ratings.acceleration);

    /*
     * And the other half of the V8's story: it revs four hundred lower than the engine it
     * replaced, so on a gear-limited short-ratio box it runs out of road speed *earlier*
     * than the factory four despite making over twice the torque. Buying it without matching
     * the gearing leaves speed on the table — the "sweet spot depends on what else you did"
     * shape §7A.2 asks for.
     */
    const closeStock = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_gearbox_close_ratio')),
    );
    const closeV8 = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(
        fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_gearbox_close_ratio')),
        getPart('part_engine_5_0_v8'),
      ),
    );
    expect(closeV8.model.ratings.topSpeed).toBeLessThan(closeStock.model.ratings.topSpeed);
  });

  it('reflects forced induction in top-speed and power ratings', () => {
    const withTurbo = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(
        fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_fuel_system_uprated_pump')),
        getPart('part_forced_induction_turbo_small'),
      ),
    );
    expect(withTurbo.model.ratings.topSpeed).toBeGreaterThanOrEqual(stock.model.ratings.topSpeed);
    // On an AWD conversion where launch is not traction-limited at stock power, adding
    // boost genuinely increases the acceleration rating rather than penalising it for weight.
    const awdNa = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_drivetrain_awd')),
    );
    const awdTurbo = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(
        fitPart(
          fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_drivetrain_awd')),
          getPart('part_fuel_system_uprated_pump'),
        ),
        getPart('part_forced_induction_turbo_small'),
      ),
    );
    expect(awdTurbo.model.ratings.acceleration).toBeGreaterThan(awdNa.model.ratings.acceleration);
  });

  it('unlocks finalDriveTrim on upgrade gearboxes so a V8 can be re-geared for top speed', () => {
    const v8SportBox = fitPart(
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_engine_5_0_v8')),
      getPart('part_gearbox_sport'),
    );
    const stockTrim = resolveVehicleBuild(VEHICLE_SEDAN_001, v8SportBox);
    expect(stockTrim.setupLimits.finalDriveTrim.min).toBeLessThan(1);
    expect(stockTrim.setupLimits.finalDriveTrim.max).toBeGreaterThan(1);

    const taller = resolveVehicleBuild(VEHICLE_SEDAN_001, v8SportBox, {
      ...VEHICLE_SEDAN_001.defaultSetup,
      finalDriveTrim: stockTrim.setupLimits.finalDriveTrim.min,
    });
    expect(taller.model.ratings.topSpeed).toBeGreaterThan(stockTrim.model.ratings.topSpeed);
  });

  it('recomputes the optimal Carstasy RPM fraction when the powertrain changes', () => {
    const v8 = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_engine_5_0_v8')),
    );
    expect(v8.model.carstasy.optimalRpmFraction).toBeGreaterThan(0.55);
    expect(
      v8.model.carstasy.optimalRpmFraction + v8.model.carstasy.rpmToleranceFraction,
    ).toBeLessThan(1);
  });

  it('composes the engine identity from what is fitted', () => {
    expect(composeEngineIdentity(VEHICLE_SEDAN_001.powertrain)).toBe('2.5L I4');
    expect(
      composeEngineIdentity({ ...VEHICLE_SEDAN_001.powertrain, layout: 'v', cylinderCount: 8, displacementLitres: 5, aspiration: 'twin_turbo' }),
    ).toBe('5.0L Twin-Turbo V8');
    expect(
      composeEngineIdentity({ ...VEHICLE_SEDAN_001.powertrain, layout: 'motor', cylinderCount: 0, displacementLitres: 0 }),
    ).toBe('Electric Motor');
  });

  it('has no base body layer, because the panels are the car', () => {
    /*
     * The regression that matters most in this file. A vehicle used to resolve to a
     * whole-car sprite with parts layered over it, which is why a fitted bumper read as
     * a sticker on a car that already had one. Every layer now belongs to a slot; a
     * `null` slot would mean the base body had come back.
     */
    for (const layer of stock.spriteLayers) expect(layer.slot).not.toBeNull();
  });

  it('resolves every body panel, so the car has no holes in it', () => {
    /*
     * The Seiran's own cut, which is not the same as the first car's. Its flank is one
     * `widebody` pressing rather than a wing and a quarter, its rear deck belongs to the
     * roof, and its sill, boot lip and rear valance are panels rather than details drawn
     * into a body sprite. `fender`, `rear_quarter`, `boot` and `rocker` are still in the
     * vocabulary for a car cut that way; this car does not have them.
     */
    const drawn = new Set(stock.spriteLayers.map((layer) => layer.slot));
    for (const slot of [
      'front_bumper',
      'grille',
      'rear_bumper',
      'rear_diffuser',
      'side_skirt',
      'widebody',
      'door',
      'roof',
      'pillar',
      'window',
      'hood',
      'spoiler',
    ] as const) {
      expect(drawn.has(slot), slot).toBe(true);
    }
  });

  it('keeps the underglow behind the bodywork and the spoiler in front of it', () => {
    const layers = stock.spriteLayers;
    const at = (slot: string): number => layers.findIndex((layer) => layer.slot === slot);
    // Layer numbers, not list position, are the contract — but the sort must honour them.
    expect(at('side_skirt')).toBeLessThan(at('hood'));
    expect(at('door')).toBeLessThan(at('roof'));
  });
});

describe('fitting rules', () => {
  it('lets a turbocharged car buy an intercooler, and a stock one not', () => {
    /*
     * Reported from play: the shop refused every intercooler on a car that was visibly
     * wearing a twin-turbo.
     *
     * A forced-induction part replaces the `induction` block and deliberately nothing
     * else — one that restated `PowertrainSpec` would assert a displacement and a
     * cylinder count it was never told, and would turn a V8 into a 2.5 litre four. But
     * `powertrain.aspiration` is what this check reads, so with the kind of induction
     * declared only there, fitting a turbo changed nothing it could see.
     *
     * `resolveVehicleBuild` now derives aspiration from the resolved induction, which
     * fixes the naming at the same time — the two had the same cause.
     */
    const cooler = getPart('part_intercooler_street');
    expect(checkPartFit(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts, cooler).length).toBeGreaterThan(0);

    const turbocharged = fitPart(
      VEHICLE_SEDAN_001.stockParts,
      getPart('part_forced_induction_twin_turbo'),
    );
    expect(checkPartFit(VEHICLE_SEDAN_001, turbocharged, cooler)).toEqual([]);
  });

  it('renames the engine after what is actually forcing air through it', () => {
    const build = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_forced_induction_twin_turbo')),
    );
    expect(build.model.powertrain.aspiration).toBe('twin_turbo');
    expect(build.identity).toContain('Twin-Turbo');
    // And the displacement and layout it was never told are untouched.
    expect(build.model.powertrain.displacementLitres).toBe(
      VEHICLE_SEDAN_001.powertrain.displacementLitres,
    );
    expect(build.model.powertrain.cylinderCount).toBe(VEHICLE_SEDAN_001.powertrain.cylinderCount);
  });

  it('refuses a part whose supporting hardware is missing, and says what is missing', () => {
    const issues = checkPartFit(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts, getPart('part_ecu_race_tune'));
    expect(issues.length).toBeGreaterThan(0);
    expect(issues.every((issue) => issue.message.length > 0)).toBe(true);
    expect(issues.some((issue) => issue.problem === 'missing_requirement')).toBe(true);
  });

  it('accepts the same part once the requirement is met', () => {
    let fitted = fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_fuel_system_sport_injectors'));
    fitted = fitPart(fitted, getPart('part_engine_internals_forged'));
    expect(checkPartFit(VEHICLE_SEDAN_001, fitted, getPart('part_ecu_race_tune'))).toEqual([]);
  });

  it('will not empty a slot the car cannot do without', () => {
    const result = removePart(VEHICLE_SEDAN_001.stockParts, 'gearbox');
    expect(result.removed).toBeNull();
    expect(result.fitted).toBe(VEHICLE_SEDAN_001.stockParts);
  });

  it('hands back what came off a slot the car can', () => {
    const fitted = fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_spoiler_ducktail'));
    const result = removePart(fitted, 'spoiler');
    expect(result.removed).toBe('part_spoiler_ducktail');
    expect(result.fitted.spoiler).toBeUndefined();
  });
});

describe('setup', () => {
  it('takes its ride-height range from the fitted suspension, not from the UI', () => {
    const stockLimits = resolveSetupLimits(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts);
    const coilovers = resolveSetupLimits(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_suspension_coilover')),
    );
    expect(coilovers.rideHeightM.min).toBeLessThan(stockLimits.rideHeightM.min);
  });

  it('pins the differential slider shut until an adjustable diff is fitted', () => {
    const stockLimits = resolveSetupLimits(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts);
    expect(stockLimits.differentialLock.max).toBe(stockLimits.differentialLock.min);

    const adjustable = resolveSetupLimits(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_differential_adjustable_lsd')),
    );
    expect(adjustable.differentialLock.max).toBeGreaterThan(adjustable.differentialLock.min);
  });

  it('clamps a setup nobody could actually run', () => {
    const limits = resolveSetupLimits(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts);
    const clamped = clampSetup({ ...VEHICLE_SEDAN_001.defaultSetup, rideHeightM: 0.01 }, limits);
    expect(clamped.rideHeightM).toBe(limits.rideHeightM.min);
  });

  it('lowering the car drops its centre of gravity and cleans up its drag', () => {
    const lowered = resolveVehicleBuild(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts, {
      ...VEHICLE_SEDAN_001.defaultSetup,
      rideHeightM: 0.12,
    });
    expect(lowered.model.chassis.centreOfGravityHeightM).toBeLessThan(
      stock.model.chassis.centreOfGravityHeightM,
    );
    expect(lowered.model.chassis.dragAreaM2).toBeLessThan(stock.model.chassis.dragAreaM2);
  });
});

describe('the bag', () => {
  it('gives every part an item form without anybody authoring one', () => {
    const turbo = getPart('part_forced_induction_turbo_small');
    const item = getItem(turbo.id);
    expect(item).not.toBeNull();
    expect(item?.massKg).toBe(turbo.massKg);
    // Parts never stack: two turbos are not interchangeable once one has been run.
    expect(item?.maxStack).toBe(1);
  });

  it('refuses what will not fit rather than destroying it', () => {
    const gearbox = getPart('part_gearbox_race');
    const result = addToInventory([], gearbox.id, 1, gearbox.massKg - 1);
    expect(result.added).toBe(0);
    expect(result.overflow).toBe(1);
    expect(result.entries).toEqual([]);
  });

  it('stacks consumables up to their limit and then starts a new line', () => {
    const result = addToInventory([], 'item_coolant_bottle', 6, 1000);
    expect(result.added).toBe(6);
    // maxStack is 4, so six is a full stack and a partial one.
    expect(result.entries).toHaveLength(2);
    expect(inventoryMassKg(result.entries)).toBeCloseTo(6 * 2.2, 6);
  });

  it('drops empty lines rather than leaving them at zero', () => {
    const filled = addToInventory([], 'item_fuel_can', 2, 1000).entries;
    const emptied = removeFromInventory(filled, 'item_fuel_can', 2);
    expect(emptied.removed).toBe(2);
    expect(emptied.entries).toEqual([]);
  });

  it('keeps an unknown id rather than losing the whole bag over it', () => {
    expect(getItem('part_from_a_newer_build')).toBeNull();
    expect(inventoryMassKg([{ itemId: 'part_from_a_newer_build', kind: 'part', quantity: 1 }])).toBe(0);
  });
});

describe('modular audio resolution', () => {
  it('activates optional families (turbo, nitrous) when hardware is fitted instead of multiplying by zero', () => {
    const stock = resolveVehicleBuild(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts);
    const stockTurbo = stock.audio.find((entry) => entry.family === 'turbo');
    expect(stockTurbo?.gain).toBe(0);

    const turboBuild = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(
        fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_fuel_system_uprated_pump')),
        getPart('part_forced_induction_turbo_small'),
      ),
    );
    const activeTurbo = turboBuild.audio.find((entry) => entry.family === 'turbo');
    expect(activeTurbo?.gain).toBeGreaterThan(0.5);
    expect(activeTurbo?.pitchScale).toBeGreaterThan(1);
  });

  it('keeps the lowest brightness corner in the exhaust gas path and opens up on aftermarket systems', () => {
    const stock = resolveVehicleBuild(VEHICLE_SEDAN_001, VEHICLE_SEDAN_001.stockParts);
    const stockExhaust = stock.audio.find((entry) => entry.family === 'exhaust');
    expect(stockExhaust?.brightnessHz).toBe(1900);

    // Titanium behind the stock cast-iron log is capped at the manifold's 5200 Hz corner.
    const titaniumOnly = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_exhaust_titanium')),
    );
    expect(titaniumOnly.audio.find((entry) => entry.family === 'exhaust')?.brightnessHz).toBe(5200);

    // Adding race headers frees the path up to the titanium silencer's 8600 Hz corner.
    const sportBuild = resolveVehicleBuild(
      VEHICLE_SEDAN_001,
      fitPart(
        fitPart(VEHICLE_SEDAN_001.stockParts, getPart('part_exhaust_titanium')),
        getPart('part_headers_equal_length_race'),
      ),
    );
    const sportExhaust = sportBuild.audio.find((entry) => entry.family === 'exhaust');
    expect(sportExhaust?.brightnessHz).toBe(8600);
    expect(sportExhaust?.gain).toBeGreaterThan(stockExhaust?.gain ?? 0);
    // Preserves BOTH exhaust and header profile tokens instead of overwriting the exhaust profile.
    expect(sportExhaust?.profiles).toEqual(['titanium', 'equal_length']);
  });

  it('resolves distinct part-owned audio banks for every engine in the catalogue', () => {
    const cases: readonly [string, string][] = [
      ['part_engine_stock', 'i4_25'],
      ['part_engine_2_0_turbo_four', 'i4_20'],
      ['part_engine_3_5_v6', 'v6_35'],
      ['part_engine_5_0_v8', 'v8_50'],
    ];
    for (const [partId, expectedBank] of cases) {
      const built = resolveVehicleBuild(
        VEHICLE_SEDAN_001,
        fitPart(VEHICLE_SEDAN_001.stockParts, getPart(partId)),
      );
      const engine = built.audio.find((entry) => entry.family === 'engine');
      const exhaust = built.audio.find((entry) => entry.family === 'exhaust');
      const intake = built.audio.find((entry) => entry.family === 'intake');
      expect(engine?.bankId, partId).toBe(expectedBank);
      expect(exhaust?.bankId, partId).toBe(expectedBank);
      expect(intake?.bankId, partId).toBe(expectedBank);
    }
  });
});

describe('per-part condition and passive thermal cooling', () => {
  it('derives vehicle subsystem damage directly from fitted parts and updates on repair', () => {
    const fitted = VEHICLE_SEDAN_001.stockParts;
    const states = {
      ...createInitialPartStates(fitted),
      engine: { damage: 0.6 },
      clutch: { damage: 0.45 },
      gearbox: { damage: 0.1 },
      headlight: { damage: 0.75 },
    };
    const damage = deriveVehicleDamageFromParts(fitted, states);
    expect(damage.engine).toBeCloseTo(0.6);
    // Transmission takes worst of fitted clutch & gearbox.
    expect(damage.transmission).toBeCloseTo(0.45);
    expect(damage.brokenLights).toEqual(['headlight']);

    // Roadside repair kit heals mechanical parts, leaves broken lamps until full repair.
    const patched = deriveVehicleDamageFromParts(fitted, repairPartStates(fitted, states, 0.3));
    expect(patched.engine).toBeCloseTo(0.3);
    expect(patched.transmission).toBeCloseTo(0.15);
    expect(patched.brokenLights).toEqual(['headlight']);

    // Full garage repair clears everything including lamps.
    const full = deriveVehicleDamageFromParts(fitted, repairPartStates(fitted, states, 1));
    expect(full.engine).toBe(0);
    expect(full.transmission).toBe(0);
    expect(full.brokenLights).toEqual([]);
  });

  it('passively cools hot off-vehicle parts toward ambient without overshooting', () => {
    const hot = { damage: 0.25, temperatureC: 112, lastThermalTick: 0 };
    const after30s = coolPartState(hot, 'engine', 20, 60 * 30);
    expect(after30s?.temperatureC).toBeDefined();
    expect(after30s!.temperatureC!).toBeLessThan(112);
    expect(after30s!.temperatureC!).toBeGreaterThan(20);
    expect(after30s?.damage).toBe(0.25);

    // After a long idle period it settles cleanly at ambient (temperature cleared, damage kept).
    const afterHours = coolPartState(hot, 'engine', 20, 60 * 3600);
    expect(afterHours?.temperatureC).toBeUndefined();
    expect(afterHours?.damage).toBe(0.25);
  });

  it('keeps individual part states separate in inventory and removes the targeted entry', () => {
    const worn = { damage: 0.62, temperatureC: 98, lastThermalTick: 0 };
    const bag1 = addToInventory([], 'part_engine_stock', 1, 1000, 'vehicle_sedan_001', worn).entries;
    const bag2 = addToInventory(bag1, 'part_engine_stock', 1, 1000, 'vehicle_sedan_001').entries;
    expect(bag2).toHaveLength(2);
    expect(bag2[0]?.partState?.damage).toBeCloseTo(0.62);
    expect(bag2[1]?.partState).toBeUndefined();

    // Selecting entry index 1 removes the brand-new copy and leaves the worn one intact.
    const removedFresh = removeFromInventory(bag2, 'part_engine_stock', 1, undefined, 1);
    expect(removedFresh.removed).toBe(1);
    expect(removedFresh.removedEntry?.partState).toBeUndefined();
    expect(removedFresh.entries).toHaveLength(1);
    expect(removedFresh.entries[0]?.partState?.damage).toBeCloseTo(0.62);

    // Cooling inventory entries lowers the worn hot engine's temperature deterministically.
    const cooled = coolInventoryEntries(removedFresh.entries, 20, 60 * 60);
    expect(cooled.changed).toBe(true);
    expect(cooled.entries[0]?.partState?.temperatureC).toBeLessThan(98);
  });

  it('tailors part condition labels to subsystem type and scales lamp intensity by damage', () => {
    expect(partConditionLabel('front_bumper', 0)).toBe('pristine');
    expect(partConditionLabel('front_bumper', 0.95)).toBe('wrecked');
    expect(partConditionLabel('headlight', 0.7)).toBe('shattered');
    expect(partConditionLabel('taillight', 0.95)).toBe('smashed');
    expect(partConditionLabel('tyre', 0.95)).toBe('blown');
    expect(partConditionLabel('engine', 0.95)).toBe('malfunctioned');

    expect(lampIntensityForDamage(0)).toBe(1);
    expect(lampIntensityForDamage(0.25)).toBeGreaterThan(0.5);
    expect(lampIntensityForDamage(0.25)).toBeLessThan(0.9);
    expect(lampIntensityForDamage(0.75)).toBeGreaterThan(0);
    expect(lampIntensityForDamage(0.75)).toBeLessThan(0.18);
    expect(lampIntensityForDamage(0.9)).toBe(0);
    expect(lampIntensityForDamage(1)).toBe(0);
  });
});
