/**
 * Level thumbnails, drawn rather than photographed.
 *
 * The hub shows a little isometric picture of every level it lists. Taking
 * screenshots would mean shipping images and keeping them in step with the
 * levels people build in the editor, so each one is drawn straight from the
 * level data onto a small 2D canvas instead.
 *
 * Two things keep it from looking like a pile of bricks: every face carries an
 * ink outline and a grass lip the way the 3D world does, and the canvas is
 * drawn at three times its laid-out size, so the long diagonals come out
 * smooth instead of stepped.
 */
import { HEIGHTS, WATER_CHAR, baseGrid, key } from '../../shared/rules.js';

const TW = 15;    // half the width of a tile diamond
const TH = 7.5;   // half its height
const HU = 17;    // one full step up, in pixels

const PALETTES = {
  meadow: { top: '#8dcd54', lit: '#a3dd68', lip: '#b6e87c', left: '#b98a52', right: '#9a6f42',
            water: '#5fc8ef', leaf: '#7fe3ee', leaf2: '#56c3d6', trunk: '#8a5a38' },
  snow:   { top: '#f2f9ff', lit: '#ffffff', lip: '#ffffff', left: '#c6dbea', right: '#aec6d8',
            water: '#bfe6f5', leaf: '#3f8f6a', leaf2: '#2f7355', trunk: '#6b4a32' },
  autumn: { top: '#dba44c', lit: '#eab75f', lip: '#f0c478', left: '#a8703c', right: '#8a5a31',
            water: '#4fb6d8', leaf: '#e4703a', leaf2: '#c4502a', trunk: '#7c4f2f' },
};

const INK = 'rgba(88, 58, 44, 0.55)';
let LW = 1;   // outline width in pre-scale units, set per draw

/** Every tile this level has, with its height and what is painted on it. */
function tilesOf(level) {
  const out = new Map();
  const g = baseGrid();
  for (const k of Object.keys(g.topOf)) {
    const [x, z] = k.split(',').map(Number);
    out.set(k, { x, z, h: g.topOf[k], c: '1' });
  }
  (level.rows ?? []).forEach((row, i) => {
    const z = 4 + i;
    [...row].forEach((c, x) => {
      if (c === WATER_CHAR) out.set(key(x, z), { x, z, h: -0.2, c: '~' });
      else if (c in HEIGHTS) out.set(key(x, z), { x, z, h: HEIGHTS[c], c });
    });
  });
  return [...out.values()].sort((a, b) => a.x + a.z - (b.x + b.z) || a.h - b.h);
}

const project = (x, z, h) => [(x - z) * TW, (x + z) * TH - h * HU];

function poly(g, pts, fill, ink) {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (ink) { g.strokeStyle = ink; g.lineWidth = LW; g.lineJoin = 'round'; g.stroke(); }
}

/** A tile, as a block: lit top, two shaded sides, a grass lip, an ink edge. */
function block(g, x, z, h, sides, top, depth, lip) {
  const [sx, sy] = project(x, z, h);
  const d = depth ?? 11 + h * HU;
  poly(g, [[sx - TW, sy + TH], [sx, sy + TH * 2], [sx, sy + TH * 2 + d], [sx - TW, sy + TH + d]], sides.left, INK);
  poly(g, [[sx + TW, sy + TH], [sx, sy + TH * 2], [sx, sy + TH * 2 + d], [sx + TW, sy + TH + d]], sides.right, INK);
  if (lip) {
    // the turf hanging a little way over the earth, as it does in the world
    poly(g, [[sx - TW, sy + TH], [sx, sy + TH * 2], [sx, sy + TH * 2 + 3], [sx - TW, sy + TH + 3]], lip);
    poly(g, [[sx + TW, sy + TH], [sx, sy + TH * 2], [sx, sy + TH * 2 + 3], [sx + TW, sy + TH + 3]], lip);
  }
  poly(g, [[sx, sy], [sx + TW, sy + TH], [sx, sy + TH * 2], [sx - TW, sy + TH]], top, INK);
}

