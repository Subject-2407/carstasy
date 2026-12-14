/**
 * The HTML layer above the game canvas.
 *
 * Carstasy has two kinds of interface and they want opposite things. The driving HUD is
 * *part of the world*: pixel font, integer-snapped, six lines of it sitting on the
 * world's floor, and it must never leave the 640×360 canvas. Menus are not — a part
 * catalogue is a scrolling list of a hundred and fifty things with prices, and drawing
 * that in a bitmap font inside 360 rows would be a fight with the medium for no gain.
 *
 * So menus are ordinary HTML, layered over the canvas, which is what the design specification asks
 * for. The canvas keeps its pixels; the panels get real text, real scrolling and real
 * focus handling for free.
 *
 * ## Why the styles are in here
 *
 * Injected from TypeScript rather than shipped as a stylesheet, because the palette
 * they are built from lives in `@carstasy/game-data` and is the same ramp the artwork
 * uses. A separate `.css` file would have meant restating those hex
 * values by hand, and a UI whose accent colour has quietly drifted from the game's is
 * exactly the kind of duplication the palette exists to prevent.
 *
 * ## Input
 *
 * The overlay is `pointer-events: none` and every panel turns it back on for itself, so
 * a panel never blocks a click on the world it is not covering. Keyboard is left alone
 * on purpose: driving with the debug panel open is useful, and a menu that stole the
 * throttle the moment it appeared would be worse than one that never appeared. The one
 * exception is a focused text field, which `suspendGameInputWhileTyping` handles.
 */

import { getPaletteColour } from '@carstasy/game-data';

const STYLE_ELEMENT_ID = 'carstasy-overlay-style';
const ROOT_ELEMENT_ID = 'carstasy-overlay';

/** Palette entries the overlay is built from, resolved once. */
const colour = (id: string): string => getPaletteColour(id).hex;

