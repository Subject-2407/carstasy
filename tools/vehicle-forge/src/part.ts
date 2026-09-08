/**
 * Interviewing somebody about a part, and writing the part down.
 *
 * The counterpart to `vehicle.ts`, and the one that gets used far more often. A new
 * engine, a bigger turbo, a different bumper — these are the things a game like this
 * needs a hundred of, and every one of them has to be a data edit or the catalogue
 * stops growing.
 *
 * What comes out is a `PartDefinition` literal ready to paste into the right catalogue
 * module, plus the prompt for its artwork if it has any. It is emitted as text rather
 * than spliced into the file automatically, deliberately: a part is a *balance*
 * decision, and it belongs next to the parts it competes with, under whatever comment
 * explains that module's trade-off axis. A tool that silently appended entries would
 * produce a catalogue nobody could read.
 */

import { PART_TIER_NAMES, getPartSlotInfo } from '@carstasy/game-data';
import { PART_SLOTS } from '@carstasy/shared-types';
import type { PartCategory, PartSlot, PartTier } from '@carstasy/shared-types';
import type { Interview } from './interview.js';
import { slugify } from './interview.js';

export interface PartBlueprint {
  slot: PartSlot;
  variant: string;
  tier: PartTier;
  category: PartCategory;
  identity: string;
  displayName: string;
  description: string;
  priceCredits: number;
  massKg: number;
  hasSprite: boolean;
  tintable: boolean;
  emissive: boolean;
  coversStock: boolean;
  hasAudio: boolean;
  audioFamily: string;
  petrolOnly: boolean;
  sedanOnly: boolean;
}

const CATEGORIES: readonly PartCategory[] = ['cosmetic', 'performance', 'hybrid'];
const TIERS: readonly string[] = ['1', '2', '3', '4', '5'];
const FAMILIES: readonly string[] = [
  'engine',
  'intake',
  'exhaust',
  'turbo',
  'transmission',
  'tyre',
  'brake',
  'suspension',
  'damage',
  'nitrous',
  'collision',
];

export async function interviewPart(ask: Interview): Promise<PartBlueprint> {
  const slot = await ask.choice('Slot', PART_SLOTS, 'engine' as PartSlot);
  const info = getPartSlotInfo(slot);
  const drawsByDefault = info.spriteLayer !== null;

  const displayName = await ask.text('Display name', `New ${info.displayName}`);
  const variant = slugify(await ask.text('Variant id (used in the file name)', slugify(displayName)));
  const tier = Number(await ask.choice('Tier', TIERS, '3')) as PartTier;

  const hasSprite = drawsByDefault ? await ask.confirm('Does it draw on the car?', true) : false;
  const hasAudio = await ask.confirm('Does it change what the car sounds like?', false);

  return {
    slot,
    variant,
    tier,
    category: await ask.choice('Category', CATEGORIES, info.typicalCategory),
    identity: await ask.text('Short identity (goes in the vehicle name)', displayName),
    displayName,
    description: await ask.text(
      'One-sentence description — say the trade-off, not the spec sheet',
      'Better at what it does, and worse at something else.',
    ),
    priceCredits: await ask.number('Price, credits', tier === 1 ? 0 : tier * 2500),
    massKg: await ask.number('Mass, kg', 10),
    hasSprite,
    tintable: hasSprite ? await ask.confirm('Does the car\'s paint colour apply to it?', true) : false,
    emissive: hasSprite ? await ask.confirm('Is it a light source?', false) : false,
    coversStock: hasSprite
      ? await ask.confirm('Does it cover a factory item the body already draws?', true)
      : false,
    hasAudio,
    audioFamily: hasAudio ? await ask.choice('Audio family', FAMILIES, 'engine') : 'engine',
    petrolOnly: await ask.confirm('Combustion only (hide it from electric vehicles)?', true),
    sedanOnly: await ask.confirm('Sedan only?', hasSprite),
  };
}

