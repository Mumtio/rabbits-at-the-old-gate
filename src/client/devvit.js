/**
 * A thin, forgiving wrapper around the Devvit client.
 *
 * Inside a Reddit post the real thing is there. Opened straight from disk or a
 * dev server it is not, and `context` is simply undefined — so everything here
 * falls back to something harmless, and the game stays runnable in a plain
 * browser while you work on it.
 */
import * as devvit from '@devvit/web/client';

const live = !!devvit.context;

/** Never throws; outside Reddit every field is undefined. */
export const context = devvit.context ?? {
  postData: undefined,
  postId: undefined,
  subredditName: undefined,
  subredditId: undefined,
  userId: undefined,
  username: undefined,
  appSlug: 'rabbits-at-the-old-gate',
  appVersion: 'dev',
};

/** True when we are really running inside a Reddit post. */
export const onReddit = live;

export function showToast(text) {
  if (live) {
    try {
      devvit.showToast(text);
      return;
    } catch {
      /* fall through to the console */
    }
  }
  console.info('[toast]', text);
}

export function navigateTo(url) {
  if (live) {
    try {
      devvit.navigateTo(url);
      return;
    } catch {
      /* fall through */
    }
  }
  if (typeof url === 'string') window.open(url, '_blank', 'noopener');
}

/**
 * POST JSON to one of the app's own `/api/` routes.
 * Returns null rather than throwing, so a dead server never breaks the game.
 */
export async function api(path, body) {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
