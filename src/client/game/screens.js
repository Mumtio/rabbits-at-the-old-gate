/**
 * The sheets that sit over the game: the list of every level, the card at
 * the end of a run, and the coach that walks a first-timer through a level.
 *
 * They share the landing's look: cream cards, plum ink, one pink button for
 * the thing you most likely want, quiet buttons for the rest.
 */
import { drawThumb, difficultyOf } from './thumb.js';
import { sfx } from './audio.js';

const h = (tag, attrs = {}, ...kids) => {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
};

const clock = (s) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

/** A sheet over the game; a tap on the dim backdrop or Escape closes it. */
function sheet(cls, card, onClose) {
  const el = h('div', { class: `sheet ${cls}` }, card);
  const close = () => {
    el.remove();
    document.removeEventListener('keydown', esc);
    onClose?.();
  };
  const esc = (e) => {
    if (e.key === 'Escape') close();
  };
  el.addEventListener('click', (e) => {
    if (e.target === el) close();
    if (e.target.closest('button')) sfx.ui();
  });
  document.addEventListener('keydown', esc);
  document.body.append(el);
  return { el, close };
}

function thumb(level) {
  const c = h('canvas', { class: 'mini', 'aria-hidden': 'true' });
  requestAnimationFrame(() => {
    try {
      drawThumb(c, level);
    } catch {
      /* a missing picture is fine */
    }
  });
  return c;
}

const badge = (level) => {
  const d = difficultyOf(level);
  return h('span', { class: `badge ${d}` }, d);
};

/* ---------- browse ---------- */

/**
 * Every level there is, in two groups. Picking one plays it right here.
 * @param {{ load: () => Promise<any[]|null>, onPick: (entry:any) => void }} o
 */
export function showBrowse({ load, onPick }) {
  const list = h('div', { class: 'browse-list' }, h('p', { class: 'empty' }, 'looking…'));
  const s = sheet(
    'browse',
    h('div', { class: 'card', role: 'dialog', 'aria-label': 'All levels' },
      h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: () => s.close() }, '×'),
      h('h1', {}, 'all levels'),
      list),
  );
  const row = (e) =>
    h('li', {},
      h('button', { type: 'button', onclick: () => { s.close(); onPick(e); } },
        thumb(e.level),
        h('span', { class: 'who' },
          h('b', {}, e.name),
          h('small', {}, e.author ? `u/${e.author}` : 'the old gate', e.plays ? ` · ${e.plays} plays` : '')),
        badge(e.level)));
  load().then((levels) => {
    if (!s.el.isConnected) return;
    const all = (levels ?? []).filter((e) => e?.level);
    const camp = all.filter((e) => String(e.id).startsWith('c:'));
    const comm = all.filter((e) => !String(e.id).startsWith('c:'));
    list.replaceChildren(
      comm.length ? h('p', { class: 'kicker' }, 'built by the community') : null,
      comm.length ? h('ul', {}, comm.map(row)) : null,
      h('p', { class: 'kicker' }, 'the twelve gates'),
      h('ul', {}, camp.map(row)),
    );
  });
  return s;
}

/* ---------- the end of a run ---------- */

/**
 * The card after a solve: your result, the board, and what to do next.
 * @param {{
 *   name: string, steps: number, seconds: number, par?: number|null,
 *   board: Promise<{top:any[], total:number, you:any}|null>,
 *   canComment: boolean,
 *   onAnother: () => void, onShare: () => Promise<boolean>, onChallenge: () => Promise<boolean>,
 *   onBuild: () => void, onClose?: () => void,
 * }} o
 */
