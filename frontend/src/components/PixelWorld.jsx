import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { ZoomIn, ZoomOut } from "lucide-react";
import { lightColor } from "./Light";

// 240 x 240 = 57 600 squares, so the whole board fits on a phone screen square by square.
const N = 240;
const BLOCK = 10;
// Zoom steps (px per square): eight clear steps from a wide view to a close-up.
// Whole board -> ZOOM_START on a tap, the + button or a pinch; then + and -, pinch and the wheel move one step at a time.
const ZOOMS = [3, 6, 10, 16, 26, 44, 72, 112];
const ZOOM_START = ZOOMS.indexOf(44);
const PAPER = "#fff0fb";
const INK = "#14061f";

const hash = (s) => {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
};

const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const useBox = () => {
  const ref = useRef(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    const ro = new ResizeObserver(([e]) => setBox({ w: Math.floor(e.contentRect.width), h: Math.floor(e.contentRect.height) }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, box };
};

const LABEL_W = 24;
const LABEL_H = 13;

const geometry = (box, center, zi = ZOOM_START) => {
  if (center === null) {
    // Whole board, true to scale: every square sits at its real place, below/right of the labels.
    // Each square is a whole number of device pixels (cd), so the picture stays sharp.
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, box.w - LABEL_W);
    const h = Math.max(1, box.h - LABEL_H);
    const cd = Math.max(1, Math.floor((Math.min(w, h) * dpr) / N));
    const sc = cd / dpr;
    const snap = (n) => Math.round(n * dpr) / dpr;
    return { full: true, cd, dpr, sx: sc, sy: sc, ox: snap(LABEL_W + (w - sc * N) / 2), oy: snap(LABEL_H + (h - sc * N) / 2),
      cols: N / BLOCK, rows: N / BLOCK };
  }
  const z = ZOOMS[zi];
  // Keep the board on screen: centre it when it is smaller than the view, else stop at its edges.
  const fit = (want, size, lead) => {
    const room = size - lead;
    if (z * N <= room) return Math.round(lead + (room - z * N) / 2);
    return Math.round(Math.min(lead, Math.max(size - z * N, want)));
  };
  return {
    full: false, sx: z, sy: z, cols: N, rows: N,
    ox: fit(box.w / 2 - ((center % N) + 0.5) * z, box.w, LABEL_W),
    oy: fit(box.h / 2 - (Math.floor(center / N) + 0.5) * z, box.h, LABEL_H),
  };
};

const NAVY = "#1a0933";
const MARK = "#ff2e88";
const GREY = "#4a3470";
const LIGHT = "#8a73b3";
const loadSeen = () => {
  try {
    return JSON.parse(localStorage.getItem("picsel_seen") || "[]");
  } catch (e) {
    return [];
  }
};
export const cellOf = (it) => it.cell ?? hash(it.key) % (N * N);
export const parseSquare = (txt) => {
  const m = /^([a-z]{1,3})\s*(\d{1,4})$/i.exec(txt.trim());
  if (!m) return null;
  const col = [...m[1].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const row = Number(m[2]) - 1;
  return col < N && row >= 0 && row < N ? row * N + col : null;
};
const blockOf = (cell, v) => Math.floor((Math.floor(cell / N) * v.rows) / N) * v.cols + Math.floor(((cell % N) * v.cols) / N);
// Occupied tiles in the Miami Vice set; the order still follows the rotating palette.
const MIAMI = ["#ff2e88", "#2de2e6", "#9d4edd", "#ff8c42"];
// Where each item is drawn: always on its own square. Zoomed items are inset; in the full view an
// item fills its square exactly, so the picture matches the board.
// A zoomed item fills about half its square, leaving room for the tile around it.
const itemSize = (v) => (v.sx < 14 ? Math.max(2, Math.round(v.sx - 1)) : Math.round(v.sx * 0.54));
const layout = (placed, v) => {
  const s = v.full ? v.sx : itemSize(v);
  return placed.map((it) => ({ it, s, x: v.ox + ((it.cell % N) + 0.5) * v.sx - s / 2,
    y: v.oy + (Math.floor(it.cell / N) + 0.5) * v.sy - s / 2 }));
};

const tilesFor = (hue) => { const k = Math.abs(Math.round(hue / 90)) % 4; return [...MIAMI.slice(k), ...MIAMI.slice(0, k)]; };
const mix = (n) => {
  let h = Math.imul(n + 1, 2654435761);
  h ^= h >>> 15;
  return (Math.imul(h, 2246822519) >>> 13) % 4;
};

const tile = (ctx, x, y, w0, h0, color) => {
  const s = Math.min(w0, h0);
  if (s < 10) {
    // Small squares: a flat dot with a gap, so every square still stands apart.
    ctx.fillStyle = color;
    ctx.fillRect(x, y, Math.max(1, w0 - 1), Math.max(1, h0 - 1));
    return;
  }
  const g = Math.max(1, Math.round(s * 0.1));
  const e = Math.max(1, Math.round(s * 0.14));
  const w = w0 - 2 * g;
  const h = h0 - 2 * g;
  ctx.fillStyle = color;
  ctx.fillRect(x + g, y + g, w, h);
  ctx.fillStyle = "rgba(255,255,255,0.4)";
  ctx.fillRect(x + g, y + g, w, e);
  ctx.fillRect(x + g, y + g, e, h);
  ctx.fillStyle = "rgba(0,0,0,0.3)";
  ctx.fillRect(x + g, y + g + h - e, w, e);
  ctx.fillRect(x + g + w - e, y + g, e, h);
};

// The concierge's route of the last week glows on the map: hot when fresh, cooling and fading with age.
const TRAIL_COLORS = [[60, "#fff2c8", 1], [240, "#ffb347", 0.9], [720, "#ff5a1f", 0.8], [1440, "#c2304a", 0.7], [4320, "#7a2f8a", 0.5], [10080, "#34307a", 0.35]];
const trailStyle = (age) => TRAIL_COLORS.find(([to]) => age < to) || null;

const mark = (ctx, x, y, w) => {
  const m = Math.max(3, Math.round(w * 0.34));
  ctx.fillStyle = PAPER;
  ctx.fillRect(x + w - m - 1, y + 1, m, m);
};

const drawBoard = (ctx, box, v, tiles, lit, seen) => {
  const bw = (v.sx * N) / v.cols;
  const bh = (v.sy * N) / v.rows;
  const x0 = Math.max(0, Math.floor(-v.ox / bw));
  const x1 = Math.min(v.cols - 1, Math.floor((box.w - v.ox) / bw));
  const y0 = Math.max(0, Math.floor(-v.oy / bh));
  const y1 = Math.min(v.rows - 1, Math.floor((box.h - v.oy) / bh));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = y * v.cols + x;
      const tx = Math.round(v.ox + x * bw);
      const ty = Math.round(v.oy + y * bh);
      const on = lit.has(i) && !v.full;
      // Tapped squares leave no trace: only real pixels light up.
      tile(ctx, tx, ty, Math.round(bw), Math.round(bh), on ? tiles[mix(i)] : GREY);
    }
  }
};

