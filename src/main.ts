/**
 * Entry point: import styles, create the Game, boot it.
 *
 * OWNER: lead. Workers must not edit this file.
 */
import './ui/styles.css';
import { Game } from './core/game';

function showFatal(message: string): void {
  const loader = document.getElementById('boot-loading');
  if (!loader) return;
  loader.classList.add('error');
  const sub = loader.querySelector('.boot-sub');
  if (sub) sub.textContent = message;
  const bar = loader.querySelector('.boot-bar');
  if (bar) bar.remove();
}

const canvas = document.getElementById('game-canvas');
const uiRoot = document.getElementById('ui-root');

if (!(canvas instanceof HTMLCanvasElement) || !(uiRoot instanceof HTMLElement)) {
  showFatal('Skyglide could not start: page markup is missing.');
} else {
  const game = new Game(canvas, uiRoot);
  game.boot().catch((err: unknown) => {
    console.error('[skyglide] boot failed', err);
    showFatal('Skyglide could not start on this device. WebGL may be disabled.');
  });
  if (import.meta.env.DEV) {
    (window as unknown as { __skyglide?: Game }).__skyglide = game;
  }
}
