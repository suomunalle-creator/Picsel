import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

const POLL = 2000;
const SHORT = 30;

export const useHead = () => {
  const [data, setData] = useState(null);
  const load = useCallback(() => api.head().then(setData).catch(() => {}), []);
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
const FIGURE_MAX = 36; // pixels: the people stay small however close the view goes
const LIGHT = 10; // metres a head lights around itself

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
  const shown = useRef({}); // where each figure is drawn right now, gliding towards where it is
  const people = useRef([]);
  people.current = v?.people || [];
  const fingers = useRef(new Map());
  const gesture = useRef(null);
  const open = !!v;
  useEffect(() => {
    if (!open) {
      shown.current = {};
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
      people.current.forEach((p) => {
        const c = shown.current[p.id] || { x: p.x, y: p.y };
        shown.current[p.id] = { x: c.x + (p.x - c.x) * 0.08, y: c.y + (p.y - c.y) * 0.08 };
      });
      setFrame((n) => n + 1);
    };
    raf = requestAnimationFrame(step);
    return () => { window.removeEventListener("resize", on); cancelAnimationFrame(raf); };
  }, [open]);
  if (!v) return null;
  const { W, H } = size;
  const limit = (k) => Math.max(FARTHEST, Math.min(CLOSEST, k));
  const mid = [W / 2, H * 0.45];
  const at = (x, y, c = cam) => [mid[0] + (x - c.x) * c.k, mid[1] + (y - c.y) * c.k];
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
    if (g && !g.moved && e.type === "pointerup") head.move(cam.x + (e.clientX - mid[0]) / cam.k, cam.y + (e.clientY - mid[1]) / cam.k);
    if (fingers.current.size) begin(true);
    else gesture.current = null;
  };
  const zoomBy = (factor) => setCam((c) => zoomAt(c, factor, mid[0], mid[1]));
  const home = () => {
    const p = shown.current[v.me];
    if (p) setCam({ x: p.x, y: p.y, k: START });
  };
  const place = (p) => shown.current[p.id] || p;
  const tall = Math.min(FIGURE_MAX, PERSON * cam.k); // a person's height on the screen
  const [one, two] = v.people.map((p) => at(place(p).x, place(p).y));
  const together = tall < 7 && !!two && Math.hypot(one[0] - two[0], one[1] - two[1]) < 40;
  // The latest line of each figure stays until its writer starts a new one; older one first, so that the newer is raised.
  const fresh = v.people.map((p) => ({ p, line: [...v.lines].reverse().find((l) => l.from_id === p.id) }))
    .filter((b) => b.line)
    .sort((a, b) => a.line.at.localeCompare(b.line.at))
    .map((b) => ({ ...b, xy: at(place(b.p).x, place(b.p).y) }));
  const unit = [0.1, 1, 10, 100, 1000].find((u) => u * cam.k >= 40) || 1000;
  const send = (e) => {
    e.preventDefault();
    if (text.trim()) head.say(text).then((ok) => ok && setText(""));
  };
  return createPortal(
    <div className="head-space" data-testid="head-space">
      <svg width={W} height={H} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up}
        onWheel={(e) => { const z = Math.exp(-e.deltaY * 0.002); setCam((c) => zoomAt(c, z, e.clientX, e.clientY)); }}>
        <rect width={W} height={H} fill="#000" />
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
          return <Bubble key={`${p.id}-${line.at}`} x={xy[0]} y={xy[1] - Math.max(4, tall / 2) - 3} text={line.text} color={p.color} lift={lift} />;
        })}
        <g className="head-scale" transform={`translate(12 ${H - 72})`}>
          <path d={`M0,-4 V0 H${unit * cam.k} V-4`} fill="none" stroke="#9aa" />
          <text y="-8" fontSize="10" fontFamily="monospace" fill="#9aa">{unit >= 1000 ? "1 km" : unit < 1 ? "10 cm" : `${unit} m`}</text>
        </g>
      </svg>
      <div className="head-top">
        <span>{v.mine ? "Sinun pääsi" : `${v.people[0].name}: pää`}</span>
        <button type="button" className="px-btn" onClick={head.leave}>{v.mine ? "LOPETA VIERAILU" : "ULOS PÄÄSTÄ"}</button>
      </div>
      <div className="head-zoom">
        <button type="button" className="px-btn" onClick={() => zoomBy(2)} aria-label="Lähennä">+</button>
        <button type="button" className="px-btn" onClick={() => zoomBy(0.5)} aria-label="Loitonna">−</button>
        <button type="button" className="px-btn" onClick={home} aria-label="Palaa omaan hahmoon">⌂</button>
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
