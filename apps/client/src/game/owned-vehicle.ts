/**
 * One car, as the game holds it.
 *
 * Four things have to travel together and be kept in step, and before this they were
 * scattered: what the car *is* (`Vehicle` — paint, fitted parts, setup, damage, fuel),
 * what that configuration *produces* (`ResolvedVehicle`), what the physics should
 * actually run (the resolved model, further derated by damage), and what it is doing
 * right now (`VehicleSimState`).
 *
 * Keeping them in one object is not tidiness. Three of the four are *derived* from the
 * first, expensively, and the derivation is only correct if it happens every time the
 * source changes and never otherwise:
 *
 * - `resolveVehicleBuild` allocates a whole `VehicleModel`. Running it inside the fixed
 *   step would allocate once per vehicle per tick at 60 Hz.
 * - `applyDamage` allocates another. Same cost, same rule.
 * - A cached model that missed an update is a car that drives like the parts it used to
 *   have — a bug with no symptom until somebody wonders why the turbo did nothing.
 *
 * So every mutation goes through a method here, and every method that invalidates the
 * derived state re-derives it before returning. Nothing outside may assign to `vehicle`.
 *
 * ## What this deliberately does not do
 *
 * No rendering, no audio, no Phaser. A car is a car whether or not anyone is looking at
 * it, and the server will hold exactly this without a display list.
 *
 * ## Authority
 *
 * Everything here is *prediction*. Money, ownership, damage results and inventory are
 * the server's, and when the server exists these same pure
 * functions will run there and overwrite what the client guessed. The methods are
 * shaped so that overwriting is a single assignment rather than a merge.
 */

import { PART_SLOTS, PartSlot } from '@carstasy/shared-types';
import type {
  FittedPartStates,
  FittedParts,
  PartDamageSubsystem,
  PartDefinition,
  PartFitIssue,
  PartId,
  PartState,
  Tick,
  Vehicle,
  VehicleId,
  VehicleModel,
  VehicleSetup,
} from '@carstasy/shared-types';
import type { ResolvedVehicle } from '@carstasy/game-data';
import {
  REFERENCE_AIR_TEMPERATURE_C,
  checkPartFit,
  clampSetup,
  createInitialPartStates,
  deriveVehicleDamageFromParts,
  fitPart,
  getPartSlotInfo,
  hasNotablePartState,
  removePart,
  repairPartStates,
  resolveSetupLimits,
  resolveVehicleBuild,
  thermalSubsystemOfSlot,
} from '@carstasy/game-data';
import type { ImpactReport, VehicleSimState, WearStress } from '@carstasy/physics';
import {
  accumulatePartImpactDamage,
  accumulatePartWear,
  applyDamage,
  createVehicleSimState,
  killEngineState,
  shouldImpactStallEngine,
} from '@carstasy/physics';

export interface OwnedVehicleOptions {
  id: VehicleId;
  model: VehicleModel;
  /**
   * The colour to leave the showroom in, as a `paint_colour` part id.
   *
   * Sugar over `fitted`, and only sugar: it fits the named part on top of whatever
   * loadout is in force. Here because "spawn me a red one" is a thing three callers
   * want and none of them should have to spread the stock loadout by hand to say it.
   */
  paint?: PartId;
  /** Overrides for the initial simulation state — where it is parked, facing, running. */
  state?: Partial<VehicleSimState>;
  /** Starts on the factory loadout when omitted. */
  fitted?: FittedParts;
  setup?: VehicleSetup;
}

/**
 * A loadout with a colour fitted over it, or the loadout unchanged.
 *
 * The colour goes in `fitted` rather than anywhere else because that is where every
 * other fact about how a car looks already lives. Doing it here keeps the three callers
 * that want a differently-coloured car from each spreading the stock loadout themselves
 * and, sooner or later, one of them spreading it wrong.
 */
function paintedLoadout(fitted: FittedParts, paint: PartId | undefined): FittedParts {
  if (paint === undefined) return fitted;
  return { ...fitted, [PartSlot.PaintColour]: paint };
}

/** Optional physical context when fitting or removing a part. */
export interface PartSwapOptions {
  /** Carried wear/damage & temperature of the incoming part (omitted = brand-new ambient part). */
  incomingState?: PartState;
  /** Current world ambient air temperature in °C (used for fresh thermal parts). */
  ambientTemperatureC?: number;
  /** Current deterministic simulation tick (stamped on removed thermal parts for passive cooling). */
  currentTick?: Tick;
}

