/**
 * The rules of the Old Gate, with no renderer attached.
 *
 * Both sides run this file. The client uses it to drive the game and to tell
 * a level builder whether their map holds together; the server uses it to
 * re-check a submitted level against the solution its author claims to have
 * walked, so a hand-edited request cannot put an unsolvable map on the
 * subreddit.
 */

export type Dir = 'N' | 'E' | 'S' | 'W';
export type Tile = [number, number];
export type Theme = 'meadow' | 'snow' | 'autumn';

export type Level = {
  name: string;
  /** Where the ghost starts. */
  S: Tile;
  /** Where its sleeping body lies. */
  B: Tile;
  stones: Tile[];
  levers: Tile[];
  /** Extra walkway south of the old island. Row 0 is z=4, column 0 is x=0. */
  rows?: string[];
  /** Camera [x, z, zoom]; omitted means the default framing. */
  view?: [number, number, number];
  /** Step budget. */
  max: number;
  hint?: string;
  theme?: Theme;
};

export const DIRS: Record<Dir, Tile> = {
  E: [1, 0],
  W: [-1, 0],
  N: [0, -1],
  S: [0, 1],
};
export const OPP: Record<Dir, Dir> = { N: 'S', S: 'N', E: 'W', W: 'E' };
export const ALL_DIRS: Dir[] = ['N', 'E', 'S', 'W'];

/** The star behind the gate. Every level ends here. */
export const GOAL: Tile = [6, 1];
/** The gate tile itself: a wall until every lever is down. */
export const GATE_KEY = '4,2';
/** The two arch pillars. */
export const BASE_BLOCKED = ['3,2', '5,2'];

/** Tile characters a level may paint, and the height each one sits at. */
export const HEIGHTS: Record<string, number> = {
  '1': 0,
  '2': 0.5,
  '3': 1,
  o: 0,
  t: 0,
  m: 0,
  b: 0,
  p: 0,
  l: 0,
};
/** Painted tiles that exist but can never be stood on. */
export const PROP_CHARS = 'otmbpl';
/** Water. Not walkable; a stone pushed in is gone. */
export const WATER_CHAR = '~';
/** Nothing at all. */
export const EMPTY_CHARS = '.0';

export const EDITABLE_Z0 = 4;
export const GRID_W = 10;
export const MAX_ROWS = 8;

export const key = (x: number, z: number): string => `${x},${z}`;
export const same = (a: Tile, b: Tile): boolean => a[0] === b[0] && a[1] === b[1];

export type Grid = {
  topOf: Record<string, number>;
  blocked: Set<string>;
};

/** The fixed island: the lower lawn, the raised middle with the arch, the goal slab. */
export function baseGrid(): Grid {
  const topOf: Record<string, number> = {};
  for (let x = 0; x < 2; x++) for (let z = 2; z < 4; z++) topOf[key(x, z)] = 0;
  for (let x = 2; x < 7; x++) topOf[key(x, 3)] = 0;
  for (const [x, z] of [[2, 2], [3, 2], [4, 2], [5, 2]]) topOf[key(x, z)] = 0.5;
  for (const [x, z] of [[3, 1], [4, 1], [5, 1], [6, 1], [7, 1]]) topOf[key(x, z)] = 1;
  return { topOf, blocked: new Set(BASE_BLOCKED) };
}

/** The fixed island plus whatever walkway this level paints. */
export function buildGrid(level: Pick<Level, 'rows'>): Grid {
  const g = baseGrid();
  (level.rows ?? []).forEach((row, i) => {
    const z = EDITABLE_Z0 + i;
    [...row].forEach((c, x) => {
      if (c in HEIGHTS) {
        g.topOf[key(x, z)] = HEIGHTS[c];
        if (PROP_CHARS.includes(c)) g.blocked.add(key(x, z));
      }
    });
  });
  return g;
}

export const topAt = (g: Grid, t: Tile): number => g.topOf[key(t[0], t[1])];

