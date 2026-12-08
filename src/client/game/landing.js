/**
 * The title screen.
 *
 * Two shapes, decided by what the post carries:
 *   - the pinned home post gets the hub: today's gate as the headline, the
 *     levels the community has posted beside it, and the four things you can
 *     do from here
 *   - a level post gets that level's own card
 *
 * Either way the game itself is running behind it, playing solved levels on a
 * loop (see reel.js), so the post opens on the world in motion rather than on
 * a still. Everything on top is drawn in the page — rounded cream cards, an
 * SVG watercolour wash behind the title, canvas thumbnails of each level — so
 * there are no images to ship and it stays sharp at any size.
 */
import '../landing.css';
import titleArt from '../title.png';
import { navigateTo, api } from '../devvit.js';
import { drawThumb, difficultyOf } from './thumb.js';
import { showHowTo } from './howto.js';
import { sfx, audio } from './audio.js';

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

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const count = (n) => (n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : String(n));

/* ---------- level pictures ----------
 *
 * Each slot starts as a drawing made from the level data, which costs nothing
 * and is there the instant the card appears. The game then photographs the
 * real level offscreen and the photograph takes its place. If that cannot be
 * done — no WebGL, or the capture fails — the drawing simply stays.
 */
const photos = new Map();   // level object -> a canvas of the real thing
const frames = new Set();   // every picture slot on the page

const sizer = typeof ResizeObserver === 'function'
  ? new ResizeObserver((entries) => {
      for (const e of entries) {
        for (const f of frames) if (f.el === e.target) paintFrame(f);
      }
    })
  : null;

/** Fit a photograph into a slot without stretching it. */
function blit(el, src) {
  const box = el.getBoundingClientRect();
  const w = Math.round(box.width), h = Math.round(box.height);
  if (!w || !h) return;
  const q = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  el.width = Math.round(w * q);
  el.height = Math.round(h * q);
  const g = el.getContext('2d');
  if (!g) return;
  g.setTransform(q, 0, 0, q, 0, 0);
  g.clearRect(0, 0, w, h);
  const s = Math.min(w / src.width, h / src.height);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, (w - src.width * s) / 2, (h - src.height * s) / 2, src.width * s, src.height * s);
}

function paintFrame(f) {
  if (!f.el.isConnected) { frames.delete(f); sizer?.unobserve(f.el); return; }
  try {
    const photo = photos.get(f.level);
    if (photo) blit(f.el, photo);
    else drawThumb(f.el, f.level);
  } catch {
    /* a missing picture is not worth breaking the hub over */
  }
}

const repaintAll = () => { for (const f of [...frames]) paintFrame(f); };

/** A level's picture, or a plain colour swatch when the level is not to hand. */
function shot(level, theme, cls) {
  if (!level) return h('span', { class: `${cls} swatch ${theme || 'meadow'}` });
  const el = h('canvas', { class: cls, 'aria-hidden': 'true' });
  const f = { el, level };
  frames.add(f);
  sizer?.observe(el);
  // Nothing has a size until it is laid out, so the first paint waits a frame.
  requestAnimationFrame(() => paintFrame(f));
  return el;
}

const badge = (level) => {
  const d = difficultyOf(level);
  return h('span', { class: `badge ${d}` }, d);
};

/**
 * @param {{
 *   carried: null | {level:any, kind:string, author:string|null, par:number|null, day:string|null},
 *   hub?: boolean,
 *   onPlay: () => void,
 *   onBuild: () => void,
 *   onHowTo?: () => void,
 * }} opts
 */
