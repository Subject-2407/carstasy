/**
 * Client entry point.
 */

import Phaser from 'phaser';
import { createGameConfig } from './game/config.js';
import { attachViewportScaling } from './game/pixel-scale.js';

function showBootError(cause: unknown): void {
  const element = document.querySelector<HTMLPreElement>('#boot-error');
  if (element === null) return;
  element.style.display = 'block';
  element.textContent = `Carstasy failed to start.\n\n${
    cause instanceof Error ? `${cause.message}\n\n${cause.stack ?? ''}` : String(cause)
  }`;
}

function boot(): void {
  const parent = document.querySelector<HTMLElement>('#game');
  if (parent === null) throw new Error('Missing #game element in index.html');

  const game = new Phaser.Game(createGameConfig(parent));
  const detachScaling = attachViewportScaling(game);

  // Vite replaces the module on hot update; without this the old game keeps its
  // canvas, its listeners and its audio context alive alongside the new one.
  if (import.meta.hot) {
    import.meta.hot.dispose(() => {
      detachScaling();
      game.destroy(true);
    });
  }
}

try {
  boot();
} catch (cause) {
  showBootError(cause);
  throw cause;
}