/** The outcome of trying to bolt something on, so the caller can say why not. */
export interface FitResult {
  ok: boolean;
  /** What came off, if anything. It goes back in the player's hands. */
  removed: PartId | null;
  /** Physical damage & temperature of the displaced part, when noteworthy. */
  removedState?: PartState;
  /** Empty when it fitted. Otherwise every reason, so the UI can show the first. */
  issues: readonly PartFitIssue[];
}

/** Outcome of unbolting an optional part from a slot. */
export interface UnfitResult {
  removed: PartId;
  removedState?: PartState;
}

export class OwnedVehicle {
  readonly id: VehicleId;
  /** The base design, before parts and before damage. Never changes. */
  readonly baseModel: VehicleModel;

  private data: Vehicle;
  private resolved: ResolvedVehicle;
  /** `resolved.model` derated by damage. What `stepVehicle` is handed. */
  private simulationModel: VehicleModel;

  /** Live physics state. Mutated by the caller's fixed step, which owns the tick. */
  state: VehicleSimState;

  constructor(options: OwnedVehicleOptions) {
    this.id = options.id;
    this.baseModel = options.model;

    const initialFitted = paintedLoadout(
      options.fitted ?? options.model.stockParts,
      options.paint,
    );
    const initialPartStates = createInitialPartStates(initialFitted);

    this.data = {
      id: options.id,
      ownerId: 'local_player',
      modelId: options.model.id,
      fitted: initialFitted,
      partStates: initialPartStates,
      setup: options.setup ?? options.model.defaultSetup,
      damage: deriveVehicleDamageFromParts(initialFitted, initialPartStates),
      wear: 0,
      mileageM: 0,
      energyMj: options.model.energy.capacityMj,
      garageId: null,
    };

    this.resolved = resolveVehicleBuild(this.baseModel, this.data.fitted, this.data.setup);
    this.simulationModel = applyDamage(this.resolved.model, this.data.damage);
    this.state = createVehicleSimState(this.simulationModel, options.state);
    this.state.energyMj = this.data.energyMj;
  }

  // -------------------------------------------------------------------------
  // Reading
  // -------------------------------------------------------------------------

  /** The persisted instance. Read-only to everyone outside; mutate through methods. */
  get vehicle(): Readonly<Vehicle> {
    return this.data;
  }

  /** What the fitted configuration produces: layers, audio, identity, ratings. */
  get build(): ResolvedVehicle {
    return this.resolved;
  }

  /**
   * The model the simulation should run — parts folded in, damage taken off.
   *
   * Deliberately not the same object as `build.model`. The build is what the garage
   * shows, because a player wants to know what they *bought*; this is what the car does
   * today, because that is what it will actually feel like.
   */
  get simModel(): VehicleModel {
    return this.simulationModel;
  }

  /**
   * The palette id the body is tinted with.
   *
   * Read off the resolved build rather than stored, so fitting a colour and *being* that
   * colour cannot disagree. See the note where `Vehicle` no longer has a `paint` field.
   */
  get paint(): string {
    return this.resolved.paintPaletteId;
  }

  /**
   * Snapshot of every fitted part's live physical state (`damage` + live `temperatureC`
   * for thermal slots like engine, brakes, and tyres).
   */
  livePartStates(currentTick?: Tick): FittedPartStates {
    const base = this.partStates;
    const out: Partial<Record<PartSlot, PartState>> = {};
    for (const [slotKey, partId] of Object.entries(this.data.fitted)) {
      if (partId === undefined) continue;
      const slot = slotKey as PartSlot;
      out[slot] = this.snapshotSlotState(slot, base[slot], currentTick);
    }
    return Object.freeze(out);
  }

  // -------------------------------------------------------------------------
  // Changing the car
  // -------------------------------------------------------------------------

