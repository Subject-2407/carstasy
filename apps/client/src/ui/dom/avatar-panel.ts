/**
 * The avatar panel: what the player looks like, and changing it.
 *
 * Every choice is a preset (SRS §22.1, and a deliberate decision — no sliders), and every
 * list comes from the catalogue or the palette rather than from this file: a jacket added
 * to `OUTER_STYLES` or a cloth ramp added to the palette appears here on the next load.
 * Garments a body is not offered — a skirt on a male body, a beard on a female one — are
 * not shown for it, and switching body carries the look across with `withGender`, so the
 * panel can never produce an appearance the game would refuse.
 *
 * ## The preview
 *
 * Drawn by the same rig the world uses, into a canvas scaled up by whole pixels — so what
 * you see here is exactly what walks down the street, frame for frame. It breathes, and
 * walks when asked, which is the only honest way to judge a look that is only ever seen
 * moving.
 */

import {
  AVATAR_OPTIONS,
  AVATAR_SPRITE_CONTRACT,
  BOTTOM_STYLES,
  DEFAULT_APPEARANCES,
  HAIR_STYLES,
  HEADWEAR_STYLES,
  OUTER_STYLES,
  SHOE_STYLES,
  TOP_STYLES,
  getPaletteColour,
  getRamp,
  isOfferedTo,
  withGender,
} from '@carstasy/game-data';
import { IDLE_BREATH_SECONDS, IDLE_FRAMES, TURN_FRAMES, WALK_FRAMES, cycleFrame, drawFigure, poseForFrame } from '@carstasy/avatar-rig';
import type { AvatarFrame } from '@carstasy/avatar-rig';
import type { AvatarAppearance, AvatarGender, SkinDetail } from '@carstasy/shared-types';
import { Panel, el } from './overlay.js';
import type { OverlayContext } from './overlay-context.js';

type Tab = 'body' | 'face' | 'hair' | 'clothes' | 'extras';
type PreviewMode = 'stand' | 'walk' | 'turn';

const PREVIEW_ZOOM = 3;
/** Rows of the canvas the preview shows: the figure, not the empty headroom above it. */
const PREVIEW_TOP = 24;

const rampHex = (ramp: string, step: number): string => {
  const colours = getRamp(ramp).colours;
  return (colours[Math.min(colours.length - 1, step)] ?? colours[0]!).hex;
};

export class AvatarPanel {
  private readonly panel: Panel;
  private readonly tabsNode: HTMLDivElement;
  private readonly controls: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly modeNode: HTMLDivElement;
  private tab: Tab = 'body';
  private mode: PreviewMode = 'stand';
  private frames = new Map<AvatarFrame, ImageData>();
  private framesFor: AvatarAppearance | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private clock = 0;