export function showScorecard(o) {
  const rank = h('span', { class: 'chip rank' }, '…');
  const board = h('ol', { class: 'board' }, h('li', { class: 'empty' }, 'loading the board…'));

  const commentBtn = (label, done, fn) => {
    const b = h('button', { class: 'quiet', type: 'button' }, label);
    b.addEventListener('click', async () => {
      if (b.disabled) return;
      b.disabled = true;
      b.textContent = 'posting…';
      const ok = await fn();
      b.textContent = ok ? done : label;
      b.disabled = ok;
    });
    return b;
  };

  const s = sheet(
    'score',
    h('div', { class: 'card', role: 'dialog', 'aria-label': 'Your result' },
      h('button', { class: 'x', type: 'button', 'aria-label': 'Close', onclick: () => s.close() }, '×'),
      h('p', { class: 'kicker' }, o.name),
      h('p', { class: 'big' }, h('b', {}, o.steps), ' steps', h('span', { class: 'dot' }, '·'), clock(o.seconds)),
      h('p', { class: 'stats' }, rank,
        o.par ? h('span', { class: 'chip par' + (o.steps < o.par ? ' beat' : '') },
          o.steps < o.par ? `beat the builder by ${o.par - o.steps}` : o.steps === o.par ? 'matched the builder' : `builder took ${o.par}`) : null),
      board,
      h('button', { class: 'cta', type: 'button', onclick: () => { s.close(); o.onAnother(); } }, 'play another level'),
      o.canComment
        ? h('div', { class: 'pair' },
            commentBtn('share my route', 'route shared', o.onShare),
            commentBtn('challenge others', 'challenge posted', o.onChallenge))
        : null,
      h('button', { class: 'link', type: 'button', onclick: () => { s.close(); o.onBuild(); } },
        'build your own level →')),
    o.onClose,
  );

  o.board.then((b) => {
    if (!s.el.isConnected) return;
    const top = b?.top ?? [];
    rank.textContent = b?.you ? `#${b.you.rank} of ${b.total}` : 'through the gate';
    if (!top.length) {
      board.replaceChildren(h('li', { class: 'empty' }, 'first one through'));
      return;
    }
    const rows = top.map((r) =>
      h('li', { class: b.you && r.name === b.you.name ? 'me' : null },
        h('span', { class: 'r' }, r.rank),
        h('span', { class: 'n' }, r.name),
        h('span', { class: 's' }, `${r.steps} steps`),
        h('span', { class: 't' }, clock(r.seconds))));
    // Out of the top five, your own row goes underneath so you can see where you stand.
    if (b.you && !top.some((r) => r.name === b.you.name)) {
      rows.push(h('li', { class: 'me' },
        h('span', { class: 'r' }, b.you.rank),
        h('span', { class: 'n' }, 'you'),
        h('span', { class: 's' }, `${b.you.steps} steps`),
        h('span', { class: 't' }, clock(b.you.seconds))));
    }
    board.replaceChildren(...rows);
  });
  return s;
}

/* ---------- the guided level ---------- */

/** The first level anybody plays: four steps, one lever, no stones. */
export const TUTORIAL_LEVEL = {
  name: 'first steps',
  rows: ['111111'],
  S: [0, 2],
  B: [3, 3],
  stones: [],
  levers: [[0, 3]],
  max: 8,
  theme: 'meadow',
  hint: 'follow the glowing button',
};
const ROUTE = ['S', 'E', 'E', 'E'];
const GLYPH = { N: '↗', E: '↘', S: '↙', W: '↖' };

/**
 * Walk a first-timer through TUTORIAL_LEVEL one step at a time. Only the
 * right button works; it glows, and the bubble says what is about to happen.
 * @param {{ onFinish: () => void }} o
 */
export function makeCoach({ onFinish }) {
  const bubble = h('div', { class: 'coach', role: 'status' });
  document.body.append(bubble);
  const glow = (d) => {
    document.querySelectorAll('.pad .btn').forEach((b) => b.classList.toggle('coach-on', b.dataset.d === d));
  };
  const say = (html) => {
    bubble.innerHTML = html;
    bubble.classList.remove('nudge');
    void bubble.offsetWidth;
    bubble.classList.add('in');
  };
  const prompt = (i) => {
    const d = ROUTE[i];
    glow(d);
    if (i === 0) say(`This pale bunny is <b>you</b>, a ghost.<br>Tap <span class="key">${GLYPH[d]}</span> to float down.`);
    else {
      const left = ROUTE.length - i;
      say(`Now <span class="key">${GLYPH[d]}</span> ${left === 1 ? 'once more' : `${left} times`} to reach your sleeping body.`);
    }
  };
  prompt(0);

  return {
    canMove(m, i) {
      if (i >= ROUTE.length) return false;
      if (m === ROUTE[i]) return true;
      bubble.classList.remove('nudge');
      void bubble.offsetWidth;
      bubble.classList.add('nudge');
      return false;
    },
    onMove(_m, n) {
      if (n < ROUTE.length) {
        prompt(n);
        return;
      }
      glow(null);
      say('You are home! Now <b>watch</b>: the rabbit wakes and walks your path <b>backwards</b>, treading on the lever.');
    },
    solved() {
      glow(null);
      bubble.classList.add('done');
      bubble.innerHTML = '';
      bubble.append(
        h('span', {}, 'The lever opened the gate. ', h('b', {}, 'That is the whole game:'), ' plan forwards, watch it run backwards.'),
        h('button', { class: 'cta', type: 'button', onclick: () => { this.stop(); onFinish(); } }, "play today's gate"),
      );
    },
    stop() {
      glow(null);
      bubble.remove();
    },
  };
}