  /**
   * Try to bolt a part on.
   *
   * Refuses rather than half-fitting: a car with a turbo and no fuel system to feed it
   * is not a partial success, and letting it through would mean every downstream system
   * had to cope with a configuration the compatibility rules already said was invalid.
   *
   * Swaps per-part physical state cleanly: the displaced part leaves with its real damage
   * and live temperature, while the incoming part's own condition and temperature take
   * effect immediately on the car.
   */
  fit(part: PartDefinition, options: PartSwapOptions = {}): FitResult {
    const issues = checkPartFit(this.baseModel, this.data.fitted, part);
    if (issues.length > 0) return { ok: false, removed: null, issues };

    const ambientC = options.ambientTemperatureC ?? REFERENCE_AIR_TEMPERATURE_C;
    const displaced = this.data.fitted[part.slot] ?? null;
    const prevPartStates = this.partStates;
    const displacedSnapshot =
      displaced !== null
        ? this.snapshotSlotState(part.slot, prevPartStates[part.slot], options.currentTick)
        : undefined;
    const removedState = hasNotablePartState(displacedSnapshot, ambientC)
      ? displacedSnapshot
      : undefined;

    const nextFitted = fitPart(this.data.fitted, part);
    const incomingDamage = options.incomingState?.damage ?? 0;
    const incomingSideDamage = options.incomingState?.sideDamage;
    const nextPartStates: FittedPartStates = Object.freeze({
      ...prevPartStates,
      [part.slot]: {
        damage: incomingDamage,
        ...(incomingSideDamage !== undefined ? { sideDamage: { ...incomingSideDamage } } : {}),
      },
    });
    const nextDamage = deriveVehicleDamageFromParts(nextFitted, nextPartStates);

    this.data = {
      ...this.data,
      fitted: nextFitted,
      partStates: nextPartStates,
      damage: nextDamage,
    };

    // Apply incoming part's physical temperature to the vehicle's live thermal subsystem.
    this.applyThermalOnSlotSwap(part.slot, options.incomingState?.temperatureC ?? ambientC);

    this.rederive();
    return {
      ok: true,
      removed: displaced,
      ...(removedState !== undefined ? { removedState } : {}),
      issues: [],
    };
  }

  /**
   * Take a part off, and hand it back along with its live condition & temperature.
   *
   * A required slot refuses — a car with no gearbox is not a build — and the caller
   * gets `null`, which is what the garage shows as a greyed-out button.
   */
  unfit(slot: PartSlot, options: PartSwapOptions = {}): UnfitResult | null {
    const result = removePart(this.data.fitted, slot);
    if (result.removed === null) return null;

    const ambientC = options.ambientTemperatureC ?? REFERENCE_AIR_TEMPERATURE_C;
    const prevPartStates = this.partStates;
    const removedSnapshot = this.snapshotSlotState(slot, prevPartStates[slot], options.currentTick);
    const removedState = hasNotablePartState(removedSnapshot, ambientC)
      ? removedSnapshot
      : undefined;

    const nextPartStatesMutable: Partial<Record<PartSlot, PartState>> = { ...prevPartStates };
    delete nextPartStatesMutable[slot];
    const nextPartStates: FittedPartStates = Object.freeze(nextPartStatesMutable);
    const nextDamage = deriveVehicleDamageFromParts(result.fitted, nextPartStates);

    this.data = {
      ...this.data,
      fitted: result.fitted,
      partStates: nextPartStates,
      damage: nextDamage,
    };
    this.rederive();
    return {
      removed: result.removed,
      ...(removedState !== undefined ? { removedState } : {}),
    };
  }

  /** Change a tuning value. Silently clamped to what the fitted hardware allows. */
  tune(setup: Partial<VehicleSetup>): VehicleSetup {
    const wanted = { ...this.data.setup, ...setup };
    const limits = resolveSetupLimits(this.baseModel, this.data.fitted);
    this.data = { ...this.data, setup: clampSetup(wanted, limits) };
    this.rederive();
    return this.data.setup;
  }

  // -------------------------------------------------------------------------
  // Condition
  // -------------------------------------------------------------------------

  /**
   * Fold one tick of measured stress into long-term wear.
   *
   * Called from the fixed step, so it must be cheap. It is: `accumulateWear` is
   * arithmetic on six numbers, and `rederive` only runs when the damage has actually
   * moved far enough to change how the car drives. Re-deriving on every tick would
   * allocate two models per vehicle per tick to express a change of one part in ten
   * thousand.
   */
  wear(stress: WearStress, deltaSeconds: number): void {
    const prevPartStates = this.partStates;
    const nextPartStates = accumulatePartWear(
      this.data.fitted,
      prevPartStates,
      stress,
      this.resolved.model.chassis.structuralToughness,
      deltaSeconds,
    );
    if (nextPartStates === prevPartStates) return;

    const next = deriveVehicleDamageFromParts(this.data.fitted, nextPartStates);
    this.data = { ...this.data, partStates: nextPartStates, damage: next };
    if (this.damageMovedMeaningfully(next)) this.rederiveDamage();
  }

  /**
   * Take an impact. Damage results are the server's; this is the prediction.
   * Returns `{ stalled: true }` when the impact kills a running engine.
   */
  impact(report: ImpactReport): { stalled: boolean } {
    const enginePlacement = this.resolved.model.powertrain.placement ?? 'front';
    const nextPartStates = accumulatePartImpactDamage(
      this.data.fitted,
      this.partStates,
      report,
      this.resolved.model.chassis.structuralToughness,
      enginePlacement,
    );
    const nextDamage = deriveVehicleDamageFromParts(this.data.fitted, nextPartStates);
    this.data = {
      ...this.data,
      partStates: nextPartStates,
      damage: nextDamage,
    };
    this.rederiveDamage();
    const stalled = shouldImpactStallEngine(
      report,
      nextDamage.engine,
      this.state.engineRunning,
      this.state.tick,
      enginePlacement,
    );
    if (stalled) {
      killEngineState(this.state, { keepElectrical: true });
    }
    return { stalled };
  }

