/**
 * The app's server.
 *
 * Four jobs:
 *   - publish a level somebody built, after re-checking their solution here
 *   - record solves, so a post can show how many people got through
 *   - post the daily puzzle on a schedule
 *   - open the builder from the subreddit menu
 *
 * Nothing trusts the client. A published level is re-simulated against the
 * route its author claims to have walked before it is allowed onto a post.
 */
import { context, createServer, getServerPort, redis, reddit } from '@devvit/web/server';
import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  CAMPAIGN,
  type Level,
} from '../shared/levels.js';
import {
  decodeMoves,
  isWinningRoute,
  sanitizeLevel,
  validateLevel,
} from '../shared/rules.js';
import type { JsonObject } from '@devvit/web/shared';

/** A Level is plain JSON; this says so to the type system without widening it. */
const asJson = (level: Level): JsonObject => level as unknown as JsonObject;

/* ---------- small http helpers ---------- */

type Req = IncomingMessage;
type Res = ServerResponse;

const MAX_BODY = 32 * 1024;

async function readJson(req: Req): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    const buf = chunk as Buffer;
    size += buf.length;
    if (size > MAX_BODY) throw new Error('body too large');
    chunks.push(buf);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

/**
 * Reply with JSON.
 *
 * Content-Length is required, not optional: without it Node falls back to
 * chunked encoding and the Devvit runtime rejects the response outright
 * ("Content-Length header null but greater than zero required"), which takes
 * out every menu action and scheduled task.
 */
function send(res: Res, status: number, body: unknown): void {
  const buf = Buffer.from(JSON.stringify(body ?? {}), 'utf8');
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': String(buf.byteLength),
  });
  res.end(buf);
}

/* ---------- keys ---------- */

const K = {
  levelCount: 'levels:count',
  levelIds: 'levels:ids',
  level: (postId: string) => `level:${postId}`,
  solves: (postId: string) => `solves:${postId}`,
  bestSteps: (postId: string) => `best:${postId}`,
  userRate: (userId: string) => `rate:publish:${userId}`,
  dailyFor: (day: string) => `daily:${day}`,
  plays: (postId: string) => `plays:${postId}`,
  dailyMeta: (day: string) => `dailymeta:${day}`,
  board: (levelId: string) => `lb:${levelId}`,
};

/* ---------- level ids ----------
 *
 * Every playable level has one id, used for its leaderboard and its counts:
 *   c:<n>     a campaign level
 *   d:<day>   a daily that has no post of its own yet
 *   t3_...    a level that lives on a post (community levels and dailies)
 */
const LEVEL_ID = /^(c:\d{1,2}|d:\d{4}-\d{2}-\d{2}|t3_[a-z0-9]{1,16})$/i;
const cleanId = (v: unknown): string | null =>
  typeof v === 'string' && LEVEL_ID.test(v) ? v : null;
const postUrl = (postId: string): string =>
  `https://www.reddit.com/comments/${postId.replace(/^t3_/, '')}`;

/** A campaign level as the hub's lists want it. */
function campaignEntry(i: number, plays = 0) {
  const level = CAMPAIGN[i];
  return {
    id: `c:${i}`,
    postId: null,
    name: level.name,
    author: null,
    theme: level.theme ?? 'meadow',
    level,
    par: null,
    plays,
    url: null,
  };
}

/** A posted community level as the hub's lists want it, or null if it is gone. */
async function communityEntry(postId: string) {
  const raw = await redis.get(K.level(postId));
  if (!raw) return null;
  const parsed = JSON.parse(raw) as { level: unknown; author?: string; par?: number };
  const level = sanitizeLevel(parsed.level);
  if (!level) return null;
  return {
    id: postId,
    postId,
    name: level.name ?? 'a level',
    author: parsed.author ?? null,
    theme: level.theme ?? 'meadow',
    level,
    par: typeof parsed.par === 'number' ? parsed.par : null,
    plays: Number((await redis.get(K.plays(postId))) ?? 0),
    url: postUrl(postId),
  };
}

