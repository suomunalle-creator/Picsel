import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

const POLL = 2000;
const SHORT = 30;

export const useHead = () => {
  const [data, setData] = useState(null);
  // Only changes to the pixels are fetched; the rest are kept here.
  const seen = useRef({ visit: "", since: 0, map: new Map(), list: [] });
  const load = useCallback(function fetchHead() {
    return api.head({ visit: seen.current.visit, since: seen.current.since }).then((d) => {
      if (d.visit) {
        if (seen.current.visit !== d.visit.id) seen.current = { visit: d.visit.id, since: 0, map: new Map(), list: [] };
        const box = seen.current;
        let changed = false;
        (d.visit.changes || []).forEach(({ k, c, n }) => {
          box.since = Math.max(box.since, n);
          if (c < 0) changed = box.map.delete(k) || changed;
          else if (box.map.get(k) !== c) { box.map.set(k, c); changed = true; }
        });
        if (changed) box.list = [...box.map].map(([k, c]) => ({ k, c }));
        d.visit.pixels = box.list;
      }
      setData(d);
      if (d.visit?.more) return fetchHead();
      return null;
    }).catch(() => {});
  }, []);
  useEffect(() => {
    load();
    const id = setInterval(load, POLL);
    return () => clearInterval(id);
  }, [load]);
  const run = async (call) => {
    try {
      const r = await call();
      await load();
      return r || true;
    } catch (e) {
      toast.error(errText(e));
      await load();
      return null;
    }
  };
  return {
    visit: data?.visit || null,
    asks: data?.asks || [],
    waiting: data?.waiting || null,
    ask: async (id) => {
      const r = await run(() => api.headAsk(id));
      if (r) toast(`Kysytty: ${r.name}`);
    },
    answer: (id, accept) => run(() => api.headAnswer(id, accept)),
    say: (text) => run(() => api.headSay(data.visit.id, text)),
    own: () => run(() => api.headOwn()),
    build: (at, color, remove) => run(() => api.headBuild(data.visit.id, at, color, remove)),
    askBuild: () => run(() => api.headBuildAsk(data.visit.id)),
    answerBuild: (allow) => run(() => api.headBuildAnswer(data.visit.id, allow)),
    typing: () => api.headTyping(data.visit.id).then(load).catch(() => {}),
    move: (x, y) => run(() => api.headMove(data.visit.id, x, y)),
    leave: () => run(() => api.headLeave(data.visit.id)),
  };
};

// The space is measured in metres and starts empty: no walls, nothing ready-made. A person is
// 1.8 m tall. Whatever there will be, the players build.
const PERSON = 1.8;
const START = 25; // pixels per metre on arrival
const FARTHEST = 0.1;
const CLOSEST = 600; // close enough to look at small details of what gets built
const BUILD = 160; // pixels per metre when building starts: a whole person and the pixels beside them fit a phone
const BUBBLE_TOP = 170; // pixels: the highest a bubble grows from while its figure is in view
const LIGHT = 10; // metres a head lights around itself
const PIXEL = 0.09; // metres: a building pixel is about the size of a figure's fist
const PAINT = ["#39ff14", "#2de2e6", "#ff3b8d", "#ffd21f", "#ffffff", "#ff7b00"];
const TURN = Math.PI / 8;
const DRAWN = 4000; // a phone cannot draw more at once; the nearest to the middle of the view are shown
// The six faces of a pixel cube: which neighbour it looks at, and its corners.
const FACES = [
  [[1, 0, 0], [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]]], [[-1, 0, 0], [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]]],
  [[0, 1, 0], [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]]], [[0, -1, 0], [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]]],
  [[0, 0, 1], [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]]], [[0, 0, -1], [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]]],
];
// A pixel put against a face can sit in three ways: straight out of it, a stair step, or corner to
// corner. Tapping the new pixel changes between them, and the chosen one is where building goes on.
const POSES = ["suora", "porras", "kulmittain"];
// Seen head-on, a step towards the viewer would hide behind the old pixel: it goes up instead.
const stepsFrom = (face, headOn) => {
  const n = headOn ? [0, -1, 0] : FACES[face][0];
  // The two directions along the face; "up" first where the face has it (y runs down).
  const [u, w] = n[1] ? [[1, 0, 0], [0, 0, 1]] : [[0, -1, 0], n[0] ? [0, 0, 1] : [1, 0, 0]];
  const add = (...v) => [0, 1, 2].map((i) => v.reduce((sum, a) => sum + a[i], 0));
  return [n, add(n, u), add(n, u, w)];
};
const plus = (a, b) => a.map((value, i) => value + b[i]);
// A view without perspective, turned by yaw around the upright and by pitch over the level.
// x runs right, y down and z towards the viewer; depth grows towards the viewer.
const viewOf = (cam, turn, mid) => {
  const [ca, sa, cb, sb] = [Math.cos(turn.yaw), Math.sin(turn.yaw), Math.cos(turn.pitch), Math.sin(turn.pitch)];
  const spin = (x, y, z) => {
    const x1 = x * ca + z * sa;
    const z1 = -x * sa + z * ca;
    return [x1, y * cb + z1 * sb, -y * sb + z1 * cb];
  };
  const at = (x, y, z = 0) => {
    const [X, Y] = spin(x - cam.x, y - cam.y, z);
    return [mid[0] + X * cam.k, mid[1] + Y * cam.k];
  };
  // The point on the flat layer z = layer that is under a screen point, or null when seen edge-on.
  const onLayer = (sx, sy, layer) => {
    const X = (sx - mid[0]) / cam.k - layer * sa;
    const Y = (sy - mid[1]) / cam.k - layer * ca * sb;
    if (Math.abs(ca) < 0.2 || Math.abs(cb) < 0.2) return null;
    const dx = X / ca;
    const dy = (Y + dx * sa * sb) / cb;
    return [dx + cam.x, dy + cam.y];
  };
  return { at, onLayer, spin };
};