  /** Put right some or all of the mechanical damage on fitted parts. `1` is a full garage repair. */
  repair(strength: number): void {
    const nextPartStates = repairPartStates(this.data.fitted, this.partStates, strength);
    const nextDamage = deriveVehicleDamageFromParts(this.data.fitted, nextPartStates);
    this.data = { ...this.data, partStates: nextPartStates, damage: nextDamage };
    this.rederiveDamage();
  }

  /** Put energy in. Returns how much actually fitted, so a can is not wasted. */
  refuel(energyMj: number): number {
    const capacity = this.resolved.model.energy.capacityMj;
    const before = this.state.energyMj;
    const after = Math.min(capacity, before + Math.max(0, energyMj));
    this.state.energyMj = after;
    this.data = { ...this.data, energyMj: after };
    return after - before;
  }

  /** Refill the nitrous bottle, if there is one to refill. */
  refillNitrous(): boolean {
    if (this.simulationModel.nitrous === null) return false;
    this.state.nitrousCharge = 1;
    return true;
  }

  /** Drop the engine's temperature, as a bottle of coolant does. */
  cool(dropC: number): void {
    const floor = this.simulationModel.thermal.engineOperatingC - 20;
    this.state.engineTemperatureC = Math.max(floor, this.state.engineTemperatureC - dropC);
  }

  /**
   * Debug sandbox helper: directly set damage (`0..1`) for every fitted part belonging
   * to `subsystem`, re-deriving aggregate `VehicleDamage` and the simulation model.
   */
  setSubsystemDamage(subsystem: PartDamageSubsystem, damage: number): void {
    const clamped = Math.max(0, Math.min(1, damage));
    const prev = this.partStates;
    const next: Partial<Record<PartSlot, PartState>> = { ...prev };
    for (const slot of PART_SLOTS) {
      if (this.data.fitted[slot] === undefined) continue;
      const info = getPartSlotInfo(slot);
      if (info.damageSubsystem !== subsystem) continue;
      if (subsystem === 'engine' && slot !== PartSlot.Engine) continue;
      if (subsystem === 'transmission' && slot !== PartSlot.Gearbox) continue;
      const existing = prev[slot] ?? { damage: 0 };
      const updated: PartState = { ...existing, damage: clamped };
      if (info.bilateral === true) {
        if (clamped <= 0) {
          delete updated.sideDamage;
        } else {
          updated.sideDamage = { left: clamped, right: clamped };
        }
      }
      next[slot] = updated;
    }
    const nextPartStates = Object.freeze(next);
    const nextDamage = deriveVehicleDamageFromParts(this.data.fitted, nextPartStates);
    this.data = { ...this.data, partStates: nextPartStates, damage: nextDamage };
    this.rederiveDamage();
    if (subsystem === 'engine' && clamped >= 0.99 && this.state.engineRunning) {
      killEngineState(this.state, { keepElectrical: true });
    }
  }

  /** Debug sandbox helper: directly adjust live fuel, temperatures, or nitrous charge. */
  setDebugVitals(patch: {
    fuelFraction?: number;
    engineTemperatureC?: number;
    brakeTemperatureC?: number;
    tyreTemperatureC?: number;
    nitrousCharge?: number;
  }): void {
    if (patch.fuelFraction !== undefined) {
      const clamped = Math.max(0, Math.min(1, patch.fuelFraction));
      const energyMj = this.resolved.model.energy.capacityMj * clamped;
      this.state.energyMj = energyMj;
      this.data = { ...this.data, energyMj };
    }
    if (patch.engineTemperatureC !== undefined) {
      this.state.engineTemperatureC = Math.max(0, Math.min(180, patch.engineTemperatureC));
    }
    if (patch.brakeTemperatureC !== undefined) {
      this.state.brakeTemperatureC = Math.max(0, Math.min(800, patch.brakeTemperatureC));
    }
    if (patch.tyreTemperatureC !== undefined) {
      this.state.tyreTemperatureC = Math.max(0, Math.min(200, patch.tyreTemperatureC));
    }
    if (patch.nitrousCharge !== undefined && this.simulationModel.nitrous !== null) {
      this.state.nitrousCharge = Math.max(0, Math.min(1, patch.nitrousCharge));
    }
  }

