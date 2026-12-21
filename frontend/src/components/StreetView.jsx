import { useEffect, useMemo, useRef, useState } from "react";
import { LIGHTS } from "./Light";
import { cellOf, squareName } from "./PixelWorld";

// The world outside the pixels. Every square of the board is a building (or an empty lot) and the
// gaps between squares are straight streets. Zooming out of a room lands you on the street in front
// of that pixel; zooming further out rises over the roofs to a bird's eye view and finally the map.
const N = 240;
const B = 8; // building footprint (same as the room floor: 8 x 8)
const S = 6; // street width
const P = B + S; // one block = building + street
const BH = 9; // building height (same as the room)
const FIG_H = 0.5; // stick figure height: small on purpose, so the buildings feel huge (was 0.9, before that 1.8)
const EYE = FIG_H * 0.37; // eye height follows the figure
const FLAME_H = 45; // the concierge's flame stands this tall above its roof
const FLAME_BASE = 3; // half of the width of its pyramid base
const FLAME_STRANDS_MAX = 400; // one column per person, drawn up to this many
const FLAME_COL = 0.7; // widest distance between two columns
const NEAR = 0.15;
// Preview of a full world (?taynna=1): about 3/4 of the empty cubes drawn as claimed, glowing in their own colour.
import { toast } from "sonner";
import { isUni, setUni } from "../lib/uni";
import { conciergeMood } from "../lib/conciergeMood";
import { api } from "../lib/api";
const TAYNNA = typeof window !== "undefined" && /[?&]taynna=1/.test(window.location.search);
// 100 dim ghost levels when the dream is on (switched on at the concierge); ?tasot=N is a developer override.
const readLevels = () => {
  if (typeof window === "undefined") return 1;
  const m = /[?&]tasot=(\d+)/.exec(window.location.search);
  if (m) return Math.max(1, Math.min(100, Number(m[1])));
  return isUni() ? 100 : 1;
};
const DEMO_COLORS = ["#ff2e88", "#2de2e6", "#9d4edd", "#ff8c42", "#ffd23f", "#7dff9a"];
const strHash = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619); return h >>> 0; };
const cellHash = (cell) => Math.imul(cell + 1, 2654435761) >>> 0;
// Every level is the same world in size and colours; only which cubes are claimed differs.
const demoColor = (cell, level, on) => {
  const h = cellHash(cell + level * 100003);
  return on && h % 100 < 75 ? DEMO_COLORS[(h >>> 8) % DEMO_COLORS.length] : null;
};
// Zoom-out stages: camera height, how far behind you it sits, how far down it looks, how many
// blocks around you are drawn.
const ALT = [
  { h: EYE, back: 1.6, pitch: 0.12, r: 4, fov: 0.62 },
  // Play view, bird's eye like VOID: camera above the roofs (BH 9) behind the figure, looking steeply down so the figure stays in sight.
  { h: 11, back: 8, pitch: -0.9, r: 6, fov: 0.62 },
  { h: 34, back: 30, pitch: -0.85, r: 9, fov: 0.5 },
  { h: 46, back: 40, pitch: -0.9, r: 12, fov: 0.45 },
  { h: 70, back: 58, pitch: -0.95, r: 14, fov: 0.4 },
  { h: 170, back: 95, pitch: -1.15, r: 20, fov: 0.33 },
];
export const STREET_TOP = ALT.length - 1;
const PLAY_YAW = Math.PI / 4; // the play view looks from a corner, not straight along the street
const PLAY_ALT = 1; // the stage you play in: the bird's-eye view with the figure in sight

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const lerp = (a, b, t) => a + (b - a) * t;
const colOf = (cell) => cell % N;
const rowOf = (cell) => Math.floor(cell / N);

// You stand in front of a pixel's door: on the street below it (south), facing north.
export const doorOf = (cell) => ({ x: colOf(cell) * P + B / 2, z: rowOf(cell) * P + B + S / 2 });
const lineX = (x) => Math.round((x - B - S / 2) / P) * P + B + S / 2;
const lineZ = (z) => Math.round((z - B - S / 2) / P) * P + B + S / 2;
const clampW = (v) => Math.max(-S / 2, Math.min(N * P - S / 2, v));
// Snap a ground point onto the nearest street centre line.
const snap = (x, z) => {
  const lx = lineX(x);
  const lz = lineZ(z);
  return Math.abs(x - lx) < Math.abs(z - lz) ? { x: clampW(lx), z: clampW(z) } : { x: clampW(x), z: clampW(lz) };
};
const onV = (p) => Math.abs(p.x - lineX(p.x)) < 0.01;
const onH = (p) => Math.abs(p.z - lineZ(p.z)) < 0.01;
// Walk along the streets only: a path of straight legs from a to b, turning at crossings.
const route = (a, b) => {
  if ((onV(a) && onV(b) && Math.abs(a.x - b.x) < 0.01) || (onH(a) && onH(b) && Math.abs(a.z - b.z) < 0.01)) return [b];
  if (onV(a) && onH(b)) return [{ x: a.x, z: b.z }, b];
  if (onH(a) && onV(b)) return [{ x: b.x, z: a.z }, b];
  if (onV(a)) {
    const z = lineZ((a.z + b.z) / 2);
    return [{ x: a.x, z }, { x: b.x, z }, b];
  }
  const x = lineX((a.x + b.x) / 2);
  return [{ x, z: a.z }, { x, z: b.z }, b];
};