  constructor(
    parent: HTMLElement,
    private readonly context: OverlayContext,
  ) {
    this.panel = new Panel(parent, { title: 'Avatar', wide: true, left: true, onClose: () => this.stopPreview() });

    const preview = el('div', 'cst-avatar-preview');
    this.canvas = el('canvas');
    this.canvas.width = AVATAR_SPRITE_CONTRACT.canvasWidth;
    this.canvas.height = AVATAR_SPRITE_CONTRACT.canvasHeight - PREVIEW_TOP;
    this.canvas.style.width = `${this.canvas.width * PREVIEW_ZOOM}px`;
    this.canvas.style.height = `${this.canvas.height * PREVIEW_ZOOM}px`;
    this.modeNode = el('div', 'cst-choices');
    preview.append(this.canvas, this.modeNode);
    this.panel.body.append(preview);

    this.tabsNode = el('div', 'cst-tabs');
    this.controls = el('div', 'cst-avatar-controls');
    this.panel.body.append(this.tabsNode, this.controls);

    const randomise = el('button', 'cst-btn', 'Randomise');
    randomise.type = 'button';
    randomise.addEventListener('click', () => this.apply(randomAppearance(this.look.gender)));
    const reset = el('button', 'cst-btn', 'Reset');
    reset.type = 'button';
    reset.addEventListener('click', () => this.apply(DEFAULT_APPEARANCES[this.look.gender]));
    this.panel.foot.append(randomise, el('span', 'cst-foot__spacer'), reset);
    this.panel.foot.hidden = false;

    this.render();
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  setOpen(open: boolean): void {
    this.panel.setOpen(open);
    if (open) {
      this.render();
      this.startPreview();
    } else {
      this.stopPreview();
    }
  }

  destroy(): void {
    this.stopPreview();
    this.panel.destroy();
  }

  private get look(): AvatarAppearance {
    return this.context.appearance();
  }

  /** Wear a new appearance, or say why not. */
  private apply(look: AvatarAppearance): void {
    const problems = this.context.setAppearance(look);
    if (problems.length > 0) this.context.toast(`Can't wear that: ${problems[0]}`);
    this.render();
  }

  private change(edit: (look: AvatarAppearance) => AvatarAppearance): void {
    this.apply(edit(this.look));
  }

  // --- layout ---------------------------------------------------------------------------

  private render(): void {
    this.renderTabs();
    this.renderModes();
    this.controls.replaceChildren();
    const look = this.look;
    switch (this.tab) {
      case 'body':
        this.choices('Body', AVATAR_OPTIONS.genders, look.gender, (gender) => this.apply(withGender(look, gender)));
        this.choices(
          'Height',
          AVATAR_OPTIONS.heightsM.map((h) => ({ id: h, name: `${h.toFixed(2)} m` })),
          look.heightM,
          (heightM) => this.change((l) => ({ ...l, heightM })),
        );
        this.swatches('Skin', AVATAR_OPTIONS.skins.map((s) => ({ id: s.id, name: s.name, hex: rampHex(s.id, 3) })), look.skin, (skin) =>
          this.change((l) => ({ ...l, skin })),
        );
        break;
      case 'face':
        this.choices('Face shape', AVATAR_OPTIONS.faceShapes, look.face.shape, (shape) => this.change((l) => ({ ...l, face: { ...l.face, shape } })));
        this.choices('Eyes', AVATAR_OPTIONS.eyes, look.face.eyes, (eyes) => this.change((l) => ({ ...l, face: { ...l.face, eyes } })));
        this.swatches(
          'Eye colour',
          AVATAR_OPTIONS.irises.map((i) => ({ id: i.id, name: i.name, hex: getPaletteColour(`iris_${String(i.id).padStart(2, '0')}`).hex })),
          look.iris,
          (iris) => this.change((l) => ({ ...l, iris })),
        );
        this.choices('Brows', AVATAR_OPTIONS.brows, look.face.brows, (brows) => this.change((l) => ({ ...l, face: { ...l.face, brows } })));
        this.choices('Mouth', AVATAR_OPTIONS.mouths, look.face.mouth, (mouth) => this.change((l) => ({ ...l, face: { ...l.face, mouth } })));
        this.swatches(
          'Lips',
          AVATAR_OPTIONS.lips.map((option) => ({
            id: option.id,
            name: option.name,
            hex: option.id === null ? rampHex(look.skin, 2) : getPaletteColour(`lip_${String(option.id).padStart(2, '0')}`).hex,
          })),
          look.lips,
          (lips) => this.change((l) => ({ ...l, lips })),
        );
        this.toggles('Skin details', AVATAR_OPTIONS.skinDetails, look.face.details, (details) =>
          this.change((l) => ({ ...l, face: { ...l.face, details } })),
        );
        break;
      case 'hair':
        this.choices('Style', HAIR_STYLES.filter((h) => isOfferedTo(h, look.gender)), look.hair.style, (style) =>
          this.change((l) => ({ ...l, hair: { ...l.hair, style } })),
        );
        this.swatches(
          'Colour',
          AVATAR_OPTIONS.hairColours.map((c) => ({ id: c.id, name: c.name, hex: rampHex(`hair_${c.id}`, 2) })),
          look.hair.colour,
          (colour) => this.change((l) => ({ ...l, hair: { ...l.hair, colour } })),
        );
        if (look.gender === 'male') {
          this.choices('Facial hair', AVATAR_OPTIONS.facialHair, look.facialHair, (facialHair) => this.change((l) => ({ ...l, facialHair })));
        }
        break;
      case 'clothes':
        this.garment('Top', TOP_STYLES, look.top, false, (top) => this.change((l) => ({ ...l, top: top ?? l.top })));
        this.garment('Jacket', OUTER_STYLES, look.outer, true, (outer) => this.change((l) => ({ ...l, outer })));
        this.garment('Bottoms', BOTTOM_STYLES, look.bottom, false, (bottom) => this.change((l) => ({ ...l, bottom: bottom ?? l.bottom })));
        this.garment('Shoes', SHOE_STYLES, look.shoes, false, (shoes) =>
          this.change((l) => ({ ...l, shoes: shoes === null ? l.shoes : { ...shoes, sole: l.shoes.sole } })),
        );
        this.clothSwatches('Soles', look.shoes.sole, (sole) => this.change((l) => ({ ...l, shoes: { ...l.shoes, sole } })));
        break;
      case 'extras':
        this.garment('Hat', HEADWEAR_STYLES, look.headwear, true, (headwear) => this.change((l) => ({ ...l, headwear })));
        this.choices(
          'Eyewear',
          [{ id: null, name: 'None' }, ...AVATAR_OPTIONS.eyewear],
          look.eyewear,
          (eyewear) => this.change((l) => ({ ...l, eyewear })),
        );
        this.choices(
          'Watch',
          [
            { id: false, name: 'None' },
            { id: true, name: 'Watch' },
          ],
          look.watch,
          (watch) => this.change((l) => ({ ...l, watch })),
        );
        break;
    }
    this.drawPreview();
  }

  private renderTabs(): void {
    this.tabsNode.replaceChildren();
    for (const [id, label] of [
      ['body', 'Body'],
      ['face', 'Face'],
      ['hair', 'Hair'],
      ['clothes', 'Clothes'],
      ['extras', 'Extras'],
    ] as const) {
      const button = el('button', 'cst-tab', label);
      button.type = 'button';
      button.setAttribute('aria-selected', String(this.tab === id));
      button.addEventListener('click', () => {
        this.tab = id;
        this.render();
      });
      this.tabsNode.append(button);
    }
  }

  private renderModes(): void {
    this.modeNode.replaceChildren();
    for (const [id, label] of [
      ['stand', 'Stand'],
      ['walk', 'Walk'],
      ['turn', 'Turn'],
    ] as const) {
      const button = el('button', 'cst-choice', label);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(this.mode === id));
      button.addEventListener('click', () => {
        this.mode = id;
        this.renderModes();
      });
      this.modeNode.append(button);
    }
  }

