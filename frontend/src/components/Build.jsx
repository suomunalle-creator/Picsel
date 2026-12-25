import { GroupPanel, ProposePanel } from "./Group";
import { useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

// The building console: pick a word, then one of its choices. It looks like commands but only
// stands in for buttons; no code is run. Nothing changes before KYLLÄ, and others see the cube
// only after TOTEUTA.
export const KINDS = { seina: "seinä", hylly: "hylly", poyta: "pöytä", ovi: "ovi", valo: "valo" };
export const BUILD_COLORS = ["#2de2e6", "#39ff14", "#ff2e88", "#ff8c42", "#ffe14d", "#b48cff"];
const COLOR_NAMES = ["sininen", "vihreä", "pinkki", "oranssi", "keltainen", "violetti"];

// Width, depth and height of each thing on its tile (tile = 1), before turning.
const SHAPES = {
  seina: [[0, 0.42, 1, 0.16, 0, 2.4]],
  hylly: [0.1, 0.7, 1.3].map((y) => [0.05, 0.3, 0.9, 0.4, y, 0.08]).concat([[0.05, 0.3, 0.06, 0.4, 0, 1.45], [0.89, 0.3, 0.06, 0.4, 0, 1.45]]),
  poyta: [[0.1, 0.15, 0.8, 0.7, 0.55, 0.1], [0.15, 0.2, 0.08, 0.08, 0, 0.55], [0.77, 0.2, 0.08, 0.08, 0, 0.55], [0.15, 0.72, 0.08, 0.08, 0, 0.55], [0.77, 0.72, 0.08, 0.08, 0, 0.55]],
  ovi: [[0, 0.42, 0.14, 0.16, 0, 2], [0.86, 0.42, 0.14, 0.16, 0, 2], [0, 0.42, 1, 0.16, 2, 0.2]],
  valo: [[0.47, 0.47, 0.06, 0.06, 0, 1.7], [0.34, 0.34, 0.32, 0.32, 1.7, 0.32]],
};

// The boxes of one part in room coordinates, turned in quarter steps around its tile's centre.
export const boxesOf = ({ kind, x, z, rot }) => (SHAPES[kind] || []).map(([px, pz, w, d, y, h]) => {
  let [x0, z0, x1, z1] = [px, pz, px + w, pz + d];
  for (let i = 0; i < rot; i++) [x0, z0, x1, z1] = [1 - z1, x0, 1 - z0, x1];
  return { x0: x + x0, x1: x + x1, z0: z + z0, z1: z + z1, y0: y, y1: y + h };
});

// The faces the eye can see (it is always on the far side of the room, high or low).
export const facesOf = (b, eye) => {
  const { x0, x1, y0, y1, z0, z1 } = b;
  const faces = [];
  const x = eye[0] > x1 ? x1 : eye[0] < x0 ? x0 : null;
  const z = eye[2] > z1 ? z1 : eye[2] < z0 ? z0 : null;
  if (x !== null) faces.push({ shade: 0.35, pts: [[x, y0, z0], [x, y0, z1], [x, y1, z1], [x, y1, z0]] });
  if (z !== null) faces.push({ shade: 0.55, pts: [[x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z]] });
  if (eye[1] > y1) faces.push({ shade: 0.8, pts: [[x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1]] });
  return faces;
};

const same = (a, b) => a.x === b.x && a.z === b.z;

export const useBuild = (saved, tiles, reload, share) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(null); // unsaved layout
  const [back, setBack] = useState([]); // earlier drafts, for PERU
  const [verb, setVerb] = useState(null);
  const [next, setNext] = useState(null); // waiting for KYLLÄ: { text, parts }
  const [pick, setPick] = useState(null); // index of the thing being changed
  const [help, setHelp] = useState(false);
  const [log, setLog] = useState([]); // what the wall screen shows
  const [target, setTarget] = useState(null); // a mate whose cube the draft is a proposal for
  const [seen, setSeen] = useState(null); // a proposal being previewed
  const [from, setFrom] = useState(""); // house code the draft was copied from
  const [history, setHistory] = useState([]);
  const parts = draft || (target ? target.base : saved) || [];
  const say = (line) => {
    setLog((l) => [...l, line].slice(-6));
    share?.(line);
  };
  const reset = () => { setVerb(null); setNext(null); setPick(null); };
  // Back to your own cube: forget the draft, the preview and whose cube it was for.
  const drop = () => { setDraft(null); setBack([]); setTarget(null); setSeen(null); setFrom(""); reset(); };
  const free = (t, skip) => !parts.some((p, i) => i !== skip && same(p, t));
  const firstFree = () => {
    const all = Array.from({ length: tiles * tiles }, (_, k) => ({ x: k % tiles, z: Math.floor(k / tiles) }));
    return all.sort((a, b) => Math.hypot(a.x - 3, a.z - 3) - Math.hypot(b.x - 3, b.z - 3)).find((t) => free(t));
  };
  const propose = (text, list) => setNext({ text, parts: list });
  const change = (i, patch, text) => propose(text, parts.map((p, j) => (j === i ? { ...p, ...patch } : p)));
  const build = (kind) => {
    const t = firstFree();
    if (!t) return toast("Lattia on täynnä");
    setPick(parts.length);
    propose(`RAKENNA > ${KINDS[kind]}`, [...parts, { kind, ...t, rot: 0, color: 0 }]);
  };
  // A tap on the floor: move the thing being placed or changed, or choose the thing to change.
  const tap = (tile) => {
    if (!tile || !verb) return;
    const list = next ? next.parts : parts;
    if (verb === "MUUTA" && pick === null) {
      const i = parts.findIndex((p) => same(p, tile));
      if (i >= 0) setPick(i);
      return;
    }
    if (pick === null || !list[pick]) return;
    if (list.some((p, i) => i !== pick && same(p, tile))) return toast("Ruudussa on jo rakennelma");
    propose(next?.text || `MUUTA > siirrä ${KINDS[list[pick].kind]}`, list.map((p, i) => (i === pick ? { ...p, ...tile } : p)));
  };
  const yes = () => {
    if (!next) return;
    setBack((b) => [...b, parts]);
    setDraft(next.parts);
    say(`> ${next.text}  OK`);
    reset();
  };
  const undo = () => {
    if (next || verb) return reset();
    if (!back.length) return toast("Ei peruttavaa");
    setDraft(back[back.length - 1]);
    say("> PERU");
    setBack((b) => b.slice(0, -1));
  };
  const run = async (call, done) => {
    try {
      await call();
      await reload();
      setDraft(null);
      setBack([]);
      reset();
      say(`> ${done}`);
      toast(done);
    } catch (e) {
      toast.error(errText(e));
    }
  };
  return {
    open, setOpen, log, note: say, parts, shown: seen ? seen.parts : next ? next.parts : parts, unsaved: !!draft && !target, verb, next, pick, help, setHelp,
    selected: (next ? next.parts : parts)[pick] || null,
    target, seen, drop,
    choose: (v) => {
      reset();
      setSeen(null);
      setVerb(v);
      if (v === "HISTORIA") api.roomBuildLog().then((r) => setHistory(r.log)).catch((e) => toast.error(errText(e)));
    },
    history,
    copy: async (code) => {
      try {
        const r = await api.roomBuildCopy(code.trim());
        drop();
        setBack([saved || []]);
        setDraft(r.build);
        setFrom(r.code);
        setVerb("KOPIOI");
        say(`> KOPIOI ${r.code} (${r.name})`);
        return true;
      } catch (e) {
        toast.error(errText(e));
        return false;
      }
    },
    propose_to: async (mate) => {
      try {
        const r = await api.groupBuild(mate.id);
        drop();
        setTarget({ id: mate.id, name: mate.name, base: r.build });
        setVerb("RAKENNA");
        say(`> EHDOTA > ${mate.name}`);
      } catch (e) {
        toast.error(errText(e));
      }
    },
    send: async () => {
      try {
        await api.groupPropose(target.id, parts, target.base);
        say(`> EHDOTUS lähti: ${target.name}`);
        toast("Ehdotus lähetetty");
        drop();
      } catch (e) {
        toast.error(errText(e));
      }
    },
    look: (p) => { drop(); setSeen(p); setVerb("EHDOTA"); },
    decide: async (answer, p, accept) => {
      if (!(await answer(p.from_id, accept))) return;
      await reload();
      drop();
      say(`> EHDOTUS ${accept ? "KYLLÄ" : "EI"}: ${p.name}`);
    },
    build, tap, yes, no: reset, undo,
    rotate: () => change(pick, { rot: ((next?.parts || parts)[pick].rot + 1) % 4 }, "MUUTA > käännä"),
    paint: (color) => change(pick, { color }, `MUUTA > maalaa ${COLOR_NAMES[color]}`),
    remove: () => propose("MUUTA > poista", parts.filter((_, i) => i !== pick)),
    save: () => run(async () => { await api.roomBuild(parts, from || undefined); setFrom(""); }, "TOTEUTA > tallennettu"),
    restore: () => run(() => api.roomBuildUndo(), "TOTEUTA > edellinen palautettu"),
  };
};