async function communityIds(): Promise<string[]> {
  return (await redis.zRange(K.levelIds, 0, -1)).map((m) => (typeof m === 'string' ? m : m.member));
}

const today = (): string => new Date().toISOString().slice(0, 10);

/** How many levels are weighed for the hub's picks, and how many it shows. */
const POPULAR_POOL = 20;
const PICKS_SHOWN = 4;

/* ---------- handlers ---------- */

/**
 * Publish a community level.
 *
 * The author sends the level and the route they walked. We re-run that route
 * through the same rules the client used; if it does not actually win, the
 * level does not get posted.
 */
async function publish(req: Req, res: Res): Promise<void> {
  const { userId, username, subredditName } = context;
  if (!userId || !username) {
    send(res, 401, { ok: false, error: 'Log in to Reddit to post a level.' });
    return;
  }
  if (!subredditName) {
    send(res, 400, { ok: false, error: 'No community to post this level to.' });
    return;
  }

  let payload: { level?: unknown; moves?: unknown };
  try {
    payload = (await readJson(req)) as typeof payload;
  } catch {
    send(res, 400, { ok: false, error: 'That level did not arrive in one piece.' });
    return;
  }

  const level = sanitizeLevel(payload.level);
  if (!level) {
    send(res, 400, { ok: false, error: 'That level is not shaped like a level.' });
    return;
  }
  const problems = validateLevel(level);
  if (problems.length) {
    send(res, 400, { ok: false, error: problems[0].message });
    return;
  }
  const moves = decodeMoves(payload.moves);
  if (!moves || !moves.length) {
    send(res, 400, { ok: false, error: 'Walk the level yourself before posting it.' });
    return;
  }
  if (!isWinningRoute(level, moves)) {
    send(res, 400, {
      ok: false,
      error: 'That route does not solve this level. Walk it again and re-post.',
    });
    return;
  }

  // One level every two minutes per person, so the feed cannot be flooded.
  const rateKey = K.userRate(userId);
  if (await redis.get(rateKey)) {
    send(res, 429, { ok: false, error: 'Give it a couple of minutes before posting another.' });
    return;
  }
  await redis.set(rateKey, '1', { expiration: new Date(Date.now() + 120_000) });

  const title = `${level.name} — a level at the Old Gate`;
  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      title,
      // Posted by the builder, not the app account, so it sits under their name.
      runAs: 'USER',
      userGeneratedContent: { text: `${level.name} — built with the level editor.` },
      postData: {
        kind: 'community',
        level: asJson(level),
        author: username,
        par: moves.length,
      },
      textFallback: {
        text: `${level.name}: a puzzle for Rabbits at the Old Gate, built by u/${username}. Open it on a client that supports interactive posts to play.`,
      },
    });

    await Promise.all([
      redis.set(K.level(post.id), JSON.stringify({ level, author: username, par: moves.length })),
      redis.zAdd(K.levelIds, { member: post.id, score: Date.now() }),
      redis.incrBy(K.levelCount, 1),
    ]);

    send(res, 200, { ok: true, url: post.permalink, postId: post.id });
  } catch (err) {
    // The level was good; Reddit refused it. Hand the window back so the
    // author can fix whatever it was and try again straight away, rather
    // than being told to wait two minutes for a post that never happened.
    try {
      await redis.del(rateKey);
    } catch {
      /* the window expires on its own soon enough */
    }
    // The real reason goes to the app log and to the author both: a bare
    // "Reddit would not take that post" is impossible to act on, and this
    // is the one call in the app that can fail for reasons we do not own.
    const detail = String(err).slice(0, 200);
    console.error('publish failed', detail);
    send(res, 500, {
      ok: false,
      error: `Reddit would not take that post: ${detail}`,
      detail,
    });
  }
}

/**
 * Record a solve on the level's leaderboard and send the board back.
 *
 * Fewer steps wins; the clock only breaks a tie. One entry per player, and a
 * worse run never replaces a better one. The score packs both into a number
 * that sorts the right way: steps * 100000 + seconds.
 */
const SCORE_SPLIT = 100000;
const unpack = (score: number) => ({
  steps: Math.floor(score / SCORE_SPLIT),
  seconds: score % SCORE_SPLIT,
});