function overlayStyles(): string {
  const ink = colour('ui_04');
  const dim = colour('ui_03');
  const panel = colour('ui_01');
  const panelDeep = colour('ui_00');
  const edge = colour('ui_02');
  const accent = colour('ui_accent_01');
  const warn = colour('alert_01');
  const bad = colour('alert_00');
  const good = colour('alert_02');

  return `
#${ROOT_ELEMENT_ID} {
  position: fixed;
  inset: 0;
  pointer-events: none;
  z-index: 10;
  font: 12px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: ${ink};
  --cst-ink: ${ink};
  --cst-dim: ${dim};
  --cst-panel: ${panel};
  --cst-panel-deep: ${panelDeep};
  --cst-edge: ${edge};
  --cst-accent: ${accent};
  --cst-warn: ${warn};
  --cst-bad: ${bad};
  --cst-good: ${good};
}
#${ROOT_ELEMENT_ID}[hidden] { display: none; }
#${ROOT_ELEMENT_ID} * { box-sizing: border-box; }

.cst-bar {
  position: absolute;
  top: 8px;
  right: 8px;
  display: flex;
  gap: 4px;
  pointer-events: auto;
}
.cst-btn {
  appearance: none;
  border: 1px solid var(--cst-edge);
  background: var(--cst-panel);
  color: var(--cst-ink);
  font: inherit;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  padding: 4px 9px;
  cursor: pointer;
  border-radius: 2px;
}
.cst-btn:hover { border-color: var(--cst-accent); color: var(--cst-accent); }
.cst-btn[aria-pressed='true'] { border-color: var(--cst-accent); color: var(--cst-accent); }
.cst-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.cst-btn--danger:hover { border-color: var(--cst-bad); color: var(--cst-bad); }

.cst-panel {
  position: absolute;
  top: 40px;
  right: 8px;
  width: 340px;
  max-height: calc(100vh - 56px);
  display: flex;
  flex-direction: column;
  background: var(--cst-panel-deep);
  border: 1px solid var(--cst-edge);
  border-radius: 3px;
  pointer-events: auto;
  box-shadow: 0 8px 28px rgb(0 0 0 / 55%);
}
.cst-panel[hidden] { display: none; }
.cst-panel--wide { width: 460px; }
.cst-panel--left { right: auto; left: 8px; }

.cst-panel__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 9px;
  border-bottom: 1px solid var(--cst-edge);
  background: var(--cst-panel);
  text-transform: uppercase;
  letter-spacing: 0.08em;
  font-size: 11px;
}
.cst-panel__title { flex: 1; }
.cst-panel__body { overflow-y: auto; padding: 4px 0 8px; }

.cst-tabs { display: flex; gap: 2px; padding: 6px 6px 0; flex-wrap: wrap; }
.cst-tab {
  appearance: none;
  border: 1px solid transparent;
  border-bottom: none;
  background: none;
  color: var(--cst-dim);
  font: inherit;
  font-size: 11px;
  padding: 3px 8px;
  cursor: pointer;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.cst-tab[aria-selected='true'] {
  color: var(--cst-accent);
  border-color: var(--cst-edge);
  background: var(--cst-panel);
}

.cst-section { border-top: 1px solid var(--cst-edge); }
.cst-section:first-child { border-top: none; }
.cst-section__head {
  width: 100%;
  appearance: none;
  border: none;
  background: none;
  color: var(--cst-dim);
  font: inherit;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  text-align: left;
  padding: 6px 9px;
  cursor: pointer;
  display: flex;
  gap: 6px;
  align-items: baseline;
}
.cst-section__head:hover { color: var(--cst-accent); }
.cst-section__mark { width: 8px; display: inline-block; }
.cst-section__rows { padding: 0 9px 7px; }

.cst-row { display: flex; gap: 8px; justify-content: space-between; padding: 1px 0; }
.cst-row__label { color: var(--cst-dim); white-space: nowrap; }
.cst-row__value { text-align: right; font-variant-numeric: tabular-nums; }
.cst-row__value--warn { color: var(--cst-warn); }
.cst-row__value--bad { color: var(--cst-bad); }
.cst-row__value--good { color: var(--cst-good); }

.cst-meter { height: 3px; background: var(--cst-panel); margin: 3px 0 5px; }
.cst-meter__fill { height: 100%; background: var(--cst-accent); transition: width 90ms linear; }
.cst-meter__fill--warn { background: var(--cst-warn); }
.cst-meter__fill--bad { background: var(--cst-bad); }

.cst-list { list-style: none; margin: 0; padding: 0; }
.cst-item {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 5px 9px;
  border-bottom: 1px solid color-mix(in srgb, var(--cst-edge) 45%, transparent);
  cursor: pointer;
}
.cst-item:hover { background: var(--cst-panel); }
.cst-item[aria-selected='true'] { background: var(--cst-panel); border-left: 2px solid var(--cst-accent); }
.cst-item__main { flex: 1; min-width: 0; }
.cst-item__name { display: block; }
.cst-item__note { display: block; color: var(--cst-dim); font-size: 11px; }
.cst-item__aside { color: var(--cst-dim); font-size: 11px; white-space: nowrap; text-align: right; }
.cst-item--blocked { opacity: 0.45; cursor: not-allowed; }

.cst-tier {
  display: inline-block;
  min-width: 18px;
  text-align: center;
  border: 1px solid var(--cst-edge);
  border-radius: 2px;
  font-size: 10px;
  padding: 0 2px;
  color: var(--cst-dim);
}
.cst-tier--t3 { color: var(--cst-good); border-color: currentColor; }
.cst-tier--t4 { color: var(--cst-warn); border-color: currentColor; }
.cst-tier--t5 { color: var(--cst-bad); border-color: currentColor; }
.cst-part-status {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 5px;
  margin-top: 2px;
  font-size: 10px;
  font-variant-numeric: tabular-nums;
}
.cst-chip {
  display: inline-block;
  padding: 0 4px;
  border: 1px solid var(--cst-edge);
  border-radius: 2px;
  color: var(--cst-dim);
}
.cst-chip--good { color: var(--cst-good); border-color: color-mix(in srgb, var(--cst-good) 55%, transparent); }
.cst-chip--warn { color: var(--cst-warn); border-color: color-mix(in srgb, var(--cst-warn) 65%, transparent); }
.cst-chip--bad { color: var(--cst-bad); border-color: color-mix(in srgb, var(--cst-bad) 75%, transparent); }

.cst-empty { padding: 12px 9px; color: var(--cst-dim); }
.cst-foot {
  border-top: 1px solid var(--cst-edge);
  padding: 6px 9px;
  display: flex;
  gap: 6px;
  align-items: center;
  background: var(--cst-panel);
}
.cst-foot__spacer { flex: 1; }
.cst-note { color: var(--cst-dim); font-size: 11px; padding: 0 9px 6px; }

.cst-avatar-preview {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 9px 4px;
  background: var(--cst-panel);
  border-bottom: 1px solid var(--cst-edge);
}
.cst-avatar-preview canvas { image-rendering: pixelated; image-rendering: crisp-edges; }
.cst-avatar-controls { padding: 4px 9px 8px; }
.cst-avatar-row { padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, var(--cst-edge) 45%, transparent); }
.cst-avatar-row:last-child { border-bottom: none; }
.cst-avatar-row .cst-row__label { margin-bottom: 4px; }
.cst-choices { display: flex; flex-wrap: wrap; gap: 3px; }
.cst-choice {
  appearance: none;
  border: 1px solid var(--cst-edge);
  background: var(--cst-panel);
  color: var(--cst-ink);
  font: inherit;
  font-size: 11px;
  padding: 2px 7px;
  border-radius: 2px;
  cursor: pointer;
}
.cst-choice:hover { border-color: var(--cst-accent); }
.cst-choice[aria-pressed='true'] { border-color: var(--cst-accent); color: var(--cst-accent); }
.cst-swatch {
  appearance: none;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--cst-edge);
  border-radius: 2px;
  cursor: pointer;
}
.cst-swatch:hover { border-color: var(--cst-ink); }
.cst-swatch[aria-pressed='true'] { outline: 2px solid var(--cst-accent); outline-offset: 1px; }
select.cst-select, input.cst-input {
  appearance: none;
  background: var(--cst-panel);
  border: 1px solid var(--cst-edge);
  color: var(--cst-ink);
  font: inherit;
  padding: 3px 6px;
  border-radius: 2px;
  max-width: 100%;
}
.cst-toast {
  position: absolute;
  left: 50%;
  bottom: 76px;
  transform: translateX(-50%);
  background: var(--cst-panel-deep);
  border: 1px solid var(--cst-edge);
  padding: 5px 12px;
  border-radius: 2px;
  opacity: 0;
  transition: opacity 140ms linear;
}
.cst-toast[data-shown='true'] { opacity: 1; }
.cst-setting-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 5px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--cst-edge) 40%, transparent);
}
.cst-setting-row:last-child { border-bottom: none; }
.cst-setting-row__info { flex: 1; min-width: 0; }
.cst-setting-row__title { display: block; color: var(--cst-ink); }
.cst-setting-row__desc { display: block; color: var(--cst-dim); font-size: 10px; }
.cst-slider-wrap { display: flex; align-items: center; gap: 6px; min-width: 132px; }
.cst-slider {
  flex: 1;
  accent-color: var(--cst-accent);
  cursor: pointer;
  margin: 0;
}
.cst-slider__val {
  min-width: 34px;
  text-align: right;
  font-variant-numeric: tabular-nums;
  color: var(--cst-dim);
  font-size: 11px;
}
.cst-hint-bar {
  position: absolute;
  top: 8px;
  left: 8px;
  max-width: min(620px, calc(100vw - 520px));
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  background: color-mix(in srgb, var(--cst-panel-deep) 88%, transparent);
  border: 1px solid var(--cst-edge);
  border-radius: 2px;
  pointer-events: auto;
  font-size: 11px;
  color: var(--cst-dim);
}
.cst-hint-bar[hidden] { display: none; }
.cst-hint-bar__text { flex: 1; line-height: 1.4; }
.cst-hint-bar__tag {
  color: var(--cst-accent);
  text-transform: uppercase;
  letter-spacing: 0.06em;
  margin-right: 6px;
}
.cst-hint-bar__actions { display: flex; gap: 3px; flex-shrink: 0; }
.cst-key {
  display: inline-block;
  padding: 0 4px;
  border: 1px solid var(--cst-edge);
  border-radius: 2px;
  background: var(--cst-panel);
  color: var(--cst-ink);
  font-size: 10px;
}
.cst-tune-summary {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  padding: 6px 9px;
  border-bottom: 1px solid var(--cst-edge);
  background: var(--cst-panel);
  font-size: 11px;
}
.cst-tune-list { padding: 4px 9px 8px; }
.cst-tune-row {
  padding: 6px 0;
  border-bottom: 1px solid color-mix(in srgb, var(--cst-edge) 40%, transparent);
}
.cst-tune-row:last-child { border-bottom: none; }
.cst-tune-row__head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  margin-bottom: 3px;
}
.cst-tune-row__val {
  color: var(--cst-accent);
  font-variant-numeric: tabular-nums;
  font-size: 11px;
}
.cst-tune-row__locked {
  color: var(--cst-dim);
  font-size: 10px;
  font-style: italic;
}
.cst-tune-row__slider {
  width: 100%;
  accent-color: var(--cst-accent);
  cursor: pointer;
  margin: 2px 0;
}
.cst-tune-row__slider:disabled { opacity: 0.35; cursor: not-allowed; }
.cst-tune-row__bounds {
  display: flex;
  justify-content: space-between;
  color: var(--cst-dim);
  font-size: 10px;
}

.cst-dbg-controls {
  padding: 5px 9px 8px;
  border-top: 1px solid color-mix(in srgb, var(--cst-edge) 55%, transparent);
  display: flex;
  flex-direction: column;
  gap: 5px;
}
.cst-dbg-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-bottom: 2px;
}
.cst-dbg-presets .cst-btn {
  padding: 2px 6px;
  font-size: 10px;
}
.cst-dbg-slider {
  display: grid;
  grid-template-columns: 88px 1fr 94px;
  align-items: center;
  gap: 6px;
  font-size: 11px;
}
.cst-dbg-slider__label {
  color: var(--cst-dim);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.cst-dbg-slider__val {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.cst-dbg-slider__val--good { color: var(--cst-good); }
.cst-dbg-slider__val--warn { color: var(--cst-warn); }
.cst-dbg-slider__val--bad { color: var(--cst-bad); }
`;
}

