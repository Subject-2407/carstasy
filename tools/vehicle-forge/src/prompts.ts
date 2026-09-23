/**
 * Prompt packs for generating Carstasy artwork and audio outside the repository
 * (SRS §40, CLAUDE.md §5).
 *
 * Every asset slot in the game is swappable: drop a hand-drawn or AI-generated PNG onto
 * the same path with the same canvas and origin and it works with no engine change.
 * What has always been missing is the other half of that promise — the *brief*. A
 * generator that is not told the canvas, the origin, the attachment point, the palette
 * discipline and the lighting convention will produce something beautiful that fails the
 * validator.
 *
 * So this module writes the brief, per slot, from the same model data the forge and the
 * validator read. Three consequences, and all three are the point:
 *
 * - the prompt cannot drift from the contract, because it is generated from it;
 * - a person can paste one prompt and get one file that drops straight in;
 * - and the machine-readable half (`prompts.json`) can be fed to a batch pipeline later
 *   without anybody re-typing a hundred and sixty canvases.
 */

import {
  PART_CATALOGUE,
  PART_TIER_NAMES,
  PIXELS_PER_METER,
  getPartSlotInfo,
  getVehicleSpriteContract,
} from '@carstasy/game-data';
import type { PartDefinition, PartSlot, VehicleModel } from '@carstasy/shared-types';

/** One generated brief: what to make, and where it goes when it is made. */
export interface AssetPrompt {
  /** Path under `assets/`, relative. Where the finished file must land. */
  path: string;
  /** The asset id the validator will derive from that path. */
  assetId: string;
  /** What kind of thing this is, for a batch pipeline to route on. */
  kind: 'sprite' | 'audio' | 'icon';
  /** The prompt itself, ready to paste. */
  prompt: string;
}

/**
 * The rules every visual prompt repeats.
 *
 * Repeated in full in each prompt rather than referenced, because a prompt is pasted
 * somewhere that cannot see the rest of the document, and a generator that has not been
 * told "no anti-aliasing" will anti-alias.
 */
const PIXEL_RULES = [
  '- 2D side-view pixel art, no perspective, no three-quarter view',
  '- exactly 1:1 pixel scale: one art pixel is one game pixel, no upscaling',
  '- hard edges only: no anti-aliasing, no soft shadows, no gradients',
  '- alpha is binary: every pixel fully opaque or fully transparent',
  '- limited palette, flat shading, one light source from the upper left',
  '- neutral mid-daylight colours; day, night and weather are applied at runtime',
  '- transparent background, no ground shadow, no text, no logos, no UI',
].join('\n');

function canvasBlock(model: VehicleModel): string {
  const { sprite } = model;
  return [
    `Canvas: ${sprite.canvasWidth} x ${sprite.canvasHeight} pixels, exactly.`,
    `Origin: (${sprite.origin.x}, ${sprite.origin.y}) — the ground-contact centreline.`,
    `The vehicle faces RIGHT. The left-facing sprite is this one mirrored; do not draw it.`,
    `Wheel centres: ${sprite.wheelCentres.map((w) => `(${w.x}, ${w.y})`).join(', ')}.`,
  ].join('\n');
}

/**
 * Which stretch of the car each panel owns, as a fraction of body length from the tail.
 *
 * Measured off the reference's own shut lines rather than invented — a photograph of a
 * car draws its panel boundaries for you, in black.
 */
/** The panels a body is built from. Every one of them is required. */
export const BODY_PANEL_SLOTS: readonly PartSlot[] = Object.freeze([
  'rear_bumper',
  'boot',
  'rear_quarter',
  'door',
  'fender',
  'hood',
  'front_bumper',
  'roof',
  'rocker',
]);

const PANEL_REGION: Readonly<Record<string, string>> = Object.freeze({
  rear_bumper: 'the rearmost 15% of the car, below the beltline',
  boot: 'the rear deck above the beltline, from the tail to 26% along',
  rear_quarter: 'the wing over the back wheel, 15% to 31% along, below the beltline',
  door: 'both doors, 31% to 72% along, below the beltline',
  fender: 'the front wing over the front wheel, 72% to 80% along',
  hood: 'the bonnet, from 80% along to the nose, above the beltline',
  front_bumper: 'the nose, from 80% along to the front, below the beltline',
  roof: 'the whole greenhouse: roof panel, pillars and glazing, 26% to 72% along',
  rocker: 'the sill between the two wheel arches, the lowest few rows of the body',
});