// Full view board, drawn once per size: every square is its own dot with a one-pixel gap, and the
// 10 x 10 tiles alternate like a chessboard so areas are easy to tell apart.
const EMPTY = ["#5b4596", "#47357a"];
const SEEN = ["#8366c4", "#6f55ad"];
const boardImage = (v, seen) => {
  const { cd } = v;
  const cv = document.createElement("canvas");
  cv.width = N * cd;
  cv.height = N * cd;
  const ctx = cv.getContext("2d");
  // Always leave a 1-device-pixel gap so every one of the 240 x 240 squares stands apart.
  const dot = cd >= 2 ? cd - 1 : cd;
  for (let ty = 0; ty < N / BLOCK; ty++) {
    for (let tx = 0; tx < N / BLOCK; tx++) {
      const b = ty * v.cols + tx;
      ctx.fillStyle = (seen.has(b) ? SEEN : EMPTY)[(tx + ty) % 2];
      for (let y = 0; y < BLOCK; y++) {
        for (let x = 0; x < BLOCK; x++) ctx.fillRect((tx * BLOCK + x) * cd, (ty * BLOCK + y) * cd, dot, dot);
      }
    }
  }
  return cv;
};

const dotColor = (it, blink) => DOT[it.kind] || colorOf(it, blink);

export const colName = (i) => {
  let n = i + 1;
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};