/**
 * Create the overlay root, once per page.
 *
 * Idempotent because the world scene restarts on every area crossing (`scene.restart`),
 * and a `create()` that appended a second overlay each time would stack them until the
 * page was full of dead panels — the same trap the debug overlay scene documents.
 */
export function ensureOverlayRoot(): HTMLDivElement {
  const existing = document.getElementById(ROOT_ELEMENT_ID);
  if (existing instanceof HTMLDivElement) return existing;

  if (document.getElementById(STYLE_ELEMENT_ID) === null) {
    const style = document.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    style.textContent = overlayStyles();
    document.head.append(style);
  }

  const root = document.createElement('div');
  root.id = ROOT_ELEMENT_ID;
  document.body.append(root);
  return root;
}

// ---------------------------------------------------------------------------
// Building blocks
// ---------------------------------------------------------------------------

/** Make an element with a class and optional text, because doing it inline is noise. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export interface PanelOptions {
  title: string;
  /** Wider layout, for lists with prices and specs. */
  wide?: boolean;
  /** Dock to the left instead of the right. */
  left?: boolean;
  /** Called when the panel's close button is used. */
  onClose?: () => void;
}

/**
 * A titled, closable, scrollable box.
 *
 * Deliberately thin: it owns a head, a scrolling body and a foot, and knows nothing
 * about what goes in them. Every panel in the game is this plus content, which is what
 * keeps three quite different screens — telemetry, a spawn list, a bag — looking like
 * one application.
 */