async function boardFor(levelId: string, you: string | null) {
  const key = K.board(levelId);
  const [rows, total] = await Promise.all([redis.zRange(key, 0, 4), redis.zCard(key)]);
  const top = rows.map((r, i) => ({ rank: i + 1, name: r.member, ...unpack(r.score) }));
  let mine = null;
  if (you) {
    const [rank, score] = await Promise.all([redis.zRank(key, you), redis.zScore(key, you)]);
    if (rank !== undefined && score !== undefined) mine = { rank: rank + 1, name: you, ...unpack(score) };
  }
  return { top, total, you: mine };
}

async function solved(req: Req, res: Res): Promise<void> {
  const { postId, username } = context;
  let payload: { steps?: unknown; seconds?: unknown; levelId?: unknown } = {};
  try {
    payload = (await readJson(req)) as typeof payload;
  } catch {
    /* a malformed body just means no stats */
  }
  const levelId = cleanId(payload.levelId) ?? postId ?? null;
  if (!levelId) {
    send(res, 200, { ok: true, top: [], total: 0, you: null });
    return;
  }
  const steps = Math.max(1, Math.min(999, Math.round(Number(payload.steps) || 0)));
  const seconds = Math.max(0, Math.min(SCORE_SPLIT - 1, Math.round(Number(payload.seconds) || 0)));
  try {
    await redis.incrBy(K.solves(levelId), 1);
    if (username) {
      const key = K.board(levelId);
      const score = steps * SCORE_SPLIT + seconds;
      const prev = await redis.zScore(key, username);
      if (prev === undefined || score < prev) await redis.zAdd(key, { member: username, score });
    }
    send(res, 200, { ok: true, ...(await boardFor(levelId, username ?? null)) });
  } catch {
    send(res, 200, { ok: true, top: [], total: 0, you: null });
  }
}

/**
 * Put a run in the thread: the route behind a spoiler, or a dare to beat it.
 * Posted as the player when they allow it, otherwise by the app in their name.
 */
const ARROW: Record<string, string> = { N: '↗', E: '↘', S: '↙', W: '↖' };
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