const camera = ({ W, H }, pos, yaw, alt) => {
  const i = Math.min(ALT.length - 2, Math.floor(alt));
  const t = alt - i;
  const st = {
    h: lerp(ALT[i].h, ALT[i + 1].h, t), back: lerp(ALT[i].back, ALT[i + 1].back, t), pitch: lerp(ALT[i].pitch, ALT[i + 1].pitch, t),
    r: Math.round(lerp(ALT[i].r, ALT[i + 1].r, t)), fov: lerp(ALT[i].fov, ALT[i + 1].fov, t),
  };
  const dir = [Math.sin(yaw), 0, -Math.cos(yaw)];
  const CAM = [pos.x - dir[0] * st.back, st.h, pos.z - dir[2] * st.back];
  const fwd = [dir[0] * Math.cos(st.pitch), Math.sin(st.pitch), dir[2] * Math.cos(st.pitch)];
  const right = [Math.cos(yaw), 0, Math.sin(yaw)];
  const up = [right[1] * fwd[2] - right[2] * fwd[1], right[2] * fwd[0] - right[0] * fwd[2], right[0] * fwd[1] - right[1] * fwd[0]];
  const f = Math.min(W, H * 0.8) * st.fov;
  const cy = H * 0.56;
  const toCam = (p) => {
    const d = sub(p, CAM);
    return [dot(d, right), dot(d, up), dot(d, fwd)];
  };
  const toScreen = (c) => [W / 2 + (f * c[0]) / c[2], cy - (f * c[1]) / c[2]];
  const ground = (sx, sy) => {
    const a = (sx - W / 2) / f;
    const b = (cy - sy) / f;
    const d = [0, 1, 2].map((k) => fwd[k] + right[k] * a + up[k] * b);
    if (d[1] >= -1e-6) return null;
    const k = -CAM[1] / d[1];
    return { x: CAM[0] + d[0] * k, z: CAM[2] + d[2] * k };
  };
  return { CAM, st, f, toCam, toScreen, ground };
};

const clip = (cam, pts3) => {
  const c = pts3.map(cam.toCam);
  const out = [];
  for (let i = 0; i < c.length; i++) {
    const a = c[i];
    const b = c[(i + 1) % c.length];
    if (a[2] >= NEAR) out.push(a);
    if ((a[2] >= NEAR) !== (b[2] >= NEAR)) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
    }
  }
  return out.length > 2 ? out.map(cam.toScreen).map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ") : null;
};

// A building's faces that look at the camera (a box never hides its own faces from itself).
const boxFaces = (cam, x0, z0, h) => {
  const x1 = x0 + B;
  const z1 = z0 + B;
  const [cx, , cz] = cam.CAM;
  const faces = [];
  if (cam.CAM[1] > h) faces.push({ side: "top", pts: [[x0, h, z0], [x1, h, z0], [x1, h, z1], [x0, h, z1]] });
  if (cz > z1) faces.push({ side: "s", pts: [[x0, 0, z1], [x1, 0, z1], [x1, h, z1], [x0, h, z1]] });
  if (cz < z0) faces.push({ side: "n", pts: [[x1, 0, z0], [x0, 0, z0], [x0, h, z0], [x1, h, z0]] });
  if (cx > x1) faces.push({ side: "e", pts: [[x1, 0, z1], [x1, 0, z0], [x1, h, z0], [x1, h, z1]] });
  if (cx < x0) faces.push({ side: "w", pts: [[x0, 0, z0], [x0, 0, z1], [x0, h, z1], [x0, h, z0]] });
  return faces;
};

// Any box: footprint x0..x0+w, z0..z0+d, from height y0 to y1 (faces seen from the camera only).
const boxAt = (cam, x0, z0, w, d, y0, y1) => {
  const x1 = x0 + w;
  const z1 = z0 + d;
  const [cx, cy, cz] = cam.CAM;
  const faces = [];
  if (cy > y1) faces.push({ side: "top", pts: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]] });
  if (cz > z1) faces.push({ side: "s", pts: [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]] });
  if (cz < z0) faces.push({ side: "n", pts: [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]] });
  if (cx > x1) faces.push({ side: "e", pts: [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]] });
  if (cx < x0) faces.push({ side: "w", pts: [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]] });
  return faces;
};

// Kasa: the pixels a player has dug up, heaped in the middle of their own cube's roof. One pixel is a
// 1 x 1 x 1 cube, a layer holds KASA_W x KASA_W of them, and the heap grows upwards layer by layer.
// Drawn as at most three boxes: the full layers, the full rows of the top layer, and the last part row.
const KASA_W = 4;
const heapBoxes = (n, bx, bz, y) => {
  const x0 = bx + (B - KASA_W) / 2;
  const z0 = bz + (B - KASA_W) / 2;
  const per = KASA_W * KASA_W;
  const out = [];
  const full = Math.floor(n / per);
  if (full) out.push({ x: x0, z: z0, w: KASA_W, d: KASA_W, y0: y, y1: y + full });
  const rest = n % per;
  const top = y + full;
  const rows = Math.floor(rest / KASA_W);
  if (rows) out.push({ x: x0, z: z0 + KASA_W - rows, w: KASA_W, d: rows, y0: top, y1: top + 1 });
  const last = rest % KASA_W;
  if (last) out.push({ x: x0, z: z0 + KASA_W - rows - 1, w: last, d: 1, y0: top, y1: top + 1 });
  return out;
};

