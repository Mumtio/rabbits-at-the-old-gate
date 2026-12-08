# Rabbits at the Old Gate — on Devvit

A daily puzzle game for Reddit, built on Devvit Web.

Steer a ghost into its sleeping body. The rabbit wakes, walks your route
backwards, shoves the stones and treads on the levers — and if you chose your
route well, the gate opens.

---

## What is in here

| Path | What it is |
| --- | --- |
| `devvit.json` | App config: entry points, server, menu items, the daily cron |
| `src/shared/rules.ts` | The rules, with no renderer. **Client and server both run this.** |
| `src/shared/levels.ts` | The twelve campaign levels |
| `src/client/index.html` + `src/client/game/` | The game post |
| `src/client/editor.html` + `src/client/editor/` | The level builder |
| `src/client/game/world.js` | The three.js renderer and game loop |
| `src/client/game/landing.js` | The title screen: the hub on the pinned post, one card on a level post |
| `src/client/game/reel.js` | The highlight reel that plays behind the title screen |
| `src/client/game/thumb.js` | Level thumbnails, drawn from level data onto a canvas |
| `src/shared/solve.ts` + `src/shared/showcase.ts` | The solver, and the routes the reel replays (generated) |
| `src/server/index.ts` | Publishing, solve stats, the daily post |
| `tools/rules.test.mjs` | Tests for the rules and the publish gate |
| `Rabbits at the Old Gate.html` | The original standalone build, kept for reference only |

> **The Devvit app is now the source of truth.** `Rabbits at the Old Gate.html`
> no longer feeds into the build — if you change the game, change
> `src/client/game/world.js`.

---

## Getting it onto Reddit

Logging in is done. The two remaining steps need a browser, so they are yours
to run.

### 1. Register the app  *(must be run in your own terminal)*

Already done: you are logged in as **u/BeautifulDuty2424**, and `devvit.json`
is set to the app name **`rabbits-at-the-gate`**.

What is left needs a browser handshake that talks back to a local port, so it
cannot be done for you:

```bash
npx devvit upload --bump patch
```

It builds, then prints a `https://developers.reddit.com/new?...` link and waits.
Open the link **while the command is still running**, name the app
`rabbits-at-the-gate` so it matches `devvit.json`, and the CLI picks the code up
on its own and finishes the upload.

### 2. Make the community and point the app at it

Create your subreddit in a browser — `r/RabbitsAtTheOldGate`, say. It must have
**fewer than 200 members**, which is Reddit's rule for an app that is uploaded
but not published. Then add it to `devvit.json`:

```jsonc
"dev": { "subreddit": "RabbitsAtTheOldGate" }   // your subreddit, no r/
```

(There is no `dev` block right now. Leave it out and `devvit playtest` offers to
create `r/rabbits_at_the_gate_dev` for you instead.)

Then:

```bash
npx devvit playtest
```

That installs a dev build and reinstalls on every save. Open the subreddit, use
the **"Post the Old Gate welcome post"** menu item, and your front door appears,
pinned to the top slot. **"Post the Old Gate campaign"** puts up the twelve
gates as a second post.

### 3. Ship it for the hackathon

```bash
npx devvit upload --bump patch   # each new version
```

Per the hackathon rules, **do not run `devvit publish`** — an uploaded, private
app is what they want to see. Your submission is the app listing link plus a
public demo post in your subreddit.

---

## The pinned post

The home post is the community's front door, so it is laid out as a hub rather
than a title card: today's challenge as the headline, the levels people play
most beside it, and four ways on — browse, random, create, how to play.

Put it up with the **"Post the Old Gate welcome post"** menu item, which pins it
to the top slot itself when a moderator runs it. It is the one post worth
pinning: it has no level of its own and asks the server for its contents every
time it opens, so it never goes stale and never needs posting twice.

**The game is playing behind it.** While the title screen is up the world runs
through solved campaign levels on a loop: the ghost walks its route, the rabbit
wakes and retraces it backwards, the gate opens, and the next level slides in.
Somebody scrolling past sees the trick the game is built on without pressing
anything.

How it holds together:

- `npm run showcase` solves every campaign level offline and writes the routes
  into `src/shared/showcase.ts`. Nothing searches at runtime. `npm test`
  re-checks every stored route against the rules, so a route that goes stale
  fails the build rather than being shown walking into a wall.