  // --- controls -------------------------------------------------------------------------

  private row(label: string): HTMLDivElement {
    const row = el('div', 'cst-avatar-row');
    row.append(el('div', 'cst-row__label', label));
    const body = el('div', 'cst-choices');
    row.append(body);
    this.controls.append(row);
    return body;
  }

  private choices<T>(label: string, options: readonly { id: T; name: string }[], current: T, pick: (value: T) => void): void {
    const body = this.row(label);
    for (const option of options) {
      const button = el('button', 'cst-choice', option.name);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(option.id === current));
      button.addEventListener('click', () => pick(option.id));
      body.append(button);
    }
  }

  private toggles(label: string, options: readonly { id: SkinDetail; name: string }[], current: readonly SkinDetail[], pick: (value: SkinDetail[]) => void): void {
    const body = this.row(label);
    for (const option of options) {
      const on = current.includes(option.id);
      const button = el('button', 'cst-choice', option.name);
      button.type = 'button';
      button.setAttribute('aria-pressed', String(on));
      button.addEventListener('click', () => pick(on ? current.filter((d) => d !== option.id) : [...current, option.id]));
      body.append(button);
    }
  }

  private swatches<T>(label: string, options: readonly { id: T; name: string; hex: string }[], current: T, pick: (value: T) => void): void {
    const body = this.row(label);
    for (const option of options) {
      const button = el('button', 'cst-swatch');
      button.type = 'button';
      button.title = option.name;
      button.style.background = option.hex;
      button.setAttribute('aria-pressed', String(option.id === current));
      button.addEventListener('click', () => pick(option.id));
      body.append(button);
    }
  }

  private clothSwatches(label: string, current: string, pick: (colour: string) => void): void {
    this.swatches(
      label,
      AVATAR_OPTIONS.clothColours.map((c) => ({ id: c.id, name: c.name, hex: rampHex(`cloth_${c.id}`, 2) })),
      current,
      pick,
    );
  }

  /** A garment: its style (or none, where it is optional), and its cloth. */
  private garment<G extends { style: string; colour: string }>(
    label: string,
    table: readonly { id: string; name: string; genders?: readonly AvatarGender[] }[],
    current: G | null,
    optional: boolean,
    pick: (garment: { style: string; colour: string } | null) => void,
  ): void {
    const offered = table.filter((entry) => isOfferedTo(entry, this.look.gender));
    const colour = current?.colour ?? 'black';
    this.choices(
      label,
      [...(optional ? [{ id: null as string | null, name: 'None' }] : []), ...offered.map((entry) => ({ id: entry.id as string | null, name: entry.name }))],
      current?.style ?? null,
      (style) => pick(style === null ? null : { style, colour }),
    );
    if (current !== null) this.clothSwatches(`${label} colour`, current.colour, (next) => pick({ style: current.style, colour: next }));
  }

  // --- preview --------------------------------------------------------------------------

  private startPreview(): void {
    if (this.timer !== null) return;
    this.timer = setInterval(() => {
      this.clock += 0.1;
      this.drawPreview();
    }, 100);
  }

  private stopPreview(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
  }

  private previewFrame(): AvatarFrame {
    if (this.mode === 'walk') return cycleFrame(WALK_FRAMES, this.clock * 1.25);
    if (this.mode === 'turn') {
      const t = (this.clock * 0.6) % 1;
      return t < 0.25 ? IDLE_FRAMES[0] : t < 0.5 ? TURN_FRAMES[0] : t < 0.75 ? TURN_FRAMES[1] : TURN_FRAMES[0];
    }
    return cycleFrame(IDLE_FRAMES, this.clock / IDLE_BREATH_SECONDS);
  }

  private drawPreview(): void {
    const look = this.look;
    if (this.framesFor !== look) {
      this.frames = new Map();
      this.framesFor = look;
    }
    const frame = this.previewFrame();
    let data = this.frames.get(frame);
    if (data === undefined) {
      const contract = AVATAR_SPRITE_CONTRACT;
      const image = drawFigure(look, poseForFrame(frame), {
        canvasWidth: contract.canvasWidth,
        canvasHeight: contract.canvasHeight,
        originX: contract.originX,
        originY: contract.originY,
      });
      data = new ImageData(this.canvas.width, this.canvas.height);
      for (let y = 0; y < this.canvas.height; y++) {
        for (let x = 0; x < this.canvas.width; x++) {
          const id = image.pixels[(y + PREVIEW_TOP) * image.width + x];
          if (id === null || id === undefined) continue;
          const c = getPaletteColour(id);
          const i = (y * this.canvas.width + x) * 4;
          data.data[i] = c.r;
          data.data[i + 1] = c.g;
          data.data[i + 2] = c.b;
          data.data[i + 3] = 255;
        }
      }
      this.frames.set(frame, data);
    }
    const context = this.canvas.getContext('2d');
    // A turn shows the far side by mirroring, exactly as the world does.
    const mirrored = this.mode === 'turn' && (this.clock * 0.6) % 1 >= 0.75;
    this.canvas.style.transform = mirrored ? 'scaleX(-1)' : '';
    context?.putImageData(data, 0, 0);
  }
}