// A speech bubble growing out of a head. `lift` raises it so that two close bubbles never overlap.
const Bubble = ({ x, y, text, color, lift }) => {
  const short = text.length > SHORT ? `${text.slice(0, SHORT - 1)}…` : text;
  const w = short.length * 6.6 + 14;
  const top = y - 26 - lift;
  return (
    <g className="head-bubble" style={{ transformOrigin: `${x}px ${y}px` }}>
      <path d={`M${x - 4},${top + 18} L${x},${y} L${x + 4},${top + 18}`} fill="#fff" stroke={color} />
      <rect x={x - w / 2} y={top} width={w} height="19" rx="9" fill="#fff" stroke={color} strokeWidth="1.5" />
      <text x={x} y={top + 13} textAnchor="middle" fontSize="11" fontFamily="monospace" fill="#111">{short}</text>
    </g>
  );
};

// The space inside a head: a cave kilometres wide with two small floating people. Pinch or
// +/- to zoom, drag to look around, tap to float there.
export const HeadSpace = ({ head, Figure }) => {
  const v = head.visit;
  const [cam, setCam] = useState({ x: 0, y: 0, k: START }); // the middle of the view (m) and pixels per metre
  const [text, setText] = useState("");
  const [size, setSize] = useState({ W: window.innerWidth, H: window.innerHeight });
  const [, setFrame] = useState(0);
  const [turn, setTurn] = useState({ yaw: 0, pitch: 0 });
  const [tool, setTool] = useState(""); // "" = float around, "add" or "remove" pixels
  const [color, setColor] = useState(0);
  const [layer, setLayer] = useState(0); // how deep a pixel goes when tapped into empty space
  const [chain, setChain] = useState(null); // { at, from, steps, pose }: the newest pixel and its direction
  const busy = useRef(false);
  const shown = useRef({}); // where each figure is drawn right now, gliding towards where it is
  const people = useRef([]);
  people.current = v?.people || [];
  const fingers = useRef(new Map());
  const gesture = useRef(null);
  const open = !!v;
  useEffect(() => {
    if (!open) {
      shown.current = {};
      setTurn({ yaw: 0, pitch: 0 });
      setTool("");
      setChain(null);
      setLayer(0);
      setCam({ x: 0, y: 0, k: START });
      return undefined;
    }
    const on = () => setSize({ W: window.innerWidth, H: window.innerHeight });
    window.addEventListener("resize", on);
    let raf;
    let last = 0;
    const step = (t) => {
      raf = requestAnimationFrame(step);
      if (t - last < 33) return;
      last = t;
      let moved = false;
      people.current.forEach((p) => {
        if (!shown.current[p.id] || Math.hypot(p.x - shown.current[p.id].x, p.y - shown.current[p.id].y) > 0.01) moved = true;
        else return;
        const c = shown.current[p.id] || { x: p.x, y: p.y };
        shown.current[p.id] = { x: c.x + (p.x - c.x) * 0.08, y: c.y + (p.y - c.y) * 0.08 };
      });
      if (moved) setFrame((n) => n + 1);
    };
    raf = requestAnimationFrame(step);
    return () => { window.removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, [open]);
  const pixels = v?.pixels;
  const filled = useMemo(() => new Set((pixels || []).map((p) => p.k)), [pixels]);
  if (!v) return null;
  const { W, H } = size;
  const limit = (k) => Math.max(FARTHEST, Math.min(CLOSEST, k));
  const mid = [W / 2, H * 0.45];
  const view = viewOf(cam, turn, mid);
  const at = view.at;
  const canBuild = v.mine || v.building === "yes";
  const building = canBuild && !!tool;
  // Zoom keeping the point under the fingers where it is.
  const zoomAt = (c, factor, sx, sy) => {
    const k = limit(c.k * factor);
    const wx = c.x + (sx - mid[0]) / c.k;
    const wy = c.y + (sy - mid[1]) / c.k;
    return { k, x: wx - (sx - mid[0]) / k, y: wy - (sy - mid[1]) / k };
  };
  const begin = (moved) => {
    const list = [...fingers.current.values()];
    const c = list.length > 1 ? [(list[0].x + list[1].x) / 2, (list[0].y + list[1].y) / 2] : list[0] ? [list[0].x, list[0].y] : null;
    const d = list.length > 1 ? Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) : 0;
    gesture.current = c && { c, d, cam, moved };
  };
  const down = (e) => {
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    e.currentTarget.setPointerCapture?.(e.pointerId);
    begin(fingers.current.size > 1);
  };
  const drag = (e) => {
    if (!fingers.current.has(e.pointerId)) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const g = gesture.current;
    if (!g) return;
    const list = [...fingers.current.values()];
    const c = list.length > 1 ? [(list[0].x + list[1].x) / 2, (list[0].y + list[1].y) / 2] : [list[0].x, list[0].y];
    if (!g.moved && Math.hypot(c[0] - g.c[0], c[1] - g.c[1]) < 8) return;
    g.moved = true;
    const factor = list.length > 1 && g.d ? Math.hypot(list[0].x - list[1].x, list[0].y - list[1].y) / g.d : 1;
    const z = zoomAt(g.cam, factor, g.c[0], g.c[1]);
    setCam({ k: z.k, x: z.x - (c[0] - g.c[0]) / z.k, y: z.y - (c[1] - g.c[1]) / z.k });
  };
  const up = (e) => {
    const g = gesture.current;
    fingers.current.delete(e.pointerId);
    if (g && !g.moved && e.type === "pointerup") tap(e.clientX, e.clientY);
    if (fingers.current.size) begin(true);
    else gesture.current = null;
  };
  // One change at a time, so that a quick second tap cannot leave two pixels behind.
  const once = async (work) => {
    if (busy.current) return;
    busy.current = true;
    try {
      await work();
    } finally {
      busy.current = false;
    }
  };
  // The next free way to sit; the new pixel is made before the old one goes, so none is lost.
  const turnPose = () => once(async () => {
    for (let i = 1; i < POSES.length; i++) {
      const pose = (chain.pose + i) % POSES.length;
      const to = plus(chain.from, chain.steps[pose]);
      if (filled.has(to.join(","))) continue;
      if (!(await head.build(to, color, false))) return;
      await head.build(chain.at, 0, true);
      setChain({ ...chain, at: to, pose });
      return;
    }
    toast("Ei tilaa kääntää");
  });
  const goOn = () => once(async () => {
    const to = plus(chain.at, chain.steps[chain.pose]);
    if (filled.has(to.join(","))) return void toast("Tässä on jo pikseli");
    if (await head.build(to, color, false)) setChain({ ...chain, from: chain.at, at: to });
  });
  // A tap floats you there, or in building adds, turns or removes a pixel.
  const tap = (sx, sy) => {
    const target = document.elementFromPoint?.(sx, sy);
    const hit = target?.dataset?.pixel;
    if (building && tool === "remove") {
      if (hit) {
        const k = hit.split("|")[0];
        if (chain?.at.join(",") === k) setChain(null);
        head.build(k.split(",").map(Number), 0, true);
      }
      return;
    }
    if (building && hit) {
      const [k, face] = hit.split("|");
      if (chain && chain.at.join(",") === k) return void turnPose();
      const from = k.split(",").map(Number);
      const steps = stepsFrom(Number(face), view.spin(...FACES[Number(face)][0])[2] > 0.95);
      const to = plus(from, steps[0]);
      once(async () => {
        if (await head.build(to, color, false)) setChain({ at: to, from, steps, pose: 0 });
      });
      return;
    }
    const p = view.onLayer(sx, sy, building ? (layer + 0.5) * PIXEL : 0);
    if (!p) return toast("Käännä näkymää suoremmaksi");
    if (building) {
      setChain(null);
      head.build([Math.floor(p[0] / PIXEL), Math.floor(p[1] / PIXEL), layer], color, false);
    }
    else head.move(p[0], p[1]);
  };
  const startBuild = () => {
    const me = shown.current[v.me] || { x: 0, y: 0 };
    setTool("add");
    setCam((c) => ({ x: me.x + 0.6, y: me.y, k: BUILD }));
  };
  const zoomBy = (factor) => setCam((c) => zoomAt(c, factor, mid[0], mid[1]));
  const home = () => {
    const p = shown.current[v.me];
    setTurn({ yaw: 0, pitch: 0 });
    if (p) setCam({ x: p.x, y: p.y, k: START });
  };
  const place = (p) => shown.current[p.id] || p;
  const tall = PERSON * cam.k; // a person's height on the screen, in the same scale as the pixels
  const [one, two] = v.people.map((p) => at(place(p).x, place(p).y));
  const together = tall < 7 && !!two && Math.hypot(one[0] - two[0], one[1] - two[1]) < 40;
  // The latest line of each figure stays until its writer starts a new one; older one first, so that the newer is raised.
  const fresh = v.people.map((p) => ({ p, line: [...v.lines].reverse().find((l) => l.from_id === p.id) }))
    .filter((b) => b.line)
    .sort((a, b) => a.line.at.localeCompare(b.line.at))
    .map((b) => ({ ...b, xy: at(place(b.p).x, place(b.p).y) }));
  const unit = [0.1, 1, 10, 100, 1000].find((u) => u * cam.k >= 40) || 1000;
  // Pixels show in the light of the heads and fade into the dark beyond it. Far ones first.
  const lights = v.people.map((p) => place(p));
  const faces = [];
  const edge = PIXEL * cam.k;
  let shownPixels = [];
  (v.pixels || []).forEach(({ k, c }) => {
    const g = k.split(",").map(Number);
    const [sx, sy] = at((g[0] + 0.5) * PIXEL, (g[1] + 0.5) * PIXEL, (g[2] + 0.5) * PIXEL);
    if (sx < -edge || sy < -edge || sx > W + edge || sy > H + edge) return;
    shownPixels.push({ k, c, g, off: (sx - mid[0]) ** 2 + (sy - mid[1]) ** 2 });
  });
  if (shownPixels.length > DRAWN) shownPixels = shownPixels.sort((a, b) => a.off - b.off).slice(0, DRAWN);
  shownPixels.forEach(({ k, c, g }) => {
    const far = Math.min(...lights.map((l) => Math.hypot((g[0] + 0.5) * PIXEL - l.x, (g[1] + 0.5) * PIXEL - l.y, (g[2] + 0.5) * PIXEL)));
    const lit = Math.max(0.12, Math.min(1, 1.5 - far / LIGHT));
    FACES.forEach(([n, corners], i) => {
      const depth = view.spin(...n)[2];
      if (depth <= 0.01 || filled.has(`${g[0] + n[0]},${g[1] + n[1]},${g[2] + n[2]}`)) return;
      const mean = view.spin((g[0] + 0.5 + n[0] / 2) * PIXEL - cam.x, (g[1] + 0.5 + n[1] / 2) * PIXEL - cam.y, (g[2] + 0.5 + n[2] / 2) * PIXEL)[2];
      faces.push({ key: `${k}|${i}`, mean, c, lit,
        points: corners.map((o) => at((g[0] + o[0]) * PIXEL, (g[1] + o[1]) * PIXEL, (g[2] + o[2]) * PIXEL).join(",")).join(" ") });
    });
  });
  faces.sort((a, b) => a.mean - b.mean);
  const turnBy = (yaw, pitch) => setTurn((t) => ({ yaw: t.yaw + yaw, pitch: Math.max(-1.2, Math.min(1.2, t.pitch + pitch)) }));
  const send = (e) => {
    e.preventDefault();
    if (text.trim()) head.say(text).then((ok) => ok && setText(""));
  };
  return createPortal(
    <div className="head-space" data-testid="head-space">
      <svg width={W} height={H} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}
        onWheel={(e) => { const z = Math.exp(-e.deltaY * 0.002); setCam((c) => zoomAt(c, z, e.clientX, e.clientY)); }}>
        <rect width={W} height={H} fill="#000" />
        {faces.map((face) => (
          <polygon key={face.key} data-pixel={face.key} points={face.points} fill="#050308" stroke={building && chain && face.key.startsWith(`${chain.at.join(",")}|`) ? "#fff" : PAINT[face.c]} strokeOpacity={face.lit}
            strokeWidth={Math.max(0.6, Math.min(3, cam.k * 0.012))} strokeLinejoin="round" />
        ))}
        {v.people.map((p) => {
          const [x, y] = at(place(p).x, place(p).y);
          return <circle key={p.id} className="head-glow" cx={x} cy={y - tall * 0.34} r={Math.max(10, LIGHT * cam.k * 0.7)} fill={p.color} />;
        })}
        {v.people.map((p, i) => {
          const [x, y] = at(place(p).x, place(p).y);
          return (
            <g key={p.id} className="head-figure" transform={`translate(${x} ${y})`}>
              <g className="head-float" style={{ animationDelay: `${-i * 1.7}s`, "--bob": `${Math.min(9, tall * 0.2)}px` }}>
                {tall >= 7
                  ? <g transform={`scale(${tall / 100}) translate(0 50)`}><Figure color={p.color} step={0} figure={p.figure} width={7} id={`head-${p.id}`} /></g>
                  : <circle r="2" fill={p.color} />}
                <text y={tall / 2 + 13} textAnchor="middle" fontSize="10" fontFamily="monospace" fill={p.color}>{together ? (i ? "te kaksi" : "") : p.id === v.me ? "sinä" : p.name}</text>
              </g>
            </g>
          );
        })}
        {fresh.map(({ p, line, xy }, i) => {
          const other = fresh[0].xy;
          const close = i > 0 && Math.abs(other[0] - xy[0]) < 220 && Math.abs(other[1] - xy[1]) < 60;
          const lift = close ? 24 + Math.max(0, xy[1] - other[1]) : 0;
          // Seen close, the head can be above the screen: the bubble then stays below the buttons at the top.
          const crown = xy[1] - Math.max(4, tall / 2) - 3;
          const y = xy[1] + tall / 2 > BUBBLE_TOP ? Math.max(BUBBLE_TOP, crown) : crown;
          return <Bubble key={`${p.id}-${line.at}`} x={xy[0]} y={y} text={line.text} color={p.color} lift={lift} />;
        })}
        <g className="head-scale" transform="translate(12 128)">
          <path d={`M0,-4 V0 H${unit * cam.k} V-4`} fill="none" stroke="#9aa" />
          <text y="-8" fontSize="10" fontFamily="monospace" fill="#9aa">{unit >= 1000 ? "1 km" : unit < 1 ? "10 cm" : `${unit} m`}</text>
        </g>
      </svg>
      <div className="head-top">
        <span>{v.mine ? "Sinun pääsi" : `${v.people[0].name}: pää`}</span>
        <button type="button" className="px-btn" onClick={head.leave}>{v.solo ? "ULOS PÄÄSTÄ" : v.mine ? "LOPETA VIERAILU" : "ULOS PÄÄSTÄ"}</button>
      </div>
      <div className="head-zoom">
        <button type="button" className="px-btn" onClick={() => zoomBy(2)} aria-label="Lähennä">+</button>
        <button type="button" className="px-btn" onClick={() => zoomBy(0.5)} aria-label="Loitonna">−</button>
        <button type="button" className="px-btn" onClick={home} aria-label="Palaa omaan hahmoon">⌂</button>
      </div>
      <div className="head-build">
        {!v.mine && v.building === "" && <button type="button" className="px-btn" onClick={head.askBuild}>KYSY LUPA RAKENTAA</button>}
        {!v.mine && v.building === "asked" && <span>Odotetaan omistajan päätöstä</span>}
        {v.mine && v.building === "asked" && (
          <>
            <span>{v.people.find((p) => p.id !== v.me)?.name} haluaa rakentaa</span>
            <button type="button" className="px-btn" onClick={() => head.answerBuild(true)}>KYLLÄ</button>
            <button type="button" className="px-btn ghost" onClick={() => head.answerBuild(false)}>EI</button>
          </>
        )}
        {v.mine && v.building === "yes" && <button type="button" className="px-btn ghost" onClick={() => head.answerBuild(false)}>LOPETA VIERAAN RAKENNUSLUPA</button>}
        {canBuild && !tool && <button type="button" className="px-btn" onClick={startBuild}>RAKENNA</button>}
        {building && (
          <>
            <button type="button" className={`px-btn${tool === "add" ? "" : " ghost"}`} onClick={() => setTool("add")}>LISÄÄ</button>
            <button type="button" className={`px-btn${tool === "remove" ? "" : " ghost"}`} onClick={() => setTool("remove")}>POISTA</button>
            <button type="button" className="px-btn ghost" onClick={() => setTool("")}>VALMIS</button>
            {tool === "add" && chain && <button type="button" className="px-btn" onClick={goOn} data-testid="head-go-on">JATKA ➜</button>}
            {tool === "add" && <span data-testid="head-pose">{chain ? POSES[chain.pose] : "napauta palikan sivua"}</span>}
            {PAINT.map((c, i) => (
              <button type="button" key={c} className="build-swatch" aria-label={`Väri ${i + 1}`} style={{ background: c, opacity: color === i ? 1 : 0.35 }} onClick={() => setColor(i)} />
            ))}
            <button type="button" className="px-btn ghost" onClick={() => setLayer((n) => n - 1)} aria-label="Syvemmälle">SYVEMMÄLLE</button>
            <button type="button" className="px-btn ghost" onClick={() => setLayer((n) => n + 1)} aria-label="Lähemmäs">LÄHEMMÄS</button>
            <span>kerros {layer}</span>
          </>
        )}
      </div>
      <div className="head-turn">
        <button type="button" className="px-btn" onClick={() => turnBy(-TURN, 0)} aria-label="Käännä vasemmalle">◀</button>
        <button type="button" className="px-btn" onClick={() => turnBy(TURN, 0)} aria-label="Käännä oikealle">▶</button>
        <button type="button" className="px-btn" onClick={() => turnBy(0, TURN)} aria-label="Katso ylempää">▲</button>
        <button type="button" className="px-btn" onClick={() => turnBy(0, -TURN)} aria-label="Katso alempaa">▼</button>
      </div>
      <form className="head-say" onSubmit={send}>
        <input className="group-input" value={text} onChange={(e) => {
          if (!text && e.target.value) head.typing();
          setText(e.target.value);
        }} maxLength={120} placeholder="Vain te näette" aria-label="Yksityisviesti" />
        <button type="submit" className="px-btn">SANO</button>
      </form>
    </div>,
    document.body,
  );
};

export const HeadAsks = ({ head }) => (head.visit || !head.asks.length ? null : createPortal(
  <div className="head-ask" role="dialog" aria-label="Pyyntö tulla päähäsi" data-testid="head-ask">
    {head.asks.slice(0, 1).map((a) => (
      <div key={a.id}>
        <p>Saako <b>{a.name}</b> tulla päähäsi?</p>
        <button type="button" className="px-btn" onClick={() => head.answer(a.id, true)}>KYLLÄ</button>{" "}
        <button type="button" className="px-btn ghost" onClick={() => head.answer(a.id, false)}>EI</button>
      </div>
    ))}
  </div>,
  document.body,
));