/**
 * The brief for one body panel.
 *
 * **There is no whole-car brief any more.** A vehicle used to be one `body_right`
 * sprite with parts laid over the top, and it looked exactly like what it was — a
 * bumper-shaped sticker on a car that already had a bumper. The panels *are* the car
 * now: they tile the silhouette between them, and fitting a part replaces a panel
 * instead of covering one.
 *
 * Which means the single most important line in this brief is the last one. A panel
 * drawn on its own tight bounding box, or drawn to look good in isolation, will not
 * meet its neighbours — and nine panels that each look right separately still make a
 * car that looks wrong. They have to be cut from one drawing of the whole car, which is
 * exactly what the forge does and exactly what a generator has to be told to do.
 */
export function panelPrompt(
  model: VehicleModel,
  slot: PartSlot,
  referenceImage: string,
): AssetPrompt {
  const region = PANEL_REGION[slot] ?? 'its own region of the body';
  return {
    path: `vehicles/${model.manufacturer}/${model.id}/sprites/components/${slot}/stock.png`,
    assetId: `${model.id}_${slot}_stock`,
    kind: 'sprite',
    prompt: [
      `Draw the ${getPartSlotInfo(slot).displayName.toLowerCase()} of a ${model.category} for the game Carstasy.`,
      '',
      `Vehicle: ${model.displayName} — ${model.powertrain.displacementLitres}L ${model.powertrain.layout} ${model.powertrain.cylinderCount}, ${model.driveType.toUpperCase()}.`,
      `Reference photograph: ${referenceImage}`,
      'Interpret the reference; do not trace it. Keep the proportions and the character.',
      '',
      canvasBlock(model),
      '',
      `THIS PANEL COVERS: ${region}.`,
      'Everything else on the canvas is transparent.',
      '',
      'Requirements:',
      PIXEL_RULES,
      '- draw the WHOLE car first, lit by one light source, then keep only this panel and',
      '  erase the rest. The panels have to butt together with no seam and no gap, and',
      '  nine panels drawn separately will not: they will disagree about the beltline, the',
      '  character line and where the light is coming from',
      '- leave a one-pixel dark shut line along the edges this panel shares with its',
        "  neighbours — that is what makes a car read as panels rather than as a slab",
      '- leave the wheel arches EMPTY: cut them out to transparency. Wheels are a separate',
      '  sprite drawn over the openings, because they rotate',
      '- draw in NEUTRAL GREY: the paint colour is applied at runtime as a tint',
    ].join('\n'),
  };
}
/**
 * The brief for the wheel, which is the one part not on the shared canvas.
 *
 * Separate from `partPrompt` because almost none of that brief applies: a different
 * canvas, a different origin, no attachment point, and one extra rule that matters more
 * than all of them — nothing on a rotated sprite may be one pixel wide.
 */
export function wheelPrompt(model: VehicleModel, variant: string): AssetPrompt {
  const size = getVehicleSpriteContract(model.sprite.sizeClass).wheelCanvas;
  const diameter = Math.round(model.tyres.radiusM * 2 * PIXELS_PER_METER);
  return {
    path: `vehicles/${model.manufacturer}/${model.id}/sprites/components/wheel/${variant}.png`,
    assetId: `${model.id}_wheel_${variant}`,
    kind: 'sprite',
    prompt: [
      `Draw the ${variant} wheel for the ${model.displayName} in the game Carstasy.`,
      '',
      `Canvas: ${size} x ${size} pixels, exactly. Square.`,
      `The axle is the exact centre of the canvas, (${size / 2}, ${size / 2}).`,
      `Tyre diameter: ${diameter} pixels. Draw ONE wheel, centred, and nothing else.`,
      '',
      'Requirements:',
      PIXEL_RULES,
      '- the game ROTATES this sprite. Nothing on it may be one pixel wide: nearest-',
      '  neighbour resampling drops about a third of any feature thinner than the sample',
      '  grid, so a one-pixel rim ring comes out dashed and a one-pixel spoke comes out',
      '  as dots. Draw spokes as solid wedges and rings as bands two or more pixels thick',
      '- keep the tyre circular and centred: its silhouette is what the eye tracks as it',
      '  turns, and an off-centre wheel wobbles around the axle',
      '- a rim, a tyre with visible tread blocks at the shoulder, and a hub. The tread is',
      '  what actually reads as rotation — it travels furthest per degree',
    ].join('\n'),
  };
}