const blob = (g, cx, cy, rx, ry, fill, ink) => {
  g.beginPath();
  g.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  if (fill) { g.fillStyle = fill; g.fill(); }
  if (ink) { g.strokeStyle = ink; g.lineWidth = LW; g.stroke(); }
};

/** A rabbit: a body and two ears, which is all that reads at this size. */
function bunny(g, x, z, h, fur, ear) {
  const [sx, sy] = project(x, z, h);
  const cy = sy + TH;
  blob(g, sx, cy + 1, 6, 2.4, 'rgba(60,45,35,.22)');
  blob(g, sx - 3.2, cy - 10, 1.9, 4.4, ear, INK);
  blob(g, sx + 3.2, cy - 10, 1.9, 4.4, ear, INK);
  blob(g, sx, cy - 4, 6, 5.2, fur, INK);
}

function tree(g, x, z, h, pal) {
  const [sx, sy] = project(x, z, h);
  const cy = sy + TH;
  g.fillStyle = pal.trunk;
  g.fillRect(sx - 1.6, cy - 11, 3.2, 12);
  blob(g, sx - 3, cy - 14, 6, 5, pal.leaf2, INK);
  blob(g, sx + 3, cy - 15, 6, 5, pal.leaf, INK);
  blob(g, sx, cy - 20, 6.5, 5.5, pal.leaf, INK);
}

function boulder(g, x, z, h) {
  const [sx, sy] = project(x, z, h);
  blob(g, sx, sy + TH - 3, 9, 7, '#8d8782', INK);
  blob(g, sx - 2, sy + TH - 6, 6, 4.5, '#a49d97');
}

function snowman(g, x, z, h) {
  const [sx, sy] = project(x, z, h);
  blob(g, sx, sy + TH - 4, 7, 6, '#fbfdff', INK);
  blob(g, sx, sy + TH - 13, 5, 4.6, '#fbfdff', INK);
  blob(g, sx + 1.6, sy + TH - 13, 1, 1, '#2f2a33');
}

function tower(g, x, z, h) {
  const [sx, sy] = project(x, z, h);
  block(g, x, z, h + 1.7, { left: '#8d94a8', right: '#757c91' }, '#a6adc1', 12);
  g.fillStyle = 'rgba(255,245,200,.75)';
  for (let r = 0; r < 3; r++) for (let c = 0; c < 2; c++) g.fillRect(sx - 9 + c * 8, sy - 22 + r * 9, 3.4, 4);
}

/**
 * The gateway: two pillars, the beam across them, and the bamboo still shut.
 *
 * The pillars stand on (3,2) and (5,2), which in this projection is a
 * diagonal, not a horizontal — so the beam is built from those two points
 * rather than from a rhombus around the middle, or it reads as a table top.
 */
function arch(g) {
  const H0 = 27;                      // how tall the pillars stand
  const PW = TW * 0.42, PH = TH * 0.42;   // half a pillar, across the tile
  const foot = (x) => {
    const [px, py] = project(x, 2, 0.5);
    return [px, py + TH];             // the middle of that tile's top
  };
  const [ax, ay] = foot(3);
  const [bx, by] = foot(5);

  // the two pillars, back one first
  for (const [px, py] of [[ax, ay], [bx, by]]) {
    const top = py - H0;
    poly(g, [[px - PW, top - PH], [px, top - PH * 2], [px + PW, top - PH], [px, top]], '#e2d7bb', INK);
    poly(g, [[px - PW, top - PH], [px, top], [px, py], [px - PW, py - PH]], '#c3b795', INK);
    poly(g, [[px + PW, top - PH], [px, top], [px, py], [px + PW, py - PH]], '#aa9e7e', INK);
    // a cap of moss, the way every stone in this world wears one
    poly(g, [[px - PW, top - PH], [px, top - PH * 2], [px + PW, top - PH], [px, top]], 'rgba(120,196,92,.75)');
  }

  // the bamboo in the gateway, behind the beam
  const gate = foot(4);
  for (let i = -1; i <= 1; i++) {
    const gx = gate[0] + i * 4.4;
    const gy = gate[1] + i * 2.2;
    g.strokeStyle = '#5cb447';
    g.lineWidth = LW * 2.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(gx, gy - 2);
    g.lineTo(gx, gy - H0 + 4);
    g.stroke();
  }

  // the beam: a bar laid from one pillar top to the other
  const t = H0 + 4;
  const quad = (dx, dy, fill) => poly(g, [
    [ax - PW + dx, ay - t - PH + dy], [ax + PW + dx, ay - t + PH + dy],
    [bx + PW + dx, by - t + PH + dy], [bx - PW + dx, by - t - PH + dy],
  ], fill, INK);
  quad(0, 7, '#b9ac8b');   // the underside, peeking out
  quad(0, 0, '#ead9b2');   // the top
}

