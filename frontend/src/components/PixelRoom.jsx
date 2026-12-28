import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { FIGURE_H, ITEM_SIZES } from "../lib/photoSprite";
import { WordPotCard } from "./WordPot";
import { PicselDateCard } from "./PicselDate";
import { PhotoCutout } from "./PhotoCutout";
import { LIGHTS, LightPicker } from "./Light";
import { FaceCamera } from "./FaceCamera";
import { DigButton } from "./DigButton";
import { BUILD_COLORS, BuildConsole, boxesOf, facesOf, useBuild, WallScreen, onScreen } from "./Build";
import { useGroup } from "./Group";
import { HeadAsks, HeadSpace, useHead } from "./Head";
import { fetchAsDataUrl, localPics } from "../lib/localPics";

// Your own pixel from the inside: a tiny square on the board opens into a huge, empty cube.
// The room seen from your own eyes: a real 3D projection. You stand inside the pixel near one
// corner and look across at the far corner. The floor is TILES x TILES tiles (room for furniture
// later) and the walls are tall. The eye is low (a fifth of the old height), so the room feels huge.
import { lostPlace } from "../lib/lost";
import { translate } from "../lib/i18n";
import { LostScene, RadioSend, useLost } from "./LostPlace";
const TILES = 8;
const HALL_TILES = 24;
const CONCIERGE_H = 6;
// The arcade machine in the hall: one tile wide, a little taller than a stick figure.
const ARCADE = { x: 18, z: 18 };
const ARCADE_H = FIGURE_H * 1.15;
// Pic&sel, the dating place: its own booth near the machine.
const DATE_SPOT = { x: 14, z: 18 };
const ROOM_H = 9;
const EYE = 0.66;
const CAM_END = [7.6, EYE, 7.6];
const LOOK = [0, 2.6, 0];
// Diving in: you drop from just under the ceiling, looking down at the floor, to eye level.
const DIVE_CAM = [6.4, 8.6, 6.4];
const DIVE_LOOK = [2.2, 0, 2.2];
const DIVE_MS = 1500;
const lerp3 = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const NEAR = 0.15;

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

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

// Looking around: drag turns the head (yaw, pitch); pinch, wheel and +/- zoom in small steps.
// Zoom goes deep: at 20x a MINI thing (cutlery, a matchbox) across the room fills the screen.
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 20;
export const ZOOM_STEP = 1.25;
// How far the head turns. Zoomed in, the view is narrower, so it may turn further and still
// stay inside the room.
// The camera is far, so a small turn goes a long way.
const lookLimits = (zoom) => {
  const extra = 1 - 1 / zoom;
  return { yaw: 0.02 + 0.08 * extra, pitchMin: -0.05 - 0.09 * extra, pitchMax: 0.06 + 0.07 * extra };
};
const VIEW0 = { yaw: 0, pitch: 0, zoom: 1 };
// Indoors: a camera far in front of the left wall, so the wall and its terminal are straight, whole
// and readable, with the floor below still tappable. A bigger floor (the hall) is shown at the same
// size: the camera follows you, one room's width at a time.
export const cameraOf = ({ W, H }, dive = 1, view = VIEW0, T = TILES, focus = null) => {
  const k = T / TILES;
  const follow = (v) => Math.max(0, Math.min(T - TILES, (v ?? TILES / 2) - TILES / 2));
  const dx = follow(focus?.x);
  const dz = follow(focus?.z);
  const CAM = lerp3(DIVE_CAM.map((v, i) => (i === 1 ? v : v * k)), [50 + dx, 30, TILES / 2 + dz], dive);
  const base = norm(sub(lerp3(DIVE_LOOK.map((v) => v * k), [1 + dx, 2.2, TILES / 2 + dz], dive), CAM));
  // Turn the base look direction by yaw (around the vertical) and tilt it by pitch.
  const cy0 = Math.cos(view.yaw);
  const sy0 = Math.sin(view.yaw);
  const turned = [base[0] * cy0 - base[2] * sy0, base[1], base[0] * sy0 + base[2] * cy0];
  const flat = Math.hypot(turned[0], turned[2]);
  const ang = Math.atan2(turned[1], flat) + view.pitch;
  const fwd = norm([(turned[0] / flat) * Math.cos(ang), Math.sin(ang), (turned[2] / flat) * Math.cos(ang)]);
  const right = norm(cross(fwd, [0, 1, 0]));
  const up = cross(right, fwd);
  // Standing, one room's width of back wall fills the width of the phone.
  const fDive = Math.min(W, H * 0.8) * 0.62;
  const f = (fDive + (Math.min(W * 0.84, H * 0.6) * (56 / TILES) - fDive) * dive) * view.zoom;
  const cy = H * (0.42 - 0.08 * dive);
  // Camera space: x right, y up, z forward.
  const toCam = (p) => {
    const d = sub(p, CAM);
    return [dot(d, right), dot(d, up), dot(d, fwd)];
  };
  const toScreen = (c) => [W / 2 + (f * c[0]) / c[2], cy - (f * c[1]) / c[2]];
  const rayOf = (sx, sy) => {
    const a = (sx - W / 2) / f;
    const b = (cy - sy) / f;
    return [0, 1, 2].map((i) => fwd[i] + right[i] * a + up[i] * b);
  };
  // Which floor tile is under a screen point: cast a ray from the eye onto the floor (y = 0).
  const floorTile = (sx, sy) => {
    const dir = rayOf(sx, sy);
    if (dir[1] >= -1e-6) return null;
    const t = -CAM[1] / dir[1];
    const x = Math.floor(CAM[0] + dir[0] * t);
    const z = Math.floor(CAM[2] + dir[2] * t);
    return x >= 0 && z >= 0 && x < T && z < T ? { x, z } : null;
  };
  // The first surface the ray meets: the floor, the left wall (x = 0) or the right wall (z = 0).
  const surfaceAt = (sx, sy) => {
    const dir = rayOf(sx, sy);
    const hits = [];
    if (dir[1] < -1e-6) hits.push({ place: "floor", t: -CAM[1] / dir[1] });
    if (dir[0] < -1e-6) hits.push({ place: "wall_x", t: -CAM[0] / dir[0] });
    if (dir[2] < -1e-6) hits.push({ place: "wall_z", t: -CAM[2] / dir[2] });
    for (const h of hits.sort((p, q) => p.t - q.t)) {
      const p = CAM.map((c, i) => c + dir[i] * h.t);
      const x = Math.floor(p[0]);
      const y = Math.floor(p[1]);
      const z = Math.floor(p[2]);
      if (h.place === "floor" && x >= 0 && z >= 0 && x < T && z < T) return { place: "floor", x, z, y: 0 };
      if (h.place === "wall_x" && z >= 0 && z < T && y >= 0 && y < ROOM_H) return { place: "wall_x", x: 0, z, y };
      if (h.place === "wall_z" && x >= 0 && x < T && y >= 0 && y < ROOM_H) return { place: "wall_z", x, z: 0, y };
    }
    return null;
  };
  return { CAM, f, toCam, toScreen, rayOf, floorTile, surfaceAt };
};

// Clip a polygon (camera space) against the near plane, then project it.
const clipPoly = (cam, pts3) => {
  const c = pts3.map(cam.toCam);
  const out = [];
  for (let i = 0; i < c.length; i++) {
    const a = c[i];
    const b = c[(i + 1) % c.length];
    const ai = a[2] >= NEAR;
    const bi = b[2] >= NEAR;
    if (ai) out.push(a);
    if (ai !== bi) {
      const t = (NEAR - a[2]) / (b[2] - a[2]);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, NEAR]);
    }
  }
  return out.map(cam.toScreen);
};