export function walkable(g: Grid, x: number, z: number, gateOpen: boolean): boolean {
  const k = key(x, z);
  if (!(k in g.topOf) || g.blocked.has(k)) return false;
  if (k === GATE_KEY && !gateOpen) return false;
  return true;
}

/** A step is legal onto an existing tile no more than half a level up or down. */
export function stepOK(g: Grid, a: Tile, b: Tile, gateOpen: boolean): boolean {
  return walkable(g, b[0], b[1], gateOpen) && Math.abs(topAt(g, a) - topAt(g, b)) <= 0.5;
}

export type PushEvent = { i: number; to: Tile; fall: boolean };
export type StepEvent = {
  m: Dir;
  from: Tile;
  to: Tile;
  push: PushEvent | null;
  lever: number;
  open: boolean;
  fail?: boolean;
};
export type FailKind = 'blocked' | 'stuck' | 'shut' | 'goalblocked';
export type SimResult = {
  steps: StepEvent[];
  fail: FailKind | null;
  pos: Tile;
  /** Route from where the replay ended to the goal, once the gate is open. */
  path: Dir[] | null;
};

/**
 * Walk the rabbit backwards down the ghost's route and report what happens.
 *
 * `moves` is the ghost's route from S to B. The rabbit wakes where the ghost
 * ended and retraces the same tiles in reverse, shoving stones and treading on
 * levers as it goes.
 */
export function simulate(level: Level, moves: Dir[], grid: Grid = buildGrid(level)): SimResult {
  const inv: Dir[] = [...moves].reverse().map((m) => OPP[m]);
  let pos: Tile = [...level.B] as Tile;
  const stones = level.stones.map((t) => ({ p: [...t] as Tile, alive: true }));
  const pulled = new Set<number>();
  let open = false;
  const steps: StepEvent[] = [];
  let fail: FailKind | null = null;
  const leverAt = (t: Tile): number => level.levers.findIndex((l) => same(l, t));

  for (const m of inv) {
    const d = DIRS[m];
    const n: Tile = [pos[0] + d[0], pos[1] + d[1]];
    const ev: StepEvent = { m, from: [...pos] as Tile, to: n, push: null, lever: -1, open: false };

    if (!stepOK(grid, pos, n, open)) {
      fail = 'blocked';
      ev.fail = true;
      steps.push(ev);
      break;
    }

    const si = stones.findIndex((o) => o.alive && same(o.p, n));
    if (si >= 0) {
      const s2: Tile = [n[0] + d[0], n[1] + d[1]];
      const k2 = key(s2[0], s2[1]);
      if (k2 in grid.topOf) {
        if (
          grid.blocked.has(k2) ||
          (k2 === GATE_KEY && !open) ||
          Math.abs(topAt(grid, n) - topAt(grid, s2)) > 0.5 ||
          stones.some((o) => o.alive && same(o.p, s2)) ||
          leverAt(s2) >= 0
        ) {
          fail = 'stuck';
          ev.fail = true;
          steps.push(ev);
          break;
        }
        ev.push = { i: si, to: s2, fall: false };
      } else {
        // Nothing underneath: the stone goes over the edge or into the water.
        ev.push = { i: si, to: s2, fall: true };
      }
      stones[si].p = s2;
      if (ev.push.fall) stones[si].alive = false;
    }

    const li = leverAt(n);
    if (li >= 0 && !pulled.has(li)) {
      pulled.add(li);
      ev.lever = li;
      if (pulled.size === level.levers.length) {
        open = true;
        ev.open = true;
      }
    }
    steps.push(ev);
    pos = n;
  }

  let path: Dir[] | null = null;
  if (!fail) {
    if (!open) {
      fail = 'shut';
    } else {
      const block = new Set(stones.filter((o) => o.alive).map((o) => key(o.p[0], o.p[1])));
      path = routeToGoal(grid, pos, block);
      if (!path) fail = 'goalblocked';
    }
  }
  return { steps, fail, pos, path };
}