/** The star behind the gate, which every level ends on. */
function star(g) {
  const [sx, sy] = project(6, 1, 1);
  g.save();
  g.translate(sx, sy + TH - 13);
  const glow = g.createRadialGradient(0, 0, 1, 0, 0, 15);
  glow.addColorStop(0, 'rgba(255, 224, 120, .7)');
  glow.addColorStop(1, 'rgba(255, 224, 120, 0)');
  g.fillStyle = glow;
  g.fillRect(-16, -16, 32, 32);
  g.fillStyle = '#ffd34d';
  g.strokeStyle = 'rgba(176,118,18,.6)';
  g.lineWidth = LW;
  g.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = (i * Math.PI) / 5 - Math.PI / 2;
    const r = i % 2 ? 3.6 : 9;
    g[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r * 0.85);
  }
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
}

/** A pushable stone: a bevelled block with the ring cut into its face. */
function stone(g, x, z, h) {
  block(g, x, z, h + 0.5, { left: '#d8ad67', right: '#c09456' }, '#f3ce92', 9);
  const [sx, sy] = project(x, z, h + 0.5);
  g.strokeStyle = 'rgba(150,110,60,.65)';
  g.lineWidth = LW * 1.6;
  g.beginPath();
  g.ellipse(sx, sy + TH, 5, 2.6, 0, 0, Math.PI * 2);
  g.stroke();
}

/** A lever: pedestal, mossy cap, and the handle at rest. */
function lever(g, x, z, h) {
  const [sx, sy] = project(x, z, h);
  block(g, x, z, h + 0.3, { left: '#d9b473', right: '#c09a5e' }, '#eccb90', 6);
  blob(g, sx, sy - 5 + TH, 6, 3, '#6fb24c', INK);
  g.strokeStyle = '#5c2900';
  g.lineWidth = LW * 2.2;
  g.lineCap = 'round';
  g.beginPath();
  g.moveTo(sx, sy + TH - 6);
  g.lineTo(sx + 4.5, sy + TH - 16);
  g.stroke();
  blob(g, sx + 5, sy + TH - 17, 2.6, 2.6, '#e6ab98', INK);
}

/**
 * Draw `level` into `canvas` at the element's own size.
 *
 * The backing store is three times the laid-out size: these are small
 * pictures full of long diagonals, and at 1:1 every one of them steps.
 * @param {HTMLCanvasElement} canvas
 * @param {object} level
 */
