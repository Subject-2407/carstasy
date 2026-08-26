import { defineConfig } from 'vite';

export default defineConfig({
  // Workspace packages export TypeScript source directly, so Vite must transform
  // them rather than pre-bundling them as opaque dependencies.
  optimizeDeps: {
    exclude: [
      '@carstasy/shared-types',
      '@carstasy/utilities',
      '@carstasy/game-data',
      '@carstasy/physics',
    ],
  },
  server: { port: 5173, host: true },
  build: { target: 'es2022', outDir: 'dist', sourcemap: true },
});