export function mountLanding({ carried, hub = false, onPlay, onBuild, onHowTo, photograph, photographPoses }) {
  /** The sheet takes its pictures from the game, the same as the cards do. */
  const openHowTo = onHowTo ?? (() => showHowTo({ photographPoses }));


  /** Hand a batch of levels to the game and keep the pictures it sends back. */
  const askFor = (levels) => {
    const want = levels.filter(Boolean);
    if (!want.length || !photograph) return;
    photograph(want).then((list) => {
      let got = 0;
      (list ?? []).forEach((cv, i) => { if (cv) { photos.set(want[i], cv); got++; } });
      if (got) repaintAll();
    });
  };

  document.body.classList.add('landing-mode');

  let hubUrl = null;
  const root = h('div', { class: 'landing' + (carried ? ' one' : ' hub'), id: 'landing' });

  /* --- title --- */
  const brand = h(
    'header',
    { class: 'brand' },
    h('h1', {},
      h('img', {
        class: 'logo',
        src: titleArt,
        alt: 'Rabbits at the Gate',
        width: 900,
        height: 373,
        decoding: 'async',
      })),
    h('p', { class: 'tagline' }, 'plan it forwards · watch it run backwards'),
  );
  root.append(brand);

  /* --- the headline card, and the list beside it --- */
  const feature = h('section', { class: 'card feature', id: 'feature' });
  const picks = h('aside', { class: 'card picks' },
    h('p', { class: 'kicker' }, 'popular picks'),
    h('ul', { id: 'picksList' }, h('li', { class: 'empty' }, 'looking…')));
  const grid = h('div', { class: 'grid' }, feature, carried ? null : picks);
  root.append(grid);

  /**
   * Fill the headline card. One card, one button: anything else belongs in
   * the row underneath.
   * @param {{kicker:string, title:string, level?:any, meta?:any[], cta:string,
   *          onCta:() => void}} o
   */
  const renderFeature = (o) => {
    feature.replaceChildren(
      h('p', { class: 'kicker' }, o.kicker),
      h('div', { class: 'shotw' },
        shot(o.level, o.level?.theme, 'shot'),
        o.level ? badge(o.level) : null),
      h('h2', {}, o.title),
      o.meta?.length ? h('p', { class: 'stats' }, ...o.meta) : null,
      h('button', { class: 'cta', type: 'button', onclick: o.onCta }, o.cta),
    );
  };

  const chip = (...kids) => h('span', { class: 'chip' }, ...kids);

  if (carried) {
    askFor([carried.level]);
    const meta = [];
    if (carried.author) meta.push(chip('by u/', carried.author));
    if (carried.par) meta.push(chip('builder: ', carried.par, ' steps'));
    renderFeature({
      kicker: carried.kind === 'daily'
        ? `today's gate${carried.day ? ' · ' + carried.day : ''}`
        : 'a community level',
      title: carried.level.name || 'A level at the Old Gate',
      level: carried.level,
      meta,
      cta: 'play',
      onCta: onPlay,
    });
  } else {
    renderFeature({
      kicker: 'start here',
      title: 'Twelve gates',
      meta: [chip('the campaign'), chip('12 levels')],
      cta: 'play',
      onCta: onPlay,
    });
  }

  /* --- the sound switch, which the game chrome also carries --- */
  const soundBtn = h('button', {
    class: 'sound',
    type: 'button',
    'aria-label': 'Sound on or off',
    onclick: () => {
      audio.begin();
      audio.toggle();
      sfx.ui();
    },
  });
  audio.watch((on) => {
    soundBtn.textContent = on ? '♪' : '✕';
    soundBtn.classList.toggle('off', !on);
    soundBtn.setAttribute('aria-pressed', String(on));
  });
  root.append(soundBtn);

  /* --- the four things you can do from here --- */
  const quick = h(
    'nav',
    { class: 'quick' },
    // The front door is for today's challenge and for what the community has
    // built. The twelve gates are a post of their own, so the button that
    // starts them only belongs on the campaign post.
    carried || hub ? null : h('button', { type: 'button', onclick: onPlay }, 'campaign'),
    h('button', { type: 'button', id: 'browseBtn', onclick: () => navigateTo(hubUrl || 'https://www.reddit.com') }, 'browse'),
    h('button', { type: 'button', onclick: goRandom }, 'random'),
    h('button', { type: 'button', onclick: onBuild }, 'create'),
    h('button', { type: 'button', onclick: openHowTo }, 'how to play'),
  );
  root.append(quick);

  /** Open somebody else's level, chosen by the server. */
  async function goRandom() {
    const r = await api('/api/random', {});
    navigateTo(r?.url || hubUrl || 'https://www.reddit.com');
  }

  root.addEventListener('click', (e) => {
    if (e.target.closest('button') && !e.target.closest('.sound')) sfx.ui();
  });
  document.body.append(root);

  /* --- fill in what the server knows --- */
  api('/api/home', {}).then((data) => {
    if (!data) {
      picks.remove();
      return;
    }
    hubUrl = data.subredditUrl ?? null;
    // A level post shows its own level and nothing else; it only wanted the
    // link to the community for the browse button.
    if (!carried) {
      // On the home post, lead with today's gate and keep the campaign second.
      const d = data.daily;
      if (d) {
        renderFeature({
          kicker: `today's challenge${d.day ? ' · ' + d.day : ''}`,
          title: d.name,
          level: d.level,
          meta: [
            chip(count(d.plays ?? 0), ' plays'),
            d.cleared != null ? chip(d.cleared, '% cleared') : null,
          ].filter(Boolean),
          cta: "let's hop",
          onCta: () => navigateTo(d.url),
        });
      }

      const items = data.featured ?? [];
      askFor([data.daily?.level, ...items.map((it) => it.level)]);

      const list = picks.querySelector('#picksList');
      if (!items.length) {
        list.replaceChildren(h('li', { class: 'empty' }, 'Nothing posted yet — build the first one.'));
        return;
      }
      list.replaceChildren(...items.map((it) =>
        h('li', {},
          h('button', { type: 'button', onclick: () => navigateTo(it.url) },
            shot(it.level, it.theme, 'mini'),
            h('span', { class: 'who' },
              h('b', {}, it.name),
              h('small', {},
                it.author ? `u/${it.author}` : 'anonymous',
                ' · ', plural(it.plays ?? 0, 'play', 'plays'))),
            it.level ? badge(it.level) : null))));
    }
  });

  return {
    hide() {
      document.body.classList.remove('landing-mode');
      root.style.display = 'none';
    },
    show() {
      document.body.classList.add('landing-mode');
      root.style.display = '';
    },
  };
}