/** Shortest walk from `start` to the goal with the gate open. */
export function routeToGoal(grid: Grid, start: Tile, block: Set<string>): Dir[] | null {
  const q: Array<[Tile, Dir[]]> = [[start, []]];
  const seen = new Set([key(start[0], start[1])]);
  while (q.length) {
    const [p, pp] = q.shift()!;
    if (same(p, GOAL)) return pp;
    for (const m of ALL_DIRS) {
      const n: Tile = [p[0] + DIRS[m][0], p[1] + DIRS[m][1]];
      const k = key(n[0], n[1]);
      if (seen.has(k) || !stepOK(grid, p, n, true) || block.has(k)) continue;
      seen.add(k);
      q.push([n, [...pp, m]]);
    }
  }
  return null;
}

/** Replay a ghost route tile by tile and confirm it is legal and ends on the body. */
export function ghostRouteOK(level: Level, moves: Dir[], grid: Grid = buildGrid(level)): boolean {
  if (moves.length > level.max) return false;
  let p: Tile = [...level.S] as Tile;
  for (let i = 0; i < moves.length; i++) {
    const d = DIRS[moves[i]];
    const n: Tile = [p[0] + d[0], p[1] + d[1]];
    // The ghost drifts over stones and levers; only the ground itself stops it.
    if (!stepOK(grid, p, n, false)) return false;
    p = n;
    // Touching the body is the merge, so the route ends the first time it does.
    if (same(p, level.B) && i < moves.length - 1) return false;
  }
  return same(p, level.B);
}

/** The one question that matters: does this route win the level? */
export function isWinningRoute(level: Level, moves: Dir[]): boolean {
  const grid = buildGrid(level);
  if (!ghostRouteOK(level, moves, grid)) return false;
  return simulate(level, moves, grid).fail === null;
}

export type Problem = { field: string; message: string };

/**
 * Structural checks, for live feedback while someone is drawing.
 * Passing this does NOT mean the level can be solved — only that it is
 * well formed. Solvability is proven by walking it.
 */
export function validateLevel(level: Level): Problem[] {
  const p: Problem[] = [];
  const name = (level.name ?? '').trim();
  if (name.length < 3) p.push({ field: 'name', message: 'Give the level a name (3 characters or more).' });
  if (name.length > 40) p.push({ field: 'name', message: 'Keep the name under 40 characters.' });

  const rows = level.rows ?? [];
  if (rows.length > MAX_ROWS) p.push({ field: 'rows', message: `At most ${MAX_ROWS} rows of walkway.` });
  for (const row of rows) {
    if (row.length > GRID_W) p.push({ field: 'rows', message: `Rows can be at most ${GRID_W} tiles wide.` });
    for (const c of row) {
      if (!(c in HEIGHTS) && c !== WATER_CHAR && !EMPTY_CHARS.includes(c)) {
        p.push({ field: 'rows', message: `"${c}" is not a tile you can paint.` });
        break;
      }
    }
  }

  const grid = buildGrid(level);
  const standable = (t: Tile, what: string): void => {
    const k = key(t[0], t[1]);
    if (!(k in grid.topOf)) p.push({ field: what, message: `${what} is floating off the map.` });
    else if (grid.blocked.has(k)) p.push({ field: what, message: `${what} is inside a tree or a boulder.` });
    else if (k === GATE_KEY) p.push({ field: what, message: `${what} cannot sit in the gateway.` });
  };
  standable(level.S, 'The ghost');
  standable(level.B, 'The sleeping rabbit');
  if (same(level.S, level.B)) {
    p.push({ field: 'S', message: 'The ghost and its body cannot start on the same tile.' });
  }

  if (!level.levers.length) p.push({ field: 'levers', message: 'A level needs at least one lever, or the gate never opens.' });
  if (level.levers.length > 4) p.push({ field: 'levers', message: 'Four levers is the most a level may have.' });
  if (level.stones.length > 4) p.push({ field: 'stones', message: 'Four stones is the most a level may have.' });
  level.levers.forEach((t) => standable(t, 'A lever'));
  level.stones.forEach((t) => standable(t, 'A stone'));

  const seen = new Set<string>();
  for (const t of [...level.levers, ...level.stones]) {
    const k = key(t[0], t[1]);
    if (seen.has(k)) p.push({ field: 'levers', message: 'Two pieces are stacked on the same tile.' });
    seen.add(k);
  }
  for (const t of level.stones) {
    if (same(t, level.S)) p.push({ field: 'stones', message: 'A stone is sitting on the ghost.' });
    if (same(t, level.B)) p.push({ field: 'stones', message: 'A stone is sitting on the sleeping rabbit.' });
  }

  if (!Number.isInteger(level.max) || level.max < 1 || level.max > 60) {
    p.push({ field: 'max', message: 'The step budget must be a whole number from 1 to 60.' });
  }

  // The gate must be reachable from the goal side, or the level cannot end.
  if (!routeToGoal(grid, level.B, new Set())) {
    p.push({ field: 'rows', message: 'There is no walkable route from the sleeping rabbit to the gate.' });
  }
  return p;
}

