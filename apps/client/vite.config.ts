import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  /*
   * The repository's `assets/` tree *is* the game's static content, so it is served
   * from the root in development and copied into the build. Keeping one canonical
   * location means the paths the validator checks and the paths the client requests
   * are the same paths — a second copy inside the app would drift.
   */
  publicDir: resolve(here, '..', '..', 'assets'),

  // Workspace packages export TypeScript source directly, so Vite must transform
  // them rather than pre-bundling them as opaque dependencies.
  optimizeDeps: {
    exclude: [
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
