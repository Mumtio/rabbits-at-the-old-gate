/**
 * The sound of the Old Gate.
 *
 * Every note here is synthesised in the page. Nothing is loaded: a web view
 * cannot reach a CDN, audio files are the heaviest thing a post could carry,
 * and a handful of oscillators can be warmer than a compressed loop anyway.
 *
 * Two buses hang off the master — music and effects — so the melody can sit
 * politely under the game. A short feedback delay stands in for a room, which
 * is what stops plain oscillators sounding like a test tone.
 *
 * Nothing starts until somebody touches the page: browsers refuse audio
 * before a gesture, and a post that makes noise unprompted deserves to be
 * muted anyway.
 */

const KEY = 'rabbit-sound';
/** How loud the effects are while you play, and while the reel plays itself. */
const FULL = 0.8;
const QUIET = 0.3;

let ctx = null;
let master = null;
let musicBus = null;
let sfxBus = null;
let started = false;
let muted = false;
try {
  muted = localStorage.getItem(KEY) === 'off';
} catch {
  /* a blocked store just means sound on */
}

const listeners = new Set();
const announce = () => listeners.forEach((fn) => fn(!muted));

/** Build the graph on the first sound, never before. */
function wake() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    return null;
  }

  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.9;
  master.connect(ctx.destination);

  // a small room: two taps of delay, damped, so nothing sounds bone dry
  const room = ctx.createGain();
  room.gain.value = 0.26;
  const delay = ctx.createDelay(1);
  delay.delayTime.value = 0.13;
  const back = ctx.createGain();
  back.gain.value = 0.34;
  const damp = ctx.createBiquadFilter();
  damp.type = 'lowpass';
  damp.frequency.value = 2400;
  room.connect(delay);
  delay.connect(damp);
  damp.connect(back);
  back.connect(delay);
  damp.connect(master);

  musicBus = ctx.createGain();
  musicBus.gain.value = 0.17;
  musicBus.connect(master);
  musicBus.connect(room);

  sfxBus = ctx.createGain();
  sfxBus.gain.value = FULL;
  sfxBus.connect(master);
  sfxBus.connect(room);

  return ctx;
}

/* ---------- voices ---------- */

/** A plucked note: one or two detuned oscillators under a quick envelope. */
function pluck(bus, freq, at, dur, level, type = 'triangle', detune = 0) {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(bus);
  for (const cents of detune ? [-detune, detune] : [0]) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, at);
    o.detune.value = cents;
    o.connect(g);
    o.start(at);
    o.stop(at + dur + 0.05);
  }
}

/** A note that slides, for hops and little whoops. */
function swoop(bus, from, to, at, dur, level, type = 'triangle') {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, level), at + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  g.connect(bus);
  const o = ctx.createOscillator();
  o.type = type;
  o.frequency.setValueAtTime(from, at);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, to), at + dur * 0.9);
  o.connect(g);
  o.start(at);
  o.stop(at + dur + 0.05);
}

let noiseBuf = null;
/** Filtered noise, for taps, scrapes and splashes. */
function noise(bus, at, dur, level, freq, q = 1, type = 'bandpass') {
  if (!noiseBuf) {
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.6, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  const src = ctx.createBufferSource();
  src.buffer = noiseBuf;
  const f = ctx.createBiquadFilter();
  f.type = type;
  f.frequency.value = freq;
  f.Q.value = q;
  const g = ctx.createGain();
  g.gain.setValueAtTime(level, at);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  src.connect(f);
  f.connect(g);
  g.connect(bus);
  src.start(at);
  src.stop(at + dur + 0.05);
}

/* ---------- the music ---------- */

/*
 * Four bars of C–Am–F–G, which is about as sweet as four chords get, with the
 * melody picked from a pentatonic scale so no choice can land wrong. The tune
 * is re-rolled every time round, so it wanders instead of looping audibly.
 */
const BPM = 92;
const BEAT = 60 / BPM;
const BAR = BEAT * 4;
const CHORDS = [
  { root: 130.81, notes: [261.63, 329.63, 392.0] },        // C
  { root: 110.0, notes: [261.63, 329.63, 440.0] },         // Am
  { root: 174.61, notes: [261.63, 349.23, 440.0] },        // F
  { root: 196.0, notes: [293.66, 392.0, 493.88] },         // G
];
/** C major pentatonic, two octaves up from the pad. */
const SCALE = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51];

let timer = null;
let nextBar = 0;
let barNo = 0;
let melodyAt = 2;

