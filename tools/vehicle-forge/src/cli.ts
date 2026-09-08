#!/usr/bin/env tsx
/**
 * `pnpm vehicle:new` and `pnpm part:new`.
 *
 * The path from "here is a reference photo" to "that car is drivable", and from "I want
 * a bigger turbo" to "the shop sells one". Both are interviews that end in files, and
 * neither writes a line of engine code — which is the test of whether the content
 * pipeline actually works (CLAUDE.md §7).
 *
 * Nothing is overwritten without `--force`. A tool that silently replaced a car somebody
 * had spent an evening tuning would be used exactly once.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argv, stdout } from 'node:process';
import { defaultingInterview, terminalInterview } from './interview.js';
import { interviewVehicle, renderVehicleModule } from './vehicle.js';
import { interviewPart, partInstructions, renderPartEntry } from './part.js';
import { renderPromptPack, vehiclePromptPack } from './prompts.js';
import type { VehicleBlueprint } from './vehicle.js';

const here = dirname(fileURLToPath(import.meta.url));
/** `tools/vehicle-forge/src` -> repository root. */
const ROOT = resolve(here, '..', '..', '..');

interface Options {
  command: 'vehicle' | 'part';
  yes: boolean;
  force: boolean;
}

function parseOptions(args: readonly string[]): Options {
  return {
    command: args.includes('part') ? 'part' : 'vehicle',
    yes: args.includes('--yes'),
    force: args.includes('--force'),
  };
}

/** Write, unless it is already there and nobody asked to overwrite it. */
async function writeNew(path: string, contents: string, force: boolean): Promise<boolean> {
  if (!force) {
    try {
      await readFile(path, 'utf8');
      stdout.write(`  exists, skipped  ${rel(path)}\n`);
      return false;
    } catch {
      // Not there. Good.
    }
  }
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents, 'utf8');
  stdout.write(`  wrote            ${rel(path)}\n`);
  return true;
}

const rel = (path: string): string => path.slice(ROOT.length + 1).split('\\').join('/');

/**
 * A `VehicleModel` good enough to write prompts against, before the data module exists.
 *
 * The prompt pack needs canvases, origins and attachment points, and those come from the
 * module this run is about to generate — which is not importable yet. Rather than
 * duplicating them, the generated module's own text is the source of truth and this
 * reads the two facts the prompts need out of the blueprint directly.
 */
function promptModel(blueprint: VehicleBlueprint): Parameters<typeof vehiclePromptPack>[0] {
  const contracts: Record<string, { w: number; h: number; ox: number; oy: number }> = {
    compact: { w: 112, h: 56, ox: 56, oy: 50 },
    sedan: { w: 128, h: 64, ox: 64, oy: 56 },
    suv: { w: 128, h: 72, ox: 64, oy: 64 },
    truck: { w: 192, h: 96, ox: 96, oy: 86 },
  };
  const contract = contracts[blueprint.sizeClass] ?? contracts.sedan!;

  return {
    id: blueprint.modelId,
    displayName: blueprint.displayName,
    manufacturer: blueprint.brandId,
    category: blueprint.category,
    driveType: blueprint.driveType,
    powertrain: {
      fuelType: blueprint.fuelType,
      layout: blueprint.layout,
      cylinderCount: blueprint.cylinderCount,
      displacementLitres: blueprint.displacementLitres,
      aspiration: blueprint.aspiration,
    },
    engine: { idleRpm: 750, redlineRpm: blueprint.redlineRpm },
    sprite: {
      sizeClass: blueprint.sizeClass,
      canvasWidth: contract.w,
      canvasHeight: contract.h,
      origin: { x: contract.ox, y: contract.oy },
      wheelCentres: [
        { x: 87, y: 51 },
        { x: 42, y: 51 },
      ],
      attachmentPoints: {
        front_bumper: { x: 99, y: 50 },
        rear_bumper: { x: 26, y: 50 },
        side_skirt: { x: 64, y: 52 },
        hood: { x: 90, y: 42 },
        spoiler: { x: 30, y: 39 },
        roof: { x: 58, y: 33 },
        headlight: { x: 96, y: 45 },
        taillight: { x: 26, y: 41 },
        exhaust: { x: 27, y: 52 },
        mirror: { x: 77, y: 39 },
        front_splitter: { x: 101, y: 53 },
        rear_diffuser: { x: 25, y: 53 },
        fender: { x: 87, y: 45 },
        door: { x: 62, y: 44 },
        window: { x: 62, y: 37 },
        wheel: { x: 87, y: 51 },
        brake_caliper: { x: 87, y: 51 },
        neon: { x: 64, y: 55 },
        decal: { x: 62, y: 45 },
        accessory: { x: 58, y: 32 },
        brakes: { x: 87, y: 51 },
        forced_induction: { x: 90, y: 40 },
        body_kit: { x: 64, y: 47 },
      },
      bodyBaselineY: 53,
    },
  } as never;
}

