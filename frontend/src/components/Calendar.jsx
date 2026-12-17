import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { MONTHS, MONTH_DAYS, gameTime, realDateOf } from "../lib/gameTime";

const fmt = new Intl.DateTimeFormat("fi-FI", { timeZone: "Europe/Helsinki", weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtDay = (iso) => new Intl.DateTimeFormat("fi-FI", { weekday: "short", day: "numeric", month: "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));

// Concierge's moon calendar: 13 months x 28 days (four even weeks each).
export const MoonCalendar = () => {
  const now = gameTime();
  const [month, setMonth] = useState(now.month);
  const [picked, setPicked] = useState(now.day);
  const [entries, setEntries] = useState([]);
  const [text, setText] = useState("");
  const [when, setWhen] = useState("");
  const [place, setPlace] = useState("");
  const load = useCallback(() => api.calendar(now.year, month).then(setEntries).catch(() => {}), [now.year, month]);
  useEffect(() => {
    load();
  }, [load]);
  const isPast = (m, d) => m < now.month || (m === now.month && d < now.day);
  const add = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    try {
      const at = new Date(when || `${realDateOf(now.year, month, picked)}T18:00`);
      const r = await api.calendarAdd(t, at.toISOString(), place.trim());
      setText("");
      setPlace("");
      setWhen("");
      if (r.month !== month || r.day !== picked) {
        setMonth(r.month);
        setPicked(r.day);
      }
      load();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  const remove = async (id) => {
    try {
      await api.calendarDelete(id);
    } catch (err) {
      toast.error(errText(err));
    }
    load();
  };
  const dayEntries = entries.filter((x) => x.day === picked);
  const step = (d) => setMonth((m) => ((m - 1 + d + MONTHS) % MONTHS) + 1);
  const hh = String(now.hour).padStart(2, "0");
  const mm = String(now.minute).padStart(2, "0");
  return (
    <div className="moon-cal" data-testid="moon-calendar">
      <p className="moon-now">{now.daylight ? "\u2600" : "\u263e"} {hh}:{mm} · {now.day}. päivä · {now.month}. kuu · vuosi {now.year}</p>
      <div className="moon-head">
        <button className="px-btn ghost" onClick={() => step(-1)} aria-label="Edellinen kuu" data-testid="moon-prev">‹</button>
        <span data-testid="moon-month">{month}. kuu</span>
        <button className="px-btn ghost" onClick={() => step(1)} aria-label="Seuraava kuu" data-testid="moon-next">›</button>
      </div>
      <div className="moon-grid">
        {Array.from({ length: MONTH_DAYS }, (_, i) => i + 1).map((d) => {
          const today = month === now.month && d === now.day;
          const past = isPast(month, d);
          const marked = entries.some((x) => x.day === d);
          return (
            <button key={d} onClick={() => setPicked(d)}
              className={`moon-day${today ? " today" : ""}${past ? " past" : ""}${d === MONTH_DAYS ? " last" : ""}${marked ? " marked" : ""}${d === picked ? " picked" : ""}`}
              aria-label={`${d}. päivä${marked ? ", merkintöjä" : ""}`} data-testid={today ? "moon-today" : `moon-day-${d}`}>{d}</button>
          );
        })}
      </div>
      <div className="moon-entries" data-testid="moon-entries">
        <p className="moon-day-title">{picked}. päivä · {month}. kuu · oikeasti {fmtDay(realDateOf(now.year, month, picked))} klo 12 alkaen</p>
        {dayEntries.length === 0 && <p className="sub dim">Ei merkintöjä</p>}
        {dayEntries.map((x) => (
          <p key={x.id} className="moon-entry" data-testid="moon-entry">
            {x.at && <span className="moon-when">{fmt.format(new Date(x.at))}{x.place ? ` \u00b7 ${x.place}` : ""}</span>}
            <b>{x.name}</b> {x.text}
            {x.mine && <button className="kick" onClick={() => remove(x.id)} aria-label="Poista merkintä">✕</button>}
          </p>
        ))}
        {!isPast(month, picked) && (
          <form className="moon-form" onSubmit={add} data-testid="moon-form">
            <input className="px-input" maxLength={100} value={text} onChange={(e) => setText(e.target.value)}
              placeholder="Tapahtuma, näkyy kaikille..." aria-label="Tapahtuma" data-testid="moon-input" />
            <div className="moon-form-row">
              <input className="px-input" type="datetime-local" value={when || `${realDateOf(now.year, month, picked)}T18:00`}
                onChange={(e) => setWhen(e.target.value)} aria-label="Oikea aika" data-testid="moon-when" />
              <input className="px-input" maxLength={60} value={place} onChange={(e) => setPlace(e.target.value)}
                placeholder="Paikka" aria-label="Paikka" data-testid="moon-place" />
            </div>
            <button className="px-btn" disabled={!text.trim()} data-testid="moon-add">+ ILMOITA</button>
          </form>
        )}
      </div>
      <div className="moon-months" aria-label="Kuut">
        {Array.from({ length: MONTHS }, (_, i) => i + 1).map((m) => (
          <button key={m} className={`moon-m${m === month ? " sel" : ""}${m === now.month ? " cur" : ""}`}
            onClick={() => setMonth(m)} aria-label={`${m}. kuu`}>{m}</button>
        ))}
      </div>
      <p className="sub dim">13 kuuta × 28 päivää = 364 päivää. Pelin kello on 12 tuntia edellä: keskipäivä on oikeasti keskiyö.</p>
    </div>
  );
};
