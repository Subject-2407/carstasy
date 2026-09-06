/**
 * `@carstasy/version-info` — derives the in-game build version from package metadata
 * and commit history rather than hand-bumping it in client source.
 *
 * This package is Node-only (`node:fs`, `node:child_process`) and is a devDependency
 * of `apps/client`, read only from `vite.config.ts` at build/dev-server start. It
 * must never be imported by anything that ships to the browser.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { extractCompletedTaskIds } from './completed.js';
import { parseRoadmapPhases } from './roadmap.js';
import { computeVersion } from './version.js';

export type { PhaseTasks } from './roadmap.js';
export type { VersionResult } from './version.js';
export { parseRoadmapPhases } from './roadmap.js';
export { extractCompletedTaskIds } from './completed.js';
export { computeVersion } from './version.js';

/** The version string, computed from package metadata and git history. */
export function getCarstasyVersion(repoRoot: string): string {
  const pkg = JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')) as {
    version?: string;
  };
  const base = pkg.version && pkg.version !== '0.0.0' ? pkg.version : null;
  if (base !== null) return base;

  try {
    const count = execFileSync('git', ['rev-list', '--count', 'HEAD'], {
      cwd: repoRoot,
      encoding: 'utf8',
    }).trim();
    return `0.1.${count}-alpha`;
  } catch {
    return '0.1.0-alpha';
  }
}