/** Something plausible to wear, for the Randomise button. The UI's dice, not the simulation's. */
function randomAppearance(gender: AvatarGender): AvatarAppearance {
  const pick = <T>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)] as T;
  const offered = <T extends { genders?: readonly AvatarGender[] }>(list: readonly T[]): T[] => list.filter((entry) => isOfferedTo(entry, gender));
  const cloth = (): string => pick(AVATAR_OPTIONS.clothColours).id;
  const maybe = <T>(chance: number, value: () => T): T | null => (Math.random() < chance ? value() : null);
  return {
    gender,
    heightM: pick(gender === 'male' ? AVATAR_OPTIONS.heightsM.slice(2) : AVATAR_OPTIONS.heightsM.slice(0, 5)),
    skin: pick(AVATAR_OPTIONS.skins).id,
    face: {
      shape: pick(AVATAR_OPTIONS.faceShapes).id,
      eyes: pick(AVATAR_OPTIONS.eyes).id,
      brows: pick(AVATAR_OPTIONS.brows).id,
      mouth: pick(AVATAR_OPTIONS.mouths).id,
      details: AVATAR_OPTIONS.skinDetails.filter(() => Math.random() < 0.15).map((d) => d.id),
    },
    hair: { style: pick(offered(HAIR_STYLES)).id, colour: pick(AVATAR_OPTIONS.hairColours.slice(0, 9)).id },
    facialHair: gender === 'male' ? pick(AVATAR_OPTIONS.facialHair).id : 'none',
    iris: pick(AVATAR_OPTIONS.irises).id,
    lips: gender === 'female' ? pick(AVATAR_OPTIONS.lips).id : null,
    top: { style: pick(offered(TOP_STYLES)).id, colour: cloth() },
    outer: maybe(0.4, () => ({ style: pick(offered(OUTER_STYLES)).id, colour: cloth() })),
    bottom: { style: pick(offered(BOTTOM_STYLES)).id, colour: cloth() },
    shoes: { style: pick(offered(SHOE_STYLES)).id, colour: cloth(), sole: pick(['white', 'black', 'brown', 'cream']) },
    headwear: maybe(0.25, () => ({ style: pick(offered(HEADWEAR_STYLES)).id, colour: cloth() })),
    eyewear: maybe(0.2, () => pick(AVATAR_OPTIONS.eyewear).id),
    watch: Math.random() < 0.3,
  };
}
