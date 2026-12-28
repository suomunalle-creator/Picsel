// What makes each lost place itself. PixelRoom draws the room; these add to it.
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { localPics } from "../lib/localPics";
import { translate } from "../lib/i18n";

const rand = (n) => Math.floor(Math.random() * n);
// Three doors in the mirror hall; one of them leads out.
const DOORS = [{ x: 1, z: 1 }, { x: 1, z: 4 }, { x: 1, z: 7 }];
const SHELF = [{ x: 2, z: 1 }, { x: 2, z: 2 }, { x: 2, z: 3 }, { x: 2, z: 4 }, { x: 2, z: 5 }, { x: 2, z: 6 }];
const WRONGS = ["name", "koppi", "figure"];
// One letter swapped: easy to read past.
const misspell = (s) => (s.length < 3 ? `${s}${s.slice(-1)}` : s[0] + s[2] + s[1] + s.slice(3));

export const useLost = (place, me, onClose) => {
  const key = place?.key;
  const [exit] = useState(() => rand(DOORS.length));
  const [wrong] = useState(() => WRONGS[rand(WRONGS.length)]);
  const [stuck, setStuck] = useState(!!place);
  const [things, setThings] = useState([]);
  const [radio, setRadio] = useState({ list: [], admin: false });
  const [tick, setTick] = useState(0);
  // Nobody is held for good: after two minutes the ordinary way out appears.
  useEffect(() => {
    if (!key) return undefined;
    const t = setTimeout(() => setStuck(false), 120000);
    return () => clearTimeout(t);
  }, [key]);
  useEffect(() => {
    if (key === "lost-found") api.stash().then((s) => setThings((s.recent || []).slice(0, SHELF.length))).catch(() => {});
    if (key !== "lost-radio" && key !== "lost-wait") return undefined;
    const load = () => (key === "lost-radio" ? api.radio().then(setRadio).catch(() => {}) : setTick((n) => n + 1));
    load();
    const t = setInterval(load, 7000);
    return () => clearInterval(t);
  }, [key]);

  const found = () => {
    toast.success("Löysit ulos");
    onClose();
  };
  // Taking a thing home uses today's pick, like any other thing you bring in.
  const take = async (img) => {
    if (!window.confirm(translate("Viedäänkö tämä huoneeseesi? Se on päivän poimintasi."))) return;
    try {
      const home = await api.room();
      const taken = new Set(home.items.map((i) => `${i.x}-${i.z}`));
      const free = Array.from({ length: 64 }, (_, k) => ({ x: k % 8, z: Math.floor(k / 8) }))
        .filter((t) => !taken.has(`${t.x}-${t.z}`) && (t.x > 1 || t.z > 1));
      const added = await api.roomAdd(img, { place: "floor", ...free[rand(free.length)] }, "midi");
      await localPics.put(added.id, img).catch(() => {});
      toast.success("Esine odottaa huoneessasi");
    } catch (e) {
      toast.error(errText(e));
    }
  };
  const send = async (text) => {
    try {
      setRadio(await api.radioSend(text));
      return true;
    } catch (e) {
      toast.error(errText(e));
      return false;
    }
  };
  const drop = async (id) => {
    try {
      setRadio(await api.radioDelete(id));
    } catch (e) {
      toast.error(errText(e));
    }
  };

  const name = me.name || "sinä";
  const lines = {
    "lost-found": ["LÖYTÖTAVARAT", "> yhden saa viedä mukanaan", things.length ? "> napauta esinettä" : "> hyllyt ovat tyhjät"],
    "lost-mirror": ["PEILISALI", "> yksi ovi vie ulos"],
    "lost-dark": ["..."],
    "lost-wrong": ["PICSELHUB", `> huone: ${wrong === "name" ? misspell(name) : name}`, "> jokin on väärin. napauta sitä."],
    "lost-radio": ["RADIO", ...(radio.list.length ? radio.list.slice(-5).map((m) => `~ ${m.text}`) : ["> hiljaista"])],
    "lost-wait": ["ODOTUSHUONE", "> numerosi: 4012", `> nyt palvellaan: ${String(7 + (tick % 3)).padStart(3, "0")}`],
  }[key] || [];

  return {
    place, stuck, wrong, exit, things, radio, found, take, send, drop,
    // The title stays; of a long list the newest rows fit on the wall.
    lines: (([head, ...rest]) => [head, ...rest.flatMap((l) => translate(l).match(/.{1,31}/g) || []).slice(-7)])(lines),
  };
};

