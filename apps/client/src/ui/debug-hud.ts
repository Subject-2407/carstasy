/**
 * The debug HUD registry.
 *
 * Systems publish a named section of lines; the overlay scene renders whatever is
 * registered. That inversion matters: the physics sim must stay headless, so it can
 * never reach into a Phaser scene to display itself. The driving scene reads the
 * sim's state and registers a section describing it (P1-T14).
 */

export type DebugSectionProvider = () => readonly string[];

/**
 * Which column of the one bottom bar a section renders in.
 *
 * There is a single strip now, not a corner overlay and a separate HUD: `left` and
 * `right` spread the nerdier telemetry either side of `center`, which carries the
 * always-on driving HUD (car identity, speed, gear) and stays visible regardless of the
 * F3 toggle — see `debug-overlay-scene.ts`.
 */
export type DebugAnchor = 'left' | 'center' | 'right';

interface Section {
  name: string;
  order: number;
  provider: DebugSectionProvider;
  anchor: DebugAnchor;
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
  anchor: DebugAnchor = 'left',
): () => void {
  sections.set(name, { name, order, provider, anchor });
  return () => {
    // Only remove if it is still ours; a later registration owns the slot now.
    if (sections.get(name)?.provider === provider) sections.delete(name);
  };
}

export function clearDebugSections(): void {
  sections.clear();
}

/**
 * Collect one column's sections' lines, in registration order.
 *
 * A provider that throws yields an error line instead of taking the frame down with
 * it — a debug overlay must never be the reason the game stops rendering.
 */
export function collectDebugLines(anchor: DebugAnchor = 'left'): string[] {
  const ordered = [...sections.values()]
    .filter((section) => section.anchor === anchor)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));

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