export class Panel {
  readonly root: HTMLDivElement;
  readonly body: HTMLDivElement;
  readonly foot: HTMLDivElement;
  private readonly titleNode: HTMLSpanElement;

  constructor(parent: HTMLElement, options: PanelOptions) {
    this.root = el('div', 'cst-panel');
    if (options.wide === true) this.root.classList.add('cst-panel--wide');
    if (options.left === true) this.root.classList.add('cst-panel--left');
    this.root.hidden = true;

    const head = el('div', 'cst-panel__head');
    this.titleNode = el('span', 'cst-panel__title', options.title);
    const close = el('button', 'cst-btn', '×');
    close.type = 'button';
    close.title = 'Close';
    close.addEventListener('click', () => {
      this.setOpen(false);
      options.onClose?.();
    });
    head.append(this.titleNode, close);

    this.body = el('div', 'cst-panel__body');
    this.foot = el('div', 'cst-foot');
    this.foot.hidden = true;

    this.root.append(head, this.body, this.foot);
    parent.append(this.root);
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  setOpen(open: boolean): void {
    this.root.hidden = !open;
  }

  setTitle(title: string): void {
    if (this.titleNode.textContent !== title) this.titleNode.textContent = title;
  }

  destroy(): void {
    this.root.remove();
  }
}

/**
 * A collapsible group of label/value rows.
 *
 * The debug panel's whole structure. Rows are created once and only their *values* are
 * written afterwards — a panel that rebuilt its DOM sixty times a second would drop
 * frames on the thing it exists to measure, and would also lose the user's text
 * selection every time they tried to read a number.
 */
export class Section {
  readonly root: HTMLDivElement;
  private readonly rows = new Map<string, HTMLSpanElement>();
  private readonly rowsNode: HTMLDivElement;
  private readonly mark: HTMLSpanElement;
  private open: boolean;

  constructor(parent: HTMLElement, title: string, startOpen = true) {
    this.open = startOpen;
    this.root = el('div', 'cst-section');

    const head = el('button', 'cst-section__head');
    head.type = 'button';
    this.mark = el('span', 'cst-section__mark', startOpen ? '▾' : '▸');
    head.append(this.mark, el('span', undefined, title));
    head.addEventListener('click', () => {
      this.setOpen(!this.open);
    });

    this.rowsNode = el('div', 'cst-section__rows');
    this.rowsNode.hidden = !startOpen;

    this.root.append(head, this.rowsNode);
    parent.append(this.root);
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.mark.textContent = open ? '▾' : '▸';
    this.rowsNode.hidden = !open;
  }

