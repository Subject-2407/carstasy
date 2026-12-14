/**
 * The bag, and the garage that lives next to it.
 *
 * Two tabs over one idea. **Carrying** is what the player has picked up; **Fitted** is
 * what is bolted to the car in front of them. Moving a part between the two is the whole
 * customization loop, and putting them side by side is what makes that loop obvious
 * without a separate garage screen existing yet.
 *
 * ## Why weight is the constraint
 *
 * Slots and stacks are bookkeeping; weight is a decision. A gearbox is 48 kg and the
 * player can carry 120, so walking back from a scrapyard means choosing. It is also the
 * one limit that stays honest when the catalogue grows — a slot count would have to be
 * retuned every time a part family was added, and a kilogram will not.
 *
 * ## Why a refusal explains itself
 *
 * `checkPartFit` returns *every* reason a part will not go on, not the first. "This
 * needs a T3 fuel system and forged internals" is a plan; "incompatible" is a shrug.
 * The panel shows them all, greys the row, and leaves the part in the bag.
 */

import {
  PART_SLOT_INFO,
  PART_TIER_NAMES,
  getItem,
  getPart,
  getPartKit,
  getPartSlotInfo,
  hasPart,
  partConditionLabel,
  partConditionOf,
  resolvePartDisplayName,
  resolvePartSideDamage,
} from '@carstasy/game-data';
import type { PartSlot, PartState, VehicleSetup } from '@carstasy/shared-types';
import { Meter, Panel, el } from './overlay.js';
import type { ActiveVehicleView, OverlayContext } from './overlay-context.js';
import {
  policyForServiceItem,
  policyForSlot,
  policyForTuneField,
  policyForTuneSetup,
} from '../../game/vehicle-service.js';

type Tab = 'carrying' | 'fitted' | 'tuning';

interface TuneFieldSpec {
  key: keyof VehicleSetup;
  label: string;
  step: number;
  lockedHint: string;
  format: (value: number, vehicle: ActiveVehicleView) => string;
  formatBound: (value: number) => string;
}

const TUNE_FIELDS: readonly TuneFieldSpec[] = [
  {
    key: 'rideHeightM',
    label: 'Ride Height',
    step: 0.005,
    lockedHint: 'Fit adjustable suspension to tune',
    format: (v) => `${Math.round(v * 1000)} mm`,
    formatBound: (v) => `${Math.round(v * 1000)} mm`,
  },
  {
    key: 'tyrePressureBar',
    label: 'Tyre Pressure',
    step: 0.05,
    lockedHint: 'Fixed tyre pressure',
    format: (v) => `${v.toFixed(2)} bar`,
    formatBound: (v) => `${v.toFixed(1)} bar`,
  },
  {
    key: 'differentialLock',
    label: 'Differential Lock',
    step: 0.05,
    lockedHint: 'Fit an LSD differential to tune',
    format: (v) => `${Math.round(v * 100)}%`,
    formatBound: (v) => `${Math.round(v * 100)}%`,
  },
  {
    key: 'aeroBalance',
    label: 'Aero Balance',
    step: 0.05,
    lockedHint: 'Fit adjustable aero parts to tune',
    format: (v) => `${Math.round((1 - v) * 100)}% F / ${Math.round(v * 100)}% R`,
    formatBound: (v) => (v <= 0.5 ? `${Math.round((1 - v) * 100)}% Front` : `${Math.round(v * 100)}% Rear`),
  },
  {
    key: 'finalDriveTrim',
    label: 'Final Drive Trim',
    step: 0.02,
    lockedHint: 'Fit an aftermarket gearbox to tune',
    format: (v, vehicle) => {
      const ratio = vehicle.build.model.transmission.finalDriveRatio;
      return `×${v.toFixed(2)} (${ratio.toFixed(2)}:1)`;
    },
    formatBound: (v) => `×${v.toFixed(2)}`,
  },
];