  /**
   * Copy the live level and odometer back onto the persisted instance.
   *
   * Called when the car is parked, stored or handed across an area boundary — the
   * moments where "what it is doing" has to become "what it is". The same relationship
   * `Player.lastPositionM` has with `PlayerDynamicState.positionM`.
   */
  commit(): void {
    this.data = { ...this.data, energyMj: this.state.energyMj };
  }

  /** Add distance covered this tick to the odometer. */
  addMileage(metres: number): void {
    if (metres <= 0) return;
    this.data = { ...this.data, mileageM: this.data.mileageM + metres };
  }

  // -------------------------------------------------------------------------
  // Derivation
  // -------------------------------------------------------------------------

  /** How far damage must move before the derated model is worth rebuilding. */
  private static readonly DAMAGE_REDERIVE_STEP = 0.01;

  private lastDerivedDamage = 0;

  private damageMovedMeaningfully(damage: Vehicle['damage']): boolean {
    const worst = Math.max(
      damage.engine,
      damage.transmission,
      damage.brakes,
      damage.suspension,
      damage.tyres,
    );
    if (Math.abs(worst - this.lastDerivedDamage) < OwnedVehicle.DAMAGE_REDERIVE_STEP) {
      return false;
    }
    this.lastDerivedDamage = worst;
    return true;
  }

  /** Parts or setup changed: everything downstream of the configuration is stale. */
  private rederive(): void {
    this.resolved = resolveVehicleBuild(this.baseModel, this.data.fitted, this.data.setup);
    this.rederiveDamage();
    // Keep engine RPM inside a newly fitted engine's rev ceiling so swapping down from a
    // high-revving engine does not immediately over-rev the replacement block.
    if (this.state.engineRpm > this.simulationModel.engine.redlineRpm) {
      this.state.engineRpm = this.simulationModel.engine.redlineRpm;
    }
    /*
     * A bigger tank does not fill itself, and a smaller one cannot hold what was in the
     * old one. Clamping rather than refilling is the honest behaviour: fitting a race
     * fuel cell should not be a free tank of petrol.
     */
    const capacity = this.resolved.model.energy.capacityMj;
    if (this.state.energyMj > capacity) this.state.energyMj = capacity;
    /*
     * Fitting a bottle arms it; removing one empties it. Without this a car that had its
     * nitrous taken off would keep a full charge for the next bottle fitted, which is a
     * free refill for the price of unbolting something.
     */
    if (this.simulationModel.nitrous === null) this.state.nitrousCharge = 0;
    else if (this.state.nitrousCharge === 0) this.state.nitrousCharge = 1;
  }

  /** Only the damage changed: the build is still good, the derated model is not. */
  private rederiveDamage(): void {
    this.simulationModel = applyDamage(this.resolved.model, this.data.damage);
    this.lastDerivedDamage = Math.max(
      this.data.damage.engine,
      this.data.damage.transmission,
      this.data.damage.brakes,
      this.data.damage.suspension,
      this.data.damage.tyres,
    );
  }

  private get partStates(): FittedPartStates {
    return this.data.partStates ?? createInitialPartStates(this.data.fitted, this.data.damage);
  }

  private snapshotSlotState(
    slot: PartSlot,
    stored: PartState | undefined,
    currentTick?: Tick,
  ): PartState {
    const damage = stored?.damage ?? 0;
    const sideDamage = stored?.sideDamage !== undefined ? { ...stored.sideDamage } : undefined;
    const thermal = thermalSubsystemOfSlot(slot);
    if (thermal === undefined) {
      return sideDamage !== undefined ? { damage, sideDamage } : { damage };
    }
    const temp =
      thermal === 'engine'
        ? this.state.engineTemperatureC
        : thermal === 'brakes'
          ? this.state.brakeTemperatureC
          : this.state.tyreTemperatureC;
    return {
      damage,
      ...(sideDamage !== undefined ? { sideDamage } : {}),
      temperatureC: Math.round(temp * 10) / 10,
      ...(currentTick !== undefined ? { lastThermalTick: currentTick } : {}),
    };
  }

  private applyThermalOnSlotSwap(slot: PartSlot, temperatureC: number): void {
    const thermal = thermalSubsystemOfSlot(slot);
    if (thermal === undefined) return;
    if (thermal === 'engine') this.state.engineTemperatureC = temperatureC;
    else if (thermal === 'brakes') this.state.brakeTemperatureC = temperatureC;
    else if (thermal === 'tyres') this.state.tyreTemperatureC = temperatureC;
  }
}