/**
 * The brief for the ground shadow.
 *
 * A separate sprite rather than pixels under the car, because a shadow is a lighting
 * result and the renderer fades it as the sun moves (CLAUDE.md invariant 7).
 */
export function shadowPrompt(model: VehicleModel): AssetPrompt {
  return {
    path: `vehicles/${model.manufacturer}/${model.id}/sprites/base/shadow.png`,
    assetId: `${model.id}_shadow`,
    kind: 'sprite',
    prompt: [
      `Draw the shadow the ${model.displayName} casts on flat ground at midday.`,
      '',
      canvasBlock(model),
      '',
      'Requirements:',
      PIXEL_RULES,
      '- an ellipse under the body, sitting ON the origin row, about as long as the car',
      '- darkest directly under the two wheel contact patches',
      '- SOLID, not soft and not dithered: alpha is binary here as everywhere else. The',
      '  game fades and tints the whole sprite as the light changes, so softness is the',
      '  renderer\'s job and baking it in would freeze the shadow at one time of day',
      '- nothing but the shadow: no car, no wheels',
    ].join('\n'),
  };
}

/** The brief for one part, on one vehicle. */
export function partPrompt(model: VehicleModel, part: PartDefinition): AssetPrompt | null {
  const spec = part.sprite;
  if (spec === null) return null;
  const anchor = model.sprite.attachmentPoints[spec.anchor];
  if (anchor === undefined) return null;
  const info = getPartSlotInfo(part.slot);

  return {
    path: `vehicles/${model.manufacturer}/${model.id}/sprites/components/${part.slot}/${spec.variant}.png`,
    assetId: `${model.id}_${part.slot}_${spec.variant}`,
    kind: 'sprite',
    prompt: [
      `Draw the ${part.displayName} for the ${model.displayName} in the game Carstasy.`,
      '',
      `Slot: ${info.displayName}. Tier: ${PART_TIER_NAMES[part.tier]}.`,
      `Character: ${part.description}`,
      '',
      canvasBlock(model),
      `Attachment point: (${anchor.x}, ${anchor.y}). The part must be centred on and`,
      'aligned to that point. Everything else on the canvas is transparent.',
      '',
      'Requirements:',
      PIXEL_RULES,
      spec.tintable
        ? '- draw in NEUTRAL GREY: the car\'s paint colour is applied at runtime as a tint'
        : '- draw in its own colours: this part does NOT take the car\'s paint',
      spec.emissive
        ? '- this layer is drawn additively as a light source; draw only the lit part'
        : '- this is not a light source; do not draw any glow',
      spec.coversStock
        ? '- it must fully cover the factory item it replaces, which the body sprite draws'
        : '- nothing is underneath it; it is an addition to the car, not a replacement',
    ].join('\n'),
  };
}

