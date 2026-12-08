/**
 * Watch-build both halves of the app at once.
 *
 * `devvit playtest` runs whatever `devvit.json` names as `scripts.dev` and
 * expects it to keep running, so this starts the vite and esbuild watchers
 * side by side and stays alive until one of them dies. No extra dependency,
 * and it behaves the same on Windows as it does anywhere else.
 */
import { spawn, spawnSync } from 'node:child_process';

/*
 * Build once, in full, before anything starts watching.
 *
 * `devvit playtest` uploads `dist/client` as soon as it starts, so the
 * directory has to be complete by then — a watcher that is still on its first
 * pass would have it packaged half-written, and the post comes up with no
 * webview assets.
 */
console.log('[build] first pass…');
const first = spawnSync('npm', ['run', 'build'], { stdio: 'inherit', shell: true });
if (first.status !== 0) {
  console.error('[build] the first build failed; not starting the watchers');
  process.exit(first.status ?? 1);
}

const tasks = [
  ['client', 'npm', ['run', 'build:client', '--', '--watch']],
  ['server', 'npm', ['run', 'build:server', '--', '--watch']],
];

const children = tasks.map(([label, cmd, args]) => {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: true });
  const tag = (stream, prefix) => {
    stream.setEncoding('utf8');
    stream.on('data', (chunk) => {
      for (const line of chunk.split('\n')) {
        if (line.trim()) console.log(`[${prefix}] ${line}`);
      }
    });
  };
  tag(child.stdout, label);
  tag(child.stderr, label);
  child.on('exit', (code) => {
    console.log(`[${label}] exited with ${code}`);
    stop(code ?? 1);
  });
  return child;
});

let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const c of children) {
    try {
      c.kill();
    } catch {
      /* already gone */
    }
  }
  process.exit(code);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
