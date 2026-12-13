import { execSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(here, '..', '..');

/*
 * Computed once per dev-server start / build, from the project schedule and git log
 * (@carstasy/version-info) — never hand-bumped. See apps/client/src/version.ts.
 *
 * Shelled out to rather than imported: Vite's own config-file loader treats a
 * symlinked workspace package as an external dependency and hands its raw `.ts`
 * straight to Node, which cannot parse it (this broke `vite build` itself, not just
 * a test runner). `pnpm exec` resolves `tsx` the same way its own `version` script
 * already does, so this is the one working invocation, reused rather than a second
 * one guessed at.
 */
const CARSTASY_VERSION = execSync(
  `pnpm exec tsx "${resolve(repoRoot, 'tools', 'version-info', 'src', 'cli.ts')}"`,
  { cwd: repoRoot, encoding: 'utf8' },
).trim();

export default defineConfig({
  /*
   * The repository's `assets/` tree *is* the game's static content, so it is served
   * from the root in development and copied into the build. Keeping one canonical
   * location means the paths the validator checks and the paths the client requests
   * are the same paths — a second copy inside the app would drift.
   */
  publicDir: resolve(here, '..', '..', 'assets'),

  // Read by apps/client/src/version.ts through the `declare const` in global.d.ts.
  define: {
    __CARSTASY_VERSION__: JSON.stringify(CARSTASY_VERSION),
  },

  // Workspace packages export TypeScript source directly, so Vite must transform
  // them rather than pre-bundling them as opaque dependencies.
  optimizeDeps: {
    exclude: [
      '@carstasy/audio-forge',
      '@carstasy/shared-types',
      '@carstasy/utilities',
      '@carstasy/game-data',
      '@carstasy/physics',
      '@carstasy/region-schema',
    ],
  },
  server: { port: 5173, host: true },
  build: { target: 'es2022', outDir: 'dist', sourcemap: true },
});
