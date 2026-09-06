/**
 * Turning roadmap progress into a version number.
 *
 * `1.0.0` means every gating phase is complete (a decision, not a fact: Phase 10 is
 * explicitly open-ended in the roadmap — more regions and content, indefinitely — so
 * it is excluded from the count `1.0.0` gates on, the same way it does not appear in
 * the roadmap's own MVP/production milestones).
 *
 * Below `1.0.0`, `MINOR` is how many gating phases are *entirely* done, and `PATCH`
 * is percent-through the first phase that is not. That makes the number read the way
 * the roadmap is actually organised — phase by phase — rather than as one flat
 * percentage across every task in the project regardless of order.
 */

import type { PhaseTasks } from './roadmap.js';

export interface VersionResult {
  readonly version: string;
  /** `null` once every gating phase is complete. */
  readonly currentPhase: string | null;
  readonly completedPhaseCount: number;
  readonly totalPhaseCount: number;
}

const DEFAULT_EXCLUDED_PHASES: ReadonlySet<string> = new Set(['10']);

export function computeVersion(
  phases: readonly PhaseTasks[],
  completedTaskIds: ReadonlySet<string>,
  excludePhases: ReadonlySet<string> = DEFAULT_EXCLUDED_PHASES,
): VersionResult {
  const gating = phases.filter((phase) => !excludePhases.has(phase.phase));

  let completedPhaseCount = 0;
  for (const phase of gating) {
    const total = phase.taskIds.length;
    // A phase with no tasks yet declared has nothing left to finish.
    if (total === 0) {
      completedPhaseCount++;
      continue;
    }
    const done = phase.taskIds.filter((id) => completedTaskIds.has(id)).length;
    if (done === total) {
      completedPhaseCount++;
      continue;
    }

    const percent = Math.floor((done / total) * 100);
    return {
      version: `0.${completedPhaseCount}.${percent}-alpha`,
      currentPhase: phase.phase,
      completedPhaseCount,
      totalPhaseCount: gating.length,
    };
  }

  return {
    version: '1.0.0',
    currentPhase: null,
    completedPhaseCount,
    totalPhaseCount: gating.length,
  };
}