  /**
   * Write a row, creating it on first use.
   *
   * `tone` colours the value without the caller having to know a class name, which is
   * what keeps "this number is bad" a statement about the number rather than about CSS.
   */
  set(label: string, value: string, tone: 'plain' | 'good' | 'warn' | 'bad' = 'plain'): void {
    let valueNode = this.rows.get(label);
    if (valueNode === undefined) {
      const row = el('div', 'cst-row');
      row.append(el('span', 'cst-row__label', label));
      valueNode = el('span', 'cst-row__value');
      row.append(valueNode);
      this.rowsNode.append(row);
      this.rows.set(label, valueNode);
    }
    // Only touch the DOM when something actually changed: this runs every frame.
    if (valueNode.textContent !== value) valueNode.textContent = value;
    const className = tone === 'plain' ? 'cst-row__value' : `cst-row__value cst-row__value--${tone}`;
    if (valueNode.className !== className) valueNode.className = className;
  }

  /** Whether the section is expanded. Providers can skip work for a closed one. */
  get isOpen(): boolean {
    return this.open;
  }
}

/** A thin horizontal bar, for fuel, heat, nitrous and carry weight. */
export class Meter {
  readonly root: HTMLDivElement;
  private readonly fill: HTMLDivElement;

  constructor(parent: HTMLElement) {
    this.root = el('div', 'cst-meter');
    this.fill = el('div', 'cst-meter__fill');
    this.root.append(this.fill);
    parent.append(this.root);
  }

  set(fraction: number, tone: 'plain' | 'warn' | 'bad' = 'plain'): void {
    const clamped = fraction < 0 ? 0 : fraction > 1 ? 1 : fraction;
    const width = `${(clamped * 100).toFixed(1)}%`;
    if (this.fill.style.width !== width) this.fill.style.width = width;
    const className = tone === 'plain' ? 'cst-meter__fill' : `cst-meter__fill cst-meter__fill--${tone}`;
    if (this.fill.className !== className) this.fill.className = className;
  }
}

/** A short message that fades in and out. For "picked up", "installed", "won't fit". */
export class Toast {
  private readonly node: HTMLDivElement;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(parent: HTMLElement) {
    this.node = el('div', 'cst-toast');
    parent.append(this.node);
  }

  show(message: string, milliseconds = 2200): void {
    this.node.textContent = message;
    this.node.dataset.shown = 'true';
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.node.dataset.shown = 'false';
      this.timer = null;
    }, milliseconds);
  }

  destroy(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.node.remove();
  }
}

/** A toolbar button that toggles a panel. Returns the button so callers can restyle it. */
export function toolbarButton(
  bar: HTMLElement,
  label: string,
  onToggle: () => void,
): HTMLButtonElement {
  const button = el('button', 'cst-btn', label);
  button.type = 'button';
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', onToggle);
  bar.append(button);
  return button;
}

/** The row of buttons in the top-right corner. One per page, like the root. */
export function ensureToolbar(root: HTMLElement): HTMLDivElement {
  const existing = root.querySelector('.cst-bar');
  if (existing instanceof HTMLDivElement) return existing;
  const bar = el('div', 'cst-bar');
  root.append(bar);
  return bar;
}

/**
 * Stop the driving controls while the player is typing into the overlay.
 *
 * `InputManager` listens on `window`, so a search box would otherwise send every
 * keystroke to the car as well as to the field — typing "turbo" would floor the
 * throttle. Only *typing* suspends: keeping the throttle live while a panel is merely
 * open is deliberate, because reading telemetry while driving is the whole point of a
 * telemetry panel.
 *
 * Returns a detach function, in the same shape as `InputManager.attach`.
 */
export function suspendGameInputWhileTyping(
  root: HTMLElement,
  setSuspended: (suspended: boolean) => void,
): () => void {
  const isTextEntry = (target: EventTarget | null): boolean =>
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement;

  const onFocusIn = (event: FocusEvent): void => {
    if (isTextEntry(event.target)) setSuspended(true);
  };
  const onFocusOut = (event: FocusEvent): void => {
    if (isTextEntry(event.target)) setSuspended(false);
  };

  root.addEventListener('focusin', onFocusIn);
  root.addEventListener('focusout', onFocusOut);
  return () => {
    root.removeEventListener('focusin', onFocusIn);
    root.removeEventListener('focusout', onFocusOut);
    setSuspended(false);
  };
}