export const squareName = (cell) => `${colName(cell % N)}${Math.floor(cell / N) + 1}`;
export const LAST_SQUARE = squareName(N * N - 1);
// Ilmoitustaulu sits in the middle of the board.
export const PUBLIC_CELL = (N / 2) * N + N / 2;
// El Hot stands a few squares from the notice board, with no sign on the map: you have to notice it.
export const HOTEL_CELL = PUBLIC_CELL + 4;

const drawLabels = (ctx, box, v) => {
  const bw = (v.sx * N) / v.cols;
  const bh = (v.sy * N) / v.rows;
  const step = v.full ? 4 : Math.max(1, Math.ceil(28 / bw));
  ctx.fillStyle = "rgba(26,9,51,0.85)";
  ctx.fillRect(0, 0, box.w, LABEL_H);
  ctx.fillRect(0, 0, LABEL_W, box.h);
  ctx.fillStyle = PAPER;
  ctx.font = '12px "VT323", monospace';
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  const x0 = Math.ceil(Math.max(0, (LABEL_W - v.ox) / bw) / step) * step;
  for (let x = x0; x < v.cols && v.ox + x * bw < box.w; x += step) {
    ctx.fillText(colName(Math.floor((x * N) / v.cols)), v.ox + (x + 0.5) * bw, 7);
  }
  const y0 = Math.ceil(Math.max(0, (LABEL_H - v.oy) / bh) / step) * step;
  for (let y = y0; y < v.rows && v.oy + y * bh < box.h; y += step) {
    ctx.fillText(String(Math.floor((y * N) / v.rows) + 1), 12, v.oy + (y + 0.5) * bh);
  }
};

// A player's pixel is the colour of their traffic light; news makes it blink white.
const colorOf = (it, blink) => {
  const l = lightColor(it.light);
  if (it.fresh || it.relation === "pending_in" || it.relation === "booth_in") return blink ? PAPER : l;
  return l;
};

// Full-view colours: one solid square per item, bright against the dark tiles.
const DOT = { concierge: "#2de2e6", public: PAPER, pile: "#ff8c42", hotel: "#39ff14" };

const drawItem = (ctx, it, x, y, s, blink, b) => {
  if (s < 5) {
    ctx.fillStyle = dotColor(it, blink);
    ctx.fillRect(x, y, s, s);
    return;
  }
  const o = s >= 6 ? 2 : 1;
  ctx.fillStyle = INK;
  ctx.fillRect(x - o, y - o, s + 2 * o, s + 2 * o);
  if (it.kind === "pile") {
    const layers = Math.min(it.count, 4);
    const d = Math.max(2, Math.round(s / 10));
    for (let k = layers - 1; k >= 0; k--) {
      ctx.fillStyle = k === 0 ? b : k % 2 ? INK : PAPER;
      ctx.fillRect(x + k * d, y - k * d, s, s);
    }
    return;
  }
  if (it.kind === "public") {
    const q = s / 4;
    ctx.fillStyle = it.fresh && blink ? b : PAPER;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = INK;
    ctx.fillRect(x + q, y + q, s - 2 * q, s - 2 * q);
    return;
  }
  if (it.kind === "concierge") {
    const q = s / 4;
    ctx.fillStyle = INK;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = blink ? b : PAPER;
    ctx.fillRect(x + q, y + q, s - 2 * q, s - 2 * q);
    return;
  }
  if (it.kind === "me") {
    // Your own pixel glows softly in exactly the colour of the light you chose.
    const l = lightColor(it.light);
    ctx.fillStyle = l;
    ctx.shadowColor = l;
    ctx.shadowBlur = 16;
    ctx.globalAlpha = it.fresh && blink ? 0.9 : 0.5;
    ctx.fillRect(x, y, s, s);
    ctx.shadowBlur = 0;
    ctx.globalAlpha = 1;
    ctx.strokeStyle = l;
    ctx.lineWidth = Math.max(1, s / 14);
    ctx.strokeRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, s - ctx.lineWidth, s - ctx.lineWidth);
    return;
  }
  ctx.fillStyle = colorOf(it, blink);
  ctx.shadowColor = colorOf(it, blink);
  ctx.shadowBlur = 10;
  ctx.fillRect(x, y, s, s);
  ctx.shadowBlur = 0;
  if (it.relation === "contact") {
    // Contact: dark core.
    ctx.fillStyle = INK;
    ctx.fillRect(x + s / 4, y + s / 4, s / 2, s / 2);
  }
};

