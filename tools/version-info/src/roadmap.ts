/**
 * Parsing the project schedule into the phase/task structure the version number is
 * computed from.
 *
 * This reads the roadmap as a human document, not a second schema authored
 * separately — a `# Phase <label> — ...` heading starts a phase, and a table row
 * whose first cell looks like a task id (`P2A-T7`, `P9-T3b`) belongs to whichever
 * phase heading came before it. There is exactly one place task ids are declared
 * (The architecture contract own convention), and this is a reader of it, not a rewrite.
 */

/** One phase's ordered task ids, e.g. `{ phase: '2A', taskIds: ['P2A-T1', ...] }`. */
export interface PhaseTasks {
  readonly phase: string;
  readonly taskIds: readonly string[];
}

const PHASE_HEADING = /^#\s+Phase\s+(\S+)/;
// A table row's leading cell: `| P2A-T7 |` or `| P9-T3b |`, never the header row
// (`| ID | ...`) or the separator row (`|---|...`), neither of which matches
// "<phase>-T<number>".
const TASK_ROW = /^\|\s*([A-Za-z0-9]+-T[0-9]+[a-z]?)\s*\|/;

/** Every phase in the roadmap, in the order they appear, each with its task ids. */
export function parseRoadmapPhases(markdown: string): readonly PhaseTasks[] {
  const phases: PhaseTasks[] = [];
  let current: { phase: string; taskIds: string[] } | null = null;

  for (const line of markdown.split('\n')) {
    const heading = PHASE_HEADING.exec(line);
    if (heading !== null) {
      current = { phase: heading[1] as string, taskIds: [] };
      phases.push(current);
      continue;
    }
    const row = TASK_ROW.exec(line);
    if (row !== null && current !== null) current.taskIds.push(row[1] as string);
  }

  return phases;
}