// Drawn over the room, inside the same picture.
export const LostScene = ({ lost, cam, billboard, me, W, H, mine, Figure }) => {
  const key = lost.place.key;
  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };
  const stand = (t, h) => billboard(cam, t.x + 0.5, t.z + 0.5, h);
  if (key === "lost-found") {
    return lost.things.map((s, i) => {
      const b = stand(SHELF[i], 1);
      return b && <image key={i} href={s.img} x={b.bx - b.h / 2} y={b.by - b.h} width={b.h} height={b.h}
        className="room-item lost-tap" onClick={stop(() => lost.take(s.img))} data-testid="lost-thing" />;
    });
  }
  if (key === "lost-mirror") {
    return (
      <g>
        {DOORS.map((d, i) => {
          const b = stand(d, 4.2);
          return b && <rect key={i} className="lost-door lost-tap" x={b.bx - b.h * 0.25} y={b.by - b.h} width={b.h * 0.5} height={b.h}
            onClick={stop(i === lost.exit ? lost.found : () => toast("Ovi avautuu samaan saliin"))} data-testid={`lost-door-${i}`} />;
        })}
        {[{ x: 7 - mine.x, z: mine.z }, { x: mine.x, z: 7 - mine.z }, { x: 7 - mine.x, z: 7 - mine.z }].map((t, i) => {
          const b = stand(t, 3);
          return b && (
            <g key={i} opacity="0.55" style={{ pointerEvents: "none" }} transform={`translate(${b.bx},${b.by}) scale(${b.h / 100})`}>
              <Figure color="#2de2e6" step={0} id={`mirror-${i}`} width={3} />
            </g>
          );
        })}
      </g>
    );
  }
  if (key === "lost-dark") {
    const b = billboard(cam, mine.x + 0.5, mine.z + 0.5, 3);
    if (!b) return null;
    return (
      <g style={{ pointerEvents: "none" }}>
        <radialGradient id="lost-dark" gradientUnits="userSpaceOnUse" cx={b.bx} cy={b.by - b.h / 2} r={b.h * 2.5}>
          <stop offset="0.25" stopColor="#000" stopOpacity="0" />
          <stop offset="1" stopColor="#000" stopOpacity="0.98" />
        </radialGradient>
        <rect x="0" y="0" width={W} height={H} fill="url(#lost-dark)" />
      </g>
    );
  }
  if (key === "lost-wrong") {
    const b = stand({ x: 4, z: 1 }, 3);
    const other = me.figure === "mekko" ? "tikku" : "mekko";
    return (
      <g>
        {b && lost.wrong === "figure" && (
          <g className="lost-tap" transform={`translate(${b.bx},${b.by}) scale(${b.h / 100})`} onClick={stop(lost.found)} data-testid="lost-wrong-figure">
            <rect x="-30" y="-110" width="60" height="110" fill="transparent" />
            <Figure color="#39ff14" step={0} figure={other} id="wrong" width={3} />
            <text className="stick-name" y="-110" textAnchor="middle" fontSize="16">sinä</text>
          </g>
        )}
      </g>
    );
  }
  if (key === "lost-wait") {
    return [1, 2, 3, 4, 5, 6].map((z) => {
      const b = stand({ x: 2, z }, 1);
      return b && <rect key={z} className="lost-bench" x={b.bx - b.h * 0.6} y={b.by - b.h} width={b.h * 1.2} height={b.h * 0.5} />;
    });
  }
  return null;
};

export const RadioSend = ({ lost }) => {
  const [text, setText] = useState("");
  return (
    <>
      <form className="room-say" onSubmit={async (e) => { e.preventDefault(); if (text.trim() && await lost.send(text.trim())) setText(""); }}>
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={60} placeholder="nimetön viesti radioon" aria-label="Radioviesti" />
        <button className="px-btn" type="submit" disabled={!text.trim()}>LÄHETÄ</button>
      </form>
      {lost.radio.admin && lost.radio.list.map((m) => (
        <button key={m.id} type="button" className="px-btn ghost" onClick={() => lost.drop(m.id)}>✕ {m.text}</button>
      ))}
    </>
  );
};
