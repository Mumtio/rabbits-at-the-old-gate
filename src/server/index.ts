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
};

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

/** Record a solve and hand back a line worth showing. */
async function solved(req: Req, res: Res): Promise<void> {
  const { postId, userId } = context;
  let payload: { steps?: unknown } = {};
  try {
    payload = (await readJson(req)) as typeof payload;
  } catch {
    /* a malformed body just means no stats */
  }
  if (!postId) {
    send(res, 200, { ok: true });
    return;
  }
  const steps = Math.max(0, Math.min(999, Math.round(Number(payload.steps) || 0)));
  try {
    const total = await redis.incrBy(K.solves(postId), 1);
    let best = 0;
    if (steps > 0) {
      const prev = Number((await redis.get(K.bestSteps(postId))) ?? 0);
      if (!prev || steps < prev) {
        await redis.set(K.bestSteps(postId), String(steps));
        best = steps;
      } else {
        best = prev;
      }
    }
    const first = total === 1 && userId;
    send(res, 200, {
      ok: true,
      total,
      best,
      message: first
        ? 'First one through the gate.'
        : best && steps > best
          ? `Through. The tightest run so far is ${best} steps.`
          : undefined,
    });
  } catch {
    send(res, 200, { ok: true });
  }
}

/** Count an open. Cheap, best-effort, and never blocks the page. */
async function played(_req: Req, res: Res): Promise<void> {
  const { postId } = context;
  if (postId) {
    try {
      await redis.incrBy(K.plays(postId), 1);
    } catch {
      /* stats are not worth an error */
    }
  }
  send(res, 200, { ok: true });
}

/**
 * Everything the title screen shows: today's gate, and the levels the
 * community has posted most recently, newest first.
 */
async function home(_req: Req, res: Res): Promise<void> {
  const sub = context.subredditName;
  const out: Record<string, unknown> = {
    subredditUrl: sub ? `https://www.reddit.com/r/${sub}` : null,
  };
  try {
    const day = today();
    const meta = await redis.get(K.dailyMeta(day));
    if (meta) {
      const d = JSON.parse(meta) as {
        postId: string;
        url: string;
        name: string;
        day: string;
        level?: unknown;
      };
      const [plays, solves] = await Promise.all([
        redis.get(K.plays(d.postId)),
        redis.get(K.solves(d.postId)),
      ]);
      const p = Number(plays ?? 0);
      const s = Number(solves ?? 0);
      // Dailies posted before the hub wanted a picture did not store their
      // level. The day seeds the choice, so it can simply be worked out again.
      let level = sanitizeLevel(d.level);
      if (!level) {
        // Only trust the recomputed level if it is the one the post carries:
        // the right name over a picture of another level is worse than none.
        const guess = (await pickDailyLevel(day)).level;
        if (guess.name === d.name) level = guess;
      }
      out.daily = {
        name: d.name,
        url: d.url,
        day: d.day,
        level,
        plays: p,
        cleared: p > 0 ? Math.min(100, Math.round((s / p) * 100)) : null,
      };
    }

    /*
     * The picks beside today's challenge are the ones people actually play,
     * not simply the newest. Ranking the whole board would cost a read per
     * level and grow without limit, so only the most recent handful are
     * weighed — enough that a good level posted this week can rise, few
     * enough that the hub stays cheap to open. Recency breaks a tie, which
     * is also what an empty board falls back to, since every count is zero.
     */
    const ids = (await redis.zRange(K.levelIds, 0, -1)).map((m) =>
      typeof m === 'string' ? m : m.member,
    );
    const pool = ids.slice(-POPULAR_POOL).reverse(); // newest first
    const byPlays = await Promise.all(
      pool.map(async (id, i) => ({
        id,
        age: i, // already newest-first, so a smaller index is more recent
        plays: Number((await redis.get(K.plays(id))) ?? 0),
      })),
    );
    byPlays.sort((a, b) => b.plays - a.plays || a.age - b.age);

    const featured = [];
    for (const { id, plays } of byPlays.slice(0, PICKS_SHOWN)) {
      const raw = await redis.get(K.level(id));
      if (!raw) continue;
      const parsed = JSON.parse(raw) as { level: unknown; author?: string };
      // The level itself goes with it: the hub draws a little picture of each
      // one rather than shipping screenshots.
      const level = sanitizeLevel(parsed.level);
      featured.push({
        name: level?.name ?? 'a level',
        author: parsed.author ?? null,
        theme: level?.theme ?? 'meadow',
        level,
        plays,
        url: `https://www.reddit.com/comments/${id.replace(/^t3_/, '')}`,
      });
    }
    out.featured = featured;
  } catch {
    /* an empty hub is better than a broken one */
  }
  send(res, 200, out);
}

/** Somebody else's level, picked at random, for the hub's dice button. */
async function randomLevel(_req: Req, res: Res): Promise<void> {
  const sub = context.subredditName;
  const fallback = sub ? `https://www.reddit.com/r/${sub}` : null;
  try {
    const ids = (await redis.zRange(K.levelIds, 0, -1)).map((m) =>
      typeof m === 'string' ? m : m.member,
    );
    // Not this post: being sent back to where you already are reads as broken.
    const pool = ids.filter((id) => id !== context.postId);
    if (pool.length) {
      const id = pool[Math.floor(Math.random() * pool.length)];
      send(res, 200, { ok: true, url: `https://www.reddit.com/comments/${id.replace(/^t3_/, '')}` });
      return;
    }
  } catch {
    /* fall through to the subreddit */
  }
  send(res, 200, { ok: true, url: fallback });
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
