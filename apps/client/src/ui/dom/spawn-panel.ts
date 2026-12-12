/**
 * The spawn menu.
 *
 * A developer and content-authoring tool wearing a game UI's clothes: pick a vehicle,
 * a part or an item and it appears in the world beside you. It exists because the
 * alternative — restarting to see a different car, or editing data to try a turbo — is
 * the thing that makes a content pipeline feel like work.
 *
 * ## Why it lists the catalogue rather than a curated set
 *
 * Because the catalogue is the point. A part authored an hour ago should appear in this
 * list without anybody editing this file, exactly as it appears in the forge and in the
 * resolver. The three tabs are `VEHICLE_MODELS`, `PART_CATALOGUE` grouped by slot, and
 * `CONSUMABLE_ITEMS`, and nothing here is enumerated by hand.
 *
 * ## Why parts go on the ground rather than into the bag
 *
 * Spawning is a *world* action. Dropping the part in front of the player exercises the
 * same pickup path a part found in the world would take, which means the pickup path is
 * tested every time anybody uses this — rather than being the one route nobody
 * remembers to try.
 */

import {
  CONSUMABLE_ITEMS,
  PART_CATALOGUE,
  PART_KITS,
  PART_SLOT_INFO,
  PART_TIER_NAMES,
  VEHICLE_MODELS,
  getVehicleBrand,
  isFactoryPart,
} from '@carstasy/game-data';
import type { PartDefinition } from '@carstasy/shared-types';
import { Panel, el } from './overlay.js';
import type { OverlayContext } from './overlay-context.js';

type Tab = 'vehicles' | 'parts' | 'kits' | 'items';

const TIER_CLASS = (tier: number): string => (tier >= 3 ? ` cst-tier--t${Math.min(5, tier)}` : '');

export class SpawnPanel {
  private readonly panel: Panel;
  private readonly tabsNode: HTMLDivElement;
  private readonly listNode: HTMLUListElement;
  private readonly filterInput: HTMLInputElement;
  private tab: Tab = 'vehicles';
  private filter = '';

