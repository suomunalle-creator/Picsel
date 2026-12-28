import { translate } from "../lib/i18n";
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
    {p.warning && <p className="sub" data-testid="date-warning">⚠ Ylläpidon varoitus: {p.warning}</p>}
    <p className="sub dim">{p.city}</p>
    <p className="sub">{p.bio}</p>
  </div>
);

// Pic&sel in the hall: browse, like, and write to those who liked you back.
export const PicselDateCard = ({ onClose, onDeleted = onClose, reportsFirst = false }) => {
  const [state, setState] = useState(null); // { profile, admin }
  const [view, setView] = useState("browse"); // browse | matches | chat | me | reports
  const [form, setForm] = useState({ age: "", gender: "", seeking: [], city: "", bio: "", ai_ok: false, consent: false });
  const [next, setNext] = useState(null);
  const [matches, setMatches] = useState([]);
  const [chat, setChat] = useState(null);
  const [list, setList] = useState([]);
  const [text, setText] = useState("");
  const [reports, setReports] = useState({ people: [], needed: 3, reasons: {} });
  const [reply, setReply] = useState("");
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
      // From the admin menu the card opens on the reports.
      if (reportsFirst && s.admin) {
        setReports(await api.dateReports());
        setView("reports");
      } else if (s.profile && !s.notice?.closed) {
        setForm({ ...s.profile, ai_ok: s.profile.ai_ok !== false, consent: false });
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
    const reason = report ? window.prompt(translate("Miksi ilmiannat?")) : "";
    if (report ? !reason : !window.confirm(translate(`Estetäänkö ${p.name}?`))) return;
    run(async () => {
      await api.dateBlock(p.id, reason);
      setNext((await api.dateNext()).profile);
      setView("browse");
    });
  };
  const leave = () => {
    if (!window.confirm(translate("Poistetaanko Pic&sel-profiili, tykkäykset ja viestit?"))) return;
    run(async () => {
      await api.dateLeave();
      onDeleted();
    });
  };
  const showReports = () => run(async () => {
    setReports(await api.dateReports());
    setView("reports");
  });
  const flag = (id, action, category) => run(async () => {
    await api.dateFlag(id, action, category);
    setReports(await api.dateReports());
  });
  const sendReply = (e) => {
    e.preventDefault();
    if (!reply.trim()) return;
    run(async () => {
      await api.dateReply(reply);
      setState((s) => ({ ...s, notice: { ...s.notice, reply } }));
    });
  };

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (g) => set("seeking", form.seeking.includes(g) ? form.seeking.filter((x) => x !== g) : [...form.seeking, g]);
  const safety = (p) => (
    <>
      <button type="button" className="px-btn ghost" onClick={() => block(p, false)}>ESTÄ</button>
      <button type="button" className="px-btn ghost" onClick={() => block(p, true)}>ILMIANNA</button>
    </>
  );
  const notice = state?.notice;
  const shut = !!notice?.closed;
  const editing = state && !shut && view !== "reports" && (!state.profile || view === "me");

  return (
    <Shell title={<Title text="PIC&SEL" />} onClose={onClose}>
      {!state && <p className="sub dim">{error || "…"}</p>}
      {shut && (
        <>
          <p className="sub">Ylläpito on sulkenut Pic&amp;selin sinulta.</p>
          {state.profile && <button type="button" className="px-btn ghost" onClick={leave}>POISTA PIC&amp;SEL-PROFIILI</button>}
        </>
      )}
      {notice?.warning && <p className="sub">⚠ Profiilissasi näkyy varoitus "{notice.warning}" {new Date(notice.until).toLocaleDateString("fi-FI")} asti.</p>}
      {notice?.asked && (notice.reply ? <p className="sub dim">Vastineesi on lähetetty ylläpidolle.</p> : (
        <form onSubmit={sendReply}>
          <p className="sub">Sinusta on tehty ilmiantoja: {notice.asked}. Voit kertoa oman näkemyksesi {notice.days} päivän aikana, ennen kuin ylläpito päättää.</p>
          <textarea className="px-input" value={reply} onChange={(e) => setReply(e.target.value)} maxLength={500} rows={3} placeholder="vastineesi" />
          <button className="px-btn" disabled={busy}>LÄHETÄ VASTINE</button>
        </form>
      ))}
      {state?.profile && (
        <div>
          {!shut && (
            <>
              <button type="button" className="px-btn" onClick={browse}>SELAA</button>
              <button type="button" className="px-btn" onClick={showMatches} data-testid="date-matches">OSUMAT</button>
              <button type="button" className="px-btn" onClick={() => setView("me")}>PROFIILI</button>
            </>
          )}
          {state.admin && <button type="button" className="px-btn ghost" onClick={showReports}>ILMIANNOT</button>}
        </div>
      )}
      {editing && (
        <form onSubmit={save} data-testid="date-form">
          <p className="sub">Ilmainen ja rajaton. Vain 18 vuotta täyttäneille.</p>
          <input className="px-input" type="number" min={18} max={120} value={form.age} onChange={(e) => set("age", e.target.value)} placeholder="ikä" required />
          <p className="sub dim">Minä</p>
          {HEARTS.map(([g, img], i) => <Heart key={g} img={img} n={i + 1} on={form.gender === g} pick={() => set("gender", g)} />)}
          <p className="sub dim">Etsin</p>
          {HEARTS.map(([g, img], i) => <Heart key={g} img={img} n={i + 1} on={form.seeking.includes(g)} pick={() => toggle(g)} />)}
          <input className="px-input" value={form.city} onChange={(e) => set("city", e.target.value)} maxLength={40} placeholder="paikkakunta" />
          <textarea className="px-input" value={form.bio} onChange={(e) => set("bio", e.target.value)} maxLength={300} rows={3} placeholder="kerro itsestäsi" />
          <label className="sub" style={{ display: "block" }}>
            <input type="checkbox" checked={form.ai_ok} onChange={(e) => set("ai_ok", e.target.checked)} data-testid="date-ai" />
            {" "}Haluan tekoälyehdotuksia. Tekoälyprofiilit on merkitty 🤖, ja niiden vastaukset ovat automaattisia.
          </label>
          <label className="sub" style={{ display: "block" }}>
            <input type="checkbox" checked={form.consent} onChange={(e) => set("consent", e.target.checked)} />
            {" "}Suostun, että ikääni ja sydänvalintojani (sukupuoli ja hakutoive) käsitellään deittailua varten. <a href="/privacy" target="_blank" rel="noreferrer">Tietosuoja</a>
          </label>
          <button className="px-btn big" disabled={busy}>TALLENNA</button>
          {state.profile && <button type="button" className="px-btn ghost" onClick={leave}>POISTA PIC&amp;SEL-PROFIILI</button>}
        </form>
      )}
      {state?.profile && !shut && view === "browse" && (next ? (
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
            <button type="button" key={m.id} className="px-btn big" onClick={() => openChat(m)}>{m.ai ? "🤖 " : ""}{m.warning ? "⚠ " : ""}{m.name}</button>
          ))}
        </>
      )}
      {state?.profile && view === "chat" && chat && (
        <>
          <p className="sub">{chat.name}{chat.ai ? " · 🤖 tekoäly, vastaukset ovat automaattisia" : ""}</p>
          {chat.warning && <p className="sub">⚠ Ylläpidon varoitus: {chat.warning}</p>}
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
        <div data-testid="date-reports">
          {!reports.people.length && <p className="sub dim">Ei ilmiantoja</p>}
          {reports.people.map((r) => (
            <div key={r.id}>
              <p className="sub">{r.name}: ilmiantajia {r.count}/{reports.needed}{r.closed ? " · suljettu" : ""}{r.warning ? ` · ⚠ ${r.warning}` : ""}</p>
              <ul className="sub dim">{r.reasons.map((t, i) => <li key={i}>{t}</li>)}</ul>
              {r.reply && <p className="sub">Vastine: {r.reply}</p>}
              {!r.ai && !r.closed && !r.asked && r.count >= reports.needed && Object.entries(reports.reasons).map(([k, label]) => (
                <button type="button" key={k} className="px-btn ghost" disabled={busy} onClick={() => flag(r.id, "ask", k)}>PYYDÄ VASTINE: {label}</button>
              ))}
              {r.asked && (r.can_warn
                ? <button type="button" className="px-btn" disabled={busy} onClick={() => flag(r.id, "warn")}>ANNA VAROITUS</button>
                : <p className="sub dim">Odottaa vastinetta</p>)}
              {!r.ai && !r.closed && !!r.reasons.length && (
                <button type="button" className="px-btn ghost" disabled={busy} onClick={() => window.confirm(translate(`Suljetaanko Pic&sel: ${r.name}?`)) && flag(r.id, "close")}>SULJE PIC&amp;SEL</button>
              )}
              {!r.ai && (r.closed || r.asked || r.warning || r.count > 0) && (
                <button type="button" className="px-btn ghost" disabled={busy} onClick={() => flag(r.id, "clear")}>{r.closed || r.warning ? "PERU" : "HYLKÄÄ"}</button>
              )}
            </div>
          ))}
        </div>
      )}
    </Shell>
  );
};
