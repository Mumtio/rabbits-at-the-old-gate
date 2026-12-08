/**
 * The level builder.
 *
 * You build in the world, not on a chart of it: tap the island and the block
 * you have picked goes down where you tapped, in the same isometric scene you
 * will play in. The world redraws after every tap, so what you are looking at
 * is always the level as it will ship.
 *
 * Mountable anywhere — it builds its own markup and hangs it off `.builder` —
 * so the same code runs as a standalone page and as an overlay inside the game
 * post. The in-post route is the one that matters: opening a web view from a
 * subreddit menu relies on an experimental Devvit API, while a button in a
 * post that is already open needs nothing at all.
 *
 * Whatever you build, you have to walk it yourself before you may post it —
 * the bargain Mario Maker strikes, and the only honest guarantee that a posted
 * level can be solved. The route you walked is sent with the level and
 * re-checked on the server.
 */
import './editor.css';
import { context, showToast, navigateTo } from '../devvit.js';
import {
  validateLevel,
  autoView,
  encodeMoves,
  buildGrid,
  key,
  same,
  GATE_KEY,
  GRID_W,
  MAX_ROWS,
  EDITABLE_Z0,
} from '../../shared/rules.js';

/* ---------- what you can put down ---------- */
const TERRAIN = [
  { k: '1', label: 'grass', g: '', hint: 'flat ground' },
  { k: '2', label: 'step', g: '', hint: 'half a level up' },
  { k: '3', label: 'ledge', g: '', hint: 'a full level up' },
  { k: '~', label: 'pond', g: '', hint: 'no footing; a stone pushed in is gone' },
  { k: 't', label: 'tree', g: '♣', hint: 'solid, cannot be walked on' },
  { k: 'o', label: 'boulder', g: '●', hint: 'solid, cannot be walked on' },
  { k: '.', label: 'erase', g: '', hint: 'take the tile away' },
];
const PIECES = [
  { k: 'S', label: 'ghost', g: '○', hint: 'where the ghost starts' },
  { k: 'B', label: 'sleeper', g: '●', hint: 'the body it must reach' },
  { k: 'o_stone', label: 'stone', g: '■', hint: 'shoved by the waking rabbit' },
  { k: 'l_lever', label: 'lever', g: '⤴', hint: 'all of them must be trodden on' },
];
const ALL_TOOLS = [...TERRAIN, ...PIECES];
const isPiece = (k) => PIECES.some((p) => p.k === k);

const THEMES = ['meadow', 'snow', 'autumn'];
const Z_BOTTOM = EDITABLE_Z0 + MAX_ROWS - 1;
const DRAFT_KEY = 'rabbit-editor-draft';

const blankRows = () => Array.from({ length: MAX_ROWS }, () => '.'.repeat(GRID_W));
const freshState = () => ({
  name: '',
  rows: blankRows(),
  S: [5, 3],
  B: [1, 2],
  stones: [[3, 3]],
  levers: [[0, 3]],
  max: 20,
  theme: 'meadow',
  /** The route the author walked, once they have walked one. */
  proof: null,
});

const MARKUP = `
<div class="b-top">
  <button class="mini" data-help type="button" aria-label="How the builder works">?</button>
  <input data-name maxlength="40" placeholder="name your level">
  <input data-max type="number" min="1" max="60" aria-label="Step budget" title="step budget">
  <button class="mini" data-theme type="button" title="weather">meadow</button>
  <button class="mini" data-close type="button">close</button>
</div>
<div class="b-bottom">
  <p class="b-status" data-status></p>
  <div class="b-tools" data-tools></div>
  <div class="b-actions">
    <button class="btn" data-clear type="button">clear</button>
    <button class="btn go" data-test type="button">walk it</button>
    <button class="btn" data-post type="button">post it</button>
  </div>
</div>`;

