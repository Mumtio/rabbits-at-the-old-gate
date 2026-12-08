/**
 * The highlight reel.
 *
 * The pinned post opens on the game already being played: behind the hub the
 * world runs through solved levels on a loop — the ghost walks its route, the
 * rabbit wakes, shoves the stones, trips the levers and goes through the gate
 * — and then the next level slides in.
 *
 * The routes are pre-solved (`npm run showcase`) so nothing searches at
 * runtime, and every one is re-checked against the rules before it is played,
 * so a stale route is skipped rather than shown walking into a wall. Only
 * campaign levels go in the reel: replaying somebody's community puzzle would
 * give its answer away.
 */
import { CAMPAIGN } from '../../shared/levels.js';
import { SHOWCASE } from '../../shared/showcase.js';
import { decodeMoves, isWinningRoute } from '../../shared/rules.js';

const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How long each beat takes. A step is a .3s hop, so .42 leaves it room. */
const STEP_MS = reduce ? 620 : 420;
const SETTLE_MS = 1300;   // after a level appears, before the ghost sets off
const HOLD_MS = 2800;     // after the gate opens, before the next level

/** A route longer than this takes too long to watch; the reel skips it. */
const LONGEST = 24;

/** The playlist: every campaign route that still wins and is short enough. */
function playlist() {
  const out = [];
  for (const r of SHOWCASE) {
    const level = CAMPAIGN[r.index];
    if (!level) continue;
    const moves = decodeMoves(r.moves);
    if (!moves || moves.length > LONGEST || !isWinningRoute(level, moves)) continue;
    out.push({ level, moves, name: level.name, index: r.index });
  }
  return out;
}

/** Deal the levels out so the reel does not play the same order every visit. */
function order(items) {
  if (items.length < 3) return items;
  const [first, ...rest] = items;
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return [first, ...rest];
}

/**
 * @param {{demo:{set:Function,show:Function,step:Function,phase:string}}} game
 * @param {{onItem?: (item:{name:string,index:number}) => void}} [opts]
 */
export function makeReel(game, opts = {}) {
  const items = order(playlist());
  let wanted = false;   // the title screen wants the reel running
  let run = 0;          // bumped to abandon the loop currently in flight
  let at = 0;
  let first = true;
  const timers = new Set();

  const sleep = (ms) =>
    new Promise((res) => {
      const id = setTimeout(() => {
        timers.delete(id);
        res();
      }, ms);
      timers.add(id);
    });
  const cancelWaits = () => {
    for (const id of timers) clearTimeout(id);
    timers.clear();
  };

  /** Wait for the game to reach one of these phases, or give up. */
  async function until(phases, limit) {
    const end = Date.now() + limit;
    while (Date.now() < end) {
      if (phases.includes(game.demo.phase)) return true;
      await sleep(90);
    }
    return false;
  }

  async function loop(mine) {
    const alive = () => wanted && run === mine && !document.hidden;
    // The world makes its own entrance when the page opens; let it land.
    if (first) {
      first = false;
      await sleep(900);
    }
    while (alive() && items.length) {
      const item = items[at++ % items.length];
      opts.onItem?.(item);
      game.demo.show(item.level);
      await sleep(SETTLE_MS);

      for (const m of item.moves) {
        if (!alive()) return;
        if (!(await until(['plan'], 3000))) break;
        game.demo.step(m);
        await sleep(STEP_MS);
      }
      if (!alive()) return;

      // The last step lands on the sleeping rabbit, which starts the walk back.
      await until(['end'], 60000);
      await sleep(HOLD_MS);
    }
  }

  const api = {
    /** Hand the world over to the reel. */
    start() {
      wanted = true;
      if (!items.length) return;
      game.demo.set(true);
      loop(++run);
    },
    /** Give it back. `restore` puts the real level list in front of the player. */
    stop(restore) {
      wanted = false;
      run++;
      cancelWaits();
      game.demo.set(false);
      restore?.();
    },
    get playing() {
      return wanted;
    },
  };

  // A background tab stops painting, so the reel would run blind through a
  // whole level and come back mid-walk. Park it instead.
  document.addEventListener('visibilitychange', () => {
    if (!wanted) return;
    run++;
    cancelWaits();
    if (!document.hidden) loop(run);
  });

  return api;
}
