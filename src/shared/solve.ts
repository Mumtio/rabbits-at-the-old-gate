/**
 * A solver for the Old Gate.
 *
 * Used to find the routes the attract-mode reel replays behind the title
 * screen, and offline (see `tools/make-showcase.mjs`) rather than in the post,
 * so the client never pays for the search.
 *
 * The trick is to search the rabbit's walk, not the ghost's. A ghost route is
 * any wander from S to B, which is far too large a space; but the rabbit's
 * backwards walk has state — where it is, where the stones are, which levers
 * are down — so it is an ordinary breadth-first search over those states. The
 * ghost route is that walk read backwards and flipped, which is exactly the
 * relation `simulate` uses in the other direction.
 */
import {
  ALL_DIRS,
  DIRS,
  GATE_KEY,
  OPP,
  buildGrid,
  key,
  routeToGoal,
  same,
  stepOK,
  topAt,
  type Dir,
  type Grid,
  type Level,
  type Tile,
} from './rules.js';

type Stone = { p: Tile; alive: boolean };
type Node = { pos: Tile; stones: Stone[]; pulled: number; path: Dir[] };

const stateKey = (pos: Tile, stones: Stone[], pulled: number): string =>
  `${pos[0]},${pos[1]}|${stones.map((s) => (s.alive ? key(s.p[0], s.p[1]) : 'x')).join(';')}|${pulled}`;

/**
 * Find a winning ghost route, or null if there is none inside the step budget.
 *
 * `budget` caps the search; the default is the level's own step limit, which
 * is also the most a player is allowed to walk.
 */
export function solveLevel(level: Level, budget = level.max, maxStates = 400_000): Dir[] | null {
  const grid: Grid = buildGrid(level);
  const full = (1 << level.levers.length) - 1;
  if (!level.levers.length) return null;

  const leverAt = (t: Tile): number => level.levers.findIndex((l) => same(l, t));
  const start: Node = {
    pos: [...level.B] as Tile,
    stones: level.stones.map((t) => ({ p: [...t] as Tile, alive: true })),
    pulled: 0,
    path: [],
  };

  const seen = new Set<string>([stateKey(start.pos, start.stones, start.pulled)]);
  let queue: Node[] = [start];
  let visited = 0;

  while (queue.length) {
    const next: Node[] = [];
    for (const node of queue) {
      if (++visited > maxStates) return null;
      if (node.path.length >= budget) continue;
      const open = node.pulled === full;

      for (const m of ALL_DIRS) {
        const d = DIRS[m];
        const n: Tile = [node.pos[0] + d[0], node.pos[1] + d[1]];
        // The ghost has to be able to walk these same tiles with the gate
        // shut, so the rabbit may never route through the gateway either.
        if (!stepOK(grid, node.pos, n, false)) continue;
        // Back on the sleeper's tile would mean the ghost touched its body early,
        // and in the game that touch is the merge: the walk would end there.
        if (same(n, level.B)) continue;

        let stones = node.stones;
        const si = stones.findIndex((o) => o.alive && same(o.p, n));
        if (si >= 0) {
          const s2: Tile = [n[0] + d[0], n[1] + d[1]];
          const k2 = key(s2[0], s2[1]);
          let fall = true;
          if (k2 in grid.topOf) {
            if (
              grid.blocked.has(k2) ||
              (k2 === GATE_KEY && !open) ||
              Math.abs(topAt(grid, n) - topAt(grid, s2)) > 0.5 ||
              stones.some((o) => o.alive && same(o.p, s2)) ||
              leverAt(s2) >= 0
            ) {
              continue; // the push jams: this branch is dead
            }
            fall = false;
          }
          stones = stones.map((o, i) => (i === si ? { p: s2, alive: !fall } : o));
        }

        let pulled = node.pulled;
        const li = leverAt(n);
        if (li >= 0) pulled |= 1 << li;

        const k = stateKey(n, stones, pulled);
        if (seen.has(k)) continue;
        seen.add(k);

        const path = [...node.path, m];
        if (same(n, level.S) && pulled === full) {
          const block = new Set(stones.filter((o) => o.alive).map((o) => key(o.p[0], o.p[1])));
          if (routeToGoal(grid, n, block)) return ghostRouteFor(path);
        }
        next.push({ pos: n, stones, pulled, path });
      }
    }
    queue = next;
  }
  return null;
}

/** The ghost route that makes the rabbit walk `inv`: read it backwards, flipped. */
export function ghostRouteFor(inv: Dir[]): Dir[] {
  return inv.map((m) => OPP[m]).reverse();
}
