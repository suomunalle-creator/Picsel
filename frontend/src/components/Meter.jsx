import { useEffect, useState } from "react";
import { api, errText } from "../lib/api";

const mb = (b) => `${new Intl.NumberFormat("fi-FI", { maximumFractionDigits: 1 }).format(b / 1048576)} Mt`;

// The Concierge's meter: what the world is using and when a limit comes, refreshed every 10 s.
export const Meter = () => {
  const [d, setD] = useState(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    const load = () => api.meter()
      .then((x) => alive && (setD(x), setErr("")))
      .catch((e) => alive && setErr(errText(e)));
    load();
    const t = setInterval(load, 10000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  if (!d) return <p className="sub dim">{err || "..."}</p>;
  const { ai, db } = d;
  return (
    <div data-testid="concierge-meter">
      <p className="sub">Tekoälypyynnöt tänään: {ai.used}{ai.limit ? ` / ${ai.limit}` : ""}</p>
      <p className="sub dim">{!ai.limit ? "Rajaa ei ole asetettu" : ai.hours_left === null ? "Riittää tällä tahdilla vuorokauden vaihtumiseen" : `Loppuu arviolta ${ai.hours_left} h päästä`}</p>
      {db && (
        <>
          <p className="sub">Tietokanta: {mb(db.bytes)}{db.limit ? ` / ${mb(db.limit)}` : ""}</p>
          <p className="sub dim">{!db.limit ? "Rajaa ei ole asetettu" : db.days_left !== null ? `Täynnä arviolta ${db.days_left} päivän päästä` : db.per_day === null ? "Arvio tulee, kun dataa on päivän ajalta" : "Ei kasvua"}</p>
        </>
      )}
      <p className="sub">Palvelimen muisti: {mb(d.memory)}</p>
      {err && <p className="sub dim">{err}</p>}
    </div>
  );
};
