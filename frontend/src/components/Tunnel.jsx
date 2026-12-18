import { useCallback, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { Shell } from "./Cards";
import { squareName } from "./PixelWorld";

// Kaivaminen: every player starts by digging tunnels into the dim city below the board, one square
// at a time. The first square is right under your own pixel, then always next to your own tunnel.
// Every 5 squares dug rise as one real pixel on the heap (kasa) on top of your own cube: the dug
// pixels build the world upwards.
const N = 240;
const near = (c) => {
  const x = c % N;
  const y = Math.floor(c / N);
  return [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]]
    .filter(([a, b]) => a >= 0 && b >= 0 && a < N && b < N).map(([a, b]) => b * N + a);
};

export const TunnelCard = ({ onClose, onDug }) => {
  const [t, setT] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api.tunnel().then(setT).catch((e) => toast.error(errText(e)));
  }, []);

  const { dug, open } = useMemo(() => {
    const d = new Map((t?.cells || []).map((c) => [c.cell, c.mine]));
    const o = new Set();
    if (t) {
      if (!t.dug && d.has(t.home)) for (const n of near(t.home)) { if (!d.has(n)) o.add(n); }
      else if (!t.dug) o.add(t.home);
      else for (const [c, mine] of d) if (mine) for (const n of near(c)) if (!d.has(n)) o.add(n);
    }
    return { dug: d, open: o };
  }, [t]);

  const dig = useCallback(async (cell) => {
    if (busy) return;
    setBusy(true);
    try {
      const r = await api.dig(cell);
      setT(r);
      if (r.gained) {
        toast(`+1 pikseli kasaan (${r.kasa})`);
        onDug?.();
      }
      setTimeout(() => setBusy(false), r.wait_ms || 1500);
    } catch (e) {
      toast.error(errText(e));
      setBusy(false);
    }
  }, [busy, onDug]);

  const rows = [];
  if (t) {
    for (let y = t.y0; y < t.y0 + t.size; y++) {
      for (let x = t.x0; x < t.x0 + t.size; x++) {
        const cell = y * N + x;
        const mine = dug.get(cell);
        const cls = mine === true ? "mine" : mine === false ? "other" : open.has(cell) ? "open" : "rock";
        const head = cell === t.head;
        rows.push(
          <button key={cell} className={`tunnel-cell ${cls}${cell === t.home ? " home" : ""}${head ? " head" : ""}`}
            disabled={cls !== "open" || busy} onClick={() => dig(cell)}
            aria-label={cls === "open" ? `Kaiva ${squareName(cell)}` : squareName(cell)}
            data-testid={cls === "open" ? "tunnel-open" : undefined} />,
        );
      }
    }
  }

  return (
    <Shell title={<p className="card-name">Tunneli</p>} square={t ? squareName(t.head ?? t.home) : null} onClose={onClose}>
      {!t ? <p className="sub dim">...</p> : (
        <div data-testid="tunnel-card">
          <p className="sub">{t.dug ? "Kaiva oman tunnelisi vierestä alapuoliseen hämärään kaupunkiin." : "Aloita kaivamalla oman pikselisi alta."}</p>
          <p className="sub" data-testid="tunnel-stats">
            Kaivettu {t.dug} · kasassa {t.kasa} pikseliä
          </p>
          <p className="sub dim" data-testid="tunnel-next">
            Seuraava pikseli kuutiosi päälle {t.next_in} ruudun päästä (joka {t.per_pixel}.)
          </p>
          <div className="tunnel-grid" style={{ "--n": t.size }} data-testid="tunnel-grid">{rows}</div>
        </div>
      )}
    </Shell>
  );
};