const clipLine = (cam, p, q) => {
  let a = cam.toCam(p);
  let b = cam.toCam(q);
  if (a[2] < NEAR && b[2] < NEAR) return null;
  const cut = (u, v) => {
    const t = (NEAR - u[2]) / (v[2] - u[2]);
    return [u[0] + (v[0] - u[0]) * t, u[1] + (v[1] - u[1]) * t, NEAR];
  };
  if (a[2] < NEAR) a = cut(a, b);
  if (b[2] < NEAR) b = cut(b, a);
  return [cam.toScreen(a), cam.toScreen(b)];
};

const pts = (ps) => ps.map((p) => p.map((n) => n.toFixed(1)).join(",")).join(" ");

const Lines = ({ cam, segs }) =>
  segs
    .map(([p, q]) => clipLine(cam, p, q))
    .filter(Boolean)
    .map(([a, b], i) => <line key={i} x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} />);

const shell = (S) => ({
  FLOOR: [[0, 0, 0], [S, 0, 0], [S, 0, S], [0, 0, S]],
  CEIL: [[0, ROOM_H, 0], [S, ROOM_H, 0], [S, ROOM_H, S], [0, ROOM_H, S]],
  WALL_X: [[0, 0, 0], [0, 0, S], [0, ROOM_H, S], [0, ROOM_H, 0]], // left on screen
  WALL_Z: [[0, 0, 0], [S, 0, 0], [S, ROOM_H, 0], [0, ROOM_H, 0]], // right on screen
});

// The drawn pattern is finer than the furniture tiles (GRID_DIV lines per tile), so the room
// reads as bigger.
const GRID_DIV = 3;
const floorGrid = (S) => {
  const g = [];
  for (let k = 0; k <= S * GRID_DIV; k++) {
    const t = k / GRID_DIV;
    g.push([[t, 0, 0], [t, 0, S]], [[0, 0, t], [S, 0, t]]);
  }
  return g;
};
const wallGrid = (S) => {
  const g = [];
  for (let k = 1; k < S * GRID_DIV; k++) {
    const t = k / GRID_DIV;
    g.push([[0, 0, t], [0, ROOM_H, t]], [[t, 0, 0], [t, ROOM_H, 0]]);
  }
  for (let h = 1; h < ROOM_H * GRID_DIV; h++) {
    const t = h / GRID_DIV;
    g.push([[0, t, 0], [0, t, S]], [[0, t, 0], [S, t, 0]]);
  }
  return g;
};

// The room opens from the spot you tapped on the board (the tiny pixel), not the screen centre.
let lastTap = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => { lastTap = { x: e.clientX, y: e.clientY }; }, { capture: true, passive: true });
}
const diveOrigin = () => (lastTap ? `${lastTap.x}px ${lastTap.y}px` : "50% 50%");

// Things and people stand on their tile like paper cut-outs facing you (billboards). Both are
// sorted together by distance, far ones drawn first, so a figure can walk behind a chair.
const billboard = (cam, x, z, hWorld, y0 = 0) => {
  const base = cam.toCam([x, y0, z]);
  if (base[2] < NEAR * 2) return null;
  const b = cam.toScreen(base);
  const t = cam.toScreen([base[0], base[1] + hWorld, base[2]]);
  return { depth: base[2], bx: b[0], by: b[1], h: b[1] - t[1] };
};

// A thing hung on a wall is painted flat onto its wall cell (an affine stand-in for perspective).
const WALL_SCALE = { mini: 0.3, midi: 0.6, maxi: 0.6 };
const wallMatrix = (cam, it) => {
  const sc = WALL_SCALE[it.size] || 0.95;
  const left = it.place === "wall_x";
  const origin = left ? [0.01, it.y + 1, it.z + 1] : [it.x, it.y + 1, 0.01];
  const along = left ? [0, 0, -1] : [1, 0, 0];
  const down = [0, -1, 0];
  const o3 = origin.map((v, i) => v + (along[i] + down[i]) * ((1 - sc) / 2));
  const P = (q) => cam.toScreen(cam.toCam(q));
  const o = P(o3);
  const a = P(o3.map((v, i) => v + along[i] * sc));
  const d = P(o3.map((v, i) => v + down[i] * sc));
  return `matrix(${a[0] - o[0]},${a[1] - o[1]},${d[0] - o[0]},${d[1] - o[1]},${o[0]},${o[1]})`;
};
const STACK_TOP = 0.82; // a thing set on another stands at this share of the base's height

// The booth (koppi) in every room's far corner: what is said inside is seen only inside.
const KOPPI_H = 1.5;
const koppiLines = (k) => [
  [[k, 0, 0], [k, 0, k]], [[0, 0, k], [k, 0, k]],
  [[k, 0, 0], [k, KOPPI_H, 0]], [[k, 0, k], [k, KOPPI_H, k]], [[0, 0, k], [0, KOPPI_H, k]],
  [[k, KOPPI_H, 0], [k, KOPPI_H, k]], [[0, KOPPI_H, k], [k, KOPPI_H, k]],
];
const tileOutline = (cam, x, z) => pts(clipPoly(cam, [[x, 0.01, z], [x + 1, 0.01, z], [x + 1, 0.01, z + 1], [x, 0.01, z + 1]]));

// The two figure models, drawn after the game maker's own marker sketches: "tikku" (a stick
// figure mid-step) and "mekko" (a figure in a triangle dress, a curl of hair over the head).
// 100 units tall, feet at 0. `step` swings the legs (and the stick figure's arm) while walking.
export const FIGURES = { tikku: "TIKKU", mekko: "MEKKO" };
// Everyone is faceless (a black head) to each other until they get to know each other; then the
// face shows. `face` draws it.
const Face = ({ cx }) => (
  <g className="stick-face">
    <circle cx={cx - 3.6} cy="-87" r="1.9" />
    <circle cx={cx + 3.6} cy="-87" r="1.9" />
    <path d={`M${cx - 4},-80 Q${cx},-76 ${cx + 4},-80`} />
  </g>
);
// A real face (camera pixel art) fills the head, clipped to its shape.
const FaceImg = ({ img, cx, rx, ry, id }) => (
  <>
    <clipPath id={`face-${id}`}><ellipse cx={cx} cy="-84" rx={rx} ry={ry} /></clipPath>
    <image href={img} x={cx - rx} y={-84 - ry} width={rx * 2} height={ry * 2} preserveAspectRatio="xMidYMid slice"
      clipPath={`url(#face-${id})`} className="stick-photo" />
  </>
);
const StickFigure = ({ color, step, figure = "tikku", width = 6, face = false, faceImg = null, id = "x" }) => {
  const sw = Math.sin(step) * 12;
  if (figure === "mekko") {
    return (
      <g className="stick" style={{ "--c": color, strokeWidth: width }}>
        <ellipse cx="-3" cy="-84" rx="11" ry="12" />
        {face && (faceImg ? <FaceImg img={faceImg} cx={-3} rx={11} ry={12} id={id} /> : <Face cx={-3} />)}
        <path d="M2,-95 C12,-99 13,-84 9,-74 L7,-66" />
        <line x1="-15" y1="-62" x2="16" y2="-63" />
        <path d="M5,-70 L-12,-30 Q2,-26 15,-24 Z" />
        <line x1="-5" y1="-30" x2={-5 + sw * 0.5} y2="0" />
        <line x1="1" y1="-30" x2={1 - sw * 0.5} y2="0" />
      </g>
    );
  }
  return (
    <g className="stick" style={{ "--c": color, strokeWidth: width }}>
      <ellipse cx="0" cy="-84" rx="9" ry="13" />
      {face && (faceImg ? <FaceImg img={faceImg} cx={0} rx={9} ry={13} id={id} /> : <Face cx={0} />)}
      <line x1="0" y1="-71" x2="-2" y2="-42" />
      <line x1="0" y1="-64" x2={22 - sw * 0.4} y2="-46" />
      <line x1="-1" y1="-55" x2="-10" y2="-47" />
      <line x1="-2" y1="-42" x2={-11 + sw} y2="0" />
      <line x1="-2" y1="-42" x2={9 - sw} y2="-3" />
    </g>
  );
};