const CopyPanel = ({ b }) => {
  const [code, setCode] = useState("");
  return (
    <>
      <form className="build-row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) b.copy(code).then((ok) => ok && setCode("")); }}>
        <span className="build-line">KOPIOI</span>
        <input className="group-input" value={code} onChange={(e) => setCode(e.target.value)} maxLength={8} placeholder="ABC-123"
          autoCapitalize="characters" autoComplete="off" aria-label="Kopioitavan talon tunnus" />
        <button type="submit" className="px-btn">HAE</button>
      </form>
      {b.unsaved && <p className="build-line">Kopio on vasta luonnos. Tallenna: TOTEUTA.</p>}
    </>
  );
};

const HistoryPanel = ({ log }) => (
  <div className="build-log" data-testid="build-log">
    {log.length ? log.map((h, i) => (
      <p className="build-line" key={`${h.at}-${i}`}>
        {new Date(h.at).toLocaleString("fi-FI", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })} · {h.by} · {h.what} · {h.parts} kpl
      </p>
    )) : <p className="build-line">Ei vielä historiaa.</p>}
  </div>
);

export const BuildConsole = ({ b, g }) => {
  const btn = (label, onClick, on = false, extra = {}) => (
    <button type="button" className={`px-btn${on ? "" : " ghost"}`} onClick={onClick} key={label} {...extra}>{label}</button>
  );
  const line = b.next?.text || (b.verb === "KUTSU" ? "KUTSU > talon tunnus" : b.verb ? `${b.verb} > …` : "> valitse sana");
  return (
    <div className="room-tools build-console" data-testid="build-console">
      <p className="build-line" aria-live="polite">{line}{b.unsaved ? " · ei vielä toteutettu" : ""}</p>
      <div className="build-row">
        {["RAKENNA", "MUUTA", "TOTEUTA", "KOPIOI", "HISTORIA", "KUTSU", "EHDOTA"].filter((v) => !(b.target && ["TOTEUTA", "KOPIOI", "HISTORIA"].includes(v))).map((v) => btn(v, () => b.choose(v), b.verb === v))}
      </div>
      {b.verb === "KOPIOI" && <CopyPanel b={b} />}
      {b.verb === "HISTORIA" && <HistoryPanel log={b.history} />}
      {(b.verb === "EHDOTA" || b.target) && <ProposePanel g={g} b={b} />}
      {b.verb === "KUTSU" && <GroupPanel g={g} onSent={(code) => b.note(`> KUTSU ${code.trim().toUpperCase()}`)} />}
      {b.verb === "RAKENNA" && !b.next && (
        <div className="build-row">{Object.entries(KINDS).map(([k, name]) => btn(name, () => b.build(k)))}</div>
      )}
      {b.verb === "RAKENNA" && b.next && <p className="build-line">Napauta lattiaa siirtääksesi.</p>}
      {b.verb === "MUUTA" && !b.selected && !b.next && <p className="build-line">Napauta lattiaa rakennelman kohdalta.</p>}
      {b.verb === "MUUTA" && b.selected && (
        <>
          <p className="build-line">{KINDS[b.selected.kind]} · siirrä napauttamalla lattiaa</p>
          <div className="build-row">{btn("käännä", b.rotate)}{btn("poista", b.remove)}</div>
          <div className="build-row">
            {BUILD_COLORS.map((c, i) => (
              <button type="button" key={c} className="build-swatch" style={{ background: c }} onClick={() => b.paint(i)} aria-label={`maalaa ${COLOR_NAMES[i]}`} />
            ))}
          </div>
        </>
      )}
      {b.verb === "TOTEUTA" && (
        <div className="build-row">{btn("tallenna", b.save)}{btn("palauta edellinen", b.restore)}</div>
      )}
      {!["KUTSU", "EHDOTA", "HISTORIA"].includes(b.verb) && (
        <div className="build-row">
          {btn("KYLLÄ", b.yes, !!b.next, { disabled: !b.next })}
          {btn("EI", b.no, false, { disabled: !b.verb })}
          {btn("PERU", b.undo)}
          {btn("APUA", () => b.setHelp((h) => !h), b.help)}
        </div>
      )}
      {b.help && <p className="build-line">RAKENNA lisää, MUUTA siirtää ja maalaa, KYLLÄ hyväksyy, TOTEUTA tallentaa muiden nähtäville. PERU kumoaa edellisen.</p>}
    </div>
  );
};

