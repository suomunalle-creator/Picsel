import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { useNudge } from "../lib/realtime";
import { Shell, Title } from "./Cards";
import { squareName } from "./PixelWorld";
import { MarketTable } from "./Market";
import { Meter } from "./Meter";
import { MoonCalendar } from "./Calendar";
import { conciergeMood } from "../lib/conciergeMood";

export const leftText = (c) => (c.unlimited ? "\u221e" : String(c.left));

// The pickaxe is lent for free on one condition: you read the rules and say so.
const PickaxeTab = () => {
  const [d, setD] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.rules().then(setD).catch((e) => toast.error(errText(e)));
  }, []);
  const borrow = async () => {
    setBusy(true);
    try {
      await api.borrowPickaxe();
      setD((x) => ({ ...x, has_pickaxe: true }));
      toast.success("Hakku on lainassa. Mene kotisi koppiin louhimaan.");
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
  };
  if (!d) return <p className="sub dim">...</p>;
  return (
    <div data-testid="concierge-pickaxe">
      <ol className="sub" data-testid="concierge-rules">
        {d.rules.map((r) => <li key={r}>{r}</li>)}
      </ol>
      {d.has_pickaxe ? (
        <p className="sub" data-testid="pickaxe-have">{"\u26cf"} Hakku on lainassasi.</p>
      ) : (
        <button type="button" className="px-btn big" disabled={busy} onClick={borrow} data-testid="pickaxe-borrow">
          {"\u26cf"} LUIN SÄÄNNÖT, LAINAA HAKKU
        </button>
      )}
    </div>
  );
};

