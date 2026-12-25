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

export const useBuild = (saved, tiles, reload) => {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(null); // unsaved layout
  const [back, setBack] = useState([]); // earlier drafts, for PERU
  const [verb, setVerb] = useState(null);
  const [next, setNext] = useState(null); // waiting for KYLLÄ: { text, parts }
  const [pick, setPick] = useState(null); // index of the thing being changed
  const [help, setHelp] = useState(false);
  const parts = draft || saved || [];
  const reset = () => { setVerb(null); setNext(null); setPick(null); };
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
    reset();
  };
  const undo = () => {
    if (next || verb) return reset();
    if (!back.length) return toast("Ei peruttavaa");
    setDraft(back[back.length - 1]);
    setBack((b) => b.slice(0, -1));
  };
  const run = async (call, done) => {
    try {
      await call();
      await reload();
      setDraft(null);
      setBack([]);
      reset();
      toast(done);
    } catch (e) {
      toast.error(errText(e));
    }
  };
  return {
    open, setOpen, parts, shown: next ? next.parts : parts, unsaved: !!draft, verb, next, pick, help, setHelp,
    selected: (next ? next.parts : parts)[pick] || null,
    choose: (v) => { reset(); setVerb(v); },
    build, tap, yes, no: reset, undo,
    rotate: () => change(pick, { rot: ((next?.parts || parts)[pick].rot + 1) % 4 }, "MUUTA > käännä"),
    paint: (color) => change(pick, { color }, `MUUTA > maalaa ${COLOR_NAMES[color]}`),
    remove: () => propose("MUUTA > poista", parts.filter((_, i) => i !== pick)),
    save: () => run(() => api.roomBuild(parts), "Toteutettu: muut näkevät kuutiosi nyt näin"),
    restore: () => run(() => api.roomBuildUndo(), "Edellinen versio palautettu"),
  };
};

export const BuildConsole = ({ b }) => {
  const btn = (label, onClick, on = false, extra = {}) => (
    <button type="button" className={`px-btn${on ? "" : " ghost"}`} onClick={onClick} key={label} {...extra}>{label}</button>
  );
  const line = b.next?.text || (b.verb ? `${b.verb} > …` : "> valitse sana");
  return (
    <div className="room-tools build-console" data-testid="build-console">
      <p className="build-line" aria-live="polite">{line}{b.unsaved ? " · ei vielä toteutettu" : ""}</p>
      <div className="build-row">
        {["RAKENNA", "MUUTA", "TOTEUTA"].map((v) => btn(v, () => b.choose(v), b.verb === v))}
      </div>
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
      <div className="build-row">
        {btn("KYLLÄ", b.yes, !!b.next, { disabled: !b.next })}
        {btn("EI", b.no, false, { disabled: !b.verb })}
        {btn("PERU", b.undo)}
        {btn("APUA", () => b.setHelp((h) => !h), b.help)}
      </div>
      {b.help && <p className="build-line">RAKENNA lisää, MUUTA siirtää ja maalaa, KYLLÄ hyväksyy, TOTEUTA tallentaa muiden nähtäville. PERU kumoaa edellisen.</p>}
    </div>
  );
};
