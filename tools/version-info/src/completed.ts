/**
 * Which roadmap tasks are done, read from commit history.
 *
 * The architecture contract asks every commit to reference the task id it completes. This trusts
 * that convention going forward rather than reverse-engineering intent from commit
 * prose written before the convention existed — a task only counts once a commit
 * actually names it, so the version understates progress until the habit catches up
 * rather than ever overstating it.
 */

const TASK_ID = /\bP[0-9]+A?-T[0-9]+[a-z]?\b/g;

/** Every distinct task id mentioned across a set of commit subjects. */
export function extractCompletedTaskIds(commitSubjects: readonly string[]): ReadonlySet<string> {
  const completed = new Set<string>();
  for (const subject of commitSubjects) {
    for (const match of subject.matchAll(TASK_ID)) completed.add(match[0]);
  }
  return completed;
}
