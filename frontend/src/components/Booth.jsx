import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { PhoneOff, Send } from "lucide-react";
import { api, errText } from "../lib/api";
import { useNudge, useRealtimeConnected } from "../lib/realtime";
import { ExpandPanel } from "./ExpandPanel";
import { Blueprint } from "./Blueprint";
import { fmtPic } from "../lib/mining";

// The pile's theme. The bottom card may rename it once a game month, so stale themes do not haunt.
const ThemeBar = ({ booth, refresh }) => {
  const [edit, setEdit] = useState(null);
  const locked = booth.theme_next && new Date(booth.theme_next) > new Date();
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.setTheme(booth.id, edit);
      setEdit(null);
      refresh();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  if (edit !== null) {
    return (
      <form className="theme-bar" onSubmit={save} data-testid="booth-theme-form">
        ✧ <input className="px-input" maxLength={24} value={edit} autoFocus onChange={(e) => setEdit(e.target.value)} data-testid="booth-theme-input" />
        <button className="px-btn" disabled={!edit.trim()} data-testid="booth-theme-save">▶</button>
      </form>
    );
  }
  return (
    <p className="theme-bar" data-testid="booth-theme">
      ✧ {booth.theme}
      {booth.is_admin && (locked
        ? <span className="dim"> · vaihdettavissa {new Date(booth.theme_next).toLocaleDateString("fi-FI")}</span>
        : <button className="spark" onClick={() => setEdit(booth.theme)} data-testid="booth-theme-edit">vaihda</button>)}
    </p>
  );
};

