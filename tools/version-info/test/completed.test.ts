import { describe, expect, it } from 'vitest';
import { extractCompletedTaskIds } from '../src/completed.js';

describe('extractCompletedTaskIds', () => {
  it('finds a single task id in a conventional commit subject', () => {
    const completed = extractCompletedTaskIds(['P3-T2: add vehicle state interpolation']);
    expect(completed.has('P3-T2')).toBe(true);
    expect(completed.size).toBe(1);
  });

  it('finds every id when a commit closes more than one, slash-separated', () => {
    // The repo's own first commit used exactly this shape.
    const completed = extractCompletedTaskIds([
      'P0-T1/P0-T2: scaffold Carstasy monorepo, CLAUDE.md and delivery roadmap',
    ]);
    expect(completed.has('P0-T1')).toBe(true);
    expect(completed.has('P0-T2')).toBe(true);
    expect(completed.size).toBe(2);
  });

  it('finds a task id with a trailing letter, e.g. P9-T3b', () => {
    const completed = extractCompletedTaskIds(['P9-T3b: seamless area handoff']);
    expect(completed.has('P9-T3b')).toBe(true);
  });

  it('finds an area-phase id, e.g. P2A-T7', () => {
    const completed = extractCompletedTaskIds(['P2A-T7: procedural fill generator']);
    expect(completed.has('P2A-T7')).toBe(true);
  });

  it('ignores commits that reference no task id', () => {
    const completed = extractCompletedTaskIds([
      'fix(game-data): derive vehicleClass from the total rating',
    ]);
    expect(completed.size).toBe(0);
  });

  it('deduplicates the same id mentioned across commits', () => {
    const completed = extractCompletedTaskIds(['P1-T9: perfect shift', 'P1-T9: tune the window']);
    expect(completed.size).toBe(1);
  });
});