/** Lay down one bar of everything, a little ahead of the clock. */
function scheduleBar(at, i) {
  const ch = CHORDS[i % CHORDS.length];

  // bass, on the one and the three
  pluck(musicBus, ch.root, at, BEAT * 1.6, 0.16, 'sine');
  pluck(musicBus, ch.root, at + BEAT * 2, BEAT * 1.4, 0.12, 'sine');

  // the chord, arpeggiated gently across the bar
  ch.notes.forEach((f, k) => {
    pluck(musicBus, f, at + k * BEAT * 0.5, BEAT * 2.4, 0.055, 'triangle', 6);
    pluck(musicBus, f, at + BEAT * 2 + k * BEAT * 0.5, BEAT * 2.2, 0.045, 'triangle', 6);
  });

  // a shaker on the offbeats, barely there
  for (let b = 0; b < 4; b++) noise(musicBus, at + b * BEAT + BEAT * 0.5, 0.05, 0.03, 6500, 0.8);

  // the melody: a short random walk, resting on the last beat
  const rhythm = i % 2 ? [0, 1, 1.5, 2.5, 3] : [0, 0.5, 1.5, 2, 3];
  for (const beat of rhythm) {
    if (Math.random() < 0.22) continue;
    melodyAt = Math.max(0, Math.min(SCALE.length - 1, melodyAt + (Math.floor(Math.random() * 3) - 1)));
    pluck(musicBus, SCALE[melodyAt], at + beat * BEAT, BEAT * 0.9, 0.075, 'triangle', 4);
  }
}

function tick() {
  if (!ctx || muted) return;
  while (nextBar < ctx.currentTime + 0.4) {
    if (nextBar < ctx.currentTime) nextBar = ctx.currentTime + 0.08;
    scheduleBar(nextBar, barNo++);
    nextBar += BAR;
  }
}

function startMusic() {
  if (!ctx || timer) return;
  nextBar = ctx.currentTime + 0.25;
  tick();
  timer = setInterval(tick, 120);
}

function stopMusic() {
  clearInterval(timer);
  timer = null;
}

/* ---------- the effects ---------- */

const now = (d = 0) => ctx.currentTime + d;
/** Guard every effect: no context, or muted, and it simply does not happen. */
const fx = (fn) => (...a) => {
  if (muted || !started || !wake()) return;
  try {
    fn(...a);
  } catch {
    /* a missing noise is never worth an error */
  }
};

export const sfx = {
  /** the ghost, or the rabbit, taking one hop */
  hop: fx((up = true) => {
    const t = now();
    swoop(sfxBus, up ? 430 : 520, up ? 700 : 380, t, 0.13, 0.17);
    noise(sfxBus, t + 0.11, 0.06, 0.09, 2200, 0.7);
  }),
  /** a step written down on the ground */
  mark: fx(() => pluck(sfxBus, 1174.66, now(), 0.1, 0.05, 'sine')),
  /** taking one back */
  undo: fx(() => swoop(sfxBus, 660, 420, now(), 0.13, 0.08)),
  /** walking into something that will not move */
  bump: fx(() => {
    const t = now();
    pluck(sfxBus, 150, t, 0.1, 0.16, 'square');
    noise(sfxBus, t, 0.08, 0.09, 500, 0.6);
  }),
  /** the ghost going back into its body */
  merge: fx(() => {
    const t = now();
    [523.25, 659.25, 783.99].forEach((f, i) =>
      pluck(sfxBus, f, t + i * 0.06, 0.5, 0.13, 'sine', 5));
    noise(sfxBus, t, 0.35, 0.06, 3200, 0.5);
  }),
  /** and the rabbit waking up in it */
  wake: fx(() => {
    const t = now();
    swoop(sfxBus, 320, 620, t, 0.16, 0.18, 'sine');
    pluck(sfxBus, 880, t + 0.14, 0.2, 0.09, 'triangle');
  }),
  /** a stone shoved along the ground */
  push: fx(() => {
    const t = now();
    noise(sfxBus, t, 0.26, 0.18, 320, 0.9, 'lowpass');
    pluck(sfxBus, 92, t, 0.2, 0.17, 'sine');
  }),
  /** and one shoved over the edge */
  fall: fx(() => {
    const t = now();
    swoop(sfxBus, 300, 70, t, 0.5, 0.15, 'sine');
    noise(sfxBus, t + 0.45, 0.3, 0.12, 1400, 0.4);
  }),
  /** a lever going down */
  lever: fx(() => {
    const t = now();
    noise(sfxBus, t, 0.05, 0.17, 1800, 1.2);
    pluck(sfxBus, 330, t, 0.09, 0.16, 'square');
    pluck(sfxBus, 1318.51, t + 0.07, 0.3, 0.12, 'sine');
  }),
  /** the bamboo dropping away */
  gate: fx(() => {
    const t = now();
    [392.0, 523.25, 659.25, 1046.5].forEach((f, i) =>
      pluck(sfxBus, f, t + i * 0.07, 0.7, 0.14, 'triangle', 6));
    noise(sfxBus, t, 0.45, 0.1, 900, 0.5, 'lowpass');
  }),
  /** through, and home */
  win: fx(() => {
    const t = now();
    [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) =>
      pluck(sfxBus, f, t + i * 0.085, 0.65, 0.16, 'triangle', 5));
  }),
  /** not this time */
  lose: fx(() => {
    const t = now();
    [440.0, 392.0, 329.63].forEach((f, i) =>
      pluck(sfxBus, f, t + i * 0.12, 0.4, 0.12, 'triangle', 4));
  }),
  /** anything you press */
  ui: fx(() => pluck(sfxBus, 740, now(), 0.07, 0.06, 'sine')),
};