- `reel.js` drives the real game through `game.demo` — the same `tryMove` a
  player's arrow keys call. In demo mode a win opens no card, counts as no
  solve and tells the server nothing.
- Only **campaign** levels go in the reel. Replaying a community level would
  give its answer away.
- The reel parks itself when the tab is hidden, and hands the world back the
  moment anybody presses play.

Each level in the hub gets a little isometric picture, drawn from its own data
by `thumb.js` rather than shipped as a screenshot, so levels built in the
editor get one too.

## How the four kinds of post work

Every post carries its own level in Reddit's `postData` (a 2 KB JSON blob
attached at submission). The client reads it straight off `context.postData`,
so opening a puzzle costs **no server round trip**.

- **`kind: "hub"`** — no level attached; the client draws the hub and nothing
  else. This is the pinned front door, and the only post that leaves out the
  campaign button: the twelve gates have a post of their own. Everything on it
  — today's challenge, the picks — is fetched when it opens, so one pinned post
  stays current without ever being re-posted.
- **`kind: "campaign"`** — no level attached; the client plays all twelve. The
  same hub, plus a button into the campaign. Posts made before the front door
  existed carry no kind at all and still read as this one.
- **`kind: "daily"`** — posted by the cron job in `devvit.json`
  (`0 9 * * *`, so 09:00 UTC). Once five community levels exist it starts
  drawing from those, seeded by the date so everyone gets the same puzzle;
  before that it rotates the campaign.
- **`kind: "community"`** — one level somebody built, posted under their own
  name (`runAs: 'USER'`, which requires `permissions.reddit.asUser:
  ["SUBMIT_POST"]` in `devvit.json` — without it the SDK throws before the post
  ever reaches Reddit).

## How custom levels work

The builder opens from the subreddit menu, **"Build a level for the Old Gate"**,
as a full-screen web view with no post behind it.

You paint a walkway under the old island, drop the ghost, its sleeping body,
the stones and the levers, then:

1. **Live validation** catches the structural problems — a lever nobody can
   reach, a piece inside a tree, no route from the sleeper to the gate.
2. **You must walk your own level** before "post it" unlocks. This is the Mario
   Maker bargain, and it is the only honest guarantee that a posted level can
   be solved.
3. **The server re-checks your route.** `/api/publish` runs the submitted moves
   through `isWinningRoute()` in `src/shared/rules.ts` — the same code the
   client ran. A hand-edited request cannot put an unsolvable level on the
   subreddit. Posting is rate-limited to one level every two minutes per user.

The three top rows — the old island, the arch, the gate and the goal — are
fixed. That is deliberate: it keeps every level recognisable, guarantees there
is always something to open, and keeps a level inside the 2 KB post-data cap.

---

## Development without Reddit

`src/client/devvit.js` wraps the Devvit client so that outside a post every
field is simply undefined instead of throwing. That means you can run the
whole thing locally:

```bash
npm run build
npx serve dist/client      # then open index.html or editor.html
```

The game and the builder both work; only posting and toasts need the real host.

## Commands

| Command | What it does |
| --- | --- |
| `npm run build` | Build the client (vite) and the server (esbuild) |
| `npm run check` | Type-check |
| `npm test` | Run the rule tests (the publish gate, level validation, all 12 campaign levels, the reel's routes) |
| `npm run showcase` | Re-solve the campaign and regenerate `src/shared/showcase.ts` |
| `npx devvit playtest` | Live-install into your dev subreddit |
| `npx devvit upload` | Upload a version to Reddit |

---

## Still worth doing before the deadline

- **Streaks.** The daily post is in place, but nothing yet remembers that you
  solved yesterday's. Redis is enabled; a `streak:<userId>` key would do it,
  and the hackathon scores "Daily Content" explicitly.
- **A result card worth sharing.** Right now solving shows a step count. A
  spoiler-free route glyph ("◻◻◻◼◻") that people paste into the comments is
  what makes a daily game spread.
- **Comment integration.** `onCommentCreate` is already available as a trigger;
  posting your solve as a comment would tie the game to the thread.
- **Mod tools.** A "remove this level" menu item on community posts.
