/**
 * Game post entry point.
 *
 * A post is one of two things, and it says which through its post data, so
 * the common case costs no server round trip:
 *   - a level post (a community level, or the daily puzzle)
 *   - the front door: every post without a level of its own
 *
 * Every level is played right here, in this post: today's gate, a pick, a
 * random one or anything from the browse list. In the feed the post is small
 * and silent; the first tap opens it full size and does what that tap asked
 * for, so nothing has to be tapped twice.
 *
 * The world starts rendering straight away and the title screen sits over it,
 * so the first thing you see is the island itself, with the reel playing
 * solved levels behind the title. The level builder opens over the same page.
 */
import { context, onReddit, showToast, api, webMode, expand } from '../devvit.js';
import { startGame } from './world.js';
import { mountLanding } from './landing.js';
import { makeReel } from './reel.js';
import { audio } from './audio.js';
import { showHowTo } from './howto.js';
import { showBrowse, showScorecard, makeCoach, TUTORIAL_LEVEL } from './screens.js';
import { CAMPAIGN } from '../../shared/levels.js';
import { sanitizeLevel, encodeMoves } from '../../shared/rules.js';

/** Read the level this post carries, if it carries one. */
function postLevel() {
  const data = context.postData;
  if (!data || typeof data !== 'object') return null;
  const level = sanitizeLevel(data.level);
  if (!level) return null;
  return {
    level,
    kind: data.kind === 'daily' ? 'daily' : 'community',
    author: typeof data.author === 'string' ? data.author : null,
    par: typeof data.par === 'number' ? data.par : null,
    day: typeof data.day === 'string' ? data.day : null,
  };
}

