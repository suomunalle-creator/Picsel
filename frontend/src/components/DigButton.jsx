import { useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

const EVERY_MS = 15000;
const fmt = (n) => (n ?? 0).toLocaleString("fi-FI");

// Digging in your own koppi: the server counts the time ("I am here"), the phone computes nothing.
// It is shown only while you stand in the koppi, and leaving the koppi ends the digging.
export const DigButton = () => {
  const [on, setOn] = useState(false);
  const [d, setD] = useState(null);
  useEffect(() => {
    api.digInfo().then(setD).catch(() => {});
  }, []);
  useEffect(() => {
    if (!on) return undefined;
    let dead = false;
    const beat = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const r = await api.dig();
        if (!dead) setD(r);
      } catch (e) {
        if (dead) return;
        setOn(false);
        toast.error(errText(e));
      }
    };
    beat();
    const t = setInterval(beat, EVERY_MS);
    return () => {
      dead = true;
      clearInterval(t);
    };
  }, [on]);
  const full = d && d.today >= d.daily_cap;
  const noAxe = d && !d.has_pickaxe;
  return (
    <div className="room-tools room-dig" data-testid="room-dig">
      <button type="button" className={`px-btn${on ? "" : " ghost"}`} onClick={() => setOn((v) => !v)} disabled={full || noAxe} data-testid="dig-toggle">
        {noAxe ? "\u26cf HAKKU PUUTTUU" : full ? "KOPPI TÄYNNÄ" : on ? "■ LOUHITAAN" : "\u26cf LOUHI"}
      </button>
      {noAxe && <span className="sub dim" data-testid="dig-need-pickaxe">Lainaa hakku conciergelta ja lue samalla säännöt.</span>}
      {d && !noAxe && (
        <span className="sub dim" data-testid="dig-info">
          Tänään {fmt(d.today)} / {fmt(d.daily_cap)} · materiaalia {fmt(d.material)} · tunnelia {fmt(d.tunnel)}
        </span>
      )}
    </div>
  );
};