const SPEED = 2.4; // tiles per second
const POLL_MS = 3000;
const STAY_MS = 20000; // re-announce yourself before the server forgets you (45 s)
const HOME = { x: 3, z: 3 };

// Figures glide from where they were drawn to where the server (or your tap) says they are.
const useGlide = (targets) => {
  const [shown, setShown] = useState({});
  const ref = useRef({});
  useEffect(() => {
    let raf;
    let last = performance.now();
    const tick = (t) => {
      const dt = Math.min(0.1, (t - last) / 1000);
      last = t;
      const cur = ref.current;
      const next = {};
      let moving = false;
      for (const p of targets) {
        const tx = p.x + 0.5;
        const tz = p.z + 0.5;
        const c = cur[p.id] || { x: tx, z: tz, step: 0 };
        const dx = tx - c.x;
        const dz = tz - c.z;
        const d = Math.hypot(dx, dz);
        const go = Math.min(d, SPEED * dt);
        const n = d > 0.001 ? { x: c.x + (dx / d) * go, z: c.z + (dz / d) * go, step: c.step + go * 7 } : { x: tx, z: tz, step: 0 };
        if (d > 0.001) moving = true;
        next[p.id] = n;
      }
      ref.current = next;
      setShown(next);
      if (moving) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [targets]);
  return shown;
};

// The concierge's square opens for everyone as one big hall with the concierge in the middle.
export const HALL = "concierge";
export const PixelRoom = ({ me, ownerId, refresh, onCard, onClose, onOut, onConcierge }) => {
  const visiting = !!ownerId && ownerId !== me.id;
  const [busy, setBusy] = useState(false);
  const [room, setRoom] = useState(null);
  const hall = ownerId === HALL;
  const T = room?.tiles || (hall ? HALL_TILES : TILES);
  const { FLOOR, CEIL, WALL_X, WALL_Z } = shell(T);
  const S = T;
  // In the hall the concierge stands in the middle, on the four middle tiles.
  const conciergeAt = (t) => hall && (t.x === T / 2 || t.x === T / 2 - 1) && (t.z === T / 2 || t.z === T / 2 - 1);
  const arcadeAt = (t) => hall && t.x === ARCADE.x && t.z === ARCADE.z;
  const [playOpen, setPlayOpen] = useState(false);
  const dateAt = (t) => hall && t.x === DATE_SPOT.x && t.z === DATE_SPOT.z;
  const [dateOpen, setDateOpen] = useState(false);
  const [people, setPeople] = useState([]);
  const [myTile, setMyTile] = useState(() => (ownerId === HALL ? { x: HALL_TILES - 3, z: HALL_TILES - 3 } : HOME));
  const nearArcade = hall && Math.max(Math.abs(myTile.x - ARCADE.x), Math.abs(myTile.z - ARCADE.z)) <= 1;
  const nearDate = hall && Math.max(Math.abs(myTile.x - DATE_SPOT.x), Math.abs(myTile.z - DATE_SPOT.z)) <= 1;
  const [shot, setShot] = useState(null); // photo mode: { sprites: {mini, midi, maxi}, size }
  const [pending, setPending] = useState(null); // { img, size } waiting for its tile
  const [sel, setSel] = useState(null); // id of the item being moved
  const [menu, setMenu] = useState(null); // id of the tapped item whose choices are open
  const [talk, setTalk] = useState(null); // id of the figure whose head you tapped
  const [talkBusy, setTalkBusy] = useState(false);
  const [words, setWords] = useState("");
  const [faceCam, setFaceCam] = useState(false);
  const [look, setLook] = useState(null); // id of the item shown big
  const [cutFile, setCutFile] = useState(null); // a photo being cut out
  const [lightOpen, setLightOpen] = useState(false);
  const [myFigure, setMyFigure] = useState("tikku");
  const fileRef = useRef(null);
  const tileRef = useRef(myTile);
  const { W, H } = useScreen();
  // The dive: 0 at the ceiling, 1 standing on the floor (eased, so the landing is soft).
  const [dive, setDive] = useState(() => (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ? 1 : 0));
  useEffect(() => {
    if (dive >= 1) return undefined;
    let raf;
    const t0 = performance.now();
    const tick = (t) => {
      const k = Math.min(1, (t - t0) / DIVE_MS);
      setDive(1 - (1 - k) ** 3);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [view, setView] = useState(VIEW0);
  const clampView = (v) => {
    const zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v.zoom));
    const lim = lookLimits(zoom);
    return { zoom, yaw: Math.max(-lim.yaw, Math.min(lim.yaw, v.yaw)), pitch: Math.max(lim.pitchMin, Math.min(lim.pitchMax, v.pitch)) };
  };
  // Zoom towards a point: whatever is under the fingers (or the mouse) stays under them, so you
  // can aim at a tiny thing and keep zooming into it.
  const zoomAt = (from, zoom, sx, sy) => {
    const c0 = cameraOf({ W, H }, dive, from, T, focus);
    const dir = c0.rayOf(sx, sy);
    const P = c0.CAM.map((c, i) => c + dir[i] * 4);
    let v = clampView({ ...from, zoom });
    const at = (vv) => {
      const c = cameraOf({ W, H }, dive, vv, T, focus);
      return c.toScreen(c.toCam(P));
    };
    for (let i = 0; i < 4; i++) {
      const [px, py] = at(v);
      const e = 1e-3;
      const [ax] = at({ ...v, yaw: v.yaw + e });
      const [, by] = at({ ...v, pitch: v.pitch + e });
      const dyaw = (ax - px) / e;
      const dpitch = (by - py) / e;
      v = clampView({ ...v, yaw: v.yaw + (Math.abs(dyaw) > 1e-6 ? (sx - px) / dyaw : 0),
        pitch: v.pitch + (Math.abs(dpitch) > 1e-6 ? (sy - py) / dpitch : 0) });
    }
    return v;
  };
  const zoomBy = (d, sx = W / 2, sy = H * 0.42) => setView((v) => {
    const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, v.zoom * ZOOM_STEP ** d));
    return z === v.zoom ? v : zoomAt(v, z, sx, sy);
  });
  // Drag to look around; a drag never counts as a tap. Two fingers pinch-zoom.
  const drag = useRef(null);
  const svgRef = useRef(null);
  const pinchRef = useRef(null);
  const dragged = useRef(0);
  const pointerDown = (e) => {
    if (building || (e.pointerType === "mouse" && e.button !== 0)) return;
    drag.current = { x: e.clientX, y: e.clientY, view, moved: false };
  };
  const pointerMove = (e) => {
    const d = drag.current;
    if (!d || pinchRef.current) return;
    const dx = e.clientX - d.x;
    const dy = e.clientY - d.y;
    if (!d.moved && Math.hypot(dx, dy) < 8) return;
    d.moved = true;
    const k = 1 / cameraOf({ W, H }, dive, d.view, T, focus).f;
    setView(clampView({ ...d.view, yaw: d.view.yaw - dx * k, pitch: d.view.pitch + dy * k }));
  };
  const pointerUp = () => {
    if (drag.current?.moved) dragged.current = Date.now();
    drag.current = null;
  };
  const fingers = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  // Pinch is smooth: the zoom follows the fingers and centres on the point between them.
  const svgPoint = (x, y) => {
    const r = svgRef.current?.getBoundingClientRect();
    return r ? [((x - r.left) / r.width) * W, ((y - r.top) / r.height) * H] : [x, y];
  };
  const mid = (t) => svgPoint((t[0].clientX + t[1].clientX) / 2, (t[0].clientY + t[1].clientY) / 2);
  const touchStart = (e) => {
    if (!building && e.touches.length === 2) {
      pinchRef.current = { d: fingers(e.touches), view, at: mid(e.touches) };
      drag.current = null;
    }
  };
  const touchMove = (e) => {
    const p = pinchRef.current;
    if (!p || e.touches.length !== 2) return;
    const [mx, my] = mid(e.touches);
    // Pinching out of an already wide view takes you out of the pixel onto the street.
    if (onOut && p.view.zoom <= ZOOM_MIN && fingers(e.touches) / p.d < 0.7) {
      pinchRef.current = null;
      onOut();
      return;
    }
    let v = zoomAt(p.view, p.view.zoom * (fingers(e.touches) / p.d), p.at[0], p.at[1]);
    // Moving both fingers also pans.
    const k = 1 / cameraOf({ W, H }, dive, v, T, focus).f;
    v = clampView({ ...v, yaw: v.yaw - (mx - p.at[0]) * k, pitch: v.pitch + (my - p.at[1]) * k });
    setView(v);
  };
  const touchEnd = (e) => {
    if (e.touches.length < 2 && pinchRef.current) {
      pinchRef.current = null;
      dragged.current = Date.now();
    }
  };
  const wheel = (e) => {
    if (building) return;
    const [sx, sy] = svgPoint(e.clientX, e.clientY);
    if (e.deltaY > 0 && onOut && view.zoom <= ZOOM_MIN) onOut();
    else zoomBy(e.deltaY < 0 ? 1 : -1, sx, sy);
  };
  // In your own room the pictures come from your own phone.
  const [ownPics, setOwnPics] = useState({});
  const ownPicsRef = useRef(ownPics);
  ownPicsRef.current = ownPics;
  const syncing = useRef(new Set());
  const items = (room?.items || []).map((it) => (ownPics[it.id] ? { ...it, img: ownPics[it.id] } : it));
  // Keep the room's pictures in the phone and lend them to the server while at home. Pictures still
  // kept on the server from before move into the phone the first time you come home.
  const syncPics = async (list) => {
    for (const it of list) {
      if (syncing.current.has(it.id)) continue;
      syncing.current.add(it.id);
      try {
        let img = ownPicsRef.current[it.id] || (await localPics.get(it.id));
        if (!img && (it.legacy || it.pic)) {
          img = await fetchAsDataUrl(it.img);
          if (img) {
            await localPics.put(it.id, img);
            if (it.legacy) await api.roomKeepLocal(it.id);
          }
        } else if (img && !it.pic) {
          await api.roomLend(it.id, img);
        }
        if (img && !ownPicsRef.current[it.id]) setOwnPics((m) => ({ ...m, [it.id]: img }));
      } catch (e) {
        console.error("picture sync failed", e);
      } finally {
        syncing.current.delete(it.id);
      }
    }
  };
  const load = useCallback(async () => {
    try {
      const r = await api.room(visiting ? ownerId : undefined);
      setRoom(r);
      if (!visiting) syncPics(r.items || []);
      setPeople(r.people);
      if (r.my_figure) setMyFigure(r.my_figure);
      return r;
    } catch (err) {
      toast.error(errText(err));
      if (visiting) onClose();
    }
  }, [visiting, ownerId, onClose]);
  const walk = useCallback(async (t) => {
    tileRef.current = t;
    setMyTile(t);
    const r = await api.roomWalk(t.x, t.z, visiting ? ownerId : undefined).catch(() => null);
    if (r) setPeople(r.people);
  }, [visiting, ownerId]);
  // Step in on arrival (on a free tile near the middle, not on anyone), keep checking who is
  // here, step out when leaving.
  useEffect(() => {
    (async () => {
      const r = await load();
      const taken = new Set([...(r?.items || []), ...(r?.people || []).filter((p) => p.id !== me.id)].map((t) => `${t.x}-${t.z}`));
      const n = r?.tiles || T;
      // Into the hall you come through the door near your own corner; elsewhere near the middle.
      const mid = hall ? n - 3 : 4;
      const free = Array.from({ length: n * n }, (_, k) => ({ x: k % n, z: Math.floor(k / n) }))
        .filter((t) => !taken.has(`${t.x}-${t.z}`) && !conciergeAt(t) && !arcadeAt(t) && !dateAt(t))
        .sort((a, b) => Math.hypot(a.x - mid, a.z - mid) + Math.random() - Math.hypot(b.x - mid, b.z - mid) - Math.random());
      walk(free[0] || HOME);
    })();
    const poll = setInterval(load, POLL_MS);
    const stay = setInterval(() => walk(tileRef.current), STAY_MS);
    return () => {
      clearInterval(poll);
      clearInterval(stay);
      api.roomLeave().catch(() => {});
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ownerId]);
  // You are drawn where you last tapped, without waiting for the server's answer.
  const figures = useMemo(() => {
    const others = people.filter((p) => p.id !== me.id);
    return [...others, { id: me.id, name: me.name, light: me.light, figure: myFigure, x: myTile.x, z: myTile.z }];
  }, [people, me.id, me.name, me.light, myTile, myFigure]);
  const shown = useGlide(figures);

  const atHome = !visiting && !hall;
  const lost = useLost(lostPlace(ownerId), me, onClose);
  const g = useGroup(atHome);
  const head = useHead();
  const b = useBuild(room?.build, T, load, g.share);
  const building = b.open && atHome;
  // With a group the wall shows the shared lines; alone, your own commands.
  // Long messages continue on the next row instead of being cut off.
  const screenLines = (g.grouped ? g.lines.map((l) => `${l.name}: ${l.text}`) : b.log).flatMap((l) => translate(l).match(/.{1,31}/g) || []);
  const focus = shown[me.id] || { x: myTile.x + 0.5, z: myTile.z + 0.5 };
  const cam = cameraOf({ W, H }, building ? 1 : dive, building ? VIEW0 : view, T, focus);

  // A photo goes to the cutout first; the cut thing comes back in three sizes to choose from.
  const onPhoto = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) setCutFile(file);
  };
  const cutDone = (sprites) => {
    setCutFile(null);
    setShot({ sprites, size: "midi" });
    setSel(null);
  };
  const isWall = (it) => it.place === "wall_x" || it.place === "wall_z";
  const byId = Object.fromEntries(items.map((i) => [i.id, i]));
  const sizeOf = (it) => ITEM_SIZES[it?.size] || ITEM_SIZES.midi;
  const sprites = [
    ...items.filter((it) => !isWall(it)).map((it) => {
      const base = it.on && byId[it.on];
      const y0 = base ? sizeOf(base).h * STACK_TOP : 0;
      const b = billboard(cam, it.x + 0.5, it.z + 0.5, sizeOf(it).h, y0);
      return b && { kind: "item", it, ...b, depth: b.depth - (base ? 0.001 : 0) };
    }),
    ...figures.map((p) => {
      const s = shown[p.id] || { x: p.x + 0.5, z: p.z + 0.5, step: 0 };
      const b = billboard(cam, s.x, s.z, FIGURE_H);
      return b && { kind: "person", p, step: s.step, ...b };
    }),
    hall && (() => {
      const b = billboard(cam, T / 2, T / 2, CONCIERGE_H);
      return b && { kind: "concierge", ...b };
    })(),
    hall && (() => {
      const b = billboard(cam, ARCADE.x + 0.5, ARCADE.z + 0.5, ARCADE_H);
      return b && { kind: "arcade", ...b };
    })(),
    hall && (() => {
      const b = billboard(cam, DATE_SPOT.x + 0.5, DATE_SPOT.z + 0.5, ARCADE_H);
      return b && { kind: "date", ...b };
    })(),
    // What has been built in this cube (the draft while the owner is building).
    ...(building ? b.shown : room?.build || []).flatMap((part, i) => boxesOf(part).map((box, j) => {
      const c = cam.toCam([(box.x0 + box.x1) / 2, (box.y0 + box.y1) / 2, (box.z0 + box.z1) / 2]);
      return c[2] >= 0.3 && { kind: "build", key: `b${i}-${j}`, box, color: BUILD_COLORS[part.color], sel: building && b.pick === i, depth: c[2] };
    })),
  ]
    .filter(Boolean)
    .sort((a, b) => b.depth - a.depth);
  const wallItems = items.filter(isWall);
  const lv = { walls: true, stack: true }; // walls and stacking are open to everyone

  // Taps are read from the surface under the finger (sprite boxes are mostly see-through, so a
  // big item near you must not swallow taps meant for the floor behind it).
  const tapRoom = async (e) => {
    if (Date.now() - dragged.current < 350) return;
    setLightOpen(false);
    const r = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - r.left) / r.width) * W;
    const sy = ((e.clientY - r.top) / r.height) * H;
    const hitBox = (it) => {
      const sp = sprites.find((q) => q.kind === "item" && q.it.id === it?.id);
      return sp && sx >= sp.bx - sp.h / 2 && sx <= sp.bx + sp.h / 2 && sy >= sp.by - sp.h && sy <= sp.by;
    };
    const surf = cam.surfaceAt(sx, sy);
    if (building) return b.tap(cam.floorTile(sx, sy));
    const onWall = surf && surf.place !== "floor"
      ? wallItems.find((i) => i.place === surf.place && i.x === surf.x && i.z === surf.z && i.y === surf.y) : null;
    const base = surf?.place === "floor" ? items.find((i) => !isWall(i) && !i.on && i.x === surf.x && i.z === surf.z) : null;
    const top = base && items.find((i) => i.on === base.id);
    // What the finger is on: a wall thing, the thing on top (if the finger is on it), the floor thing.
    const touched = onWall || (top && hitBox(top) ? top : base) || null;
    if (!pending && !sel) {
      // Your own terminal: tapping the wall screen opens the console.
      if (!visiting && !hall && !touched && onScreen(surf)) return b.setOpen(true);
      const arc = hall && sprites.find((q) => q.kind === "arcade");
      if (arc && Math.abs(sx - arc.bx) <= Math.max(arc.h * 0.3, 24) && sy >= arc.by - arc.h && sy <= arc.by) {
        if (nearArcade) setPlayOpen(true);
        else toast("Kävele pelikoneen luo");
        return;
      }
      const booth = hall && sprites.find((q) => q.kind === "date");
      if (booth && Math.abs(sx - booth.bx) <= Math.max(booth.h * 0.3, 24) && sy >= booth.by - booth.h && sy <= booth.by) {
        if (nearDate) setDateOpen(true);
        else toast("Kävele Pic&sel-kopille");
        return;
      }
      const host = hall && sprites.find((q) => q.kind === "concierge");
      if (host && Math.abs(sx - host.bx) <= Math.max(host.h * 0.3, 24) && sy >= host.by - host.h && sy <= host.by) {
        onConcierge?.();
        return;
      }
      // A tap on someone's (black) head: ask them for leave to talk.
      const head = [...sprites].reverse().find((q) => q.kind === "person" && q.p.id !== me.id
        && Math.hypot(sx - q.bx, sy - (q.by - q.h * 0.84)) <= Math.max(q.h * 0.16, 18));
      if (head) {
        setMenu(null);
        return setTalk(head.p.id === talk ? null : head.p.id);
      }
      if (talk) return setTalk(null);
      const hit = touched || [...sprites].reverse().find((q) => q.kind === "item" && hitBox(q.it))?.it;
      if (hit) return setMenu(hit.id === menu ? null : hit.id);
      if (menu) return setMenu(null);
      const tile = cam.floorTile(sx, sy);
      const taken = items.some((i) => !isWall(i) && i.x === tile?.x && i.z === tile?.z)
        || people.some((p) => p.id !== me.id && p.x === tile?.x && p.z === tile?.z) || (tile && (conciergeAt(tile) || arcadeAt(tile) || dateAt(tile)));
      if (tile && !taken) walk(tile);
      return;
    }
    if (!surf) return;
    const moving = sel && byId[sel];
    const size = pending ? pending.size : moving?.size;
    let spot = null;
    if (surf.place !== "floor") {
      if (onWall && sel && !pending) return setSel(onWall.id === sel ? null : onWall.id);
      if (size === "maxi") return toast("Ihmisen kokoista ei voi ripustaa seinälle");
      spot = { place: surf.place, x: surf.x, z: surf.z, y: surf.y };
    } else if (base && base.id !== sel) {
      const canStack = lv.stack && size !== "maxi" && base.size !== "mini" && !top && !(moving && items.some((i) => i.on === moving.id));
      if (canStack) spot = { on: base.id };
      else if (sel && !pending) return setSel(touched.id);
      else return toast(lv.stack ? "Siihen ei mahdu" : "Ruutu on varattu");
    } else if (base && base.id === sel) {
      return setSel(null);
    } else {
      spot = { place: "floor", x: surf.x, z: surf.z };
    }
    try {
      if (pending) {
        const added = await api.roomAdd(pending.img, spot, pending.size);
        if (added?.id) {
          await localPics.put(added.id, pending.img).catch(() => {});
          setOwnPics((m) => ({ ...m, [added.id]: pending.img }));
        }
        setPending(null);
      } else {
        await api.roomMove(sel, spot);
        setSel(null);
      }
      await load();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  const remove = async (id) => {
    await api.roomDelete(id).catch((err) => toast.error(errText(err)));
    localPics.del(id);
    setSel(null);
    setMenu(null);
    await load();
  };
  const selItem = items.find((i) => i.id === sel);
  const menuItem = items.find((i) => i.id === menu);
  const lookItem = items.find((i) => i.id === look);
  // Getting to know someone: stand side by side, tap their head, they accept or decline.
  const next = (a, b) => a && b && Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) === 1;
  const asker = people.find((p) => p.ask_id && p.id !== me.id);
  const talkP = people.find((p) => p.id === talk && p.id !== me.id);
  const answer = async (p, accept) => {
    setTalkBusy(true);
    await api.respondContact(p.ask_id, accept).catch((err) => toast.error(errText(err)));
    if (accept) toast.success(`Saatte puhua! ${p.name} on nyt kontaktisi.`);
    setTalk(null);
    await load();
    setTalkBusy(false);
  };
  const askLeave = async (p) => {
    setTalkBusy(true);
    try {
      const r = await api.requestContact(p.id);
      if (r.status === "accepted") toast.success(`Saatte puhua! ${p.name} on nyt kontaktisi.`);
      else toast(`Kysyit lupaa. ${p.name} saa hyväksy/hylkää-viestin.`);
      await load();
    } catch (err) {
      toast.error(errText(err));
    }
    setTalkBusy(false);
  };
  const goNext = (p) => {
    const taken = new Set([...items.filter((i) => !isWall(i)), ...people.filter((q) => q.id !== me.id)].map((t) => `${t.x}-${t.z}`));
    const spots = [-1, 0, 1].flatMap((dx) => [-1, 0, 1].map((dz) => ({ x: p.x + dx, z: p.z + dz })))
      .filter((t) => (t.x !== p.x || t.z !== p.z) && t.x >= 0 && t.z >= 0 && t.x < T && t.z < T && !conciergeAt(t) && !arcadeAt(t) && !dateAt(t) && !taken.has(`${t.x}-${t.z}`))
      .sort((a, b) => Math.hypot(a.x - myTile.x, a.z - myTile.z) - Math.hypot(b.x - myTile.x, b.z - myTile.z));
    if (!spots.length) return toast("Hänen vieressään ei ole tilaa");
    walk(spots[0]);
  };
  // One chat window (name: text): you talk only next to someone you know; everyone in the room
  // reads it, except what is said inside the koppi, which only those inside see.
  const koppi = room?.koppi || 2;
  const inKoppi = (t) => t && t.x < koppi && t.z < koppi;
  const canSay = !!me.face && people.some((p) => p.id !== me.id && p.contact && next(p, myTile));
  const says = room?.says || [];
  const logRef = useRef(null);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [says.length]);
  const sayIt = async (e) => {
    e.preventDefault();
    const text = words.trim();
    if (!text) return;
    try {
      const r = await api.roomSay(text, visiting ? ownerId : undefined);
      setWords("");
      setRoom((old) => (old ? { ...old, says: r.says } : old));
    } catch (err) {
      toast.error(errText(err));
    }
  };
  const mark = (id) => (id === sel || id === menu ? " sel" : "");
  const canAdd = room ? room.can_add !== false : true;
  const owner = room?.owner || (visiting ? null : { name: me.name, pixel_name: me.pixel_name, light: me.light });
  const ownLight = visiting ? owner?.light : me.light;
  const l = LIGHTS[ownLight] || LIGHTS.green;
  const pick = async (k) => {
    setBusy(true);
    await api.setLight(k).catch((e) => toast.error(errText(e)));
    await refresh();
    setBusy(false);
    setLightOpen(false);
  };
  const busyTiles = new Set(items.filter((i) => !isWall(i)).map((i) => `${i.x}-${i.z}`));
  return (
    <section className="pixel-room" style={{ "--l": l.color, transformOrigin: diveOrigin() }} data-testid="pixel-room"
      aria-label={visiting ? `Vierailulla: ${owner?.name || ""}` : "Pikselisi sisältä"}>
      <HeadAsks head={head} />
      <HeadSpace head={head} Figure={StickFigure} />
      <svg ref={svgRef} className="room-svg" viewBox={`0 0 ${W} ${H}`} onClick={tapRoom} data-testid="room-svg"
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={pointerUp}
        onTouchStart={touchStart} onTouchMove={touchMove} onTouchEnd={touchEnd} onWheel={wheel}
        style={{ cursor: pending || sel ? "crosshair" : "pointer" }}>
        <defs>
          <linearGradient id="wl" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#170730" />
            <stop offset="1" stopColor="#3a1868" />
          </linearGradient>
          <linearGradient id="wr" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor="#12052a" />
            <stop offset="1" stopColor="#2c1254" />
          </linearGradient>
          <radialGradient id="fl" cx="0.5" cy="0.2" r="0.9">
            <stop offset="0" stopColor="#4a2380" />
            <stop offset="1" stopColor="#12062a" />
          </radialGradient>
        </defs>
        <polygon fill="#0a0219" points={pts(clipPoly(cam, CEIL))} />
        <polygon fill="url(#wl)" points={pts(clipPoly(cam, WALL_X))} />
        <polygon fill="url(#wr)" points={pts(clipPoly(cam, WALL_Z))} />
        <polygon fill="url(#fl)" points={pts(clipPoly(cam, FLOOR))} />
        <g className="room-grid wall"><Lines cam={cam} segs={wallGrid(S)} /></g>
        <g className="room-grid"><Lines cam={cam} segs={floorGrid(S)} /></g>
        <g className="room-glow"><Lines cam={cam} segs={[[[0, ROOM_H, 0], [0, ROOM_H, S]], [[0, ROOM_H, 0], [S, ROOM_H, 0]]]} /></g>
        <g className="room-edge">
          <Lines cam={cam} segs={[[[0, 0, 0], [0, ROOM_H, 0]], [[0, 0, 0], [0, 0, S]], [[0, 0, 0], [S, 0, 0]]]} />
        </g>
        <g className="room-koppi" data-testid="room-koppi">
          {[0, 1].flatMap((x) => [0, 1].map((z) => <polygon key={`k${x}${z}`} points={tileOutline(cam, x, z)} />))}
          <Lines cam={cam} segs={koppiLines(koppi)} />
          {(() => {
            const c = cam.toCam([koppi / 2, KOPPI_H + 0.5, koppi / 2]);
            if (c[2] < 0.1) return null;
            const [x, y] = cam.toScreen(c);
            const off = lost.place?.key === "lost-wrong" && lost.wrong === "koppi";
            return (
              <text x={x} y={y} textAnchor="middle" className="room-koppi-label" style={off ? { pointerEvents: "all" } : undefined}
                onClick={off ? (e) => { e.stopPropagation(); lost.found(); } : undefined}>{off ? "KOPPl" : "KOPPI"}</text>
            );
          })()}
        </g>
        {!hall && (
          <WallScreen cam={cam} lines={lost.place ? lost.lines : visiting
            ? ["PICSELHUB", `> kuutio: ${room?.owner?.name || ""}`, `> tunnus: ${room?.code || ""}`, `> rakennelmia: ${room?.build?.length || 0}`]
            : [`PICSELHUB  ${g.code}`, ...g.invites.slice(0, 1).map((i) => `> kutsu: ${i.name} (avaa KUTSU)`),
              ...g.proposals.slice(0, 1).map((i) => `> ehdotus: ${i.name} (EHDOTA)`),
              ...(b.target ? [`> suunnittelet: ${b.target.name}`] : []),
              ...(screenLines.length || building ? screenLines.slice(-4) : ["> napauta tätä aloittaaksesi"]),
              ...(building ? [`> ${b.next?.text || b.verb || "valitse sana"}${b.next ? " ?" : " _"}`] : [])]} />
        )}
        {wallItems.map((it) => (
          <g key={it.id} className={`room-item wall${mark(it.id)}`} data-testid="room-wall-item">
            <image href={it.img} x="0" y="0" width="1" height="1" transform={wallMatrix(cam, it)}
              preserveAspectRatio="xMidYMid meet" />
          </g>
        ))}
        {(pending || sel) && (
          <g className="room-free">
            {Array.from({ length: T * T }, (_, k) => [k % T, Math.floor(k / T)])
              .filter(([x, z]) => !busyTiles.has(`${x}-${z}`))
              .map(([x, z]) => <polygon key={`${x}-${z}`} points={tileOutline(cam, x, z)} />)}
          </g>
        )}
        {selItem && !isWall(selItem) && <polygon className="room-sel-tile" points={tileOutline(cam, selItem.x, selItem.z)} />}
        {sprites.map((s) =>
          s.kind === "build" ? (
            <g key={s.key} className="build-part">
              {facesOf(s.box, cam.CAM).map((f, i) => (
                <polygon key={i} points={pts(clipPoly(cam, f.pts))} fill="#12062a" stroke={s.sel ? "#fff" : s.color} />
              )).concat(facesOf(s.box, cam.CAM).map((f, i) => (
                <polygon key={`c${i}`} points={pts(clipPoly(cam, f.pts))} fill={s.color} fillOpacity={f.shade * 0.6} stroke={s.sel ? "#fff" : s.color} />
              )))}
            </g>
          ) : s.kind === "arcade" ? (
            <g key="arcade" className="room-arcade" data-testid="room-arcade"
              transform={`translate(${s.bx.toFixed(1)},${s.by.toFixed(1)}) scale(${(s.h / 100).toFixed(4)})`}>
              <polygon points="-30,0 -30,-80 -22,-100 22,-100 30,-80 30,0" fill="#1a0933" stroke="#39ff14" strokeWidth="2.5" strokeLinejoin="miter" />
              <polygon points="-20,-96 20,-96 24,-84 -24,-84" fill="#39ff14" />
              <text x="0" y="-87" textAnchor="middle" fontSize="8" fill="#031a05" fontFamily="monospace">SANA</text>
              <polygon points="-22,-80 22,-80 19,-50 -19,-50" fill="#031a05" stroke="#39ff14" strokeWidth="2" />
              <polygon points="-24,-46 24,-46 30,-34 -30,-34" fill="#2a1250" stroke="#39ff14" strokeWidth="1.5" />
              <polygon points="-14,-43 -10,-43 -8,-38 -16,-38" fill="#ff8c42" />
              <polygon points="6,-43 12,-43 12,-38 6,-38" fill="#2de2e6" />
              <polygon points="16,-43 22,-43 22,-38 16,-38" fill="#ff3b6b" />
              <polygon points="-26,-34 26,-34 26,0 -26,0" fill="#12062a" stroke="#39ff14" strokeWidth="1.5" />
              <polygon points="-8,-14 8,-14 8,-6 -8,-6" fill="#2a1250" />
            </g>
          ) : s.kind === "date" ? (
            <g key="date" className="room-date" data-testid="room-date"
              transform={`translate(${s.bx.toFixed(1)},${s.by.toFixed(1)}) scale(${(s.h / 100).toFixed(4)})`}>
              <polygon points="-30,0 -30,-78 0,-100 30,-78 30,0" fill="#1a0933" stroke="#ff2e88" strokeWidth="2.5" />
              <path d="M0,-38 L-17,-56 C-24,-66 -10,-76 0,-63 C10,-76 24,-66 17,-56 Z" fill="#ff2e88" />
              <polygon points="-12,0 -12,-28 12,-28 12,0" fill="#12062a" stroke="#ff2e88" strokeWidth="1.5" />
            </g>
          ) : s.kind === "concierge" ? (
            <g key="concierge" className="room-concierge" data-testid="room-concierge"
              transform={`translate(${s.bx.toFixed(1)},${s.by.toFixed(1)}) scale(${(s.h / 100).toFixed(4)})`}>
              <StickFigure color="#2de2e6" step={0} figure="tikku" face id="concierge"
                width={Math.max(2, Math.min(6, s.h * 0.035)) / (s.h / 100)} />
            </g>
          ) : s.kind === "item" ? (
            <image key={s.it.id} href={s.it.img} x={s.bx - s.h / 2} y={s.by - s.h} width={s.h} height={s.h}
              className={`room-item${mark(s.it.id)}`} preserveAspectRatio="xMidYMax meet"
              data-testid="room-item" />
          ) : (
            <g key={s.p.id} transform={`translate(${s.bx.toFixed(1)},${s.by.toFixed(1)}) scale(${(s.h / 100).toFixed(4)})`}
              data-testid={s.p.id === me.id ? "room-me" : "room-guest"}>
              <StickFigure color={(LIGHTS[s.p.light] || LIGHTS.green).color} step={s.step} figure={s.p.figure}
                face={s.p.id === me.id ? !!me.face : !!s.p.contact}
                faceImg={s.p.id === me.id ? me.face : s.p.face} id={s.p.id}
                width={Math.max(2, Math.min(5, s.h * 0.035)) / (s.h / 100)} />
            </g>
          ),
        )}
        {sprites.filter((s) => s.kind === "arcade").map((s) => (
          <text key="n-arcade" className="stick-name" x={s.bx} y={s.by - s.h - 8} textAnchor="middle">PELIKONE</text>
        ))}
        {sprites.filter((s) => s.kind === "date").map((s) => (
          <text key="n-date" className="stick-name" x={s.bx} y={s.by - s.h - 8} textAnchor="middle">PIC&amp;SEL</text>
        ))}
        {sprites.filter((s) => s.kind === "concierge").map((s) => (
          <text key="n-concierge" className="stick-name concierge" x={s.bx} y={s.by - s.h - 8} textAnchor="middle">CONCIERGE ◈</text>
        ))}
        {sprites.filter((s) => s.kind === "person").map((s) => (
          <text key={`n-${s.p.id}`} className="stick-name" x={s.bx} y={s.by - s.h - 8} textAnchor="middle">
            {s.p.id === me.id ? "sinä" : `${s.p.ask_id ? "💬 " : ""}${s.p.name}`}
          </text>
        ))}
        {lost.place && <LostScene lost={lost} cam={cam} billboard={billboard} me={{ figure: myFigure }} W={W} H={H} mine={myTile} Figure={StickFigure} />}
        {lost.place?.key === "lost-wrong" && lost.wrong === "name" && (
          <rect x="0" y={H * 0.1} width={W} height={H * 0.24} fill="transparent" data-testid="lost-wrong-screen"
            onClick={(e) => { e.stopPropagation(); lost.found(); }} />
        )}
      </svg>
      <div className="room-zoom" style={building ? { display: "none" } : undefined}>
        <button className="px-btn" onClick={() => zoomBy(1)} disabled={view.zoom >= ZOOM_MAX}
          aria-label="Lähennä" data-testid="room-zoom-in">+</button>
        <button className="px-btn" onClick={() => (onOut && view.zoom <= ZOOM_MIN ? onOut() : zoomBy(-1))}
          disabled={!onOut && view.zoom <= ZOOM_MIN}
          aria-label={onOut && view.zoom <= ZOOM_MIN ? "Ulos kadulle" : "Loitonna"} data-testid="room-zoom-out">−</button>
        {(view.yaw || view.pitch || view.zoom !== 1) ? (
          <button className="px-btn" onClick={() => setView(VIEW0)} aria-label="Palauta näkymä" data-testid="room-view-reset">⌂</button>
        ) : null}
      </div>
      <div className="room-head">
      <div className="room-top">
        {!lost.stuck && <button className="px-btn" onClick={onOut || onClose} data-testid="pixel-room-exit">ULOS</button>}
        {!me.face && (
          <button className="px-btn face-btn" onClick={() => setFaceCam(true)} data-testid="face-create">📸 LUO KASVOT</button>
        )}
        {!visiting && <button className="px-btn" onClick={onCard} data-testid="pixel-room-card">PIKSELI</button>}
        {!visiting && !hall && (
          <button className="px-btn" onClick={() => { setMenu(null); setTalk(null); setSel(null); b.drop(); b.setOpen((o) => !o); }} data-testid="build-open">
            {b.open ? "SULJE KONSOLI" : "> KONSOLI"}
          </button>
        )}
        {hall && <button className="px-btn" onClick={onConcierge} data-testid="hall-concierge">◈ CONCIERGE</button>}
        {nearArcade && <button className="px-btn big" onClick={() => setPlayOpen(true)} data-testid="arcade-play">▶ PELAA</button>}
        {nearDate && <button className="px-btn big" onClick={() => setDateOpen(true)} data-testid="date-open">♥ PIC&amp;SEL</button>}
      </div>
      </div>
      <div className="room-dock">
      {lost.place?.key === "lost-radio" && <RadioSend lost={lost} />}
      {!building && !visiting && !hall && inKoppi(myTile) && <DigButton />}
      <div className="room-info" data-testid="room-info" style={building || lost.place ? { display: "none" } : undefined}>
        <b>{owner?.name || "…"}</b>
        {owner?.pixel_name && <span>✧ {owner.pixel_name}</span>}
        {visiting ? (
          <span className="room-info-light"><i style={{ background: l.color }} />{l.text}</span>
        ) : (
          <button className="room-info-light" onClick={() => setLightOpen((o) => !o)} data-testid="room-light-toggle">
            <i style={{ background: l.color }} />{l.text} ▾
          </button>
        )}
        <span data-testid="room-level">{items.length} tavaraa</span>
        {!visiting && (
          <span className="room-info-next">{canAdd ? "päivän poiminta odottaa" : "seuraava poiminta huomenna klo 12"}</span>
        )}
        <span>{figures.length} paikalla</span>
        <button className="room-info-light" data-testid="room-figure"
          onClick={async () => {
            const next = myFigure === "tikku" ? "mekko" : "tikku";
            setMyFigure(next);
            await api.roomFigure(next).catch((err) => toast.error(errText(err)));
          }}>
          HAHMO: {FIGURES[myFigure]} ⇄
        </button>
        {atHome && <button className="room-info-light" onClick={head.own} data-testid="head-own">🕳 OMA PÄÄ</button>}
        {visiting && <span className="room-info-tag">VIERAILULLA</span>}
      </div>
      {says.length && !building ? (
        <div className="room-chat" ref={logRef} data-testid="room-chat" aria-live="polite">
          {says.map((m) => (
            <p key={m.id} className={m.koppi ? "koppi" : ""} data-testid="room-chat-line">
              <b>{m.from_id === me.id ? "sinä" : m.from_name}{m.koppi ? " 🔒" : ""}:</b> {m.text}
            </p>
          ))}
        </div>
      ) : null}
      {building ? <BuildConsole b={b} g={g} /> : (asker || talkP) && !pending && !sel && !shot ? (() => {
        const p = asker || talkP;
        const l2 = LIGHTS[p.light] || LIGHTS.green;
        return (
          <div className="room-tools room-talk" data-testid="room-talk">
            <span className="room-hint"><i style={{ background: l2.color }} className="talk-dot" /> <b>{p.name}</b>
              {p.ask_id ? " kysyy lupaa puhua kanssasi"
                : p.contact ? " · olette jo tuttuja"
                  : p.asked ? " · odottaa vastaustasi kysymykseen"
                    : next(p, myTile) ? " on vieressäsi" : " · mene viereen kysyäksesi lupaa puhua"}
            </span>
            {!me.face && !p.contact ? (
              <button className="px-btn" onClick={() => setFaceCam(true)} data-testid="talk-face-first">📸 LUO ENSIN KASVOT</button>
            ) : p.ask_id ? (
              <>
                <button className="px-btn" disabled={talkBusy} onClick={() => answer(p, true)} data-testid="talk-accept">HYVÄKSY</button>
                <button className="px-btn ghost" disabled={talkBusy} onClick={() => answer(p, false)} data-testid="talk-decline">HYLKÄÄ</button>
              </>
            ) : !p.contact && !p.asked && (next(p, myTile) ? (
              <button className="px-btn" disabled={talkBusy} onClick={() => askLeave(p)} data-testid="talk-ask">💬 KYSY LUPAA PUHUA</button>
            ) : (
              <button className="px-btn" onClick={() => goNext(p)} data-testid="talk-go">MENE VIEREEN</button>
            ))}
            {!p.ask_id && (head.waiting ? <span className="room-hint">Odotetaan lupaa: {head.waiting.name}</span>
              : <button className="px-btn" onClick={() => head.ask(p.id)} data-testid="head-ask-button">🕳 SUKELLA PÄÄHÄN</button>)}
            {!p.ask_id && <button className="px-btn ghost" onClick={() => setTalk(null)} aria-label="Sulje">✕</button>}
          </div>
        );
      })() : menuItem && !pending && !sel && !shot ? (
        <div className="room-tools room-menu" data-testid="room-menu">
          <img className="room-pending" src={menuItem.img} alt="Valittu tavara" />
          <button className="px-btn" onClick={() => { setLook(menuItem.id); setMenu(null); }} data-testid="room-look">KATSO</button>
          {!visiting && (
            <>
              <button className="px-btn" onClick={() => { setSel(menuItem.id); setMenu(null); }} data-testid="room-move">SIIRRÄ</button>
              <button className="px-btn" onClick={() => remove(menuItem.id)} data-testid="room-delete">POISTA</button>
            </>
          )}
          <button className="px-btn ghost" onClick={() => setMenu(null)} aria-label="Sulje">✕</button>
        </div>
      ) : !visiting && lightOpen && !shot ? (
        <div className="room-floor-ui">
          <LightPicker value={me.light} onPick={pick} disabled={busy} />
        </div>
      ) : canSay && !pending && !sel && !shot ? (
        <form className="room-say" onSubmit={sayIt} data-testid="room-say">
          <input value={words} onChange={(e) => setWords(e.target.value)} maxLength={200}
            placeholder={inKoppi(myTile) ? "Kuiskaa kopissa: vain kopissa olevat näkevät" : "Sano jotain: koko huone näkee"}
            aria-label="Sano" data-testid="room-say-input" />
          <button className="px-btn" type="submit" disabled={!words.trim()} data-testid="room-say-send">SANO</button>
        </form>
      ) : !visiting && (
        <div className="room-tools">
          {shot ? null : pending ? (
            <>
              <img className="room-pending" src={pending.img} alt="Uusi tavara" />
              <span className="room-hint">
                Valitse paikka: lattia{pending.size !== "maxi" ? ", seinä tai toisen esineen päällä" : ""}
              </span>
              <button className="px-btn" onClick={() => setPending(null)} data-testid="room-cancel">PERU</button>
            </>
          ) : sel ? (
            <>
              <span className="room-hint">Valitse uusi paikka</span>
              <button className="px-btn" onClick={() => setSel(null)}>VALMIS</button>
            </>
          ) : (
            <button className="px-btn" disabled={!!cutFile || !canAdd} onClick={() => fileRef.current?.click()}
              data-testid="room-add">
              {cutFile ? "RAJATAAN…" : canAdd ? "POIMI PÄIVÄN ESINE" : "SEURAAVA POIMINTA HUOMENNA"}
            </button>
          )}
        </div>
      )}
      </div>
      {!visiting && (
        <input ref={fileRef} type="file" accept="image/*" capture="environment" hidden onChange={onPhoto}
          data-testid="room-file" />
      )}
      {playOpen && <WordPotCard onClose={() => setPlayOpen(false)} />}
      {dateOpen && <PicselDateCard onClose={() => setDateOpen(false)} />}
      {faceCam && (
        <FaceCamera onCancel={() => setFaceCam(false)} onDone={async () => { setFaceCam(false); await refresh(); await load(); }} />
      )}
      {lookItem && (
        <div className="room-look" onClick={() => setLook(null)} role="dialog" aria-label="Tavara isona" data-testid="room-look-view">
          <img src={lookItem.img} alt="Tavara isona" />
          <p className="room-label">
            {(ITEM_SIZES[lookItem.size] || ITEM_SIZES.midi).label}
            {lookItem.created_at ? ` · poimittu ${new Date(lookItem.created_at).toLocaleDateString("fi-FI")}` : ""}
          </p>
          <button className="px-btn" onClick={() => setLook(null)} data-testid="room-look-close">SULJE</button>
        </div>
      )}
      {cutFile ? <PhotoCutout file={cutFile} onDone={cutDone} onCancel={() => setCutFile(null)} /> : null}
      {shot && (
        <div className="room-shot" data-testid="photo-mode">
          <p className="room-label">POIMIT ESINEEN · VALITSE SEN KOKO</p>
          <div className="room-shot-stage">
            <svg className="room-shot-person" viewBox="-30 -104 60 106" style={{ height: `${(FIGURE_H / ITEM_SIZES.maxi.h) * 100}%` }}>
              <StickFigure color="#2de2e6" step={0} figure={myFigure} />
            </svg>
            {Object.entries(ITEM_SIZES).map(([k, v]) => (
              <img key={k} src={shot.sprites[k]} alt="" className={k === shot.size ? "on" : ""}
                style={{ height: `${(v.h / ITEM_SIZES.maxi.h) * 100}%` }} />
            ))}
          </div>
          <div className="room-sizes">
            {Object.entries(ITEM_SIZES).map(([k, v]) => (
              <button key={k} className={`px-btn size-btn${k === shot.size ? " on" : ""}`}
                onClick={() => setShot({ ...shot, size: k })} data-testid={`size-${k}`}>
                {v.label}<small>{v.hint}</small>
              </button>
            ))}
          </div>
          <div className="room-shot-go">
            <button className="px-btn ghost" onClick={() => setShot(null)}>PERU</button>
            <button className="px-btn" data-testid="photo-place"
              onClick={() => { setPending({ img: shot.sprites[shot.size], size: shot.size }); setShot(null); }}>
              VALITSE PAIKKA
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
