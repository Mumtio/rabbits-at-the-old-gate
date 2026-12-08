/**
 * Standalone builder page (editor.html).
 *
 * Kept as a second way in — the subreddit menu points here — but the path
 * that matters is the "build a level" button inside the game post, which
 * mounts the same module without needing a separate web view.
 */
import { startGame } from '../game/world.js';
import { mountEditor } from './editor.js';
import { CAMPAIGN } from '../../shared/levels.js';

let mode = 'build';
let builder = null;

const game = startGame({
  levels: [CAMPAIGN[0]],
  saveKey: 'editor',
  isPaused: () => mode !== 'test',
  onSolved: (res) => builder?.onSolved(res),
  onPanelButton: () => builder?.onPanelButton() ?? false,
});

document.body.classList.add('builder-mode'); // hide the game chrome behind the builder

builder = mountEditor({
  game,
  showClose: false,
  onTestStart() {
    mode = 'test';
    document.body.classList.remove('builder-mode');
  },
  onTestEnd() {
    mode = 'build';
    document.body.classList.add('builder-mode');
  },
});