/** The catalogue entry, as text, ready to paste next to the parts it competes with. */
export function renderPartEntry(blueprint: PartBlueprint): string {
  const labels = [
    ...(blueprint.hasSprite ? ["'S'"] : []),
    "'I'",
    ...(blueprint.hasAudio ? ["'A'"] : []),
  ].join(', ');

  const compatibility: string[] = [];
  if (blueprint.petrolOnly) compatibility.push("fuelTypes: ['petrol', 'diesel']");
  if (blueprint.sedanOnly) compatibility.push("sizeClasses: ['sedan']");

  const lines = [
    '  {',
    `    id: 'part_${blueprint.slot}_${blueprint.variant}',`,
    `    slot: '${blueprint.slot}',`,
    `    category: '${blueprint.category}',`,
    `    tier: ${blueprint.tier},`,
    `    labels: [${labels}],`,
    `    identity: ${JSON.stringify(blueprint.identity)},`,
    `    displayName: ${JSON.stringify(blueprint.displayName)},`,
    `    description: ${JSON.stringify(blueprint.description)},`,
    `    priceCredits: ${blueprint.priceCredits},`,
    `    massKg: ${blueprint.massKg},`,
  ];

  if (blueprint.tier === 1) {
    lines.push(
      '    // T1 parts describe the factory car, whose numbers are already in the model.',
      '    effects: {},',
    );
  } else {
    lines.push(
      '    /*',
      '     * TODO: what this part actually does.',
      '     *',
      `     * A T${blueprint.tier} part must carry at least one genuine downside as well as its`,
      '     * gain — more mass, more heat, more drag, worse fuel, a narrower window, a less',
      '     * forgiving clutch. A part that is simply better than the tier below is the',
      '     * "best build" §7A forbids, and the catalogue is only as good as this rule.',
      '     *',
      '     * See `applyEngine`, `applyTransmission`, `applyTyres`, `applyChassis`,',
      '     * `applyEnergy` and `applyThermal` in `vehicle-build.ts` for what each key does.',
      '     */',
      '    effects: {',
      '      scale: {},',
      '      delta: {},',
      '    },',
    );
  }

  lines.push(`    compatibility: { ${compatibility.join(', ')} },`);

  lines.push(
    blueprint.hasSprite
      ? `    sprite: { variant: '${blueprint.variant}', anchor: '${blueprint.slot}', tintable: ${blueprint.tintable}, emissive: ${blueprint.emissive}, coversStock: ${blueprint.coversStock} },`
      : '    sprite: null,',
  );
  lines.push(
    blueprint.hasAudio
      ? `    audio: { family: '${blueprint.audioFamily}', profile: '${blueprint.variant}', gain: 1, pitchScale: 1, brightnessHz: 5200 },`
      : '    audio: null,',
  );
  lines.push(
    `    iconAssetId: 'ui_part_${blueprint.slot}_${blueprint.variant}',`,
    '  },',
  );

  return lines.join('\n');
}

/** What to do with the entry once it exists. Printed, because the tool will not do it. */
export function partInstructions(blueprint: PartBlueprint): string {
  const info = getPartSlotInfo(blueprint.slot);
  return [
    `Add the entry above to the catalogue module that owns the ${info.displayName.toLowerCase()} slot,`,
    'next to the parts it competes with, under that module\'s trade-off note.',
    '',
    'Then:',
    '  pnpm --filter @carstasy/game-data test    # the catalogue validator checks it',
    '  pnpm assets:forge                         # draws its sprite and its inventory icon',
    '  pnpm assets:validate                      # canvas, origin, palette, naming',
    '',
    `It is a ${PART_TIER_NAMES[blueprint.tier]} part, so the shop will list it${
      blueprint.tier >= 3 ? ' — and it needs a real downside before it should ship.' : '.'
    }`,
  ].join('\n');
}
