/**
 * The debug HUD registry.
 *
 * Systems publish a named section of lines; the overlay scene renders whatever is
 * registered. That inversion matters: the physics sim must stay headless, so it can
 * never reach into a Phaser scene to display itself. The driving scene reads the
 * sim's state and registers a section describing it (P1-T14).
 */

export type DebugSectionProvider = () => readonly string[];

interface Section {
  name: string;
  order: number;
  provider: DebugSectionProvider;
}

const sections = new Map<string, Section>();

/**
 * Register a section, returning a disposer.
 *
 * Registering the same name again replaces the previous provider, so a scene
 * restart cannot leave a stale closure reading a destroyed entity.
 */
export function registerDebugSection(
  name: string,
  provider: DebugSectionProvider,
  order = 100,
): () => void {
  sections.set(name, { name, order, provider });
  return () => {
    // Only remove if it is still ours; a later registration owns the slot now.
    if (sections.get(name)?.provider === provider) sections.delete(name);
  };
}

export function clearDebugSections(): void {
  sections.clear();
}

/**
 * Collect every section's lines, in registration order.
 *
 * A provider that throws yields an error line instead of taking the frame down with
 * it — a debug overlay must never be the reason the game stops rendering.
 */
export function collectDebugLines(): string[] {
  const ordered = [...sections.values()].sort(
    (a, b) => a.order - b.order || a.name.localeCompare(b.name),
  );

  const lines: string[] = [];
  for (const section of ordered) {
    try {
      lines.push(...section.provider());
    } catch (cause) {
      lines.push(`${section.name}: ERROR ${String(cause)}`);
    }
  }
  return lines;
}

/** Right-pad a label so columns of readouts line up in a fixed-width font. */
export function labelled(label: string, value: string | number, width = 9): string {
  const text = typeof value === 'number' ? formatNumber(value) : value;
  return `${(label + ':').padEnd(width)}${text}`;
}

/** Fixed-decimal formatting that keeps a readout from jittering in width. */
export function formatNumber(value: number, decimals = 1): string {
  if (!Number.isFinite(value)) return 'NaN';
  return value.toFixed(decimals);
}