const frame = (ctx, v, cell, color, dash) => {
  if (cell === null || cell === undefined) return;
  const s = v.full ? 8 : itemSize(v);
  const x = v.ox + ((cell % N) + 0.5) * v.sx - s / 2;
  const y = v.oy + (Math.floor(cell / N) + 0.5) * v.sy - s / 2;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.setLineDash(dash);
  ctx.strokeRect(x - 2, y - 2, s + 4, s + 4);
  ctx.setLineDash([]);
};

export const PixelWorld = ({ items, selected, guess, pickedCell, jump, onPick, onPickCell }) => {
  const { ref, box } = useBox();
  const canvasRef = useRef(null);
  const placed = useMemo(() => items.map((it) => ({ ...it, cell: cellOf(it) })), [items]);
  // Start close up around your own pixel (the whole 240 x 240 board is one zoom-out away).
  const [center, setCenter] = useState(() => {
    const me = items.find((it) => it.kind === "me");
    return me ? cellOf(me) : null;
  });
  const [zi, setZi] = useState(ZOOM_START);
  const [seen, setSeen] = useState(loadSeen);
  const v = useMemo(() => geometry(box, center, zi), [box, center, zi]);
  const spots = useMemo(() => layout(placed, v), [placed, v]);
  const lit = useMemo(() => new Set(placed.map((it) => blockOf(it.cell, v))), [placed, v]);

  const seenTiles = useMemo(() => new Set(seen.map((c) => blockOf(c, v))), [seen, v]);
  const [trail, setTrail] = useState(null);
  useEffect(() => {
    let live = true;
    const ask = () => api.conciergeTrailMap().then((d) => live && setTrail(d)).catch(() => {});
    ask();
    const t = setInterval(ask, 300000);
    return () => { live = false; clearInterval(t); };
  }, []);
  // youngest age per drawn block (in the zoomed-in view a block holds many squares)
  const trailBlocks = useMemo(() => {
    const m = new Map();
    if (!trail) return m;
    trail.cells.forEach((c, i) => {
      const b = blockOf(c, v);
      const old = m.get(b);
      if (old === undefined || trail.ages[i] < old) m.set(b, trail.ages[i]);
    });
    return m;
  }, [trail, v]);
  const fullBoard = useMemo(() => (v.full ? boardImage(v, seenTiles) : null), [v, seenTiles]);

  useEffect(() => {
    if (jump) setCenter(jump.cell);
  }, [jump]);

  useEffect(() => {
    if (center === null) return;
    setSeen((old) => {
      if (old.includes(center)) return old;
      const next = [...old, center].slice(-3000);
      localStorage.setItem("picsel_seen", JSON.stringify(next));
      return next;
    });
  }, [center]);

  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !box.w) return undefined;
    const dpr = window.devicePixelRatio || 1;
    cv.width = Math.round(box.w * dpr);
    cv.height = Math.round(box.h * dpr);
    const ctx = cv.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const draw = (tick) => {
      ctx.clearRect(0, 0, box.w, box.h);
      ctx.fillStyle = NAVY;
      ctx.fillRect(0, 0, box.w, box.h);
      if (fullBoard) {
        // Device-pixel space: no smoothing, every square lands on whole pixels.
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.imageSmoothingEnabled = false;
        const bx = Math.round(v.ox * v.dpr);
        const by = Math.round(v.oy * v.dpr);
        ctx.drawImage(fullBoard, bx, by);
        if (trail) {
          const dotT = v.cd >= 2 ? v.cd - 1 : v.cd;
          trail.cells.forEach((c, i) => {
            const st = trailStyle(trail.ages[i]);
            if (!st) return;
            const tx = bx + (c % N) * v.cd;
            const ty = by + Math.floor(c / N) * v.cd;
            ctx.fillStyle = st[1];
            if (trail.ages[i] < 1440) {
              ctx.globalAlpha = 0.22 * st[2];
              ctx.fillRect(tx - v.cd, ty - v.cd, dotT + 2 * v.cd, dotT + 2 * v.cd);
            }
            ctx.globalAlpha = st[2];
            ctx.fillRect(tx, ty, dotT, dotT);
          });
          ctx.globalAlpha = 1;
        }
        const dot = v.cd >= 2 ? v.cd - 1 : v.cd;
        placed.forEach((it) => {
          const px = bx + (it.cell % N) * v.cd;
          const py = by + Math.floor(it.cell / N) * v.cd;
          // Neon: each light glows around its square.
          const col = dotColor(it, tick % 2 === 1);
          const g = v.cd;
          ctx.fillStyle = col;
          ctx.globalAlpha = 0.18;
          ctx.fillRect(px - 2 * g, py - 2 * g, dot + 4 * g, dot + 4 * g);
          ctx.globalAlpha = 0.4;
          ctx.fillRect(px - g, py - g, dot + 2 * g, dot + 2 * g);
          ctx.globalAlpha = 1;
          ctx.fillRect(px, py, dot, dot);
          if (it.kind === "me") {
            // Own pixel: a ring in its own light colour so it can be found among the lights.
            ctx.strokeStyle = lightColor(it.light);
            ctx.lineWidth = Math.max(1, Math.round(v.dpr));
            ctx.strokeRect(px - 2 * ctx.lineWidth + 0.5, py - 2 * ctx.lineWidth + 0.5, dot + 4 * ctx.lineWidth - 1, dot + 4 * ctx.lineWidth - 1);
          }
        });
        ctx.restore();
        spots.forEach(({ it, x, y, s }) => {
          if (it.key !== selected) return;
          ctx.strokeStyle = PAPER;
          ctx.lineWidth = 1;
          ctx.strokeRect(x - 3, y - 3, s + 6, s + 6);
        });
        frame(ctx, v, guess, PAPER, [3, 3]);
        frame(ctx, v, pickedCell, PAPER, []);
        drawLabels(ctx, box, v);
        return;
      }
      drawBoard(ctx, box, v, tilesFor(Number(css("--hue")) || 0), lit, seenTiles);
      if (trailBlocks.size) {
        const bw = (v.sx * N) / v.cols;
        const bh = (v.sy * N) / v.rows;
        trailBlocks.forEach((age, b) => {
          const st = trailStyle(age);
          if (!st) return;
          ctx.globalAlpha = 0.55 * st[2];
          ctx.fillStyle = st[1];
          ctx.fillRect(Math.round(v.ox + (b % v.cols) * bw), Math.round(v.oy + Math.floor(b / v.cols) * bh), Math.round(bw), Math.round(bh));
        });
        ctx.globalAlpha = 1;
      }
      spots.forEach(({ it, x, y, s }) => {
        drawItem(ctx, it, x, y, s, tick % 2 === 1, MARK);
        if (it.key === selected) {
          ctx.strokeStyle = PAPER;
          ctx.lineWidth = 2;
          ctx.strokeRect(x - 3, y - 3, s + 6, s + 6);
        }
      });
      frame(ctx, v, guess, PAPER, [3, 3]);
      frame(ctx, v, pickedCell, PAPER, []);
      drawLabels(ctx, box, v);
    };
    let tick = 0;
    draw(tick);
    const t = setInterval(() => draw(++tick), 450);
    return () => clearInterval(t);
  }, [box, spots, placed, selected, guess, pickedCell, v, lit, seenTiles, fullBoard, trail, trailBlocks]);

  const pick = (e) => {
    const r = canvasRef.current.getBoundingClientRect();
    const px = e.clientX - r.left;
    const py = e.clientY - r.top;
    const clamp = (n) => Math.max(0, Math.min(N - 1, n));
    const x = clamp(Math.floor((px - v.ox) / v.sx));
    const y = clamp(Math.floor((py - v.oy) / v.sy));
    if (center === null) {
      let best = null;
      let bestD = 12;
      spots.forEach(({ it, x: sx, y: sy, s }) => {
        const d = Math.max(Math.abs(sx + s / 2 - px), Math.abs(sy + s / 2 - py));
        if (d < bestD) {
          bestD = d;
          best = it;
        }
      });
      setZi(ZOOM_START);
      setCenter(best ? best.cell : y * N + x);
      return;
    }
    const hit = placed.find((it) => it.cell === y * N + x);
    if (hit) {
      onPick(hit.key);
      return;
    }
    setCenter(y * N + x);
    onPickCell(y * N + x);
  };

  const zoomIn = () => setZi((z) => Math.min(ZOOMS.length - 1, z + 1));
  const zoomToMe = () => {
    const me = placed.find((it) => it.kind === "me");
    setZi(ZOOM_START);
    setCenter(me ? me.cell : Math.floor(N / 2) * N + Math.floor(N / 2));
  };
  const zoomOut = () => {
    if (zi > 0) {
      setZi(zi - 1);
      return;
    }
    setCenter(null);
    onPick(null);
  };
  // Two-finger pinch: each 25 % change in finger distance is one zoom step. Pinching open on
  // the whole board opens the zoom where the fingers are.
  const pinch = useRef(null);
  const fingers = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  // One-finger drag moves the view: every full square of finger travel moves the centre one square.
  const drag = useRef(null);
  const touchStart = (e) => {
    if (e.touches.length === 2) {
      pinch.current = { d: fingers(e.touches), used: false };
      drag.current = null;
    } else if (e.touches.length === 1) {
      drag.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, moved: false };
    }
  };
  const touchMove = (e) => {
    const g = drag.current;
    if (g && e.touches.length === 1 && center !== null) {
      const z = ZOOMS[zi];
      const dx = Math.trunc((e.touches[0].clientX - g.x) / z);
      const dy = Math.trunc((e.touches[0].clientY - g.y) / z);
      if (dx || dy) {
        g.x += dx * z;
        g.y += dy * z;
        g.moved = true;
        const clamp = (n) => Math.max(0, Math.min(N - 1, n));
        setCenter((c) => clamp(Math.floor(c / N) - dy) * N + clamp((c % N) - dx));
      }
      return;
    }
    const p = pinch.current;
    if (!p || e.touches.length !== 2) return;
    const r = fingers(e.touches) / p.d;
    if (r < 1.25 && r > 0.8) return;
    p.d = fingers(e.touches);
    p.used = true;
    if (r >= 1.25) {
      if (center === null) {
        const rect = canvasRef.current.getBoundingClientRect();
        const mx = (e.touches[0].clientX + e.touches[1].clientX) / 2 - rect.left;
        const my = (e.touches[0].clientY + e.touches[1].clientY) / 2 - rect.top;
        const clamp = (n) => Math.max(0, Math.min(N - 1, n));
        setZi(ZOOM_START);
        setCenter(clamp(Math.floor((my - v.oy) / v.sy)) * N + clamp(Math.floor((mx - v.ox) / v.sx)));
      } else zoomIn();
    } else if (center !== null) zoomOut();
  };
  const touchEnd = (e) => {
    if (drag.current?.moved && e.touches.length === 0) {
      // Swallow the click that follows a drag, so it doesn't also pick a square.
      pinch.current = { block: Date.now(), used: true };
      drag.current = null;
      return;
    }
    if (e.touches.length === 0) drag.current = null;
    if (e.touches.length < 2 && pinch.current) {
      // Swallow the click that follows a pinch, so it doesn't also pick a square.
      if (pinch.current.used) pinch.current.block = Date.now();
      else pinch.current = null;
    }
  };
  const pickUnlessPinched = (e) => {
    if (pinch.current?.block && Date.now() - pinch.current.block < 500) {
      pinch.current = null;
      return;
    }
    pinch.current = null;
    pick(e);
  };
  const wheel = (e) => {
    if (center === null) return;
    if (e.deltaY < 0) zoomIn();
    else zoomOut();
  };

  return (
    <div className="room-fill" ref={ref} data-testid="lobby-room">
      <canvas ref={canvasRef} className="world" style={{ width: box.w, height: box.h }} onClick={pickUnlessPinched} onWheel={wheel}
        onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd}
        data-zoomed={center !== null} data-testid="pixel-world" />
      {(
        <div className="zoom-btns">
          <button className="icon-btn" onClick={center === null ? zoomToMe : zoomIn} disabled={center !== null && zi === ZOOMS.length - 1} aria-label="Lähennä" data-testid="zoom-in-button">
            <ZoomIn size={20} />
          </button>
          <button className="icon-btn" onClick={zoomOut} disabled={center === null} aria-label="Loitonna" data-testid="zoom-out-button">
            <ZoomOut size={20} />
          </button>
        </div>
      )}
      <ul className="sr-only">
        {placed.map((it) => (
          <li key={it.key}>
            <button onClick={() => { setCenter(it.cell); onPick(it.key); }} data-testid={it.testId}>{it.label}</button>
          </li>
        ))}
      </ul>
    </div>
  );
};
