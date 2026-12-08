/**
 * How to play, in four beats, each with a picture of itself.
 *
 * The rule here is odd enough that words alone do not land: you move a ghost,
 * and the rabbit then walks your route backwards. So the first three beats
 * are photographs of the real game — the renderer poses the actual scene and
 * captures it offscreen (see `posed` in world.js) — flipped like a flip-book.
 * Each one is framed tight on the one thing it is about and nothing else.
 *
 * The fourth beat is a number, not a scene, so it is simply a number.
 *
 * Until the photographs arrive, and anywhere WebGL will not give them, the
 * same beats are drawn as SVG instead, so the sheet always explains itself.
 */

import { sfx } from './audio.js';

/**
 * A stage built for the pictures: a plain strip of lawn south of the island,
 * away from the arch, with nothing on it but one lever. Nothing is validated
 * or played here — it exists to be photographed.
 */
const LEVEL = {
  name: 'how to play',
  rows: ['1111111'],
  S: [5, 4],
  B: [1, 4],
  stones: [],
  levers: [[0, 4]],
  max: 15,
  theme: 'meadow',
};
/** The stretch of lawn the walk happens on. */
const WALK = [1, 4, 5, 4];
/** The body's tile and the approach to it, for the merge. */
const MERGE = [0, 4, 3, 4];
/** Just the lever and the tile either side of it. */
const LEVER = [0, 4, 2, 4];
/** How much rock to keep under the tiles, and how much sky over them. Tight:
    any more sky and the arch leans into every picture. */
const VERT = [0.5, 0.85];

/** Which way a piece faces when it walks that way along the strip. */
const WEST = -Math.PI / 2;
const EAST = Math.PI / 2;

/**
 * One tile of travel, as three frames: two in the air and one landing.
 *
 * A flip-book of four poses blinked rather than moved. Arcing through the
 * hop the way the game does, at roughly eleven frames a second, it reads as
 * an animation instead.
 */
function hop(piece, from, to, rest) {
  return [0.34, 0.68, 1].map((t) => ({
    ...rest(from + (to - from) * t, t),
    [piece]: [from + (to - from) * t, 4],
    [`${piece}Lift`]: Math.sin(Math.PI * t) * 0.4,
  }));
}

/** A few frames of nothing at the end, so the loop does not snap round. */
const hold = (frame, n = 3) => Array.from({ length: n }, () => ({ ...frame }));

/** 1 — the ghost walks out and leaves a step behind on every tile. */
function sceneGhost() {
  const marksAt = (x) => [5, 4, 3, 2].filter((m) => m >= Math.ceil(x - 0.001)).map((m) => [m, 4]);
  const rest = (x) => ({ marks: marksAt(x), face: WEST, range: WALK });
  const start = { ghost: [5, 4], ...rest(5) };
  const frames = [start];
  for (const [from, to] of [[5, 4], [4, 3], [3, 2]]) frames.push(...hop('ghost', from, to, rest));
  return [...frames, ...hold(frames[frames.length - 1])];
}

/** 2 — the ghost reaches its sleeping body and goes into it. */
function sceneMerge() {
  const marks = [5, 4, 3, 2, 1].map((m) => [m, 4]);
  const rest = () => ({ rabbit: [1, 4], marks, face: WEST, range: MERGE });
  const frames = [{ ghost: [3, 4], ...rest() }];
  for (const [from, to] of [[3, 2], [2, 1]]) frames.push(...hop('ghost', from, to, rest));
  // the ghost thins out, the spark lands, and the rabbit opens its eyes
  for (const t of [0.3, 0.6, 0.85, 1]) frames.push({ ghost: [1, 4], ...rest(), ghostFade: t });
  // it comes to with a start, then settles
  const awake = { ...rest(), awake: true };
  frames.push(
    { ...awake, rabbitLift: 0.1 },
    { ...awake, rabbitLift: 0.22 },
    { ...awake, rabbitLift: 0.08 },
    awake,
  );
  return [...frames, ...hold(awake)];
}

/** 3 — the rabbit traces those steps, and they go out behind it. */
function sceneRabbit() {
  const marksAt = (x) => [2, 3, 4, 5].filter((m) => m > x + 0.001).map((m) => [m, 4]);
  const rest = (x) => ({ marks: marksAt(x), awake: true, face: EAST, range: WALK });
  const start = { rabbit: [1, 4], ...rest(1) };
  const frames = [start];
  for (const [from, to] of [[1, 2], [2, 3], [3, 4]]) frames.push(...hop('rabbit', from, to, rest));
  return [...frames, ...hold(frames[frames.length - 1])];
}