async function comment(req: Req, res: Res): Promise<void> {
  const { postId, username } = context;
  let body: { levelId?: unknown; kind?: unknown; steps?: unknown; seconds?: unknown; moves?: unknown; name?: unknown } = {};
  try {
    body = (await readJson(req)) as typeof body;
  } catch {
    /* fall through to the checks */
  }
  if (!username) {
    send(res, 401, { ok: false, error: 'Log in to Reddit to comment.' });
    return;
  }
  const levelId = cleanId(body.levelId);
  // A level that has its own post gets the comment there; anything else goes on this post.
  const target = levelId && levelId.startsWith('t3_') ? levelId : postId;
  if (!target || !target.startsWith('t3_')) {
    send(res, 400, { ok: false, error: 'Nowhere to post that.' });
    return;
  }
  const steps = Math.max(1, Math.min(999, Math.round(Number(body.steps) || 0)));
  const seconds = Math.max(0, Math.min(SCORE_SPLIT - 1, Math.round(Number(body.seconds) || 0)));
  const name = String(body.name ?? 'the gate').replace(/[\[\]*_~`>#|]/g, '').slice(0, 40) || 'the gate';
  const moves = decodeMoves(body.moves) ?? [];
  const text =
    body.kind === 'challenge'
      ? `I opened **${name}** in **${steps} steps** (${clock(seconds)}). Can you beat me?`
      : `Opened **${name}** in **${steps} steps** (${clock(seconds)}).\n\nMy route: >!${moves.map((m) => ARROW[m]).join(' ')}!<`;
  try {
    const c = await reddit.submitComment({ id: target as `t3_${string}`, text, runAs: 'USER' });
    send(res, 200, { ok: true, url: c.permalink ? `https://www.reddit.com${c.permalink}` : null, target });
  } catch {
    try {
      const c = await reddit.submitComment({ id: target as `t3_${string}`, text: `u/${username}: ${text}` });
      send(res, 200, { ok: true, url: c.permalink ? `https://www.reddit.com${c.permalink}` : null, target });
    } catch (err) {
      send(res, 500, { ok: false, error: 'Reddit would not take the comment. Try again in a moment.', detail: String(err).slice(0, 200) });
    }
  }
}

/** Count an open. Cheap, best-effort, and never blocks the page. */
async function played(req: Req, res: Res): Promise<void> {
  let levelId: string | null = null;
  try {
    levelId = cleanId(((await readJson(req)) as { levelId?: unknown }).levelId);
  } catch {
    /* no body: count this post */
  }
  const id = levelId ?? context.postId;
  if (id) {
    try {
      await redis.incrBy(K.plays(id), 1);
    } catch {
      /* stats are not worth an error */
    }
  }
  send(res, 200, { ok: true });
}

/**
 * Everything the title screen shows: today's gate, and the picks beside it.
 *
 * The hub is never empty. Before the daily job has run, today's gate is the
 * level the day would pick anyway; before anybody has posted a level, the
 * picks are filled from the campaign.
 */
async function home(_req: Req, res: Res): Promise<void> {
  const sub = context.subredditName;
  const out: Record<string, unknown> = {
    subredditUrl: sub ? `https://www.reddit.com/r/${sub}` : null,
  };
  const day = today();
  try {
    const meta = await redis.get(K.dailyMeta(day));
    let daily: { id: string; postId: string | null; name: string; url: string | null; level: Level | null; author: string | null } | null = null;
    if (meta) {
      const d = JSON.parse(meta) as { postId: string; url: string; name: string; level?: unknown };
      let level = sanitizeLevel(d.level);
      if (!level) {
        const guess = (await pickDailyLevel(day)).level;
        if (guess.name === d.name) level = guess;
      }
      daily = { id: d.postId, postId: d.postId, name: d.name, url: d.url, level, author: null };
    } else {
      const { level, author } = await pickDailyLevel(day);
      daily = { id: `d:${day}`, postId: null, name: level.name, url: null, level, author };
    }
    const [plays, solves] = await Promise.all([redis.get(K.plays(daily.id)), redis.get(K.solves(daily.id))]);
    const p = Number(plays ?? 0);
    const s = Number(solves ?? 0);
    out.daily = { ...daily, day, plays: p, cleared: p > 0 ? Math.min(100, Math.round((s / p) * 100)) : null };

    /*
     * The picks are the community levels people actually play, weighed over
     * the most recent handful so the hub stays cheap to open. Recency breaks a
     * tie. Short of community levels, the campaign fills the rest.
     */
    const pool = (await communityIds()).slice(-POPULAR_POOL).reverse();
    const ranked = await Promise.all(
      pool.map(async (id, i) => ({ id, age: i, plays: Number((await redis.get(K.plays(id))) ?? 0) })),
    );
    ranked.sort((a, b) => b.plays - a.plays || a.age - b.age);
    const featured = [];
    for (const { id } of ranked) {
      if (featured.length >= PICKS_SHOWN) break;
      const e = await communityEntry(id);
      if (e) featured.push(e);
    }
    for (let i = 0; featured.length < PICKS_SHOWN && i < CAMPAIGN.length; i++) {
      if (daily.level && CAMPAIGN[i].name === daily.level.name) continue;
      featured.push(campaignEntry(i, Number((await redis.get(K.plays(`c:${i}`))) ?? 0)));
    }
    out.featured = featured;
  } catch {
    /* an empty hub is better than a broken one */
  }
  send(res, 200, out);
}

/** Every level there is, for the hub's browse list: the campaign, then the newest community levels. */
async function levels(_req: Req, res: Res): Promise<void> {
  const list: unknown[] = CAMPAIGN.map((_, i) => campaignEntry(i));
  try {
    const ids = (await communityIds()).slice(-60).reverse();
    for (const id of ids) {
      const e = await communityEntry(id);
      if (e) list.push(e);
    }
  } catch {
    /* the campaign alone is still a list */
  }
  send(res, 200, { levels: list });
}

/** One level picked at random, never the one you are on. */
async function randomLevel(req: Req, res: Res): Promise<void> {
  let exclude: string | null = null;
  try {
    exclude = cleanId(((await readJson(req)) as { exclude?: unknown }).exclude);
  } catch {
    /* nothing to leave out */
  }
  try {
    const ids = (await communityIds()).filter((id) => id !== exclude && id !== context.postId);
    const pool = [...ids, ...CAMPAIGN.map((_, i) => `c:${i}`).filter((id) => id !== exclude)];
    for (let tries = 0; tries < 4 && pool.length; tries++) {
      const id = pool[Math.floor(Math.random() * pool.length)];
      const e = id.startsWith('c:') ? campaignEntry(Number(id.slice(2))) : await communityEntry(id);
      if (e) {
        send(res, 200, { ok: true, entry: e });
        return;
      }
    }
  } catch {
    /* fall back to the campaign */
  }
  send(res, 200, { ok: true, entry: campaignEntry(Math.floor(Math.random() * CAMPAIGN.length)) });
}

/** Where the builder lives, for the in-game "build a level" button. */
function editorLink(_req: Req, res: Res): void {
  const sub = context.subredditName;
  send(res, 200, { url: sub ? `https://www.reddit.com/r/${sub}` : null });
}

/* ---------- the daily puzzle ---------- */

/**
 * Pick the day's level. Community levels get their turn once there are some;
 * otherwise the campaign rotates. The day string seeds the choice, so every
 * caller on a given day lands on the same level.
 */
function seededIndex(day: string, n: number): number {
  let h = 2166136261;
  for (let i = 0; i < day.length; i++) {
    h ^= day.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % Math.max(1, n);
}

async function pickDailyLevel(day: string): Promise<{ level: Level; author: string | null }> {
  try {
    const ids = await redis.zRange(K.levelIds, 0, -1);
    const pool = ids.map((m) => (typeof m === 'string' ? m : m.member));
    if (pool.length >= 5) {
      const id = pool[seededIndex(day, pool.length)];
      const raw = await redis.get(K.level(id));
      if (raw) {
        const parsed = JSON.parse(raw) as { level: unknown; author?: string };
        const level = sanitizeLevel(parsed.level);
        if (level) return { level, author: parsed.author ?? null };
      }
    }
  } catch {
    /* fall through to the campaign */
  }
  const level = CAMPAIGN[seededIndex(day, CAMPAIGN.length)];
  return { level, author: null };
}

async function postDaily(res: Res, manual: boolean): Promise<void> {
  const day = today();
  const { subredditName } = context;
  try {
    if (await redis.get(K.dailyFor(day))) {
      send(res, 200, {
        ok: true,
        skipped: true,
        ...(manual ? { showToast: 'Today’s puzzle is already up.' } : {}),
      });
      return;
    }
    const { level, author } = await pickDailyLevel(day);
    const post = await reddit.submitCustomPost({
      subredditName,
      title: `Daily gate · ${day} · ${level.name}`,
      postData: {
        kind: 'daily',
        level: asJson(level),
        author,
        day,
      },
      textFallback: {
        text: `Today's puzzle at the Old Gate: ${level.name}. Open it on a client that supports interactive posts to play.`,
      },
    });
    await redis.set(K.dailyFor(day), post.id, {
      expiration: new Date(Date.now() + 1000 * 60 * 60 * 72),
    });
    await redis.set(
      K.dailyMeta(day),
      JSON.stringify({ postId: post.id, url: post.permalink, name: level.name, day, level }),
      { expiration: new Date(Date.now() + 1000 * 60 * 60 * 72) },
    );
    send(res, 200, {
      ok: true,
      postId: post.id,
      ...(manual ? { navigateTo: post.permalink, showToast: 'Posted today’s puzzle.' } : {}),
    });
  } catch (err) {
    send(res, 500, {
      ok: false,
      error: String(err).slice(0, 200),
      ...(manual ? { showToast: 'Could not post the daily puzzle.' } : {}),
    });
  }
}

/**
 * The community's front door, meant to live in the top sticky slot.
 *
 * It carries no level of its own, so the client draws the hub: today's
 * challenge as the headline, the levels people have posted beside it, and a
 * row of buttons for everything else. `kind: 'hub'` is what tells the client
 * this is the front door rather than the campaign post, which looks the same
 * but offers the twelve gates as well.
 *
 * Everything on the card is fetched when the post is opened, so one pinned
 * post stays current for as long as the community does — it never needs
 * re-posting to show a newer day.
 */
async function postHub(res: Res): Promise<void> {
  const { subredditName } = context;
  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      title: 'Rabbits at the Gate — start here',
      postData: { kind: 'hub' },
      textFallback: {
        text: "Rabbits at the Gate: today's challenge, the levels people have built, and a builder of your own. Steer a ghost into its sleeping body; the rabbit wakes and walks your route backwards. Open it on a client that supports interactive posts to play.",
      },
    });
    // Slot 1 is the top of the community, which is the whole point of this
    // post. Not being a moderator is not fatal: the toast says to pin it.
    let pinned = true;
    try {
      await post.sticky(1);
    } catch {
      pinned = false;
    }
    send(res, 200, {
      navigateTo: post.permalink,
      showToast: pinned
        ? 'Posted and pinned to the top of the community.'
        : 'Posted. Pin it to the top of the community.',
    });
  } catch (err) {
    send(res, 500, {
      showToast: 'Could not create the welcome post.',
      error: String(err).slice(0, 200),
    });
  }
}