/** The brief for one engine-audio layer. */
export function audioPrompt(model: VehicleModel, layer: string, rpm: number): AssetPrompt {
  const { powertrain } = model;
  const identity =
    powertrain.layout === 'motor'
      ? 'electric motor'
      : `${powertrain.displacementLitres}L ${powertrain.cylinderCount}-cylinder ${powertrain.layout === 'v' ? 'V' : 'inline'} petrol engine`;

  return {
    path: `vehicles/${model.manufacturer}/${model.id}/audio/engine/${layer}_01.wav`,
    assetId: `sfx_${model.id}_engine_${layer}_01`,
    kind: 'audio',
    prompt: [
      `Create a seamlessly looping engine sample for the game Carstasy.`,
      '',
      `Engine: ${identity}.`,
      `Layer: ${layer}, at approximately ${rpm} rpm, steady state.`,
      '',
      'Requirements:',
      '- MONO, 48000 Hz, WAV',
      '- 1 to 2 seconds, seamlessly looping with zero-crossing start and end',
      '- steady RPM: no rise, no fall, no fade in or out',
      '- close-miked engine only: no exhaust reverb, no road noise, no wind, no music',
      '- it will be pitch-shifted between roughly 0.8x and 1.25x, so it must survive that',
      '- every layer of this vehicle must sound like the SAME engine at a different speed',
    ].join('\n'),
  };
}

/** Every brief for one vehicle: the body, all of its parts, and its engine layers. */
export function vehiclePromptPack(model: VehicleModel, referenceImage: string): AssetPrompt[] {
  const prompts: AssetPrompt[] = [shadowPrompt(model)];

  /*
   * One brief per body panel, and none for a whole car. See `panelPrompt`.
   */
  for (const slot of BODY_PANEL_SLOTS) prompts.push(panelPrompt(model, slot, referenceImage));

  for (const part of PART_CATALOGUE) {
    const classes = part.compatibility.sizeClasses;
    if (classes !== undefined && !classes.includes(model.sprite.sizeClass)) continue;
    /*
     * Wheels get their own brief: a different canvas, a different origin, and the one
     * rule no other part has to obey, which is that a rotated sprite cannot carry a
     * one-pixel feature.
     */
    // Panels have their own brief above; a sticker brief would undo the whole model.
    if (BODY_PANEL_SLOTS.includes(part.slot)) continue;

    if (part.slot === 'wheel') {
      if (part.sprite !== null) prompts.push(wheelPrompt(model, part.sprite.variant));
      continue;
    }
    const prompt = partPrompt(model, part);
    if (prompt !== null) prompts.push(prompt);
  }

  /*
   * Five layers, spaced across the usable range rather than evenly: an engine changes
   * character far more between idle and 3000 than between 5000 and 6000, so the sample
   * points follow the ear rather than the arithmetic.
   */
  const { idleRpm, redlineRpm } = model.engine;
  const layers: readonly [string, number][] = [
    ['idle', idleRpm],
    ['low', idleRpm + (redlineRpm - idleRpm) * 0.2],
    ['mid', idleRpm + (redlineRpm - idleRpm) * 0.45],
    ['high', idleRpm + (redlineRpm - idleRpm) * 0.75],
    ['redline', redlineRpm],
  ];
  for (const [layer, rpm] of layers) prompts.push(audioPrompt(model, layer, Math.round(rpm)));

  return prompts;
}

/** The markdown a person reads, built from the same prompts the JSON carries. */
export function renderPromptPack(title: string, prompts: readonly AssetPrompt[]): string {
  const lines = [
    `# ${title}`,
    '',
    'Generated by `pnpm vehicle:new`. Every prompt below is pinned to the canvas, origin',
    'and attachment point the game actually validates against, so a file produced from one',
    'of them drops onto the stated path and works with no engine change (CLAUDE.md §5).',
    '',
    'Run `pnpm assets:validate` after dropping anything in. It checks canvas size, origin,',
    'palette conformance, binary alpha, naming and attachment-point alignment, and a part',
    'that does not align is a build failure rather than an art note.',
    '',
  ];

  for (const prompt of prompts) {
    lines.push(
      `## \`${prompt.assetId}\``,
      '',
      `**File:** \`assets/${prompt.path}\`  `,
      `**Kind:** ${prompt.kind}`,
      '',
      '```text',
      prompt.prompt,
      '```',
      '',
    );
  }

  return lines.join('\n');
}

/** Slots a vehicle can offer, for the interview to ask about. */
export function optionalSpriteSlots(): readonly PartSlot[] {
  return PART_CATALOGUE.filter((part) => part.sprite !== null)
    .map((part) => part.slot)
    .filter((slot, index, all) => all.indexOf(slot) === index);
}
