/**
 * A very small glob matcher for exemption paths in `assets/asset-rules.json`.
 *
 * Supports `**` (any number of path segments), `*` (any characters within one
 * segment) and `?` (one character). Written here rather than pulled in as a
 * dependency: the asset pipeline should be able to read its own config without one,
 * and the surface needed is this small.
 */

const SPECIAL = /[.+^${}()|[\]\\]/g;

/** Compile a glob to an anchored regular expression. */
export function globToRegExp(pattern: string): RegExp {
  let source = '';
  let index = 0;

  while (index < pattern.length) {
    const char = pattern[index] as string;

    if (char === '*') {
      const isDoubleStar = pattern[index + 1] === '*';
      if (isDoubleStar) {
        const followedBySlash = pattern[index + 2] === '/';
        // `a/**/b` must also match `a/b`, so consume the trailing slash here.
        source += followedBySlash ? '(?:.*/)?' : '.*';
        index += followedBySlash ? 3 : 2;
      } else {
        source += '[^/]*';
        index += 1;
      }
      continue;
    }

    if (char === '?') {
      source += '[^/]';
      index += 1;
      continue;
    }

    source += char.replace(SPECIAL, '\\$&');
    index += 1;
  }

  return new RegExp(`^${source}$`);
}

/** Whether `path` matches any of `patterns`. An empty list matches nothing. */
export function matchesAnyGlob(path: string, patterns: readonly string[] | undefined): boolean {
  if (patterns === undefined || patterns.length === 0) return false;
  return patterns.some((pattern) => globToRegExp(pattern).test(path));
}