/* ---------- switching it on and off ---------- */

export const audio = {
  get on() {
    return !muted;
  },
  /**
   * Called from the first gesture on the page. Browsers will not let audio
   * start before one, so everything waits here.
   */
  begin() {
    if (started || !allowed) return;
    if (!wake()) return;
    started = true;
    ctx.resume?.();
    if (!muted) startMusic();
  },
  /** Flip the sound, and remember which way it was left. */
  toggle() {
    muted = !muted;
    try {
      localStorage.setItem(KEY, muted ? 'off' : 'on');
    } catch {
      /* not worth caring about */
    }
    if (ctx) {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setTargetAtTime(muted ? 0 : 0.9, ctx.currentTime, 0.05);
      if (muted) stopMusic();
      else if (started) startMusic();
    }
    announce();
    return !muted;
  },
  /**
   * Turn the effects down without silencing them.
   *
   * The reel plays the game behind the title screen. Muting it made the post
   * look alive and sound dead — a rabbit hopping in silence. It is ducked
   * instead, so you hear the world ticking over under the music.
   */
  duck(on) {
    if (!sfxBus || !ctx) return;
    sfxBus.gain.setTargetAtTime(on ? QUIET : FULL, ctx.currentTime, 0.08);
  },
  /**
   * Whether this page may make sound at all. A post sitting in the feed must
   * stay silent; only the opened (expanded) game plays music.
   */
  allow(on) {
    allowed = !!on;
    if (!allowed) pauseAll();
  },
  /** Tell me when it changes, so a button can show the right face. */
  watch(fn) {
    listeners.add(fn);
    fn(!muted);
    return () => listeners.delete(fn);
  },
};

/*
 * Silence the moment the post is out of sight: the tab is hidden, the page is
 * left, or the post is scrolled off screen (an IntersectionObserver inside the
 * frame reports against the whole page). It picks up again when it is back.
 */
let allowed = true;
let offscreen = false;
function pauseAll() {
  stopMusic();
  try {
    ctx?.suspend?.();
  } catch {
    /* nothing to pause */
  }
}
function resumeIfDue() {
  if (!allowed || offscreen || document.hidden || !started || muted || !ctx) return;
  ctx.resume?.();
  startMusic();
}
document.addEventListener('visibilitychange', () => (document.hidden ? pauseAll() : resumeIfDue()));
window.addEventListener('pagehide', pauseAll);
window.addEventListener('blur', () => {
  // Leaving for another post in the same app hides this frame without a visibility event.
  setTimeout(() => {
    if (!document.hasFocus() && document.hidden) pauseAll();
  }, 300);
});
if (typeof IntersectionObserver === 'function') {
  addEventListener('DOMContentLoaded', () => {
    new IntersectionObserver((entries) => {
      offscreen = !entries.some((e) => e.isIntersecting);
      if (offscreen) pauseAll();
      else resumeIfDue();
    }).observe(document.body);
  });
}

// The first touch anywhere turns the sound on; after that this is not needed.
for (const ev of ['pointerdown', 'keydown', 'touchstart']) {
  window.addEventListener(ev, () => audio.begin(), { once: true, passive: true });
}
