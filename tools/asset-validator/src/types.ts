/**
 * The validation model.
 *
 * A rule reports *issues*; nothing throws for a content problem. A malformed asset
 * should produce a precise, actionable message next to every other problem in the
 * tree, not abort the run on the first bad file.
 */

export type IssueLevel = 'error' | 'warning';

export interface ValidationIssue {
  level: IssueLevel;
  /** Stable machine-readable code, e.g. `palette.off_palette_colour`. */
  code: string;
  /** Asset path relative to the assets root, using forward slashes. */
  file: string;
  message: string;
  /** How to fix it. Shown indented under the message. */
  hint?: string;
}

/** Broad asset category, derived from the top-level directory. */
export type AssetCategory =
  | 'vehicle'
  | 'avatar'
  | 'environment'
  | 'building'
  | 'prop'
  | 'road'
  | 'ui'
  | 'vfx'
  | 'sfx'
  | 'music'
  | 'region'
  | 'event'
  | 'shared'
  | 'font';

export type AssetKind = 'sprite' | 'audio' | 'metadata' | 'font' | 'other';

export interface AssetFile {
  /** Absolute path on disk. */
  absolutePath: string;
  /** Path relative to the assets root, forward slashes. */
  relativePath: string;
  /** Canonical asset id per the asset naming convention from the path. */
  id: string;
  category: AssetCategory;
  kind: AssetKind;
  /** Lowercase, without the dot. */
  extension: string;
  /** Owning entity directory (e.g. `vehicle_sedan_001`), when there is one. */
  ownerId: string | null;
  bytes: Uint8Array;
}

export interface ValidationReport {
  /** Number of asset files examined. */
  checked: number;
  issues: readonly ValidationIssue[];
  errorCount: number;
  warningCount: number;
  /** `true` when there are no errors. Warnings do not fail a run. */
  ok: boolean;
}

/**
 * Optional per-tree configuration, read from `assets/asset-rules.json`.
 *
 * Exemptions are globs against the relative path. They exist because a small number
 * of assets legitimately break a rule — a VFX smear needs soft alpha, a showroom
 * preview render is not palette art — and the alternative is people disabling the
 * validator wholesale.
 */
export interface AssetRulesConfig {
  /** Paths allowed to use partial alpha instead of binary alpha. */
  allowSoftAlpha?: string[];
  /** Paths allowed to use colours outside the master palette. */
  allowOffPalette?: string[];
  /** Paths allowed to be stereo despite being spatially positioned. */
  allowStereo?: string[];
  /** Paths excluded from validation entirely. */
  ignore?: string[];
}

export interface ValidationOptions {
  /** Absolute path to the assets root. */
  assetsRoot: string;
  config?: AssetRulesConfig;
}