export class InventoryPanel {
  private readonly panel: Panel;
  private readonly tabsNode: HTMLDivElement;
  private readonly listNode: HTMLUListElement;
  private readonly tuneNode: HTMLDivElement;
  private readonly weightNote: HTMLDivElement;
  private readonly weightMeter: Meter;
  private readonly unsubscribe: () => void;
  private tab: Tab = 'carrying';
  private tuningInProgress = false;

  constructor(
    parent: HTMLElement,
    private readonly context: OverlayContext,
  ) {
    this.panel = new Panel(parent, { title: 'Inventory', wide: true });

    this.tabsNode = el('div', 'cst-tabs');
    this.panel.body.append(this.tabsNode);

    this.weightNote = el('div', 'cst-note');
    this.panel.body.append(this.weightNote);
    this.weightMeter = new Meter(this.panel.body);

    this.listNode = el('ul', 'cst-list');
    this.panel.body.append(this.listNode);

    this.tuneNode = el('div');
    this.tuneNode.hidden = true;
    this.panel.body.append(this.tuneNode);

    this.unsubscribe = this.context.inventory.subscribe(() => this.render());
    this.renderTabs();
    this.render();
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  setOpen(open: boolean): void {
    this.panel.setOpen(open);
    if (open) this.render();
  }

  destroy(): void {
    this.unsubscribe();
    this.panel.destroy();
  }

  private renderTabs(): void {
    this.tabsNode.replaceChildren();
    for (const [id, label] of [
      ['carrying', 'Carrying'],
      ['fitted', 'Fitted'],
      ['tuning', 'Tuning'],
    ] as const) {
      const button = el('button', 'cst-tab', label);
      button.type = 'button';
      button.setAttribute('aria-selected', String(this.tab === id));
      button.addEventListener('click', () => {
        this.tab = id;
        this.renderTabs();
        this.render();
      });
      this.tabsNode.append(button);
    }
  }

  /** Called by the overlay when the car changes under the panel. */
  refresh(): void {
    if (this.panel.isOpen && !this.tuningInProgress) this.render();
  }

  private render(): void {
    const { inventory } = this.context;
    const mass = inventory.massKg;
    const fraction = mass / inventory.capacityKg;
    const showBagWeight = this.tab !== 'tuning';
    this.weightNote.hidden = !showBagWeight;
    this.weightMeter.root.hidden = !showBagWeight;
    if (showBagWeight) {
      this.weightNote.textContent = `${mass.toFixed(1)} / ${inventory.capacityKg} kg carried`;
      this.weightMeter.set(fraction, fraction > 0.95 ? 'bad' : fraction > 0.8 ? 'warn' : 'plain');
    }

    this.listNode.hidden = this.tab === 'tuning';
    this.tuneNode.hidden = this.tab !== 'tuning';

    if (this.tab === 'tuning') {
      this.renderTuning();
      return;
    }

    this.listNode.replaceChildren();
    if (this.tab === 'carrying') this.renderCarrying();
    else this.renderFitted();
  }

  private renderCarrying(): void {
    const { inventory } = this.context;
    if (inventory.lines.length === 0) {
      this.listNode.append(
        el('li', 'cst-empty', 'Empty. Spawn a part, or pick one up off the street.'),
      );
      return;
    }

    const vehicle = this.context.activeVehicle();
    const ambientC = this.context.world().ambientTemperatureC;

    for (let entryIndex = 0; entryIndex < inventory.lines.length; entryIndex++) {
      const entry = inventory.lines[entryIndex]!;
      const definition = getItem(entry.itemId);
      if (definition === null) continue;

      const isPart = hasPart(entry.itemId);
      const part = isPart ? getPart(entry.itemId) : null;
      const kit = part === null ? getPartKit(entry.itemId) : null;
      const displayName =
        part !== null
          ? resolvePartDisplayName(part, entry.sourceVehicleModelId)
          : definition.displayName;
      const row = el('li', 'cst-item');
      const main = el('div', 'cst-item__main');

      const title = el('span', 'cst-item__name');
      if (part !== null) {
        title.append(
          el('span', `cst-tier${part.tier >= 3 ? ` cst-tier--t${part.tier}` : ''}`, `T${part.tier}`),
          document.createTextNode(` ${displayName}`),
        );
      } else if (kit !== null) {
        title.append(
          el('span', `cst-tier${kit.tier >= 3 ? ` cst-tier--t${kit.tier}` : ''}`, `T${kit.tier}`),
          document.createTextNode(` ${displayName}`),
        );
      } else {
        title.textContent = displayName;
      }
      const kitPartCount =
        kit !== null ? kit.contents.reduce((sum, item) => sum + (item.quantity ?? 1), 0) : 0;
      const subtitle =
        kit !== null ? `${kitPartCount} parts · ${definition.description}` : definition.description;
      main.append(title, el('span', 'cst-item__note', subtitle));

      if (part !== null) {
        const statusRow = this.renderPartStatusChips(part.slot, entry.partState, ambientC);
        if (statusRow !== null) main.append(statusRow);
      }

      const aside = el('span', 'cst-item__aside');
      aside.textContent = `${entry.quantity > 1 ? `×${entry.quantity}  ` : ''}${definition.massKg} kg`;
      row.append(main, aside);

      const actions = el('span', 'cst-item__aside');
      const capturedIndex = entryIndex;
      if (part !== null && vehicle !== null) {
        const slotStatus = this.context.vehicleWorkStatus(policyForSlot(part.slot));
        const fitButton = this.action('Fit', () => {
          const result = this.context.fitPart(
            part.id,
            entry.sourceVehicleModelId,
            capturedIndex,
          );
          this.context.toast(
            result.ok
              ? `Fitted ${displayName}`
              : (result.reasons[0] ?? 'It will not go on.'),
          );
          this.render();
        });
        if (!slotStatus.ok && slotStatus.reason !== undefined) {
          fitButton.title = slotStatus.reason;
        }
        actions.append(fitButton);
      } else if (kit !== null) {
        actions.append(
          this.action('Open', () => {
            const message = this.context.openKit(kit.id);
            this.context.toast(message ?? `Opened ${displayName}`);
            this.render();
          }),
        );
      } else if (part === null) {
        const itemStatus = this.context.vehicleWorkStatus(policyForServiceItem(definition.id));
        const useButton = this.action('Use', () => {
          const message = this.context.useItem(definition.id);
          this.context.toast(message ?? 'Nothing to use it on.');
          this.render();
        });
        if (!itemStatus.ok && itemStatus.reason !== undefined) {
          useButton.title = itemStatus.reason;
        }
        actions.append(useButton);
      }
      actions.append(
        this.action('Drop', () => {
          this.context.dropItem(definition.id, 1, entry.sourceVehicleModelId, capturedIndex);
          this.context.toast(`Dropped ${displayName}`);
          this.render();
        }),
      );
      row.append(actions);

      this.listNode.append(row);
    }
  }

  private renderFitted(): void {
    const vehicle = this.context.activeVehicle();
    if (vehicle === null) {
      this.listNode.append(el('li', 'cst-empty', 'Stand next to a car, or get into one.'));
      return;
    }

    this.panel.setTitle(`Inventory — ${vehicle.build.displayName}`);
    const ambientC = this.context.world().ambientTemperatureC;

    for (const info of PART_SLOT_INFO) {
      const fittedId = vehicle.fitted[info.slot];
      if (fittedId === undefined) continue;
      if (!hasPart(fittedId)) continue;
      const part = getPart(fittedId);
      const displayName = resolvePartDisplayName(part, vehicle.build.model.id);

      const row = el('li', 'cst-item');
      const main = el('div', 'cst-item__main');
      const title = el('span', 'cst-item__name');
      title.append(
        el('span', `cst-tier${part.tier >= 3 ? ` cst-tier--t${part.tier}` : ''}`, `T${part.tier}`),
        document.createTextNode(` ${displayName}`),
      );
      main.append(
        title,
        el(
          'span',
          'cst-item__note',
          `${info.displayName} · ${PART_TIER_NAMES[part.tier]} · ${part.massKg} kg`,
        ),
      );
      const statusRow = this.renderPartStatusChips(
        info.slot,
        vehicle.partStates[info.slot],
        ambientC,
      );
      if (statusRow !== null) main.append(statusRow);
      row.append(main);

      const actions = el('span', 'cst-item__aside');
      if (info.required) {
        /*
         * A required slot cannot be emptied — a car with no gearbox is not a build — so
         * the button says why rather than being absent, which would leave the player
         * wondering whether the panel had simply failed to draw it.
         */
        actions.append(el('span', undefined, 'required'));
      } else {
        const slotStatus = this.context.vehicleWorkStatus(policyForSlot(info.slot as PartSlot));
        const removeButton = this.action('Remove', () => {
          const result = this.context.unfitPart(info.slot as PartSlot);
          this.context.toast(
            result.ok ? `Removed ${displayName}` : (result.reason ?? 'That has to stay on.'),
          );
          this.render();
        });
        if (!slotStatus.ok && slotStatus.reason !== undefined) {
          removeButton.title = slotStatus.reason;
        }
        actions.append(removeButton);
      }
      row.append(actions);
      this.listNode.append(row);
    }
  }

  private renderTuning(): void {
    this.tuneNode.replaceChildren();
    const vehicle = this.context.activeVehicle();
    if (vehicle === null) {
      this.panel.setTitle('Inventory');
      this.tuneNode.append(el('div', 'cst-empty', 'Stand next to a car, or get into one.'));
      return;
    }

    this.panel.setTitle(`Tuning — ${vehicle.build.displayName}`);
    const resetStatus = this.context.vehicleWorkStatus(
      policyForTuneSetup(vehicle.build.model.defaultSetup),
    );

    const summary = el('div', 'cst-tune-summary');
    const ratingsNode = el('span');
    const updateRatings = (v: ActiveVehicleView): void => {
      const r = v.build.model.ratings;
      ratingsNode.textContent = `Class ${v.build.model.vehicleClass} (${r.total}) · SPD ${r.topSpeed} · ACC ${r.acceleration} · HND ${r.handling}`;
    };
    updateRatings(vehicle);

    const resetBtn = el('button', 'cst-btn', 'Reset Stock');
    resetBtn.type = 'button';
    resetBtn.disabled = !resetStatus.ok;
    if (!resetStatus.ok && resetStatus.reason !== undefined) {
      resetBtn.title = resetStatus.reason;
    }
    resetBtn.addEventListener('click', () => {
      const result = this.context.tune(vehicle.build.model.defaultSetup);
      this.context.toast(result.ok ? 'Setup restored to stock' : (result.reason ?? 'Cannot tune right now.'));
      this.renderTuning();
    });
    summary.append(ratingsNode, resetBtn);
    this.tuneNode.append(summary);

    const specNote = el('div', 'cst-note', vehicle.build.specLine);
    specNote.style.paddingTop = '6px';
    this.tuneNode.append(specNote);

    const list = el('div', 'cst-tune-list');
    for (const field of TUNE_FIELDS) {
      const range = vehicle.setupLimits[field.key];
      const locked = range.max - range.min <= 1e-6;
      const currentValue = vehicle.setup[field.key];

      const row = el('div', 'cst-tune-row');
      const head = el('div', 'cst-tune-row__head');
      const label = el('span', 'cst-setting-row__title', field.label);
      const valNode = el('span', 'cst-tune-row__val', field.format(currentValue, vehicle));
      head.append(label, valNode);
      row.append(head);

      const input = el('input', 'cst-tune-row__slider');
      input.type = 'range';
      input.min = String(range.min);
      input.max = String(range.max);
      input.step = String(field.step);
      const fieldStatus = this.context.vehicleWorkStatus(policyForTuneField(field.key));
      input.value = String(currentValue);
      input.disabled = locked || !fieldStatus.ok;

      input.addEventListener('input', () => {
        const parsed = Number.parseFloat(input.value);
        if (!Number.isFinite(parsed)) return;
        this.tuningInProgress = true;
        const result = this.context.tune({ [field.key]: parsed });
        this.tuningInProgress = false;
        if (!result.ok) {
          if (result.reason !== undefined) this.context.toast(result.reason);
          this.renderTuning();
          return;
        }
        const latest = this.context.activeVehicle();
        if (latest !== null) {
          valNode.textContent = field.format(latest.setup[field.key], latest);
          updateRatings(latest);
        }
      });
      row.append(input);

      if (locked) {
        row.append(el('div', 'cst-tune-row__locked', field.lockedHint));
      } else if (!fieldStatus.ok && fieldStatus.reason !== undefined) {
        row.append(el('div', 'cst-tune-row__locked', fieldStatus.reason));
      } else {
        const bounds = el('div', 'cst-tune-row__bounds');
        bounds.append(
          el('span', undefined, field.formatBound(range.min)),
          el('span', undefined, field.formatBound(range.max)),
        );
        row.append(bounds);
      }

      list.append(row);
    }

    this.tuneNode.append(list);
  }

  /**
   * Render compact condition/damage and temperature chips for one physical part, driven
   * purely by its slot metadata (`damageSubsystem`, `thermalSubsystem`).
   */
  private renderPartStatusChips(
    slot: PartSlot,
    state: PartState | undefined,
    ambientC: number,
  ): HTMLDivElement | null {
    const info = getPartSlotInfo(slot);
    if (info.damageSubsystem === undefined && info.thermalSubsystem === undefined) {
      return null;
    }

    const wrap = el('div', 'cst-part-status');

    if (info.damageSubsystem !== undefined) {
      const makeDamageChip = (dmgValue: number, prefix = ''): HTMLSpanElement => {
        const damage = Math.max(0, Math.min(1, dmgValue));
        const healthPct = Math.round((1 - damage) * 100);
        const condition = partConditionOf(damage);
        const conditionText = partConditionLabel(slot, damage);
        const tone =
          condition === 'healthy'
            ? 'cst-chip--good'
            : condition === 'worn'
              ? 'cst-chip--warn'
              : 'cst-chip--bad';
        const label =
          damage <= 0.005
            ? `${prefix}100% ${conditionText}`
            : `${prefix}${healthPct}% (${Math.round(damage * 100)}% dmg · ${conditionText})`;
        return el('span', `cst-chip ${tone}`, label);
      };

      if (info.bilateral === true) {
        const sides = resolvePartSideDamage(state);
        wrap.append(makeDamageChip(sides.left, 'L: '), makeDamageChip(sides.right, 'R: '));
      } else {
        wrap.append(makeDamageChip(state?.damage ?? 0));
      }
    }

    if (info.thermalSubsystem !== undefined) {
      const tempC = state?.temperatureC ?? ambientC;
      const hotThreshold = info.thermalSubsystem === 'brakes' ? 220 : 98;
      const warmThreshold = info.thermalSubsystem === 'brakes' ? 85 : 55;
      const tone =
        tempC >= hotThreshold
          ? 'cst-chip--bad'
          : tempC >= warmThreshold
            ? 'cst-chip--warn'
            : '';
      const suffix = tempC >= hotThreshold ? ' HOT' : '';
      wrap.append(
        el(
          'span',
          tone.length > 0 ? `cst-chip ${tone}` : 'cst-chip',
          `${Math.round(tempC)} °C${suffix}`,
        ),
      );
    }

    return wrap.childElementCount > 0 ? wrap : null;
  }

  private action(label: string, onClick: () => void): HTMLButtonElement {
    const button = el('button', 'cst-btn', label);
    button.type = 'button';
    button.addEventListener('click', (event) => {
      // The row itself is clickable in other panels; here the buttons are the only
      // affordance and a bubbled click would immediately undo what was just done.
      event.stopPropagation();
      onClick();
    });
    return button;
  }
}