const useScreen = () => {
  const get = () => ({ W: window.innerWidth, H: window.innerHeight });
  const [s, setS] = useState(get);
  useEffect(() => {
    const on = () => setS(get());
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return s;
};

// A pile grows the city upwards: one floor per member, a block of flats owned by its bottom member.
// The concierge is a jet: one smooth shaft per wall with no cross lines, growing lighter the higher it
// goes. It reaches exactly as high as the tallest cube in the world, showing how high someone already
// is; while nobody is above one floor, nothing rises above the concierge's own cube. Below the ground it
// mirrors it: it reaches the deepest point anyone has dug (it.dug = floors dug down), lighter the deeper. Its colour is the
// concierge's current temperament (see lib/conciergeMood).
// Floors a pixel has dug below the ground (digging fills this in; 0 until then).
const dugOf = (it) => Math.max(0, Number(it?.dug) || 0);
// Mix two #rrggbb colours: t = 0 gives a, t = 1 gives b.
const mixHex = (a, b, t) => `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("")}`;
const JET_WALLS = [[0, 0, B, 0], [B, 0, B, B], [B, B, 0, B], [0, B, 0, 0]];
const heightOf = (it) => (it?.kind === "concierge" ? BH : BH * floorsOf(it));
// Burnt rubber: where the concierge drove in the last week, painted on the road like tyre marks.
// Between two neighbouring squares it follows the streets (along the street under the building, then across
// by the street on the east side). Newest marks glow hot, older ones char black and fade over a week; the oldest then vanishes.
const doorPt = (cell) => [colOf(cell) * P + B / 2, rowOf(cell) * P + B + S / 2];
const trailSegments = (trail) => {
  const segs = [];
  let prev = null;
  for (const e of trail) {
    if (!e) { prev = null; continue; }
    const [cell, age] = e;
    if (prev) {
      const [a, b] = [prev[0], cell];
      const da = doorPt(a);
      const db = doorPt(b);
      let pts = [da, db];
      if (rowOf(a) !== rowOf(b)) {
        const xs = Math.min(colOf(a), colOf(b)) * P + B + S / 2;
        pts = [da, [xs, da[1]], [xs, db[1]], db];
      }
      for (let i = 0; i + 1 < pts.length; i++) {
        if (pts[i][0] !== pts[i + 1][0] || pts[i][1] !== pts[i + 1][1]) segs.push({ p: pts[i], q: pts[i + 1], age });
      }
    }
    prev = e;
  }
  return segs;
};
// Age bins (minutes): fill colour, opacity, whether it still glows.
const RUBBER = [
  { to: 60, fill: "#ff7a2a", op: 0.95, hot: true },
  { to: 240, fill: "#4a160e", op: 0.92 },
  { to: 720, fill: "#1c0f0f", op: 0.85 },
  { to: 1440, fill: "#151010", op: 0.7 },
  { to: 4320, fill: "#151010", op: 0.45 },
  { to: 10080, fill: "#151010", op: 0.22 },
];
const floorsOf = (it) => (it?.kind === "pile" ? Math.max(1, it.count || 1) : Math.max(1, it?.storeys || 1));
const KIND_COLOR = { pile: "#ffd23f", concierge: "#2de2e6", public: "#fff0fb" };

export const StreetView = ({ items, meId, startCell, onEnter, onMap, onClose }) => {
  const scr = useScreen();
  const [pos, setPos] = useState(() => doorOf(startCell));
  const [yaw, setYaw] = useState(PLAY_YAW);
  const [alt, setAlt] = useState(PLAY_ALT);
  const [level, setLevel] = useState(1);
  const [trail, setTrail] = useState([]);
  const [LEVELS, setLevels] = useState(readLevels);
  const toggleUni = (e) => {
    e.stopPropagation();
    const on = !isUni();
    setUni(on);
    setLevels(on ? 100 : 1);
    setLevel(1);
    toast(on ? "Uni päällä: himmeät unikerrokset ilmestyvät" : "Uni pois");
  };
  // Fake claimed cubes on the current level only in developer previews; the dream (UNI) shows only the dim ghost levels.
  const demoOn = TAYNNA || (typeof window !== "undefined" && /[?&]tasot=/.test(window.location.search));
  const altGoal = useRef(PLAY_ALT);
  const walk = useRef(null);
  const drag = useRef(null);
  const pinch = useRef(null);

  // Which pixel stands on which square.
  const byCell = useMemo(() => {
    const m = new Map();
    for (const it of items) m.set(cellOf(it), it);
    return m;
  }, [items]);

  // The jet reaches the top of the tallest cube anywhere in the world.
  const jetTop = useMemo(() => Math.max(BH, ...items.filter((i) => i.kind !== "concierge").map(heightOf)), [items]);
  // ...and down to the deepest point anyone has dug.
  const jetBottom = useMemo(() => -BH * Math.max(0, ...items.map(dugOf)), [items]);

  // One animation loop moves the walker along its route and eases the camera height.
  useEffect(() => {
    let raf;
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      setAlt((a) => (Math.abs(altGoal.current - a) < 0.005 ? altGoal.current : a + (altGoal.current - a) * Math.min(1, dt * 7)));
      const w = walk.current;
      if (w && w.legs.length) {
        setPos((p) => {
          const to = w.legs[0];
          const d = Math.hypot(to.x - p.x, to.z - p.z);
          const step = 14 * dt;
          if (d <= step) {
            w.legs.shift();
            return { x: to.x, z: to.z };
          }
          return { x: p.x + ((to.x - p.x) / d) * step, z: p.z + ((to.z - p.z) / d) * step };
        });
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const cam = camera(scr, pos, yaw, alt);
  const here = { c: Math.floor(pos.x / P), r: Math.floor(pos.z / P) };
  // The route near you: asked again when you have walked a few blocks or after two minutes.
  const trailKey = `${Math.floor(here.c / 4)}:${Math.floor(here.r / 4)}`;
  useEffect(() => {
    let live = true;
    const [kc, kr] = trailKey.split(":").map(Number);
    const ask = () => api.conciergeTrail((kr * 4 + 2) * N + kc * 4 + 2).then((d) => live && setTrail(d.trail || [])).catch(() => {});
    ask();
    const t = setInterval(ask, 120000);
    return () => { live = false; clearInterval(t); };
  }, [trailKey]);
  const rubber = useMemo(() => trailSegments(trail), [trail]);

  const zoomTo = (g) => {
    if (g > STREET_TOP) {
      onMap(nearestCell());
      return;
    }
    altGoal.current = Math.max(0, g);
  };
  // The square whose door you stand at (or the closest one).
  const nearestCell = () => {
    const c = Math.max(0, Math.min(N - 1, Math.floor(pos.x / P)));
    const r = Math.max(0, Math.min(N - 1, Math.round((pos.z - B - S / 2) / P)));
    return r * N + c;
  };
  const zoomIn = () => {
    if (altGoal.current > 0) {
      zoomTo(Math.ceil(altGoal.current) - 1);
      return;
    }
    // At street level, zooming in walks you in through the door in front of you.
    const cell = nearestCell();
    const it = byCell.get(cell);
    const d = doorOf(cell);
    if (it && Math.hypot(d.x - pos.x, d.z - pos.z) < 3) onEnter(it);
  };
  const zoomOut = () => zoomTo(Math.floor(altGoal.current + 0.001) + 1);
  // Jump to street level a few squares from the concierge, looking at its pillar.
  const toConcierge = () => {
    const con = items.find((i) => i.kind === "concierge");
    if (!con) return;
    const c = cellOf(con);
    const col = c % N;
    const row = Math.floor(c / N);
    const south = row + 3 < N;
    const near = (south ? row + 3 : row - 3) * N + col;
    walk.current = null;
    setPos(doorOf(near));
    setYaw((south ? 0 : Math.PI) + PLAY_YAW);
    altGoal.current = PLAY_ALT;
    setAlt(PLAY_ALT);
  };

  const goTo = (p) => {
    const t = snap(p.x, p.z);
    walk.current = { legs: route(snap(pos.x, pos.z), t) };
  };

  // Drag turns you around; a short tap walks or opens a door.
  const down = (e) => {
    drag.current = { x: e.clientX, y: e.clientY, yaw, moved: false };
  };
  const move = (e) => {
    const d = drag.current;
    if (!d || pinch.current) return;
    const dx = e.clientX - d.x;
    if (Math.abs(dx) > 6 || Math.abs(e.clientY - d.y) > 6) d.moved = true;
    if (d.moved) setYaw(d.yaw - dx * 0.006);
  };
  const up = () => {
    setTimeout(() => {
      drag.current = null;
    }, 0);
  };
  const tapped = () => !drag.current?.moved;
  const tapGround = (e) => {
    if (!tapped()) return;
    const r = e.currentTarget.ownerSVGElement?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
    const g = cam.ground(e.clientX - r.left, e.clientY - r.top);
    if (g) goTo(g);
  };
  const tapBuilding = (cell, it) => (e) => {
    e.stopPropagation();
    if (!tapped()) return;
    const d = doorOf(cell);
    if (Math.hypot(d.x - pos.x, d.z - pos.z) < 3 || alt > 1.5) {
      if (it) onEnter(it);
      return;
    }
    goTo(d);
  };
  const wheel = (e) => (e.deltaY > 0 ? zoomOut() : zoomIn());
  const fingers = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const touchStart = (e) => {
    if (e.touches.length === 2) pinch.current = { d: fingers(e.touches), done: false };
  };
  const touchMove = (e) => {
    const p = pinch.current;
    if (!p || e.touches.length !== 2 || p.done) return;
    const k = fingers(e.touches) / p.d;
    if (k < 0.8) {
      p.done = true;
      zoomOut();
    } else if (k > 1.25) {
      p.done = true;
      zoomIn();
    }
  };
  const touchEnd = (e) => {
    if (e.touches.length < 2) pinch.current = null;
  };

  // Everything in reach, drawn far to near.
  const R = cam.st.r;
  const blocks = [];
  for (let r = here.r - R; r <= here.r + R; r++) {
    if (r < 0 || r >= N) continue;
    for (let c = here.c - R; c <= here.c + R; c++) {
      if (c < 0 || c >= N) continue;
      const cell = r * N + c;
      const it = byCell.get(cell);
      const x0 = c * P;
      const z0 = r * P;
      const cc = cam.toCam([x0 + B / 2, BH / 2, z0 + B / 2]);
      if (cc[2] < -B * 1.5) continue;
      blocks.push({ cell, it, x0, z0, depth: Math.hypot(...cc) });
    }
  }
  blocks.sort((a, b) => b.depth - a.depth);

  const span = [(here.c - R - 1) * P, (here.c + R + 2) * P, (here.r - R - 1) * P, (here.r + R + 2) * P];
  const ground = clip(cam, [[span[0], 0, span[2]], [span[1], 0, span[2]], [span[1], 0, span[3]], [span[0], 0, span[3]]]);
  const seg = ([p, q]) => {
    let a = cam.toCam(p);
    let b = cam.toCam(q);
    if (a[2] < NEAR && b[2] < NEAR) return null;
    if (a[2] < NEAR) a = a.map((v, i) => v + (b[i] - v) * ((NEAR - a[2]) / (b[2] - a[2])));
    if (b[2] < NEAR) b = b.map((v, i) => v + (a[i] - v) * ((NEAR - b[2]) / (a[2] - b[2])));
    const [x1, y1] = cam.toScreen(a);
    const [x2, y2] = cam.toScreen(b);
    return { x1, y1, x2, y2 };
  };

  const colorOf = (it) => (it.kind === "me" || it.kind === "player" ? (LIGHTS[it.light] || LIGHTS.green).color
    : it.kind === "concierge" ? conciergeMood(it.mood).color : KIND_COLOR[it.kind] || "#ff2e88");
  // Screen-space endpoints for the jet's gradient: the pillar's axis from its base upwards (or downwards).
  const jetAxis = (x0, z0, y0, y1) => {
    let a = cam.toCam([x0 + B / 2, y0, z0 + B / 2]);
    let b = cam.toCam([x0 + B / 2, y1, z0 + B / 2]);
    if (a[2] < NEAR && b[2] < NEAR) return null;
    if (a[2] < NEAR) a = a.map((v, i) => v + (b[i] - v) * ((NEAR - a[2]) / (b[2] - a[2])));
    if (b[2] < NEAR) b = b.map((v, i) => v + (a[i] - v) * ((NEAR - b[2]) / (a[2] - b[2])));
    const [x1, y1s] = cam.toScreen(a);
    const [x2, y2s] = cam.toScreen(b);
    return { x1, y1: y1s, x2, y2: y2s };
  };
  const meFig = (() => {
    if (alt < 0.3) return null;
    const a = cam.toCam([pos.x, 0, pos.z]);
    const b = cam.toCam([pos.x, FIG_H, pos.z]);
    if (a[2] < NEAR || b[2] < NEAR) return null;
    const [x1, y1] = cam.toScreen(a);
    const [x2, y2] = cam.toScreen(b);
    return { x1, y1, x2, y2, hr: Math.max(2, (y1 - y2) * 0.18) };
  })();
  const sq = squareName(nearestCell());

  return (
    <section className="street" data-testid="street-view" aria-label={`Kadulla ruudun ${sq} kohdalla`}>
      <svg className="street-svg" viewBox={`0 0 ${scr.W} ${scr.H}`} onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={up} onWheel={wheel} onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd}
        data-testid="street-svg">
        <defs>
          <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#07010f" />
            <stop offset="1" stopColor="#3a1050" />
          </linearGradient>
        </defs>
        <rect width={scr.W} height={scr.H} fill="url(#sky)" />
        {ground && <polygon points={ground} className="street-ground" onClick={tapGround} data-testid="street-ground" />}
        {RUBBER.map((bin, bi) => {
          const lo = bi ? RUBBER[bi - 1].to : 0;
          let d = "";
          for (const sg of rubber) {
            if (sg.age < lo || sg.age >= bin.to) continue;
            const horiz = sg.p[1] === sg.q[1]; // runs along x
            for (const off of [-0.55, 0.55]) {
              const w = 0.13;
              const q = horiz
                ? [[Math.min(sg.p[0], sg.q[0]) - w, 0.02, sg.p[1] + off - w], [Math.max(sg.p[0], sg.q[0]) + w, 0.02, sg.p[1] + off - w], [Math.max(sg.p[0], sg.q[0]) + w, 0.02, sg.p[1] + off + w], [Math.min(sg.p[0], sg.q[0]) - w, 0.02, sg.p[1] + off + w]]
                : [[sg.p[0] + off - w, 0.02, Math.min(sg.p[1], sg.q[1]) - w], [sg.p[0] + off + w, 0.02, Math.min(sg.p[1], sg.q[1]) - w], [sg.p[0] + off + w, 0.02, Math.max(sg.p[1], sg.q[1]) + w], [sg.p[0] + off - w, 0.02, Math.max(sg.p[1], sg.q[1]) + w]];
              if (Math.abs(q[0][0] - pos.x) > (R + 2) * P || Math.abs(q[0][2] - pos.z) > (R + 2) * P) continue;
              const pts = clip(cam, q);
              if (pts) d += `M${pts.replace(/ /g, "L")}Z`;
            }
          }
          return d && <path key={bi} d={d} fill={bin.fill} fillOpacity={bin.op} className={bin.hot ? "rubber-hot" : "rubber"} style={{ pointerEvents: "none" }} />;
        })}
        {blocks.map(({ cell, it, x0, z0 }) => {
          if (!it) {
            // Nobody lives here: the cube is only a dim outline.
            const demo = demoColor(cell, level, demoOn);
            return (
              <g key={cell} className={demo ? "street-empty street-demo" : "street-empty"} style={demo ? { "--l": demo } : undefined} onClick={tapGround}>
                {boxFaces(cam, x0, z0, BH).map((fc) => {
                  const pts = clip(cam, fc.pts);
                  return pts && <polygon key={fc.side} points={pts} />;
                })}
              </g>
            );
          }
          const col = colorOf(it);
          const mine = it.kind === "me";
          return (
            <g key={cell} className={`street-bld${mine ? " mine" : ""}`} style={{ "--l": col }} onClick={tapBuilding(cell, it)}
              data-testid={mine ? "street-home" : `street-bld-${it.key}`}>
              {boxFaces(cam, x0, z0, heightOf(it)).map((fc) => {
                const pts = clip(cam, fc.pts);
                return pts && <polygon key={fc.side} points={pts} className={`f-${fc.side}`} />;
              })}
              {it.kind === "concierge" && (() => {
                const up = jetTop > BH && jetAxis(x0, z0, BH, jetTop);
                const dn = jetBottom < 0 && jetAxis(x0, z0, 0, jetBottom);
                const wall = (y0, y1, fill) => JET_WALLS.map(([ax, az, bx, bz], k) => {
                  const pts = clip(cam, [[x0 + ax, y0, z0 + az], [x0 + bx, y0, z0 + bz], [x0 + bx, y1, z0 + bz], [x0 + ax, y1, z0 + az]]);
                  return pts && <polygon key={k} points={pts} fill={fill} />;
                });
                return (
                  <g className="street-jet" data-testid="street-jet">
                    <defs>
                      {up && (
                        <linearGradient id="jet-up" gradientUnits="userSpaceOnUse" {...up}>
                          <stop offset="0" stopColor={col} stopOpacity="0.10" />
                          <stop offset="0.55" stopColor={mixHex(col, "#fff0fb", 0.45)} stopOpacity="0.22" />
                          <stop offset="1" stopColor="#fff0fb" stopOpacity="0.38" />
                        </linearGradient>
                      )}
                      {dn && (
                        <linearGradient id="jet-down" gradientUnits="userSpaceOnUse" {...dn}>
                          <stop offset="0" stopColor={col} stopOpacity="0.10" />
                          <stop offset="0.55" stopColor={mixHex(col, "#fff0fb", 0.45)} stopOpacity="0.22" />
                          <stop offset="1" stopColor="#fff0fb" stopOpacity="0.38" />
                        </linearGradient>
                      )}
                    </defs>
                    {up && wall(BH, jetTop, "url(#jet-up)")}
                    {dn && wall(jetBottom, 0, "url(#jet-down)")}
                  </g>
                );
              })()}
              {it.kind === "concierge" && cam.CAM[2] > z0 + B && (() => {
                // The UNI button sits on the pillar's wall: the dream is switched on only here.
                const zf = z0 + B + 0.02;
                const pts = clip(cam, [[x0 + B / 2 - 1.6, 1.1, zf], [x0 + B / 2 + 1.6, 1.1, zf], [x0 + B / 2 + 1.6, 2.5, zf], [x0 + B / 2 - 1.6, 2.5, zf]]);
                const c = cam.toCam([x0 + B / 2, 1.8, zf]);
                if (!pts || c[2] < NEAR) return null;
                const [sx, sy] = cam.toScreen(c);
                return (
                  <g className={`street-uni${isUni() ? " on" : ""}`} onClick={toggleUni} data-testid="street-uni">
                    <polygon points={pts} />
                    <text x={sx} y={sy} textAnchor="middle" dominantBaseline="middle" style={{ fontSize: Math.max(7, Math.min(16, (cam.f * 1.0) / c[2])) }}>UNI</text>
                  </g>
                );
              })()}
              {it.kind !== "concierge" && floorsOf(it) > 1 && (
                <g className="street-floors">
                  {boxFaces(cam, x0, z0, BH * floorsOf(it)).filter((fc) => fc.side !== "top").flatMap((fc) =>
                    Array.from({ length: floorsOf(it) - 1 }, (_, k) => {
                      const y = BH * (k + 1);
                      const l = seg([[fc.pts[0][0], y, fc.pts[0][2]], [fc.pts[1][0], y, fc.pts[1][2]]]);
                      return l && <line key={`${fc.side}${k}`} {...l} />;
                    }))}
                </g>
              )}
              {it.kind !== "concierge" && it.kasa > 0 && (
                <g className="street-kasa" data-testid={mine ? "street-kasa-me" : undefined}>
                  {heapBoxes(it.kasa, x0, z0, heightOf(it)).flatMap((hb, i) =>
                    boxAt(cam, hb.x, hb.z, hb.w, hb.d, hb.y0, hb.y1).map((fc) => {
                      const pts = clip(cam, fc.pts);
                      return pts && <polygon key={`k${i}${fc.side}`} points={pts} className={`f-${fc.side}`} />;
                    }))}
                </g>
              )}
              {(() => {
                // The door on the south face, where the street meets the pixel.
                if (cam.CAM[2] <= z0 + B) return null;
                const door = clip(cam, [[x0 + B / 2 - 0.6, 0, z0 + B + 0.01], [x0 + B / 2 + 0.6, 0, z0 + B + 0.01],
                  [x0 + B / 2 + 0.6, 1.6, z0 + B + 0.01], [x0 + B / 2 - 0.6, 1.6, z0 + B + 0.01]]);
                return door && <polygon points={door} className="street-door" />;
              })()}
            </g>
          );
        })}
        {LEVELS > 1 && level < LEVELS && alt >= 1.2 && (
          // Dim "ghost" levels stacked above the current one, like layered floor plans: a look at the future.
          <g className="street-ghosts" pointerEvents="none">
            {[1, 2, 3, 5, 8, 13, 21, 34, 55, 89].filter((k) => level + k <= LEVELS).map((k) => {
              const y = BH * (1 + 1.5 * k);
              return (
                <g key={`gh${k}`} style={{ opacity: Math.max(0.05, 0.3 - k * 0.012) }}>
                  {blocks.filter((b) => Math.abs(b.x0 / P - here.c) <= 6 && Math.abs(b.z0 / P - here.r) <= 6).map(({ cell, x0, z0 }) => {
                    const pts = clip(cam, [[x0, y, z0], [x0 + B, y, z0], [x0 + B, y, z0 + B], [x0, y, z0 + B]]);
                    const col = demoColor(cell, level + k, true);
                    return pts && col && <polygon key={cell} points={pts} style={{ "--l": col }} />;
                  })}
                </g>
              );
            })}
          </g>
        )}
        {blocks.filter((b) => b.it?.kind === "concierge").map(({ cell, it, x0, z0 }) => {
          // The concierge's flame: an equaliser. One thin column (a stretched cube) per person; the columns
          // together make a pyramid like a cube's roof and bounce like equaliser bars.
          // Cold at the bottom, hot at the top (a gradient along the height).
          const top = heightOf(it);
          const cx = x0 + B / 2;
          const cz = z0 + B / 2;
          const a = cam.toCam([cx, top, cz]);
          const b = cam.toCam([cx, top + FLAME_H, cz]);
          if (a[2] < NEAR || b[2] < NEAR) return null;
          const [, by] = cam.toScreen(a);
          const [, ty] = cam.toScreen(b);
          if (by - ty < 4) return null;
          const gid = `fg${cell}`;
          // every column belongs to one person: its look comes from the player's id, so it is always the same column
          const ids = (it.people?.length ? [...it.people] : ["-"]).map((k) => [String(k), strHash(String(k))]).sort((m, k) => m[1] - k[1]).slice(0, FLAME_STRANDS_MAX);
          const n = ids.length;
          const g = Math.ceil(Math.sqrt(n));
          const step = Math.min((2 * FLAME_BASE) / g, FLAME_COL); // distance between columns
          const half = (g * step) / 2;
          const slots = [];
          for (let r = 0; r < g; r++) for (let c = 0; c < g; c++) slots.push({ u: (c + 0.5) * step - half, v: (r + 0.5) * step - half });
          // Far away the flame is one cheap pyramid; the single columns show only up close or zoomed in:
          // t is 0 when a column is thinner than 2 px on the screen and 1 when it is 5 px or more.
          const t = Math.max(0, Math.min(1, ((step * 0.8 * cam.f) / a[2] - 2) / 3));
          // the first people stand in the middle, so the flame grows outwards from its centre
          const cols = slots.sort((m, k) => Math.hypot(m.u, m.v) - Math.hypot(k.u, k.v)).slice(0, n).map((sl, i) => {
            const rnd = (cellHash(ids[i][1] + 5) % 1000) / 1000;
            const hgt = FLAME_H * (0.18 + 0.82 * rnd); // uneven: every column has its own height, no roof slope
            const w = step * 0.8;
            const mid = cam.toCam([cx + sl.u, top, cz + sl.v]);
            return { i, id: ids[i][0], seed: ids[i][1], sl, hgt, w, depth: mid[2] };
          }).filter((c) => c.depth >= NEAR).sort((m, k) => k.depth - m.depth);
          return (
            <g key={`fl${cell}`} className="street-flame" data-testid="concierge-flame" data-strands={n}>
              <defs>
                <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1="0" y1={by.toFixed(1)} x2="0" y2={ty.toFixed(1)}>
                  <stop offset="0" stopColor="#1b3fd8" />
                  <stop offset="0.3" stopColor="#7a3cff" />
                  <stop offset="0.55" stopColor="#ff4d1f" />
                  <stop offset="0.8" stopColor="#ffd23f" />
                  <stop offset="1" stopColor="#ffffff" />
                </linearGradient>
              </defs>
              {t < 1 && (
                <path className="eq eq2" opacity={1 - t} fill={`url(#${gid})`} d={cols.map(({ sl, hgt, w }) => {
                  const lo = cam.toCam([cx + sl.u, top, cz + sl.v]);
                  const hi = cam.toCam([cx + sl.u, top + hgt, cz + sl.v]);
                  if (lo[2] < NEAR || hi[2] < NEAR) return "";
                  const [x, y0] = cam.toScreen(lo);
                  const [, y1] = cam.toScreen(hi);
                  const hw = Math.max(0.45, (w * cam.f) / lo[2] / 2);
                  return `M${(x - hw).toFixed(1)} ${y0.toFixed(1)}V${y1.toFixed(1)}H${(x + hw).toFixed(1)}V${y0.toFixed(1)}Z`;
                }).join("")} />
              )}
              {t > 0 && cols.map(({ id, seed, sl, hgt, w }) => (
                <g key={id} className={`eq eq${seed % 5}`} data-player={id} opacity={t}>
                  {boxAt(cam, cx + sl.u - w / 2, cz + sl.v - w / 2, w, w, top, top + hgt).map((fc) => {
                    const pts = clip(cam, fc.pts);
                    return pts && (
                      <g key={fc.side}>
                        <polygon points={pts} fill={`url(#${gid})`} />
                        <polygon points={pts} fill="#000" fillOpacity={{ top: 0, s: 0.12, w: 0.2, e: 0.3, n: 0.38 }[fc.side]} />
                      </g>
                    );
                  })}
                </g>
              ))}
            </g>
          );
        })}
        {blocks.filter((b) => b.it && b.depth < 90).map(({ cell, it, x0, z0, depth }) => {
          const c = cam.toCam([x0 + B / 2, it.kind === "concierge" ? BH + 1 : BH * floorsOf(it) + 1, z0 + B / 2]);
          if (c[2] < NEAR) return null;
          const [x, y] = cam.toScreen(c);
          const size = Math.max(9, Math.min(18, (cam.f * 1.1) / depth));
          return (
            <text key={`t${cell}`} x={x} y={y} textAnchor="middle" className="street-name" style={{ fontSize: size }}>
              {it.kind === "me" ? "KOTI" : it.label}
              {it.kind !== "pile" && floorsOf(it) > 1 && <tspan x={x} dy="1.3em" className="street-owner">{`${floorsOf(it)} krs`}</tspan>}
              {it.kind === "pile" && (
                <tspan x={x} dy="1.3em" className="street-owner">{`${it.count} krs · omistaja ${it.pile?.admin?.name || "?"}`}</tspan>
              )}
            </text>
          );
        })}
        {meFig && (
          <g className="street-me" data-testid="street-me">
            <line x1={meFig.x1} y1={meFig.y1} x2={meFig.x2} y2={meFig.y2 + meFig.hr * 2} />
            <circle cx={meFig.x2} cy={meFig.y2 + meFig.hr} r={meFig.hr} />
          </g>
        )}
      </svg>
      <div className="street-head">
        <button className="px-btn" onClick={onClose} data-testid="street-close">KOTIIN</button>
        <span className="street-where" data-testid="street-where">KATU · {sq}{LEVELS > 1 ? ` · T${level}/${LEVELS}` : ""}</span>
        <button className="px-btn" onClick={() => onMap(nearestCell())} data-testid="street-map">KARTTA</button>
      </div>
      <p className="street-hint">Napauta katua: kävele. Napauta taloa: mene ovelle ja sisään. Raahaa: käänny.</p>
      <div className="room-zoom">
        {LEVELS > 1 && (
          <>
            <button className="px-btn" onClick={() => setLevel((l) => Math.min(LEVELS, l + 1))} disabled={level >= LEVELS} aria-label="Ylempi taso" data-testid="street-level-up">▲</button>
            <button className="px-btn" onClick={() => setLevel((l) => Math.max(1, l - 1))} disabled={level <= 1} aria-label="Alempi taso" data-testid="street-level-down">▼</button>
          </>
        )}
        <button className="px-btn" onClick={zoomIn} aria-label="Lähennä" data-testid="street-zoom-in">+</button>
        <button className="px-btn" onClick={zoomOut} aria-label="Loitonna" data-testid="street-zoom-out">−</button>
        <button className="px-btn" onClick={() => zoomTo(0)} disabled={alt < 0.05} aria-label="Katutasolle" data-testid="street-zoom-street">⤓</button>
        <button className="px-btn" onClick={toConcierge} aria-label="Conciergen luo" data-testid="street-to-concierge">◎</button>
      </div>
    </section>
  );
};