/** The level today would pick from the campaign, while the server is asked. */
function todaysFallback() {
  const day = new Date().toISOString().slice(0, 10);
  let h = 2166136261;
  for (let i = 0; i < day.length; i++) {
    h ^= day.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const i = Math.abs(h) % CAMPAIGN.length;
  return { id: `c:${i}`, postId: null, name: CAMPAIGN[i].name, level: CAMPAIGN[i], author: null, par: null };
}

const INTENT_KEY = 'rabbit-intent';

function boot() {
  const carried = postLevel();
  const hub = !carried;
  const postEntry = carried
    ? { id: context.postId ?? null, postId: context.postId ?? null, name: carried.level.name, level: carried.level, author: carried.author, par: carried.par }
    : null;
  const titleLevels = carried ? [carried.level] : [CAMPAIGN[0]];

  // In the feed the post stays silent; the opened game plays music.
  const expanded = webMode() === 'expanded';
  audio.allow(!onReddit || expanded);

  /** 'title' and 'build' freeze the world; 'play', 'test' and 'tutorial' hand it the input. */
  let mode = 'title';
  /** While the builder is test-playing, it takes over the win callbacks. */
  let builder = null;
  /** The level being played, as an entry: { id, postId, name, level, author, par }. */
  let current = postEntry;
  /** When the first step of this run was taken. */
  let startedAt = 0;
  let coach = null;

  const game = startGame({
    levels: titleLevels,
    startIndex: 0,
    saveKey: carried ? `post:${context.postId ?? 'preview'}` : 'hub',
    isPaused: () => mode !== 'play' && mode !== 'test' && mode !== 'tutorial',
    canMove: (m, i) => (mode === 'tutorial' && coach ? coach.canMove(m, i) : true),
    onMove(m, n) {
      if (n === 1) startedAt = performance.now();
      if (mode === 'tutorial') coach?.onMove(m, n);
    },
    onSolved(res) {
      if (mode === 'test' && builder) return builder.onSolved(res);
      if (mode === 'tutorial') {
        coach?.solved();
        return false;
      }
      finishRun(res);
      return false;
    },
    onPanelButton(r) {
      if (mode === 'test' && builder) return builder.onPanelButton(r);
      return false;
    },
  });

  /* ---------- the end of a run ---------- */

  function finishRun(res) {
    const seconds = startedAt ? Math.max(1, Math.round((performance.now() - startedAt) / 1000)) : 0;
    const entry = current ?? postEntry;
    const moves = encodeMoves(res.moves);
    const board = api('/api/solved', { levelId: entry?.id ?? null, steps: res.steps, seconds, moves });
    const post = (kind) =>
      api('/api/comment', { kind, levelId: entry?.id ?? null, steps: res.steps, seconds, moves, name: entry?.name ?? res.level?.name })
        .then((r) => {
          if (r?.ok) {
            showToast(kind === 'challenge' ? 'Challenge posted in the comments.' : 'Your route is in the comments, behind a spoiler.');
            return true;
          }
          showToast(r?.error ?? 'Could not post that. Try again in a moment.');
          return false;
        });
    showScorecard({
      name: entry?.name ?? res.level?.name ?? 'the gate',
      steps: res.steps,
      seconds,
      par: entry?.par ?? null,
      board,
      canComment: onReddit,
      onAnother: () => playRandom(),
      onShare: () => post('solution'),
      onChallenge: () => post('challenge'),
      onBuild: () => openBuilder(),
    });
  }

  /* ---------- playing a level ---------- */

  /** The reel owns the world while the title screen is up; take it back with these levels. */
  function takeWorld(levels) {
    reel.stop(() => game.replace(levels, 0));
  }

  function playEntry(entry) {
    if (!entry?.level) return;
    current = entry;
    coach?.stop();
    coach = null;
    takeWorld([entry.level]);
    game.replace([entry.level], 0);
    startedAt = 0;
    mode = 'play';
    landing.hide();
    menuBtn.classList.remove('hidden');
    api('/api/played', { levelId: entry.id ?? null });
  }

  async function playRandom() {
    const r = await api('/api/random', { exclude: current?.id ?? null });
    const entry = r?.entry?.level ? r.entry : (() => {
      const i = Math.floor(Math.random() * CAMPAIGN.length);
      return { id: `c:${i}`, postId: null, name: CAMPAIGN[i].name, level: CAMPAIGN[i], author: null, par: null };
    })();
    playEntry(entry);
  }

  function startTutorial() {
    current = null;
    takeWorld([TUTORIAL_LEVEL]);
    game.replace([TUTORIAL_LEVEL], 0);
    mode = 'tutorial';
    landing.hide();
    menuBtn.classList.remove('hidden');
    coach = makeCoach({
      onFinish: () => {
        coach = null;
        const daily = todaysDaily ?? todaysFallback();
        playEntry(daily);
      },
    });
  }

  async function openBuilder() {
    // Loaded on demand: most people only ever play.
    const { mountEditor } = await import('../editor/editor.js');
    coach?.stop();
    coach = null;
    takeWorld(titleLevels);
    mode = 'build';
    landing.hide();
    menuBtn.classList.add('hidden');
    document.body.classList.add('builder-mode');
    builder = mountEditor({
      game,
      showClose: true,
      onTestStart() {
        mode = 'test';
        document.body.classList.remove('builder-mode');
      },
      onTestEnd() {
        mode = 'build';
        document.body.classList.add('builder-mode');
      },
      onClose() {
        builder = null;
        document.body.classList.remove('builder-mode');
        backToTitle();
      },
    });
  }

  function backToTitle() {
    coach?.stop();
    coach = null;
    mode = 'title';
    current = postEntry;
    menuBtn.classList.add('hidden');
    game.replace(titleLevels, 0);
    landing.show();
    reel.start();
  }

  /* ---------- taps on the title screen ---------- */

  /** Do what a tap asked for. */
  function perform(intent) {
    switch (intent?.a) {
      case 'play-post':
        return playEntry(postEntry);
      case 'play':
        return playEntry(intent.entry);
      case 'random':
        return playRandom();
      case 'browse':
        return showBrowse({
          load: () => api('/api/levels', {}).then((r) => r?.levels ?? CAMPAIGN.map((level, i) => ({ id: `c:${i}`, name: level.name, level }))),
          onPick: playEntry,
        });
      case 'build':
        return openBuilder();
      case 'howto':
        return showHowTo({
          photographPoses: (level, poses, range, vert) => borrowWorld(() => game.posed(level, poses, 460, 260, range, vert)),
          onTutorial: startTutorial,
        });
      case 'tutorial':
        return startTutorial();
      default:
        return undefined;
    }
  }

  /**
   * A tap on the title screen. In the feed it opens the post full size first
   * and leaves a note of what was tapped; the opened game reads the note and
   * carries straight on. Anywhere else it just happens.
   */
  function act(event, intent) {
    if (onReddit && webMode() === 'inline') {
      try {
        localStorage.setItem(INTENT_KEY, JSON.stringify({ ...intent, at: Date.now(), post: context.postId ?? null }));
      } catch {
        /* without storage the opened game simply starts on its title screen */
      }
      if (expand(event, 'game')) return;
    }
    perform(intent);
  }

  let todaysDaily = null;
  const landing = mountLanding({
    carried,
    act,
    fallbackDaily: hub ? todaysFallback() : null,
    /**
     * Photograph levels for the hub's thumbnails. The reel owns the world, so
     * it stands down for the batch; the capture paints nothing to the screen.
     */
    photograph: (levels) => borrowWorld(() => game.shots(levels, 700, 420)),
    onDaily: (d) => {
      todaysDaily = d;
    },
  });

  /* A way back to the title screen while playing. */
  const menuBtn = document.createElement('button');
  menuBtn.className = 'btn hidden';
  menuBtn.id = 'bMenu';
  menuBtn.type = 'button';
  menuBtn.textContent = 'menu';
  menuBtn.setAttribute('aria-label', 'Back to the title screen');
  menuBtn.addEventListener('click', backToTitle);
  document.querySelector('.btns')?.prepend(menuBtn);

  const reel = makeReel(game);

  /** Take the world off the reel for one synchronous job, then hand it back. */
  async function borrowWorld(job) {
    await new Promise((r) => requestAnimationFrame(r));   // let the page paint first
    const wasPlaying = reel.playing;
    reel.stop();
    let out = [];
    try {
      out = job();
    } catch {
      out = [];
    }
    if (wasPlaying && mode === 'title') reel.start();
    return out;
  }
  reel.start();

  // Count the open of a level post, so the hub can say how busy it is.
  if (carried) api('/api/played', { levelId: context.postId ?? null });

  // Opened full size from a tap in the feed: carry on with what was tapped.
  if (expanded) {
    try {
      const raw = localStorage.getItem(INTENT_KEY);
      localStorage.removeItem(INTENT_KEY);
      const intent = raw ? JSON.parse(raw) : null;
      if (intent && Date.now() - intent.at < 120000 && (intent.post ?? null) === (context.postId ?? null)) {
        setTimeout(() => perform(intent), 60);
      }
    } catch {
      /* no note, no matter */
    }
  }

  // Enter or space starts the post's own level, or today's gate, from the title screen.
  window.addEventListener('keydown', (e) => {
    if (mode !== 'title' || document.querySelector('.sheet')) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      playEntry(postEntry ?? todaysDaily ?? todaysFallback());
    }
  });
}

boot();
