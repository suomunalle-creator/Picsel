import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { Shell, Title } from "./Cards";

// The two halves of the drawing stand for a man and a woman, without saying it.
const HEARTS = [["mies", "/icons/heart-a.png"], ["nainen", "/icons/heart-b.png"]];
const Heart = ({ img, n, on, pick }) => (
  <button type="button" className={`px-btn${on ? "" : " ghost"}`} aria-label={`sydän ${n}`} aria-pressed={on} onClick={pick}
    data-testid={`heart-${n}`} style={{ background: "#1a0933", opacity: on ? 1 : 0.45 }}>
    <img src={img} alt="" width={96} height={96} />
  </button>
);

const Who = ({ p }) => (
  <div data-testid="date-card">
    {p.face && <img src={p.face} alt="" width={96} height={96} style={{ imageRendering: "pixelated" }} />}
    <p className="sub kirstu-big">{p.name}, {p.age}</p>
    {p.ai && <p className="sub">🤖 Tekoälyprofiili</p>}
    <p className="sub dim">{p.city}</p>
    <p className="sub">{p.bio}</p>
  </div>
);

// Pic&sel in the hall: browse, like, and write to those who liked you back.
export const PicselDateCard = ({ onClose }) => {
  const [state, setState] = useState(null); // { profile, admin }
  const [view, setView] = useState("browse"); // browse | matches | chat | me | reports
  const [form, setForm] = useState({ age: "", gender: "", seeking: [], city: "", bio: "", consent: false });
  const [next, setNext] = useState(null);
  const [matches, setMatches] = useState([]);
  const [chat, setChat] = useState(null);
  const [list, setList] = useState([]);
  const [text, setText] = useState("");
  const [reports, setReports] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const run = useCallback(async (fn) => {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  }, []);

  const browse = () => run(async () => {
    setNext((await api.dateNext()).profile);
    setView("browse");
  });
  useEffect(() => {
    api.date().then(async (s) => {
      setState(s);
      if (s.profile) {
        setForm({ ...s.profile, consent: false });
        setNext((await api.dateNext()).profile);
      }
    }).catch((e) => setError(errText(e)));
  }, []);
  useEffect(() => {
    if (view !== "chat" || !chat) return undefined;
    const t = setInterval(() => api.dateMsgs(chat.id).then((r) => setList(r.list)).catch(() => {}), 5000);
    return () => clearInterval(t);
  }, [view, chat]);

  const save = (e) => {
    e.preventDefault();
    run(async () => {
      const r = await api.dateSave({ ...form, age: Number(form.age) });
      setState((s) => ({ ...s, profile: r.profile }));
      setNext((await api.dateNext()).profile);
      setView("browse");
    });
  };
  const swipe = (type) => run(async () => {
    const r = await api.dateSwipe(next.id, type);
    if (r.match) toast.success(`Osuma: ${next.name}!`);
    setNext((await api.dateNext()).profile);
  });
  const showMatches = () => run(async () => {
    setMatches((await api.dateMatches()).matches);
    setView("matches");
  });
  const openChat = (m) => run(async () => {
    setList((await api.dateMsgs(m.id)).list);
    setChat(m);
    setText("");
    setView("chat");
  });
  const send = (e) => {
    e.preventDefault();
    if (!text.trim()) return;
    run(async () => {
      setList((await api.dateSend(chat.id, text)).list);
      setText("");
    });
  };
  const block = (p, report) => {
    const reason = report ? window.prompt("Miksi ilmiannat?") : "";
    if (report ? !reason : !window.confirm(`Estetäänkö ${p.name}?`)) return;
    run(async () => {
      await api.dateBlock(p.id, reason);
      setNext((await api.dateNext()).profile);
      setView("browse");
    });
  };
  const leave = () => {
    if (!window.confirm("Poistetaanko Pic&sel-profiili, tykkäykset ja viestit?")) return;
    run(async () => {
      await api.dateLeave();
      onClose();
    });
  };
  const showReports = () => run(async () => {
    setReports((await api.dateReports()).reports);
    setView("reports");
  });

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (g) => set("seeking", form.seeking.includes(g) ? form.seeking.filter((x) => x !== g) : [...form.seeking, g]);
  const safety = (p) => (
    <>
      <button type="button" className="px-btn ghost" onClick={() => block(p, false)}>ESTÄ</button>
      <button type="button" className="px-btn ghost" onClick={() => block(p, true)}>ILMIANNA</button>
    </>
  );
  const editing = state && (!state.profile || view === "me");

  return (
    <Shell title={<Title text="PIC&SEL" />} onClose={onClose}>
      {!state && <p className="sub dim">{error || "…"}</p>}
      {state?.profile && (
        <div>
          <button type="button" className="px-btn" onClick={browse}>SELAA</button>
          <button type="button" className="px-btn" onClick={showMatches} data-testid="date-matches">OSUMAT</button>
          <button type="button" className="px-btn" onClick={() => setView("me")}>PROFIILI</button>
          {state.admin && <button type="button" className="px-btn ghost" onClick={showReports}>ILMIANNOT</button>}
        </div>
      )}
      {editing && (
        <form onSubmit={save} data-testid="date-form">
          <p className="sub">Ilmainen ja rajaton. Vain 18 vuotta täyttäneille. Mukana on myös tekoälyprofiileja, ne on merkitty 🤖.</p>
          <input className="px-input" type="number" min={18} max={120} value={form.age} onChange={(e) => set("age", e.target.value)} placeholder="ikä" required />
          <p className="sub dim">Minä</p>
          {HEARTS.map(([g, img], i) => <Heart key={g} img={img} n={i + 1} on={form.gender === g} pick={() => set("gender", g)} />)}
          <p className="sub dim">Etsin</p>
          {HEARTS.map(([g, img], i) => <Heart key={g} img={img} n={i + 1} on={form.seeking.includes(g)} pick={() => toggle(g)} />)}
          <input className="px-input" value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={40} placeholder="paikkakunta" />
          <textarea className="px-input" value={form.bio} onChange={(e) => set("bio", e.target.value)} maxLength={300} rows={3} placeholder="kerro itsestäsi" />
          <label className="sub">
            <input type="checkbox" checked={form.consent} onChange={(e) => set("consent", e.target.checked)} />
            {" "}Suostun, että ikääni ja sydänvalintojani (sukupuoli ja hakutoive) käsitellään deittailua varten. <a href="/privacy" target="_blank" rel="noreferrer">Tietosuoja</a>
          </label>
          <button className="px-btn big" disabled={busy}>TALLENNA</button>
          {state.profile && <button type="button" className="px-btn ghost" onClick={leave}>POISTA PIC&amp;SEL-PROFIILI</button>}
        </form>
      )}
      {state?.profile && view === "browse" && (next ? (
        <>
          <Who p={next} />
          <button type="button" className="px-btn big" disabled={busy} onClick={() => swipe("like")} data-testid="date-like">♥ TYKKÄÄ</button>
          <button type="button" className="px-btn" disabled={busy} onClick={() => swipe("pass")}>OHITA</button>
          {safety(next)}
        </>
      ) : <p className="sub dim">Ei uusia profiileja juuri nyt</p>)}
      {state?.profile && view === "matches" && (
        <>
          {!matches.length && <p className="sub dim">Ei vielä osumia</p>}
          {matches.map((m) => (
            <button type="button" key={m.id} className="px-btn big" onClick={() => openChat(m)}>{m.ai ? "🤖 " : ""}{m.name}</button>
          ))}
        </>
      )}
      {state?.profile && view === "chat" && chat && (
        <>
          <p className="sub">{chat.name}{chat.ai ? " · 🤖 tekoäly, vastaukset ovat automaattisia" : ""}</p>
          <ul className="sub" data-testid="date-chat">
            {list.map((m) => <li key={m.id}>{m.mine ? "Sinä" : `${chat.ai ? "🤖 " : ""}${chat.name}`}: {m.text}</li>)}
          </ul>
          <form onSubmit={send}>
            <input className="px-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={500} placeholder="viesti" />
            <button className="px-btn big" disabled={busy}>LÄHETÄ</button>
          </form>
          {safety(chat)}
        </>
      )}
      {view === "reports" && (
        <ul className="sub">
          {!reports.length && <li>Ei ilmiantoja</li>}
          {reports.map((r) => <li key={r.id}>{r.about}: {r.reason}</li>)}
        </ul>
      )}
    </Shell>
  );
};
