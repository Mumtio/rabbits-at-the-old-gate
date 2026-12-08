/**
 * Look at the post without Reddit.
 *
 * `npm run build` produces the same files Devvit uploads, but opening them off
 * disk gets you a half-empty hub: the title screen asks the server for today's
 * gate and the community's levels, and off disk there is no server, so the
 * cards it draws from that answer never appear.
 *
 * This serves `dist/client` and answers those calls with sample data, so the
 * pinned post looks the way it will once there is a daily and people have
 * posted levels. Nothing here ships; it is a window onto the build.
 *
 * Run with `npm run preview`, then open the address it prints.
 */
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../dist/client/', import.meta.url));
const PORT = Number(process.env.PORT ?? 5174);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
};

/* ---------- sample data, so the hub has something to show ---------- */

const meadow = {
  name: 'A single span', S: [5, 3], B: [1, 2], stones: [[3, 3]], levers: [[0, 3]],
  max: 12, theme: 'meadow', hint: 'reach the sleeping rabbit. it retraces every step',
};
const pond = {
  name: 'Earth said nah', S: [1, 7], B: [0, 6], stones: [[5, 7], [2, 3], [0, 5]],
  levers: [[1, 2], [6, 7], [1, 3]], rows: ['1~1~1~1', '1~1~1~1', '1~1~1~1', '1111111'],
  view: [4.2, 3.7, 1.15], max: 22, theme: 'meadow',
};
const snow = {
  name: 'Tall Peak', S: [2, 3], B: [6, 3], stones: [[2, 4], [1, 4], [5, 3]],
  levers: [[3, 6], [0, 6], [2, 2]], rows: ['111t...', '1o11...', '11.11o.', 't..m11.', '...11t.'],
  view: [4.4, 4.1, 1.25], max: 24, theme: 'snow',
};
const grove = {
  name: 'the grove', S: [6, 6], B: [6, 4], stones: [[0, 4], [1, 6], [5, 3]],
  levers: [[0, 2], [0, 5], [2, 2]], rows: ['1111111', '1t1t1t1', '1111111', 't1t1t1t'],
  view: [4.2, 3.7, 1.15], max: 22, theme: 'meadow',
};

const MOCK = {
  '/api/home': {
    subredditUrl: 'https://www.reddit.com/r/rabbitsAtTheGate',
    daily: {
      id: 'd:preview',
      postId: null,
      name: meadow.name,
      url: 'https://www.reddit.com/r/rabbitsAtTheGate',
      day: new Date().toISOString().slice(0, 10),
      plays: 4900,
      cleared: 22,
      level: meadow,
    },
    featured: [
      { id: 't3_pond', name: pond.name, author: 'GloomyBreadfruit6', theme: 'meadow', level: pond, plays: 534, url: '#' },
      { id: 't3_snow', name: snow.name, author: 'IIIIGodly', theme: 'snow', level: snow, plays: 824, url: '#' },
      { id: 't3_grove', name: grove.name, author: 'mumtiowo', theme: 'meadow', level: grove, plays: 119, url: '#' },
    ],
  },
  '/api/random': { ok: true, entry: { id: 't3_snow', name: snow.name, author: 'IIIIGodly', level: snow, plays: 824 } },
  '/api/levels': {
    levels: [
      { id: 't3_pond', name: pond.name, author: 'GloomyBreadfruit6', level: pond, plays: 534 },
      { id: 't3_snow', name: snow.name, author: 'IIIIGodly', level: snow, plays: 824 },
      { id: 'c:0', name: meadow.name, level: meadow },
      { id: 'c:6', name: grove.name, level: grove },
    ],
  },
  '/api/comment': { ok: true, url: null },
  '/api/played': { ok: true },
  '/api/solved': {
    ok: true,
    total: 41,
    top: [
      { rank: 1, name: 'IIIIGodly', steps: 7, seconds: 19 },
      { rank: 2, name: 'GloomyBreadfruit6', steps: 7, seconds: 33 },
      { rank: 3, name: 'mumtiowo', steps: 9, seconds: 41 },
      { rank: 4, name: 'quietfern', steps: 11, seconds: 52 },
      { rank: 5, name: 'mossybits', steps: 12, seconds: 70 },
    ],
    you: { rank: 3, name: 'mumtiowo', steps: 9, seconds: 41 },
  },
  '/api/editor-link': { url: 'https://www.reddit.com/r/rabbitsAtTheGate' },
  '/api/publish': { ok: false, error: 'This is the local preview — nothing is really posted.' },
};

const json = (res, body) => {
  const buf = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(200, { 'content-type': 'application/json', 'content-length': String(buf.byteLength) });
  res.end(buf);
};

createServer(async (req, res) => {
  const path = (req.url ?? '/').split('?')[0];

  if (path.startsWith('/api/') || path.startsWith('/internal/')) {
    const body = MOCK[path];
    if (body) return json(res, body);
    return json(res, { ok: false, error: 'not mocked in the preview' });
  }

  // Everything else is a file out of the build.
  const rel = path === '/' ? 'index.html' : normalize(path).replace(/^[/\\]+/, '');
  const file = join(ROOT, rel);
  if (!file.startsWith(ROOT)) {
    res.writeHead(403).end('no');
    return;
  }
  try {
    const buf = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
      'content-length': String(buf.byteLength),
      'cache-control': 'no-store',
    });
    res.end(buf);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(`${rel} is not in dist/client — run "npm run build" first.`);
  }
}).listen(PORT, () => {
  console.log(`the pinned post : http://localhost:${PORT}/index.html`);
  console.log(`the builder     : http://localhost:${PORT}/editor.html`);
  console.log('(sample data; nothing here talks to Reddit)');
});