const HELP = `
<div class="card">
  <h2>building a level</h2>
  <ol>
    <li>Pick a block from the row at the bottom, then <b>tap the island</b> to put it down.</li>
    <li>The old island and its gate are fixed. Your walkway goes <b>below</b> them.</li>
    <li>Drop the <b>ghost</b>, its <b>sleeper</b>, the <b>stones</b> and at least one <b>lever</b>. Tapping a stone or lever again picks it back up.</li>
    <li>Remember the rabbit walks your route <b>backwards</b> — the levers have to fall on the way back.</li>
    <li>Walk it yourself, and then you can post it.</li>
  </ol>
  <button class="btn" data-ok type="button">got it</button>
</div>`;

/**
 * @param {{
 *   game: {
 *     replace: (levels: any[], i?: number) => void,
 *     preview: (level: any) => void,
 *     setEdit: (on: boolean, onPick?: (x: number, z: number) => void) => void,
 *   },
 *   onTestStart: () => void,
 *   onTestEnd: () => void,
 *   onClose?: () => void,
 *   showClose?: boolean,
 * }} host
 */
export function mountEditor(host) {
  const state = freshState();
  let tool = '1';
  let flashTimer = 0;
  /** What still stops the level being walkable, said only when you try. */
  let lastProblem = null;

  /* ---------- shell ---------- */
  const root = document.createElement('div');
  root.className = 'builder';
  root.innerHTML = MARKUP;
  const q = (sel) => root.querySelector(sel);

  const flashEl = document.createElement('div');
  flashEl.id = 'flash';
  flashEl.setAttribute('role', 'status');

  const leaveBtn = document.createElement('button');
  leaveBtn.className = 'btn hidden';
  leaveBtn.id = 'leave';
  leaveBtn.type = 'button';
  leaveBtn.textContent = 'back to builder';

  document.body.append(root, flashEl, leaveBtn);
  if (!host.showClose) q('[data-close]').remove();

  function flash(msg) {
    flashEl.textContent = msg;
    flashEl.classList.add('on');
    clearTimeout(flashTimer);
    flashTimer = setTimeout(() => flashEl.classList.remove('on'), 2200);
  }

  /* ---------- draft ---------- */
  function loadDraft() {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? 'null');
      if (!d || typeof d !== 'object') return;
      Object.assign(state, {
        name: typeof d.name === 'string' ? d.name : '',
        rows: Array.isArray(d.rows) && d.rows.length === MAX_ROWS ? d.rows : blankRows(),
        S: d.S ?? state.S,
        B: d.B ?? state.B,
        stones: d.stones ?? state.stones,
        levers: d.levers ?? state.levers,
        max: d.max ?? state.max,
        theme: THEMES.includes(d.theme) ? d.theme : 'meadow',
        proof: null, // a draft never carries a proof; you re-walk after a reload
      });
    } catch {
      /* a blocked localStorage just means no draft */
    }
  }
  function saveDraft() {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...state, proof: undefined }));
    } catch {
      /* ignore */
    }
  }

  /** The level as the rest of the code wants it: trimmed and framed. */
  function toLevel() {
    const rows = state.rows.map((r) => r.replace(/\.+$/, ''));
    while (rows.length && rows[rows.length - 1] === '') rows.pop();
    const level = {
      name: state.name.trim(),
      S: state.S,
      B: state.B,
      stones: state.stones.map((t) => [...t]),
      levers: state.levers.map((t) => [...t]),
      max: state.max,
      theme: state.theme,
    };
    if (rows.length) level.rows = rows;
    const v = autoView(level);
    if (v) level.view = v;
    return level;
  }
  /**
   * What the world draws while you build.
   *
   * A blank level frames only the old island, which leaves the ground you are
   * meant to build on off the bottom of the screen — badly so on a phone held
   * sideways. So the builder always pulls the camera far enough south to show
   * a few empty rows, whatever the level currently holds.
   */
  const toPreview = () => {
    const L = { ...toLevel(), name: state.name.trim() || 'untitled' };
    const depth = L.rows?.length ?? 0;
    const v = L.view ?? [3.9, 2.6, 1];
    L.view = [v[0], Math.max(v[1], 2.6 + Math.max(depth, 4) * 0.55), Math.max(v[2], 1.3)];
    return L;
  };

  /* ---------- placing blocks ---------- */
  function setChar(x, z, c) {
    if (z < EDITABLE_Z0 || z > Z_BOTTOM || x < 0 || x >= GRID_W) return false;
    const i = z - EDITABLE_Z0;
    const row = (state.rows[i] ?? '.'.repeat(GRID_W)).padEnd(GRID_W, '.');
    if (row[x] === c) return false;
    state.rows[i] = row.slice(0, x) + c + row.slice(x + 1);
    return true;
  }

  function toggleIn(list, t, cap) {
    const i = list.findIndex((p) => same(p, t));
    if (i >= 0) {
      list.splice(i, 1);
      return true;
    }
    if (list.length >= cap) {
      flash(`Only ${cap} of those are allowed.`);
      return false;
    }
    list.push(t);
    return true;
  }

  /** A tap on the island. */
  function place(x, z) {
    if (isPiece(tool)) {
      const grid = buildGrid(toLevel());
      const k = key(x, z);
      if (!(k in grid.topOf) || grid.blocked.has(k) || k === GATE_KEY) {
        flash('Nothing can stand there.');
        return;
      }
      if (tool === 'S') {
        if (same(state.B, [x, z])) return flash('The sleeper is already there.');
        state.S = [x, z];
      } else if (tool === 'B') {
        if (same(state.S, [x, z])) return flash('The ghost is already there.');
        state.B = [x, z];
      } else if (tool === 'o_stone') {
        if (!toggleIn(state.stones, [x, z], 4)) return;
      } else if (tool === 'l_lever') {
        if (!toggleIn(state.levers, [x, z], 4)) return;
      }
    } else {
      if (z < EDITABLE_Z0) {
        flash('The old island is fixed. Build your walkway below it.');
        return;
      }
      if (!setChar(x, z, tool)) return;
      // A tile that vanished under a piece takes the piece with it.
      const gone = buildGrid(toLevel());
      const standable = (t) => {
        const k = key(t[0], t[1]);
        return k in gone.topOf && !gone.blocked.has(k);
      };
      state.stones = state.stones.filter(standable);
      state.levers = state.levers.filter(standable);
    }
    state.proof = null; // any edit invalidates the walk-through
    refresh();
  }

  /* ---------- the status line ---------- */
  function refresh({ redraw = true } = {}) {
    const level = toLevel();
    const problems = validateLevel(level);
    const ok = problems.length === 0;

    q('[data-name]').value = state.name;
    q('[data-max]').value = String(state.max);
    q('[data-theme]').textContent = state.theme;

    const status = q('[data-status]');
    if (!ok) {
      status.textContent = problems[0].message;
      status.className = 'b-status warn';
    } else if (state.proof) {
      status.textContent = `walked it in ${state.proof.length} steps — ready to post`;
      status.className = 'b-status ok';
    } else {
      status.textContent = 'walk it yourself to unlock posting';
      status.className = 'b-status';
    }

    q('[data-test]').classList.toggle('dim', !ok);
    lastProblem = ok ? null : problems[0].message;
    q('[data-post]').disabled = !ok || !state.proof;

    if (redraw) host.game.preview(toPreview());
    saveDraft();
  }

  /* ---------- palette ---------- */
  function buildPalette() {
    const wrap = q('[data-tools]');
    for (const it of ALL_TOOLS) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tool';
      b.dataset.k = it.k;
      b.title = it.hint;
      const sw = document.createElement('span');
      sw.className = `sw sw-${it.k.replace('_', '-')}`;
      sw.textContent = it.g;
      b.append(sw, document.createTextNode(it.label));
      b.addEventListener('click', () => {
        tool = it.k;
        wrap.querySelectorAll('.tool').forEach((t) => t.classList.toggle('on', t.dataset.k === tool));
        flash(it.hint);
      });
      wrap.appendChild(b);
    }
    wrap.querySelector('.tool').classList.add('on');
  }

  /* ---------- walking your own level ---------- */
  function test() {
    if (lastProblem) {
      flash(lastProblem);
      return;
    }
    root.classList.add('hidden');
    leaveBtn.classList.remove('hidden');
    host.game.setEdit(false);
    host.onTestStart();
    host.game.replace([toLevel()], 0);
    window.dispatchEvent(new Event('resize'));
  }
  function leaveTest() {
    leaveBtn.classList.add('hidden');
    root.classList.remove('hidden');
    host.onTestEnd();
    host.game.setEdit(true, place);
    refresh();
  }
  leaveBtn.addEventListener('click', leaveTest);

  /** Called by the host when the test level is solved. */
  function onSolved(res) {
    state.proof = res.moves.slice();
    return {
      title: 'it holds together',
      text: `You walked it in ${res.steps} steps. You can post it now.`,
      button: 'back to the builder',
    };
  }
  /** Called by the host when the win card's button is pressed. */
  function onPanelButton() {
    if (!state.proof) return false;
    leaveTest();
    return true;
  }

  /* ---------- posting ---------- */
  async function post() {
    if (!state.proof) return;
    const btn = q('[data-post]');
    btn.disabled = true;
    btn.textContent = 'posting…';
    try {
      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ level: toLevel(), moves: encodeMoves(state.proof) }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        showToast(body?.error ?? 'Reddit would not take that one. Try again in a moment.');
        btn.disabled = false;
        btn.textContent = 'post it';
        return;
      }
      try {
        localStorage.removeItem(DRAFT_KEY);
      } catch {
        /* ignore */
      }
      showToast('Posted. Thanks for building.');
      btn.textContent = 'posted!';
      if (body.url) navigateTo(body.url);
    } catch {
      showToast('Could not reach Reddit. Try again in a moment.');
      btn.disabled = false;
      btn.textContent = 'post it';
    }
  }

  /* ---------- help ---------- */
  function showHelp() {
    const card = document.createElement('div');
    card.className = 'b-help';
    card.innerHTML = HELP;
    const close = () => card.remove();
    card.addEventListener('click', (e) => {
      if (e.target === card || e.target.matches('[data-ok]')) close();
    });
    document.body.append(card);
  }

  /* ---------- wiring ---------- */
  loadDraft();
  buildPalette();

  q('[data-name]').addEventListener('input', (e) => {
    state.name = e.target.value;
    refresh({ redraw: false });
  });
  q('[data-max]').addEventListener('input', (e) => {
    state.max = Math.max(1, Math.min(60, Math.round(Number(e.target.value) || 0)));
    state.proof = null;
    refresh({ redraw: false });
  });
  q('[data-theme]').addEventListener('click', () => {
    state.theme = THEMES[(THEMES.indexOf(state.theme) + 1) % THEMES.length];
    refresh();
  });
  q('[data-test]').addEventListener('click', test);
  q('[data-post]').addEventListener('click', post);
  q('[data-help]').addEventListener('click', showHelp);
  q('[data-close]')?.addEventListener('click', () => destroy());

  // Two taps to wipe: a web view cannot rely on window.confirm.
  let armed = 0;
  q('[data-clear]').addEventListener('click', () => {
    const btn = q('[data-clear]');
    if (Date.now() > armed) {
      armed = Date.now() + 4000;
      btn.textContent = 'sure?';
      flash('Tap clear again to throw this level away.');
      setTimeout(() => {
        btn.textContent = 'clear';
      }, 4000);
      return;
    }
    armed = 0;
    btn.textContent = 'clear';
    Object.assign(state, freshState());
    refresh();
  });

  host.game.setEdit(true, place);
  refresh();
  if (!localStorage.getItem(DRAFT_KEY + ':seen')) {
    showHelp();
    try {
      localStorage.setItem(DRAFT_KEY + ':seen', '1');
    } catch {
      /* ignore */
    }
  }
  flash(`Tap the island to place ${context.subredditName ? 'your level' : 'blocks'}.`);

  function destroy() {
    host.game.setEdit(false);
    root.remove();
    flashEl.remove();
    leaveBtn.remove();
    document.querySelector('.b-help')?.remove();
    host.onClose?.();
  }

  return { onSolved, onPanelButton, destroy, isTesting: () => root.classList.contains('hidden') };
}
