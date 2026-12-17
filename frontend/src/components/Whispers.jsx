import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { ArrowLeft, EyeOff } from "lucide-react";
import { api, errText } from "../lib/api";
import { Shell } from "./Cards";
import { squareName } from "./PixelWorld";
import { LIGHTS } from "./Light";

// Kuiskaukset: short messages around a square. You write only at your own pixel, but you can read
// around any square. Picsel is not anonymous: the writer's name, light and square are shown, and
// tapping them takes you to their pixel.
const MAX = 140;

const age = (iso) => {
  const m = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (m < 1) return "nyt";
  if (m < 60) return `${m} min`;
  const h = Math.round(m / 60);
  return h < 24 ? `${h} h` : `${Math.round(h / 24)} pv`;
};

const Writer = ({ placeholder, onSend, testId }) => {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSend(text);
      setText("");
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  };
  return (
    <form className="wall-form" onSubmit={send} data-testid={testId}>
      <textarea className="px-input wall-input" rows={2} maxLength={MAX} value={text}
        onChange={(e) => setText(e.target.value)} placeholder={placeholder} data-testid={`${testId}-input`} />
      <div className="wall-row">
        <span className="count">{text.length}/{MAX}</span>
        <button className="px-btn" disabled={busy || !text.trim()} aria-label="Lähetä" data-testid={`${testId}-send`}>▶</button>
      </div>
    </form>
  );
};

const Author = ({ a, onGo }) => (
  <button className="whisper-author" onClick={() => onGo(a)} style={{ "--l": (LIGHTS[a.light] || LIGHTS.green).color }}
    data-testid="whisper-author">
    <span className="light-dot" />{a.name} <span className="dim">{squareName(a.cell)}</span>
  </button>
);

const Item = ({ w, onOpen, onThanks, onHide, onGo }) => (
  <li className="whisper" data-testid="whisper">
    <Author a={w.author} onGo={onGo} />
    <button className="whisper-text" onClick={() => onOpen(w.id)}>{w.text}</button>
    <div className="whisper-meta">
      <span>{w.far} · {age(w.created_at)}</span>
      <button className={`spark${w.thanked ? " on" : ""}`} disabled={w.mine || w.thanked} onClick={() => onThanks(w.id)}
        aria-label="Kiitos" data-testid="whisper-thanks">✦ {w.thanks || ""}</button>
      <button className="spark" onClick={() => onOpen(w.id)} aria-label="Vastaukset" data-testid="whisper-replies">↳ {w.replies || ""}</button>
      <button className="spark" onClick={() => onHide(w.id)} aria-label={w.mine ? "Poista" : "Piilota minulta"}
        data-testid="whisper-hide"><EyeOff size={14} /></button>
    </div>
  </li>
);

const Thread = ({ id, onBack, onChanged, onGo }) => {
  const [t, setT] = useState(null);
  const load = useCallback(() => api.whisper(id).then(setT).catch(() => onBack()), [id, onBack]);
  useEffect(() => { load(); }, [load]);
  if (!t) return <p className="sub dim">...</p>;
  return (
    <div data-testid="whisper-thread">
      <button className="spark back" onClick={onBack} aria-label="Takaisin"><ArrowLeft size={16} /></button>
      <div className="whisper-head"><Author a={t.author} onGo={onGo} /><p>{t.text}</p></div>
      <ul className="whisper-replies">
        {t.replies.map((r) => (
          <li key={r.id} className={r.mine ? "mine" : ""}><Author a={r.author} onGo={onGo} /> {r.text}</li>
        ))}
      </ul>
      <Writer placeholder="Vastaa..." testId="whisper-reply"
        onSend={async (txt) => { await api.whisperReply(id, txt); load(); onChanged(); }} />
    </div>
  );
};

export const WhispersCard = ({ center, onClose, onGo }) => {
  const [feed, setFeed] = useState(null);
  const [thread, setThread] = useState(null);
  const load = useCallback(() => api.whispers(center).then(setFeed).catch((e) => toast.error(errText(e))), [center]);
  useEffect(() => { load(); }, [load]);
  const back = useCallback(() => setThread(null), []);
  const act = (fn) => async (id) => {
    try {
      await fn(id);
    } catch (e) {
      toast.error(errText(e));
    }
    load();
  };
  const home = feed && feed.center === feed.home;
  return (
    <Shell title={<p className="card-name">Kuiskaukset</p>} square={feed ? squareName(feed.center) : null} onClose={onClose}>
      {thread ? <Thread id={thread} onBack={back} onChanged={load} onGo={onGo} /> : (
        <>
          {home ? (
            <Writer placeholder="Kuiskaa lähellesi..." testId="whisper-form"
              onSend={async (txt) => { await api.whisperWrite(txt); load(); }} />
          ) : feed && <p className="sub dim" data-testid="whisper-away">Luet täältä. Kuiskata voit vain omalta pikseliltäsi.</p>}
          {feed && (
            <p className="sub dim" data-testid="whisper-radius">
              {feed.grew ? `Hiljaista lähellä, joten kuuntelen ${feed.radius} ruudun säteeltä.` : `${feed.radius} ruudun säteeltä`}
            </p>
          )}
          {feed && !feed.whispers.length && <p className="sub">Ei vielä kuiskauksia. Ole ensimmäinen.</p>}
          <ul className="whispers" data-testid="whispers">
            {feed?.whispers.map((w) => (
              <Item key={w.id} w={w} onOpen={setThread} onThanks={act(api.whisperThanks)} onHide={act(api.whisperHide)} onGo={onGo} />
            ))}
          </ul>
        </>
      )}
    </Shell>
  );
};