async function newVehicle(options: Options): Promise<number> {
  const ask = options.yes ? defaultingInterview() : terminalInterview();
  stdout.write('\nA new vehicle. Enter takes the value in brackets.\n\n');
  const blueprint = await interviewVehicle(ask);
  ask.close();

  const prompts = vehiclePromptPack(promptModel(blueprint), blueprint.referenceImage);

  stdout.write('\n');
  await writeNew(
    join(ROOT, 'packages', 'game-data', 'src', 'vehicles', blueprint.brandId, `${blueprint.modelId.replace(/^vehicle_/, '')}.ts`),
    renderVehicleModule(blueprint),
    options.force,
  );
  await writeNew(
    join(ROOT, 'docs', 'generated', blueprint.modelId, 'prompts.md'),
    renderPromptPack(`${blueprint.brandName} ${blueprint.displayName} — asset prompts`, prompts),
    options.force,
  );
  await writeNew(
    join(ROOT, 'docs', 'generated', blueprint.modelId, 'prompts.json'),
    `${JSON.stringify(prompts, null, 2)}\n`,
    options.force,
  );

  /*
   * The asset folders, with a note in each. An empty directory does not survive Git, and
   * a person looking for "where does the bumper go" should find the answer in the tree
   * rather than in a document.
   */
  const vehicleRoot = join(ROOT, 'assets', 'vehicles', blueprint.brandId, blueprint.modelId);
  for (const folder of ['sprites/base', 'sprites/components', 'audio/engine', 'previews']) {
    await writeNew(
      join(vehicleRoot, folder, 'README.md'),
      `Generated assets for \`${blueprint.modelId}\` land here.\n\n` +
        'Run `pnpm assets:forge` for procedural placeholders, or drop a file from the\n' +
        `prompt pack in \`docs/generated/${blueprint.modelId}/prompts.md\` onto the path it names.\n`,
      options.force,
    );
  }

  stdout.write(
    [
      '',
      'Next:',
      `  1. add the model to packages/game-data/src/vehicles/index.ts (three lines)`,
      `  2. add a generator for it in tools/asset-forge/src/cli.ts, or drop art in by hand`,
      '  3. pnpm assets:forge && pnpm assets:validate',
      '  4. pnpm typecheck && pnpm test',
      '  5. pnpm --filter @carstasy/client dev  — then spawn it from the Spawn menu',
      '',
    ].join('\n'),
  );
  return 0;
}

async function newPart(options: Options): Promise<number> {
  const ask = options.yes ? defaultingInterview() : terminalInterview();
  stdout.write('\nA new part. Enter takes the value in brackets.\n\n');
  const blueprint = await interviewPart(ask);
  ask.close();

  stdout.write(['', '--- catalogue entry ---', '', renderPartEntry(blueprint), '', ''].join('\n'));
  stdout.write(`${partInstructions(blueprint)}\n\n`);
  return 0;
}

const options = parseOptions(argv.slice(2));
process.exitCode = options.command === 'part' ? await newPart(options) : await newVehicle(options);