// What joining the pile costs, in pic. The bottom card sets it; the payer's pic go to the bottom card
// through the Kirstu (its share is kept). Proposals already made keep the price they had.
const PriceBar = ({ booth, refresh }) => {
  const [edit, setEdit] = useState(null);
  const price = booth.join_price || 0;
  const save = async (e) => {
    e.preventDefault();
    try {
      await api.setPrice(booth.id, Number(edit));
      setEdit(null);
      refresh();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  if (edit !== null) {
    return (
      <form className="theme-bar" onSubmit={save} data-testid="booth-price-form">
        {"\u25c6"} <input className="px-input" inputMode="numeric" maxLength={6} value={edit} autoFocus
          onChange={(e) => setEdit(e.target.value.replace(/\D/g, ""))} data-testid="booth-price-input" />
        <button className="px-btn" disabled={edit === ""} data-testid="booth-price-save">{"\u25b6"}</button>
      </form>
    );
  }
  if (!price && !booth.is_admin) return null;
  return (
    <p className="theme-bar" data-testid="booth-price">
      {"\u25c6"} Liittyminen {price ? `${fmtPic(price)} pic` : "ilmaista"}
      {booth.is_admin && <button className="spark" onClick={() => setEdit(String(price))} data-testid="booth-price-edit">vaihda</button>}
    </p>
  );
};

const useMessages = (boothId) => {
  const [msgs, setMsgs] = useState([]);
  const last = useRef(null);
  const pullRef = useRef(() => {});
  const live = useRealtimeConnected();
  const onNudge = useCallback((msg) => {
    if (msg.t === "msg" && msg.booth === boothId) pullRef.current();
  }, [boothId]);
  useNudge(onNudge);
  useEffect(() => {
    let alive = true;
    const pull = async () => {
      try {
        const fresh = await api.messages(boothId, last.current);
        if (alive && fresh.length) {
          last.current = fresh[fresh.length - 1].created_at;
          setMsgs((m) => [...m, ...fresh.filter((f) => !m.some((x) => x.id === f.id))]);
        }
      } catch (e) {
        if (e?.response?.status !== 404) console.error("messages poll failed", e);
      }
    };
    pullRef.current = pull;
    pull();
    const t = setInterval(pull, live ? 10000 : 1500);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, [boothId, live]);
  return [msgs, setMsgs];
};

const Composer = ({ boothId, onSent }) => {
  const [text, setText] = useState("");
  const send = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText("");
    try {
      onSent(await api.send(boothId, t));
    } catch (err) {
      toast.error(errText(err));
      setText(t);
    }
  };
  return (
    <form className="composer" onSubmit={send} data-testid="booth-composer">
      <input className="px-input" value={text} maxLength={500} onChange={(e) => setText(e.target.value)}
        placeholder="Kirjoita viesti..." data-testid="booth-message-input" />
      <button type="submit" className="px-btn" disabled={!text.trim()} aria-label="Lähetä" data-testid="booth-send-button">
        <Send size={20} />
      </button>
    </form>
  );
};

const useCountdown = (endsAt, onEnd) => {
  const [left, setLeft] = useState(null);
  useEffect(() => {
    if (!endsAt) return undefined;
    const end = new Date(endsAt).getTime();
    let fired = false;
    const tick = () => {
      const ms = Math.max(0, end - Date.now());
      setLeft(ms);
      if (ms === 0 && !fired) {
        fired = true;
        setTimeout(onEnd, 800);
      }
    };
    tick();
    const t = setInterval(tick, 500);
    return () => clearInterval(t);
  }, [endsAt, onEnd]);
  return left;
};

const BlindBar = ({ booth, refresh }) => {
  const left = useCountdown(booth.blind.ends_at, refresh);
  const like = async () => {
    try {
      const r = await api.like(booth.id);
      if (r.status === "match") toast.success("\u2665 \u2665");
    } catch (e) {
      toast.error(errText(e));
    }
    refresh();
  };
  const s = Math.ceil((left ?? 0) / 1000);
  return (
    <div className="blind-bar" data-testid="blind-bar">
      <span className="blind-timer" data-testid="blind-timer">{"\u25c7"} {Math.floor(s / 60)}:{String(s % 60).padStart(2, "0")}</span>
      <button className={`px-btn${booth.blind.i_liked ? " ghost" : " hot"}`} disabled={booth.blind.i_liked} onClick={like}
        aria-label="Tykkään" data-testid="blind-like">{booth.blind.i_liked ? "\u2665 \u2713" : "\u2665"}</button>
    </div>
  );
};

export const Booth = ({ booth, me, refresh }) => {
  const [msgs, setMsgs] = useMessages(booth.id);
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs.length]);

  const kick = async (id) => {
    try {
      await api.kick(booth.id, id);
    } catch (e) {
      toast.error(errText(e));
    }
    refresh();
  };

  const hangUp = async () => {
    try {
      await api.leaveBooth(booth.id);
    } catch (e) {
      if (e?.response?.status !== 404) console.error("hang up failed", e);
    }
    refresh();
  };

  return (
    <main className="screen booth" data-testid="booth-screen">
      <header className="topbar slim">
        <p className="me-name" data-testid="booth-number">#{String(booth.seat).padStart(2, "0")}</p>
        <button className="icon-btn danger" onClick={hangUp} aria-label="Lopeta puhelu" data-testid="booth-hangup-button">
          <PhoneOff size={20} />
        </button>
      </header>
      {booth.theme && <ThemeBar booth={booth} refresh={refresh} />}
      {!booth.blind && <PriceBar booth={booth} refresh={refresh} />}
      <p className="line" data-testid="booth-partner-name">
        {booth.is_admin && <span className="member on" data-testid="booth-me-admin">▣</span>}
        {booth.members.map((m) => (
          <span key={m.id} className={`member ${m.online ? "on" : ""}`} data-testid={`booth-member-${m.id}`}>
            {m.id === booth.admin_id && "▣ "}{m.name}
            {booth.is_admin && !booth.blind && (
              <button className="kick" onClick={() => kick(m.id)} aria-label={`Poista ${m.name}`} data-testid={`booth-kick-${m.id}`}>✕</button>
            )}
          </span>
        ))}
      </p>
      {booth.blind ? <BlindBar booth={booth} refresh={refresh} /> : <ExpandPanel booth={booth} refresh={refresh} />}
      {booth.blueprint && <Blueprint booth={booth} />}
      <section className="px-panel chat" data-testid="booth-chat">
        {msgs.map((m) => (
          <p key={m.id} className={`bubble ${m.from_id === me.id ? "mine" : ""}`} data-testid="booth-message">
            {m.from_id !== me.id && <b className="who">{m.from_name}</b>}
            {m.text}
          </p>
        ))}
        <span ref={endRef} />
      </section>
      <Composer boothId={booth.id} onSent={(m) => setMsgs((p) => (p.some((x) => x.id === m.id) ? p : [...p, m]))} />
    </main>
  );
};