export const ConciergeCard = ({ concierge, square, refresh, onClose }) => {
  const [msgs, setMsgs] = useState([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState("chat");
  const endRef = useRef(null);
  useEffect(() => {
    let alive = true;
    api.conciergeMessages().then((d) => alive && setMsgs(d)).catch((e) => toast.error(errText(e)));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [msgs]);

  const ask = async (e) => {
    e.preventDefault();
    const q = text.trim();
    if (!q) return;
    setBusy(true);
    try {
      const { reply } = await api.askConcierge(q);
      setMsgs((m) => [...m, { id: `u${m.length}`, role: "user", text: q }, { id: `a${m.length}`, role: "assistant", text: reply }]);
      setText("");
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
    refresh();
  };

  return (
    <Shell title={<Title text={"\u25c8"} />} square={square} onClose={onClose}>
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === "chat"} className={`px-btn${tab === "chat" ? "" : " ghost"}`}
          onClick={() => setTab("chat")} data-testid="concierge-tab-chat">{"\u25c8"}</button>
        <button role="tab" aria-selected={tab === "market"} className={`px-btn${tab === "market" ? "" : " ghost"}`}
          onClick={() => setTab("market")} data-testid="concierge-tab-market">PÖRSSI</button>
        <button role="tab" aria-selected={tab === "pickaxe"} className={`px-btn${tab === "pickaxe" ? "" : " ghost"}`}
          onClick={() => setTab("pickaxe")} data-testid="concierge-tab-pickaxe">{"\u26cf"}</button>
        <button role="tab" aria-selected={tab === "cal"} className={`px-btn${tab === "cal" ? "" : " ghost"}`}
          onClick={() => setTab("cal")} data-testid="concierge-tab-calendar">{"\u263e"}</button>
        <button role="tab" aria-selected={tab === "meter"} className={`px-btn${tab === "meter" ? "" : " ghost"}`}
          onClick={() => setTab("meter")} data-testid="concierge-tab-meter">MITTARI</button>
        <button role="tab" aria-selected={tab === "admin"} className={`px-btn${tab === "admin" ? "" : " ghost"}`}
          onClick={() => setTab("admin")} data-testid="concierge-tab-admin">⚿</button>
      </div>
      {tab === "meter" ? <Meter /> : tab === "pickaxe" ? <PickaxeTab /> : tab === "market" ? <MarketTable /> : tab === "cal" ? <MoonCalendar /> : tab === "admin" ? <AdminForm admin={concierge.admin} refresh={refresh} /> : <>
      {Number.isInteger(concierge.mood) && (
        <p className="sub c-mood" style={{ "--l": conciergeMood(concierge.mood).color }} data-testid="concierge-mood">
          <span className="c-mood-dot" aria-hidden="true" />{conciergeMood(concierge.mood).name}
        </p>
      )}
      <div className="c-chat" data-testid="concierge-messages">
        {msgs.map((m) => (
          <p key={m.id} className={`bubble ${m.role === "user" ? "mine" : ""}`} data-testid={`concierge-msg-${m.role}`}>{m.text}</p>
        ))}
        {busy && <p className="sub dim" data-testid="concierge-thinking">...</p>}
        <span ref={endRef} />
      </div>
      <form className="composer" onSubmit={ask} data-testid="concierge-form">
        <input className="px-input" maxLength={500} value={text} onChange={(e) => setText(e.target.value)}
          placeholder="?" aria-label="Kysy" data-testid="concierge-input" />
        <button className="px-btn" disabled={busy || !text.trim()} aria-label="Lähetä" data-testid="concierge-send">▶</button>
      </form>
      </>}
    </Shell>
  );
};

export const RescueButton = ({ concierge, onDone }) => {
  const [busy, setBusy] = useState(false);
  const empty = !concierge.unlimited && concierge.left < 1;
  const run = async () => {
    setBusy(true);
    try {
      await api.rescue();
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
    onDone();
  };
  return (
    <button className="px-btn" disabled={busy || empty} onClick={run} aria-label="Pyydä conciergea" data-testid="rescue-button">
      {busy ? "..." : `\u25c8 ${leftText(concierge)}`}
    </button>
  );
};

const fmtSec = (n) => new Intl.NumberFormat("fi-FI").format(n);
// Every guess is for exactly 12 hours ahead: where will the concierge be then? Time is only the seconds since the game began.
const AdminForm = ({ admin, refresh }) => {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  if (admin) return <p className="sub" data-testid="admin-on">Admin: rajattomat pyynnöt käytössä.</p>;
  const go = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.claimAdmin(code);
      toast("Admin päällä");
      setCode("");
      refresh();
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  };
  return (
    <form className="composer" onSubmit={go} data-testid="admin-form">
      <input type="password" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Admin-koodi" placeholder="admin-koodi" data-testid="admin-code" />
      <button className="px-btn" disabled={busy || !code} aria-label="Aktivoi admin">▶</button>
    </form>
  );
};

export const GuessCard = ({ cell, guess, guessSec, gameSec, ahead = 12, refresh, onClose }) => {
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      await api.guess(cell);
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
    refresh();
  };
  return (
    <Shell title={<Title text={squareName(cell)} />} onClose={onClose}>
      <p className="sub dim" data-testid="guess-time">
        {guess === cell && guessSec != null
          ? `Arvaus lyöty: sekunti ${fmtSec(guessSec)}`
          : `Missä ruudussa concierge on sekunnilla ${fmtSec(Math.floor((gameSec + ahead * 3600) / 3) * 3)}? Se viipyy ruudussa vain muutaman sekunnin, ja arvauksen pitää osua tarkalleen.`}
      </p>
      <button className="px-btn big" disabled={busy || guess === cell} onClick={send} aria-label={`Arvaa conciergen paikka ${ahead} tunnin päästä`}
        data-testid="guess-button">{guess === cell ? "\u25c8 \u2713" : "\u25c8 ?"}</button>
    </Shell>
  );
};

const Thread = ({ q, picked, onPick }) => (
  <div className="thread" data-testid="public-thread">
    <button type="button" className={`bubble q ${picked ? "sel" : ""}`} onClick={onPick} aria-label="Vastaa tähän"
      data-testid="public-question"><span className="dim">{q.name}</span> {q.text}</button>
    {q.replies.map((r) => (
      <p key={r.id} className="bubble reply" data-testid="public-reply"><span className="dim">{r.name}</span> {r.text}</p>
    ))}
  </div>
);

export const PublicCard = ({ square, onClose }) => {
  const [rows, setRows] = useState([]);
  const [text, setText] = useState("");
  const [to, setTo] = useState(null);
  const [busy, setBusy] = useState(false);
  const endRef = useRef(null);
  const onNudge = useCallback((m) => {
    if (m.t === "state") api.questions().then(setRows).catch(() => {});
  }, []);
  useNudge(onNudge);

  useEffect(() => {
    let alive = true;
    const load = () => api.questions().then((d) => alive && setRows(d)).catch(() => {});
    load();
    const t = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "nearest" });
  }, [rows.length]);

  const send = async (e) => {
    e.preventDefault();
    const q = text.trim();
    if (!q) return;
    setBusy(true);
    try {
      await api.askAll(q, to);
      setText("");
      setTo(null);
      setRows(await api.questions());
      if (q.startsWith("\u25c8")) setTimeout(() => api.questions().then(setRows).catch(() => {}), 4000);
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  };

  return (
    <Shell title={<Title text="Ilmoitustaulu" />} square={square} onClose={onClose}>
      <div className="c-chat" data-testid="public-questions">
        {rows.map((r) => (
          <Thread key={r.id} q={r} picked={to === r.id} onPick={() => setTo(to === r.id ? null : r.id)} />
        ))}
        <span ref={endRef} />
      </div>
      <form className="composer" onSubmit={send} data-testid="public-form">
        <button type="button" className={`px-btn${text.startsWith("\u25c8") ? " hot" : " ghost"}`}
          onClick={() => setText((t) => (t.startsWith("\u25c8") ? t.replace(/^\u25c8\s*/, "") : `\u25c8 ${t}`))}
          aria-label="Osoita conciergelle" data-testid="public-to-concierge">{"\u25c8"}</button>
        <input className="px-input" maxLength={200} value={text} onChange={(e) => setText(e.target.value)}
          placeholder={to ? "\u21b3" : "?"} aria-label="Kirjoita ilmoitustaululle" data-testid="public-input" />
        <button className="px-btn" disabled={busy || !text.trim()} aria-label="Lähetä" data-testid="public-send">▶</button>
      </form>
    </Shell>
  );
};