/**
 * The community's home post: the twelve-level campaign, meant to be pinned.
 * It carries no level in its post data, so the client plays the campaign.
 */
async function postCampaign(res: Res): Promise<void> {
  const { subredditName } = context;
  try {
    const post = await reddit.submitCustomPost({
      subredditName,
      title: 'Rabbits at the Old Gate — start here',
      postData: { kind: 'campaign' },
      textFallback: {
        text: 'Rabbits at the Old Gate: twelve puzzles. Steer a ghost into its sleeping body; the rabbit wakes and walks your route backwards. Open it on a client that supports interactive posts to play.',
      },
    });
    try {
      await post.sticky();
    } catch {
      // Not a moderator of this subreddit, or already stickied. Not fatal.
    }
    send(res, 200, {
      navigateTo: post.permalink,
      showToast: 'Posted. Pin it to the top of the community.',
    });
  } catch (err) {
    send(res, 500, { showToast: 'Could not create the post.', error: String(err).slice(0, 200) });
  }
}

/* ---------- routing ---------- */

const server = createServer(async (req: Req, res: Res) => {
  const url = (req.url ?? '').split('?')[0];
  try {
    switch (url) {
      case '/api/publish':
        return await publish(req, res);
      case '/api/solved':
        return await solved(req, res);
      case '/api/home':
        return await home(req, res);
      case '/api/played':
        return await played(req, res);
      case '/api/random':
        return await randomLevel(req, res);
      case '/api/levels':
        return await levels(req, res);
      case '/api/comment':
        return await comment(req, res);
      case '/api/editor-link':
        return editorLink(req, res);

      // Menu actions and scheduled tasks arrive as POSTed JSON on /internal/.
      // showWebView is experimental and may be ignored, so the toast carries
      // the instruction either way. The reliable route is the "build a level"
      // button inside the game post itself.
      case '/internal/menu/open-editor':
        return send(res, 200, {
          showWebView: { entrypointName: '_creation', presentation: 'fullscreen' },
          showToast: 'The builder is also on the game post — tap “build a level”.',
        });
      case '/internal/menu/post-hub':
        return await postHub(res);
      case '/internal/menu/post-campaign':
        return await postCampaign(res);
      case '/internal/menu/post-daily':
        return await postDaily(res, true);
      case '/internal/cron/daily':
        return await postDaily(res, false);

      default:
        return send(res, 404, { ok: false, error: 'no such endpoint' });
    }
  } catch (err) {
    send(res, 500, { ok: false, error: String(err).slice(0, 200) });
  }
});

server.listen(getServerPort());
