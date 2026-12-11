/**
 * The teleport menu.
 *
 * A developer convenience for standing in an area without driving the road, or
 * crossing the border, that actually connects to it — the real travel system (region
 * choice, arrival choice, instance handoff) is P7-T9, well after multiplayer, so
 * until then this is the fastest way to actually look at what an area builds into.
 *
 * Grouped by region, current region first: its own areas list in full (from
 * `Region.areaIds`, in the region's own order, exactly as `SpawnPanel` lists the
 * catalogue rather than a curated set), every other known region as a single row that
 * lands at *its* default area — the same arrival a fresh boot into it would use. Only
 * one region exists today, so that second row never renders yet, but the mechanics
 * underneath already carry a player and their car across a region border, ready for
 * Tokyo, New York, Rome and Shanghai (P10) without touching this file's structure.
 *
 * `KNOWN_REGIONS` is the one thing here enumerated by hand rather than read off the
 * world: a region has no client-side catalogue the way vehicles and parts do — the
 * client only ever hears about the region it currently stands in.
 */

import { el, Panel } from './overlay.js';
import type { OverlayContext } from './overlay-context.js';

const KNOWN_REGIONS: readonly { readonly id: string; readonly displayName: string }[] = [
  { id: 'losangeles', displayName: 'Los Angeles' },
];

/**
 * A handful of area ids that title-case oddly. Corrected only for display — the id
 * itself, and everything it is looked up by, is untouched.
 */
const AREA_LABEL_OVERRIDES: Readonly<Record<string, string>> = {
  dtla: 'Downtown',
  i10: 'I-10 Freeway',
};

function areaLabel(areaId: string): string {
  const override = AREA_LABEL_OVERRIDES[areaId];
  if (override !== undefined) return override;
  return areaId
    .split('_')
    .map((word) => (word.length === 0 ? word : `${word[0]?.toUpperCase()}${word.slice(1)}`))
    .join(' ');
}

export class TeleportPanel {
  private readonly panel: Panel;
  private readonly listNode: HTMLUListElement;

  constructor(
    parent: HTMLElement,
    private readonly context: OverlayContext,
  ) {
    this.panel = new Panel(parent, { title: 'Teleport' });
    this.listNode = el('ul', 'cst-list');
    this.panel.body.append(this.listNode);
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

  private renderList(): void {
    this.listNode.replaceChildren();
    const world = this.context.world();

    if (KNOWN_REGIONS.length === 0) {
      this.listNode.append(el('li', 'cst-empty', 'No regions known.'));
      return;
    }

    for (const region of KNOWN_REGIONS) {
      const isCurrent = region.id === world.regionId;
      const heading = el(
        'li',
        'cst-note',
        (isCurrent ? world.regionName : region.displayName).toUpperCase(),
      );
      this.listNode.append(heading);

      if (isCurrent) {
        for (const areaId of world.regionAreaIds) this.renderAreaRow(region.id, areaId, world.areaId);
      } else {
        this.renderRegionRow(region.id);
      }
    }
  }

  private renderAreaRow(regionId: string, areaId: string, currentAreaId: string): void {
    const here = areaId === currentAreaId;
    const item = el('li', here ? 'cst-item cst-item--blocked' : 'cst-item');
    const main = el('div', 'cst-item__main');
    main.append(el('span', 'cst-item__name', areaLabel(areaId)));
    item.append(main, el('span', 'cst-item__aside', here ? 'here' : areaId));
    if (!here) {
      item.addEventListener('click', () => {
        this.context.teleportTo(regionId, areaId);
      });
    }
    this.listNode.append(item);
  }

  /** A region the player is not currently in: one row, landing at its default area. */
  private renderRegionRow(regionId: string): void {
    const item = el('li', 'cst-item');
    const main = el('div', 'cst-item__main');
    main.append(
      el('span', 'cst-item__name', 'Travel here'),
      el('span', 'cst-item__note', "lands at the region's default area"),
    );
    item.append(main);
    item.addEventListener('click', () => {
      this.context.teleportTo(regionId);
    });
    this.listNode.append(item);
  }
}
