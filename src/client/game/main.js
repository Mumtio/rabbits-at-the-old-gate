/**
 * Game post entry point.
 *
 * A post is one of three things, and it says which through its post data, so
 * the common case costs no server round trip:
 *   - a community level somebody built and posted
 *   - the daily puzzle
 *   - the twelve-level campaign (the community's pinned home post)
 *
 * The world starts rendering straight away and the title screen sits over it,
 * so the first thing you see is the island itself — and while the title screen
 * is up, the reel plays solved levels behind it, so the post opens on the game
 * being played. The level builder opens over the top of the same page rather
 * than as a separate web view.
 */
import { context, onReddit, showToast, api } from '../devvit.js';
import { startGame } from './world.js';
import { mountLanding } from './landing.js';
import { makeReel } from './reel.js';
import { CAMPAIGN } from '../../shared/levels.js';
import { sanitizeLevel, encodeMoves } from '../../shared/rules.js';

/**
 * Which of the level-less posts this is.
 *
 * The pinned front door and the campaign post both carry no level and both
 * draw the hub, so the kind is the only thing that tells them apart. Anything
 * older than the front door has no kind at all and keeps the campaign's shape,
 * which is what those posts have always been.
 */
function isHubPost() {
  const data = context.postData;
  if (data && typeof data === 'object') return data.kind === 'hub';
  // Off Reddit there is no post data at all, so the local preview says which
  // post it is standing in for. Inside a post this branch is never reached.
  if (!onReddit) {
    try {
      return new URLSearchParams(location.search).get('kind') === 'hub';
    } catch {
      return false;
    }
  }
  return false;
}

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

function boot() {
  const carried = postLevel();
  const single = !!carried;
  const levels = carried ? [carried.level] : CAMPAIGN;

  /** 'title' and 'build' freeze the world; 'play' and 'test' hand it the input. */
  let mode = 'title';
  /** While the builder is test-playing, it takes over the win callbacks. */
  let builder = null;

  const game = startGame({
    levels,
    startIndex: 0,
    saveKey: single ? `post:${context.postId ?? 'preview'}` : 'campaign',
    isPaused: () => mode !== 'play' && mode !== 'test',
    onSolved(res) {
      if (mode === 'test' && builder) return builder.onSolved(res);
      // Fire and forget: a failed write must never hold up the win card.
      api('/api/solved', {
        steps: res.steps,
        moves: encodeMoves(res.moves),
        levelIndex: res.index,
        levelName: res.level?.name ?? '',
      }).then((r) => {
        if (r?.message) showToast(r.message);
      });
      if (!single) return;
      return {
        title: 'the gate opens',
        text: `Solved in ${res.steps} steps.${
          carried?.par ? ` The builder needed ${carried.par}.` : ''
        }`,
        button: 'play again',
      };
    },
    onPanelButton(r) {
      if (mode === 'test' && builder) return builder.onPanelButton(r);
      return false;
    },
  });

  const landing = mountLanding({
    carried,
    // The front door sends people to today's challenge and to what the
    // community has built; the twelve gates live on their own post.
    hub: !carried && isHubPost(),
    /**
     * Photograph levels for the hub's thumbnails, and poses of one level for
     * the how-to.
     *
     * The reel owns the world, so it stands down for the batch. The capture
     * itself paints nothing to the screen and puts the scene back as it was,
     * so all anybody sees is the reel starting its level again.
     */
    photograph: (levels) => borrowWorld(() => game.shots(levels, 700, 420)),
    photographPoses: (level, poses, range, vert) =>
      borrowWorld(() => game.posed(level, poses, 460, 260, range, vert)),
    onPlay() {
      handOver();
      mode = 'play';
      landing.hide();
    },
    async onBuild() {
      // Loaded on demand: most people only ever play.
      const { mountEditor } = await import('../editor/editor.js');
      handOver();
      mode = 'build';
      landing.hide();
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
          mode = 'title';
          game.replace(levels, 0);
          document.body.classList.remove('builder-mode');
          landing.show();
          reel.start();
        },
      });
    },
  });

  /**
   * The reel owns the world while the title screen is up. Taking it back
   * means stopping the loop and putting this post's own levels in front of
   * the player, wherever the reel happened to leave off.
   */
  const reel = makeReel(game);
  function handOver() {
    reel.stop(() => game.replace(levels, 0));
  }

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
    if (wasPlaying) reel.start();
    return out;
  }
  reel.start();

  // Count the open, so the hub can say how busy a level is.
  api('/api/played', {});

  // Enter or space starts the game from the title screen.
  window.addEventListener('keydown', (e) => {
    if (mode !== 'title') return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handOver();
      mode = 'play';
      landing.hide();
    }
  });
}

boot();