// The terminal on the left wall (x = 0): commands show up here, big enough to read across the room.
export const SCREEN = { z0: 0.6, z1: 7.4, y0: 2.2, y1: 6.2 };
export const onScreen = (surf) => surf?.place === "wall_x" && surf.z >= 0 && surf.z <= 7 && surf.y >= 2 && surf.y <= 5;

export const WallScreen = ({ cam, lines }) => {
  const { z0, z1, y0, y1 } = SCREEN;
  const at = (y, z) => {
    const c = cam.toCam([0.02, y, z]);
    return c[2] > 0.3 ? cam.toScreen(c) : null;
  };
  const frame = [at(y0, z0), at(y0, z1), at(y1, z1), at(y1, z0)];
  if (frame.some((p) => !p)) return null;
  const step = (y1 - y0) / 8.5;
  return (
    <g className="wall-screen" data-testid="wall-screen">
      <polygon points={frame.map((p) => p.join(",")).join(" ")} fill="#021004" stroke="#39ff14" strokeWidth="2" />
      {lines.slice(-7).map((line, i) => {
        // Each line gets its own slant, so the text follows the wall's perspective.
        const y = y1 - step * (i + 1.3);
        const o = at(y, z1 - 0.3);
        const a = at(y, z0 + 0.3);
        const d = at(y - step, z1 - 0.3);
        if (!o || !a || !d) return null;
        const m = [(a[0] - o[0]) / 340, (a[1] - o[1]) / 340, (d[0] - o[0]) / 22, (d[1] - o[1]) / 22, o[0], o[1]];
        return (
          <text key={`${i}-${line}`} transform={`matrix(${m.join(",")})`} fontSize="18" fontFamily="monospace" fill="#39ff14">
            {line.slice(0, 31)}
          </text>
        );
      })}
    </g>
  );
};