/** Trim a level down to exactly the fields we store, and clamp every one. */
export function sanitizeLevel(raw: unknown): Level | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const tile = (v: unknown): Tile | null => {
    if (!Array.isArray(v) || v.length !== 2) return null;
    const [x, z] = v;
    if (typeof x !== 'number' || typeof z !== 'number') return null;
    if (!Number.isInteger(x) || !Number.isInteger(z)) return null;
    if (x < 0 || x > GRID_W + 1 || z < 0 || z > EDITABLE_Z0 + MAX_ROWS) return null;
    return [x, z];
  };
  const tiles = (v: unknown): Tile[] | null => {
    if (!Array.isArray(v)) return null;
    const out: Tile[] = [];
    for (const t of v.slice(0, 4)) {
      const tt = tile(t);
      if (!tt) return null;
      out.push(tt);
    }
    return out;
  };

  const S = tile(o.S);
  const B = tile(o.B);
  const stones = tiles(o.stones);
  const levers = tiles(o.levers);
  if (!S || !B || !stones || !levers) return null;

  let rows: string[] | undefined;
  if (Array.isArray(o.rows)) {
    rows = o.rows
      .slice(0, MAX_ROWS)
      .filter((r): r is string => typeof r === 'string')
      .map((r) => r.slice(0, GRID_W));
  }

  const theme: Theme = o.theme === 'snow' || o.theme === 'autumn' ? o.theme : 'meadow';
  const level: Level = {
    name: String(o.name ?? '').trim().slice(0, 40),
    S,
    B,
    stones,
    levers,
    rows,
    max: Math.max(1, Math.min(60, Math.round(Number(o.max) || 0))),
    theme,
    hint: typeof o.hint === 'string' ? o.hint.trim().slice(0, 80) : undefined,
  };
  if (Array.isArray(o.view) && o.view.length === 3 && o.view.every((n) => typeof n === 'number')) {
    level.view = o.view as [number, number, number];
  }
  return level;
}

/** A level's camera framing, derived from how far south its walkway reaches. */
export function autoView(level: Level): [number, number, number] | undefined {
  const depth = level.rows?.length ?? 0;
  if (!depth) return undefined;
  const width = Math.max(7, ...(level.rows ?? []).map((r) => r.replace(/[.0]+$/, '').length));
  const z = 2.6 + depth * 0.55;
  const zoom = 1 + Math.max(depth - 2, 0) * 0.07 + Math.max(width - 7, 0) * 0.05;
  return [3.9 + (width - 7) * 0.25, z, Math.min(1.6, zoom)];
}

/** Moves are stored as a compact string, since post data is capped at 2 KB. */
export function encodeMoves(moves: Dir[]): string {
  return moves.join('');
}
export function decodeMoves(s: unknown): Dir[] | null {
  if (typeof s !== 'string' || s.length > 120) return null;
  const out: Dir[] = [];
  for (const c of s) {
    if (c !== 'N' && c !== 'E' && c !== 'S' && c !== 'W') return null;
    out.push(c);
  }
  return out;
}