/** 3 — the rabbit reaches the lever and it goes down under it. */
function sceneLever() {
  const rest = () => ({ awake: true, face: WEST, range: LEVER });
  const frames = [{ rabbit: [2, 4], ...rest() }];
  for (const [from, to] of [[2, 1], [1, 0.65]]) frames.push(...hop('rabbit', from, to, rest));
  const down = { rabbit: [0.65, 4], ...rest() };
  frames.push({ ...down, lever: 0.4 }, { ...down, lever: 0.75 }, { ...down, lever: 1 });
  return [...frames, ...hold({ ...down, lever: 1 })];
}

const SCENES = [sceneGhost(), sceneMerge(), sceneRabbit(), sceneLever()];

/* ---------- the stand-in, drawn rather than photographed ---------- */

function path(n = 4, cy = 34) {
  let s = '';
  for (let i = 0; i < n; i++) {
    const cx = 16 + i * 25;
    s += `<path d="M${cx} ${cy - 6} L${cx + 12.5} ${cy} L${cx} ${cy + 6} L${cx - 12.5} ${cy} Z" fill="#8dcd54" stroke="rgba(88,58,44,.45)" stroke-width="1"/>`;
    s += `<path d="M${cx - 12.5} ${cy} L${cx} ${cy + 6} L${cx} ${cy + 11} L${cx - 12.5} ${cy + 5} Z" fill="#b98a52"/>`;
    s += `<path d="M${cx + 12.5} ${cy} L${cx} ${cy + 6} L${cx} ${cy + 11} L${cx + 12.5} ${cy + 5} Z" fill="#9a6f42"/>`;
  }
  return s;
}

function hare(fill, ear, ink) {
  return `<g>
    <ellipse cx="-3.2" cy="-13" rx="2" ry="4.6" fill="${ear}" stroke="${ink}" stroke-width="1"/>
    <ellipse cx="3.2" cy="-13" rx="2" ry="4.6" fill="${ear}" stroke="${ink}" stroke-width="1"/>
    <ellipse cx="0" cy="-6" rx="6.4" ry="5.6" fill="${fill}" stroke="${ink}" stroke-width="1"/>
  </g>`;
}

const GHOST = hare('#cdeaff', '#e4f4ff', '#6aaed6');
const RABBIT = hare('#2b2730', '#3d3744', '#17141b');
const dots = (back) => [0, 1, 2, 3]
  .map((i) => `<circle cx="${16 + i * 25}" cy="34" r="3.1" fill="#f3aec4" style="animation-delay:${(back ? [3.12, 2.12, 1.12, 0.2] : [0, 1.12, 2.12, 3.12])[i]}s"/>`)
  .join('');

const DRAWN = [
  `<svg viewBox="0 0 108 52" class="svgfig" aria-hidden="true">${path()}<g class="marks">${dots(false)}</g><g class="walker ghost">${GHOST}</g></svg>`,
  `<svg viewBox="0 0 108 52" class="svgfig" aria-hidden="true">${path(3)}
    <g transform="translate(66 34)">${RABBIT}</g>
    <g class="merging">${GHOST}</g>
    <path class="spark" d="M66 10 l2.4 5 5 2.4 -5 2.4 -2.4 5 -2.4 -5 -5 -2.4 5 -2.4 Z" fill="#ffe08a"/></svg>`,
  `<svg viewBox="0 0 108 52" class="svgfig" aria-hidden="true">${path()}<g class="marks back">${dots(true)}</g><g class="walker rabbit">${RABBIT}</g></svg>`,
  `<svg viewBox="0 0 108 52" class="svgfig" aria-hidden="true">${path(3)}
    <g class="lever one" transform="translate(16 28)">
      <ellipse cx="0" cy="0" rx="7" ry="3.4" fill="#e0b167" stroke="rgba(88,58,44,.45)" stroke-width="1"/>
      <g class="arm"><line x1="0" y1="0" x2="0" y2="-11" stroke="#5c2900" stroke-width="2.4" stroke-linecap="round"/>
      <circle cx="0" cy="-12.5" r="2.8" fill="#e6ab98" stroke="rgba(88,58,44,.45)" stroke-width="1"/></g>
    </g>
    <g class="walker rabbit">${RABBIT}</g></svg>`,
];

