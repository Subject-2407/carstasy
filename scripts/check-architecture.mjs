#!/usr/bin/env node
/**
 * Enforce the architectural invariants that tests cannot see.
 *
 * Type checks and unit tests pass happily on code that imports Phaser into the
 * physics package or reaches from a package into an app. Those are the mistakes
 * that are cheap to make, invisible until much later, and expensive to unwind — so
 * they get a check of their own (CLAUDE.md §2).
 *
 * Run with `pnpm check:arch`.
 */

import { readdir, readFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** Modules `packages/physics` may never import, and why. */
const PHYSICS_FORBIDDEN = [
  { pattern: /^phaser/, reason: 'Phaser is a renderer; the sim must run headless on the server' },
  { pattern: /^node:/, reason: 'Node-only APIs would stop the sim running in the browser' },
  { pattern: /^@carstasy\/client/, reason: 'packages must not depend on apps' },
];

/**
 * Globals that make a module non-deterministic or non-headless.
 *
 * `Math.random` and wall-clock reads are the two ways a simulation silently stops
 * being reproducible, and a desync from either is very hard to trace back.
 */
const PHYSICS_FORBIDDEN_GLOBALS = [
  { pattern: /\bMath\s*\.\s*random\s*\(/, reason: 'use the seeded RNG from @carstasy/utilities' },
  { pattern: /\bDate\s*\.\s*now\s*\(/, reason: 'the sim clock is the tick count, never wall-clock' },
  { pattern: /\bnew\s+Date\s*\(/, reason: 'the sim clock is the tick count, never wall-clock' },
  { pattern: /\bperformance\s*\.\s*now\s*\(/, reason: 'the sim clock is the tick count' },
  { pattern: /\bwindow\s*\./, reason: 'the sim must run headless on the server' },
  { pattern: /\bdocument\s*\./, reason: 'the sim must run headless on the server' },
];

const IMPORT_PATTERN = /(?:^|\n)\s*(?:import|export)\s[^;]*?from\s*['"]([^'"]+)['"]/g;
const DYNAMIC_IMPORT_PATTERN = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

const problems = [];

const fail = (file, message, hint) => {
  problems.push({ file, message, hint });
};

async function collectSources(directory) {
  const found = [];
  let entries;
  try {
    entries = await readdir(directory, { withFileTypes: true });
  } catch {
    return found;
  }
  for (const entry of entries) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.turbo') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...(await collectSources(path)));
    } else if (/\.(ts|tsx|mts|js|mjs)$/.test(entry.name)) {
      found.push(path);
    }
  }
  return found;
}

function importsOf(source) {
  const specifiers = [];
  for (const match of source.matchAll(IMPORT_PATTERN)) specifiers.push(match[1]);
  for (const match of source.matchAll(DYNAMIC_IMPORT_PATTERN)) specifiers.push(match[1]);
  return specifiers;
}

/** Strip comments and string bodies so a rule cannot fire on prose about itself. */
function stripNonCode(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1 ')
    .replace(/`(?:\\.|[^`\\])*`/g, '``')
    .replace(/'(?:\\.|[^'\\\n])*'/g, "''")
    .replace(/"(?:\\.|[^"\\\n])*"/g, '""');
}

const rel = (path) => relative(ROOT, path).split(sep).join('/');

// ---------------------------------------------------------------------------

async function checkPackagesDoNotImportApps() {
  for (const file of await collectSources(join(ROOT, 'packages'))) {
    const source = await readFile(file, 'utf8');
    for (const specifier of importsOf(source)) {
      if (specifier.startsWith('@carstasy/client') || specifier.startsWith('@carstasy/server') || specifier.startsWith('@carstasy/api')) {
        fail(rel(file), `imports "${specifier}"`, 'packages/* must never import from apps/*');
      }
      if (specifier.includes('../../apps/')) {
        fail(rel(file), `reaches into apps via "${specifier}"`, 'packages/* must never import from apps/*');
      }
    }
  }
}

async function checkPhysicsIsHeadlessAndDeterministic() {
  const physicsRoot = join(ROOT, 'packages', 'physics', 'src');
  const files = await collectSources(physicsRoot);
  if (files.length === 0) return; // Package not written yet.

  for (const file of files) {
    const source = await readFile(file, 'utf8');
    const code = stripNonCode(source);

    for (const specifier of importsOf(source)) {
      for (const { pattern, reason } of PHYSICS_FORBIDDEN) {
        if (pattern.test(specifier)) {
          fail(rel(file), `imports "${specifier}"`, reason);
        }
      }
    }

    for (const { pattern, reason } of PHYSICS_FORBIDDEN_GLOBALS) {
      if (pattern.test(code)) {
        fail(rel(file), `uses ${pattern.source.replace(/\\[sb]\*?/g, '').replace(/[\\()]/g, '')}`, reason);
      }
    }
  }
}

/**
 * No package may import a renderer.
 *
 * `packages/physics` has its own, stricter rule; this is the general one. Region data,
 * game data and shared types are all read by the server and by build tools that have
 * no DOM at all, and a stray Phaser import in any of them takes the whole server down
 * at require time rather than at a point that would explain itself.
 */
async function checkPackagesAreRendererFree() {
  for (const file of await collectSources(join(ROOT, 'packages'))) {
    const source = await readFile(file, 'utf8');
    for (const specifier of importsOf(source)) {
      if (/^phaser/.test(specifier)) {
        fail(rel(file), `imports "${specifier}"`, 'Phaser is a renderer and belongs in apps/client only');
      }
    }
  }
}

async function checkSharedTypesHasNoRuntimeDependencies() {
  const manifestPath = join(ROOT, 'packages', 'shared-types', 'package.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return;
  }
  const allowed = new Set(['@colyseus/schema']);
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    if (!allowed.has(name)) {
      fail(
        'packages/shared-types/package.json',
        `has runtime dependency "${name}"`,
        'shared-types may depend on @colyseus/schema and nothing else',
      );
    }
  }
}

async function checkClientDoesNotImportServer() {
  for (const file of await collectSources(join(ROOT, 'apps', 'client'))) {
    const source = await readFile(file, 'utf8');
    for (const specifier of importsOf(source)) {
      if (specifier.startsWith('@carstasy/server') || specifier.includes('../../server/')) {
        fail(rel(file), `imports "${specifier}"`, 'client and server share code through packages/*, not each other');
      }
    }
  }
}

async function checkUtilitiesIsALeaf() {
  const manifestPath = join(ROOT, 'packages', 'utilities', 'package.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch {
    return;
  }
  for (const name of Object.keys(manifest.dependencies ?? {})) {
    fail(
      'packages/utilities/package.json',
      `has runtime dependency "${name}"`,
      'utilities is the leaf package and depends on nothing',
    );
  }
}

// ---------------------------------------------------------------------------

await checkPackagesDoNotImportApps();
await checkPackagesAreRendererFree();
await checkPhysicsIsHeadlessAndDeterministic();
await checkSharedTypesHasNoRuntimeDependencies();
await checkClientDoesNotImportServer();
await checkUtilitiesIsALeaf();

if (problems.length === 0) {
  process.stdout.write('PASS  architecture invariants hold\n');
  process.exit(0);
}

for (const problem of problems) {
  process.stdout.write(`  error ${problem.file}\n    ${problem.message}\n    ${problem.hint}\n`);
}
process.stdout.write(`FAIL  ${problems.length} architecture violation(s)\n`);
process.exit(1);