  constructor(
    parent: HTMLElement,
    private readonly context: OverlayContext,
  ) {
    this.panel = new Panel(parent, { title: 'Spawn', wide: true });

    this.tabsNode = el('div', 'cst-tabs');
    this.panel.body.append(this.tabsNode);

    const filterRow = el('div', 'cst-note');
    this.filterInput = el('input', 'cst-input');
    this.filterInput.type = 'search';
    this.filterInput.placeholder = 'filter…';
    this.filterInput.addEventListener('input', () => {
      this.filter = this.filterInput.value.trim().toLowerCase();
      this.renderList();
    });
    filterRow.append(this.filterInput);
    this.panel.body.append(filterRow);

    this.listNode = el('ul', 'cst-list');
    this.panel.body.append(this.listNode);

    this.renderTabs();
    this.renderList();
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  setOpen(open: boolean): void {
    this.panel.setOpen(open);
    if (open) this.renderList();
  }

  destroy(): void {
    this.panel.destroy();
  }

  private renderTabs(): void {
    this.tabsNode.replaceChildren();
    for (const [id, label] of [
      ['vehicles', 'Vehicles'],
      ['parts', 'Parts'],
      ['kits', 'Kits'],
      ['items', 'Items'],
    ] as const) {
      const button = el('button', 'cst-tab', label);
      button.type = 'button';
      button.setAttribute('aria-selected', String(this.tab === id));
      button.addEventListener('click', () => {
        this.tab = id;
        this.renderTabs();
        this.renderList();
      });
      this.tabsNode.append(button);
    }
  }

  private matches(...text: string[]): boolean {
    if (this.filter === '') return true;
    return text.some((value) => value.toLowerCase().includes(this.filter));
  }

  private renderList(): void {
    this.listNode.replaceChildren();
    if (this.tab === 'vehicles') this.renderVehicles();
    else if (this.tab === 'parts') this.renderParts();
    else if (this.tab === 'kits') this.renderKits();
    else this.renderItems();

    if (this.listNode.childElementCount === 0) {
      this.listNode.append(el('li', 'cst-empty', 'Nothing matches that.'));
    }
  }

  private row(
    name: string,
    note: string,
    aside: string,
    onPick: () => void,
    tierBadge?: number,
  ): void {
    const item = el('li', 'cst-item');
    const main = el('div', 'cst-item__main');
    const title = el('span', 'cst-item__name');
    if (tierBadge !== undefined) {
      const badge = el('span', `cst-tier${TIER_CLASS(tierBadge)}`, `T${tierBadge}`);
      title.append(badge, document.createTextNode(` ${name}`));
    } else {
      title.textContent = name;
    }
    main.append(title, el('span', 'cst-item__note', note));
    item.append(main, el('span', 'cst-item__aside', aside));
    item.addEventListener('click', onPick);
    this.listNode.append(item);
  }

  private renderVehicles(): void {
    for (const model of VEHICLE_MODELS) {
      const brand = getVehicleBrand(model.manufacturer);
      const name = `${brand.displayName} ${model.displayName}`;
      if (!this.matches(name, model.id, model.category)) continue;
      this.row(
        name,
        `${model.category} · class ${model.vehicleClass} · ${Math.round(model.chassis.massKg)} kg`,
        `${model.priceCredits} cr`,
        () => {
          this.context.spawnVehicle(model.id);
          this.context.toast(`Spawned ${name}`);
        },
      );
    }
  }

  private renderParts(): void {
    /*
     * Grouped by slot in `PART_SLOT_INFO` order rather than by price or name, because
     * the question being asked is almost always "what else could go in this hole" — and
     * a flat list of a hundred and sixty parts answers it badly.
     */
    for (const info of PART_SLOT_INFO) {
      // Factory/OEM parts belong to manufacturer dealerships and the cars themselves, not part shops.
      const parts = PART_CATALOGUE.filter(
        (part) => part.slot === info.slot && !isFactoryPart(part),
      );
      const visible = parts.filter((part) =>
        this.matches(part.displayName, part.id, part.identity, info.displayName),
      );
      if (visible.length === 0) continue;

      const heading = el('li', 'cst-note', info.displayName.toUpperCase());
      this.listNode.append(heading);
      for (const part of visible) this.renderPart(part);
    }
  }

  private renderKits(): void {
    for (const kit of PART_KITS) {
      if (!this.matches(kit.displayName, kit.id, kit.kitCategory, kit.description)) continue;
      const partCount = kit.contents.reduce((sum, entry) => sum + (entry.quantity ?? 1), 0);
      this.row(
        kit.displayName,
        `${kit.kitCategory} · ${partCount} parts · ${kit.massKg} kg`,
        `${kit.priceCredits} cr`,
        () => {
          this.context.spawnItem(kit.id);
          this.context.toast(`Dropped ${kit.displayName}`);
        },
        kit.tier,
      );
    }
  }

  private renderPart(part: PartDefinition): void {
    const tierName = PART_TIER_NAMES[part.tier];
    this.row(
      part.displayName,
      `${tierName} · ${part.identity} · ${part.massKg} kg`,
      part.priceCredits === 0 ? 'stock' : `${part.priceCredits} cr`,
      () => {
        this.context.spawnPart(part.id);
        this.context.toast(`Dropped ${part.displayName}`);
      },
      part.tier,
    );
  }

  private renderItems(): void {
    for (const item of CONSUMABLE_ITEMS) {
      if (!this.matches(item.displayName, item.id)) continue;
      this.row(
        item.displayName,
        `${item.kind} · ${item.massKg} kg${item.maxStack > 1 ? ` · stacks ${item.maxStack}` : ''}`,
        `${item.priceCredits} cr`,
        () => {
          this.context.spawnItem(item.id);
          this.context.toast(`Dropped ${item.displayName}`);
        },
      );
    }
  }
}
