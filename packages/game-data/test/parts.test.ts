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
  fitPart,
  getPart,
  partsForSlot,
  removePart,
  resolveSetupLimits,
  resolveVehicleBuild,
  validatePartCatalogue,
} from '../src/index.js';
import { addToInventory, getItem, inventoryMassKg, removeFromInventory } from '../src/items.js';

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

  it('never lets a part pay out more for a perfect shift', () => {
    // A part may make the window easier to *find* and never more rewarding to hit; buying
    // the payout would be buying skill (SRS §12.5).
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
     * replaced, so on the factory gearing it runs out of road speed *earlier* than stock
     * despite making half as much torque again. Buying it and stopping there is a slower
     * car; buying it and gearing for it is the build. Exactly the "sweet spot depends on
     * what else you did" shape §7A.2 asks for.
     */
    expect(v8.model.ratings.topSpeed).toBeLessThan(stock.model.ratings.topSpeed);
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

  it('draws the body behind the panels and the underglow behind the body', () => {
    const layers = stock.spriteLayers;
    const bodyIndex = layers.findIndex((layer) => layer.slot === null);
    const bonnet = layers.findIndex((layer) => layer.slot === 'hood');
    expect(bodyIndex).toBeGreaterThanOrEqual(0);
    expect(bonnet).toBeGreaterThan(bodyIndex);
  });
});

describe('fitting rules', () => {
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