const SAY = [
  'Play as its soul and lay down the directions',
  'Merge with your body',
  'The rabbit traces the steps in reverse',
  'Pull down all the levers to open the gate',
  'Do it in a limited number of steps',
];

/** The counter in the fourth picture, counting up to its limit. */
const COUNT = [9, 10, 11, 12, 12];
const LIMIT = 15;

/* ---------- the sheet ---------- */

/** Frames already taken, so opening the sheet twice costs nothing. */
let cached = null;

/**
 * Put the sheet on screen.
 * @param {{photographPoses?: (level:any, poses:any[], range:number[], vert:number[]) =>
 *          Promise<(HTMLCanvasElement|null)[]>}} [opts]
 */
export function showHowTo(opts = {}) {
  const sheet = document.createElement('div');
  sheet.className = 'sheet howto';
  sheet.innerHTML = `
    <div class="card" role="dialog" aria-label="How to play">
      <h1>Help the rabbit open the gate!</h1>
      <ol>
        ${SAY.map((text, i) => `
          <li>
            <span class="num">${i + 1}</span>
            <span class="fig${i === SAY.length - 1 ? ' count' : ''}" data-scene="${i}">${
              i === SAY.length - 1
                ? `<span class="tally"><small>steps</small><b>12</b><span>/ ${LIMIT}</span></span>`
                : DRAWN[i]
            }</span>
            <span class="say">${text}</span>
          </li>`).join('')}
      </ol>
      <p class="warn">Be careful! It isn't as easy as it sounds.</p>
      <div class="howto-actions">
        ${opts.onTutorial ? '<button class="cta" type="button" data-tutorial>walk me through one</button>' : ''}
        <button class="${opts.onTutorial ? 'quiet' : 'cta'}" type="button" data-ok>got it</button>
      </div>
    </div>`;

  const close = () => {
    clearInterval(tick);
    sheet.remove();
  };
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('[data-tutorial]')) {
      close();
      opts.onTutorial();
      return;
    }
    if (e.target === sheet || e.target.closest('[data-ok]')) close();
  });
  document.addEventListener('keydown', function esc(e) {
    if (e.key !== 'Escape') return;
    document.removeEventListener('keydown', esc);
    close();
  });
  sheet.addEventListener('click', (e) => {
    if (e.target.closest('button')) sfx.ui();
  });
  document.body.append(sheet);
  sheet.querySelector('[data-tutorial], [data-ok]')?.focus();

  /* The counter runs whether or not the photographs ever turn up. */
  const tally = sheet.querySelector('.tally');
  const num = tally?.querySelector('b');
  let step = 0;
  const tick = setInterval(() => {
    step++;
    if (num && step % 11 === 0) {
      const n = COUNT[Math.floor(step / 11) % COUNT.length];
      num.textContent = String(n);
      tally.classList.toggle('full', n >= 12);
    }
    SCENES.forEach((poses, i) => {
      const slot = sheet.querySelector(`.fig[data-scene="${i}"].real`);
      if (!slot) return;
      const fs = slot.querySelectorAll('.frame');
      if (fs.length < 2) return;
      const at = step % fs.length;
      fs.forEach((f, k) => f.classList.toggle('on', k === at));
    });
  }, 92);

  /** Hang one beat's photographs in its slot. */
  const hang = (i, frames) => {
    const slot = sheet.querySelector(`.fig[data-scene="${i}"]`);
    if (!slot || !frames || frames.some((f) => !f)) return;
    slot.classList.add('real');
    slot.querySelector('.svgfig')?.remove();
    // The canvases themselves, not copies: cloneNode duplicates the element
    // and leaves its bitmap behind, which hangs thirteen blank frames.
    frames.forEach((cv, k) => {
      cv.className = 'frame' + (k ? '' : ' on');
      slot.append(cv);
    });
  };

  if (cached) {
    cached.forEach((frames, i) => hang(i, frames));
  } else if (opts.photographPoses) {
    const got = [];
    (async () => {
      for (const [i, poses] of SCENES.entries()) {
        const frames = await opts.photographPoses(LEVEL, poses, poses[0].range, VERT);
        if (!sheet.isConnected) return;
        got[i] = frames;
        hang(i, frames);
      }
      if (got.length === SCENES.length && got.every((f) => f?.every(Boolean))) cached = got;
    })();
  }
}
