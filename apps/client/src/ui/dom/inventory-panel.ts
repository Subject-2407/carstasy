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

import { PART_SLOT_INFO, PART_TIER_NAMES, getItem, getPart, hasPart } from '@carstasy/game-data';
import type { PartSlot } from '@carstasy/shared-types';
import { Meter, Panel, el } from './overlay.js';
import type { OverlayContext } from './overlay-context.js';

type Tab = 'carrying' | 'fitted';

export class InventoryPanel {
  private readonly panel: Panel;
  private readonly tabsNode: HTMLDivElement;
  private readonly listNode: HTMLUListElement;
  private readonly weightNote: HTMLDivElement;
  private readonly weightMeter: Meter;
  private readonly unsubscribe: () => void;
  private tab: Tab = 'carrying';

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
    if (this.panel.isOpen) this.render();
  }

  private render(): void {
    const { inventory } = this.context;
    const mass = inventory.massKg;
    const fraction = mass / inventory.capacityKg;
    this.weightNote.textContent = `${mass.toFixed(1)} / ${inventory.capacityKg} kg carried`;
    this.weightMeter.set(fraction, fraction > 0.95 ? 'bad' : fraction > 0.8 ? 'warn' : 'plain');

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

    for (const entry of inventory.lines) {
      const definition = getItem(entry.itemId);
      if (definition === null) continue;

      const isPart = hasPart(entry.itemId);
      const part = isPart ? getPart(entry.itemId) : null;
      const row = el('li', 'cst-item');
      const main = el('div', 'cst-item__main');

      const title = el('span', 'cst-item__name');
      if (part !== null) {
        title.append(
          el('span', `cst-tier${part.tier >= 3 ? ` cst-tier--t${part.tier}` : ''}`, `T${part.tier}`),
          document.createTextNode(` ${definition.displayName}`),
        );
      } else {
        title.textContent = definition.displayName;
      }
      main.append(title, el('span', 'cst-item__note', definition.description));

      const aside = el('span', 'cst-item__aside');
      aside.textContent = `${entry.quantity > 1 ? `×${entry.quantity}  ` : ''}${definition.massKg} kg`;
      row.append(main, aside);

      const actions = el('span', 'cst-item__aside');
      if (part !== null && vehicle !== null) {
        actions.append(
          this.action('Fit', () => {
            const result = this.context.fitPart(part.id);
            this.context.toast(
              result.ok
                ? `Fitted ${part.displayName}`
                : (result.reasons[0] ?? 'It will not go on.'),
            );
            this.render();
          }),
        );
      } else if (part === null) {
        actions.append(
          this.action('Use', () => {
            const message = this.context.useItem(definition.id);
            this.context.toast(message ?? 'Nothing to use it on.');
            this.render();
          }),
        );
      }
      actions.append(
        this.action('Drop', () => {
          this.context.dropItem(definition.id, 1);
          this.context.toast(`Dropped ${definition.displayName}`);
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

    for (const info of PART_SLOT_INFO) {
      const fittedId = vehicle.fitted[info.slot];
      if (fittedId === undefined) continue;
      if (!hasPart(fittedId)) continue;
      const part = getPart(fittedId);

      const row = el('li', 'cst-item');
      const main = el('div', 'cst-item__main');
      const title = el('span', 'cst-item__name');
      title.append(
        el('span', `cst-tier${part.tier >= 3 ? ` cst-tier--t${part.tier}` : ''}`, `T${part.tier}`),
        document.createTextNode(` ${part.displayName}`),
      );
      main.append(
        title,
        el(
          'span',
          'cst-item__note',
          `${info.displayName} · ${PART_TIER_NAMES[part.tier]} · ${part.massKg} kg`,
        ),
      );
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
        actions.append(
          this.action('Remove', () => {
            const removed = this.context.unfitPart(info.slot as PartSlot);
            this.context.toast(removed === null ? 'That has to stay on.' : `Removed ${part.displayName}`);
            this.render();
          }),
        );
      }
      row.append(actions);
      this.listNode.append(row);
    }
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
