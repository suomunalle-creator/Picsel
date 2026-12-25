import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

const POLL = 2000;
const BUBBLE_MS = 8000;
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
    move: (x, y) => run(() => api.headMove(data.visit.id, x, y)),
    leave: () => run(() => api.headLeave(data.visit.id)),
  };
};

// Stars at fixed places in a tile that repeats for ever.
const STARS = Array.from({ length: 60 }, (_, i) => ({ x: (i * 137) % 400, y: (i * 251 + 31) % 400, r: 0.6 + (i % 3) * 0.5 }));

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

// The space inside a head: black, endless, two tiny floating figures. Drag to look around,
// tap to float there.
export const HeadSpace = ({ head, Figure }) => {
  const v = head.visit;
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [text, setText] = useState("");
  const [drag, setDrag] = useState(null);
  const [size, setSize] = useState({ W: window.innerWidth, H: window.innerHeight });
  const [, tick] = useState(0);
  useEffect(() => {
    const on = () => setSize({ W: window.innerWidth, H: window.innerHeight });
    window.addEventListener("resize", on);
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => { window.removeEventListener("resize", on); clearInterval(id); };
  }, []);
  if (!v) return null;
  const { W, H } = size;
  const cx = W / 2 + pan.x;
  const cy = H * 0.45 + pan.y;
  const mod = (n) => ((n % 400) + 400) % 400;
  const down = (e) => setDrag({ x: e.clientX, y: e.clientY, pan, moved: false });
  const moveDrag = (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    const dy = e.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 8) return;
    if (!drag.moved) setDrag({ ...drag, moved: true });
    setPan({ x: drag.pan.x + dx, y: drag.pan.y + dy });
  };
  const up = (e) => {
    if (drag && !drag.moved) head.move(e.clientX - cx, e.clientY - cy);
    setDrag(null);
  };
  // The newest fresh line of each figure, older one first so that the newer is raised.
  const fresh = v.people.map((p) => ({ p, line: [...v.lines].reverse().find((l) => l.from_id === p.id) }))
    .filter((b) => b.line && Date.now() - Date.parse(b.line.at) < BUBBLE_MS)
    .sort((a, b) => a.line.at.localeCompare(b.line.at));
  const send = (e) => {
    e.preventDefault();
    if (text.trim()) head.say(text).then((ok) => ok && setText(""));
  };
  return createPortal(
    <div className="head-space" data-testid="head-space">
      <svg width={W} height={H} onPointerDown={down} onPointerMove={moveDrag} onPointerUp={up} onPointerCancel={() => setDrag(null)}>
        {Array.from({ length: (Math.ceil(W / 400) + 1) * (Math.ceil(H / 400) + 1) }, (_, k) => {
          const cols = Math.ceil(W / 400) + 1;
          const ox = mod(pan.x * 0.4) - 400 + (k % cols) * 400;
          const oy = mod(pan.y * 0.4) - 400 + Math.floor(k / cols) * 400;
          return <g key={k} transform={`translate(${ox} ${oy})`}>{STARS.map((s, i) => <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="#fff" opacity="0.6" />)}</g>;
        })}
        {v.people.map((p, i) => (
          <g key={p.id} className="head-figure" style={{ transform: `translate(${cx + p.x}px, ${cy + p.y}px)` }}>
            <g className="head-float" style={{ animationDelay: `${-i * 1.7}s` }}>
              <g transform="scale(0.42) translate(0 45)"><Figure color={p.color} step={0} figure={p.figure} width={7} id={`head-${p.id}`} /></g>
              <text y="34" textAnchor="middle" fontSize="10" fontFamily="monospace" fill={p.color}>{p.id === v.me ? "sinä" : p.name}</text>
            </g>
          </g>
        ))}
        {fresh.map(({ p, line }, i) => {
          const other = fresh[0].p;
          const close = i > 0 && Math.abs(other.x - p.x) < 220 && Math.abs(other.y - p.y) < 60;
          const lift = close ? 24 + Math.max(0, p.y - other.y) : 0;
          return <Bubble key={`${p.id}-${line.at}`} x={cx + p.x} y={cy + p.y - 33} text={line.text} color={p.color} lift={lift} />;
        })}
      </svg>
      <div className="head-top">
        <span>{v.mine ? "Sinun pääsi" : `${v.people[0].name}: pää`}</span>
        <button type="button" className="px-btn" onClick={head.leave}>{v.mine ? "LOPETA VIERAILU" : "ULOS PÄÄSTÄ"}</button>
      </div>
      <form className="head-say" onSubmit={send}>
        <input className="group-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={120} placeholder="Vain te näette" aria-label="Yksityisviesti" />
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
