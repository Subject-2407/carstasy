/**
 * `@carstasy/version-info` — the in-game version number, derived from the roadmap
 * and commit history rather than hand-bumped (the same "don't hand-author what can
 * be derived" instinct as `computeVehicleRatings` and `classForTotalRating`).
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

/** The version string, computed live from `docs/ROADMAP.md` and `git log`. */
export function getCarstasyVersion(repoRoot: string): string {
  const roadmapMarkdown = readFileSync(resolve(repoRoot, 'docs', 'ROADMAP.md'), 'utf8');
  const phases = parseRoadmapPhases(roadmapMarkdown);

  const log = execFileSync('git', ['log', '--pretty=%s'], { cwd: repoRoot, encoding: 'utf8' });
  const subjects = log.split('\n').filter((line) => line.length > 0);
  const completed = extractCompletedTaskIds(subjects);

  return computeVersion(phases, completed).version;
}