export function drawThumb(canvas, level) {
  const box = canvas.getBoundingClientRect();
  const w = Math.round(box.width) || canvas.clientWidth;
  const h = Math.round(box.height) || canvas.clientHeight;
  if (!w || !h) return false;   // not laid out yet; the observer will call back

  const q = Math.min(3, Math.max(2, window.devicePixelRatio || 1));
  canvas.width = Math.round(w * q);
  canvas.height = Math.round(h * q);
  const g = canvas.getContext('2d');
  if (!g) return false;
  g.setTransform(q, 0, 0, q, 0, 0);
  g.clearRect(0, 0, w, h);

  const pal = PALETTES[level.theme] ?? PALETTES.meadow;
  const tiles = tilesOf(level);
  if (!tiles.length) return false;

  // Fit everything, the arch and the tallest prop included, into the frame.
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const t of tiles) {
    const [sx, sy] = project(t.x, t.z, t.h);
    x0 = Math.min(x0, sx - TW); x1 = Math.max(x1, sx + TW);
    y0 = Math.min(y0, sy - 34); y1 = Math.max(y1, sy + TH * 2 + 12 + t.h * HU);
  }
  const pad = 5;
  const s = Math.min((w - pad * 2) / (x1 - x0), (h - pad * 2) / (y1 - y0));
  LW = 1.1 / s;   // an outline that stays one pixel whatever the fit
  g.save();
  g.translate(w / 2 - ((x0 + x1) / 2) * s, h / 2 - ((y0 + y1) / 2) * s);
  g.scale(s, s);

  // a soft shadow, so the island floats rather than sits in a box
  const cx = (x0 + x1) / 2;
  const sh = g.createRadialGradient(cx, y1 - 10, 2, cx, y1 - 10, (x1 - x0) * 0.42);
  sh.addColorStop(0, 'rgba(70, 95, 120, 0.22)');
  sh.addColorStop(1, 'rgba(70, 95, 120, 0)');
  g.fillStyle = sh;
  g.fillRect(x0 - 40, y1 - 44, x1 - x0 + 80, 70);

  for (const t of tiles) {
    if (t.c === '~') {
      const [sx, sy] = project(t.x, t.z, t.h);
      poly(g, [[sx, sy], [sx + TW, sy + TH], [sx, sy + TH * 2], [sx - TW, sy + TH]], pal.water);
      poly(g, [[sx, sy + 3], [sx + TW * 0.5, sy + TH], [sx, sy + TH * 2 - 3], [sx - TW * 0.5, sy + TH]],
        'rgba(255,255,255,.26)');
      continue;
    }
    block(g, t.x, t.z, t.h, pal, t.h > 0 ? pal.lit : pal.top, undefined, pal.lip);
    if (t.c === 't') tree(g, t.x, t.z, t.h, pal);
    else if (t.c === 'o') boulder(g, t.x, t.z, t.h);
    else if (t.c === 'm') snowman(g, t.x, t.z, t.h);
    else if (t.c === 'b' || t.c === 'p' || t.c === 'l') tower(g, t.x, t.z, t.h);
  }

  arch(g);
  star(g);

  // The pieces, back to front, so one in front overlaps the one behind it.
  const pieces = [
    ...(level.levers ?? []).map((t) => ({ t, kind: 'lever' })),
    ...(level.stones ?? []).map((t) => ({ t, kind: 'stone' })),
    { t: level.B, kind: 'rabbit' },
    { t: level.S, kind: 'ghost' },
  ].sort((a, b) => a.t[0] + a.t[1] - (b.t[0] + b.t[1]));

  const heightAt = (t) => tiles.find((q2) => q2.x === t[0] && q2.z === t[1])?.h ?? 0;
  for (const p of pieces) {
    const [x, z] = p.t;
    const ht = heightAt(p.t);
    if (p.kind === 'stone') stone(g, x, z, ht);
    else if (p.kind === 'lever') lever(g, x, z, ht);
    else if (p.kind === 'rabbit') bunny(g, x, z, ht, '#241f28', '#3b3340');
    else {
      g.globalAlpha = 0.92;
      bunny(g, x, z, ht, '#c6e9ff', '#e2f4ff');
      g.globalAlpha = 1;
    }
  }
  g.restore();
  return true;
}

/**
 * A rough reading of how hard a level looks, for the badge on its card.
 *
 * What makes a level hard is how many things have to happen in one route, so
 * it counts the pieces and the step budget. How big the walkway is does not
 * come into it: a wide empty meadow is not a puzzle.
 */
export function difficultyOf(level) {
  const score =
    (level?.levers?.length ?? 1) * 2 +
    (level?.stones?.length ?? 0) * 1.5 +
    (level?.max ?? 12) / 8;
  if (score <= 7) return 'easy';
  if (score <= 12.5) return 'medium';
  return 'hard';
}
