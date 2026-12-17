import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { cellOf, squareName } from "./PixelWorld";

// Pörssi: whole-board "share prices" of the dating game (counts only, no names).
const REFRESH_MS = 60000;

export const useMarket = () => {
  const [data, setData] = useState(null);
  const load = useCallback(() => api.market().then(setData).catch(() => {}), []);
  useEffect(() => {
    load();
    const t = setInterval(load, REFRESH_MS);
    return () => clearInterval(t);
  }, [load]);
  return data;
};

export const Delta = ({ d }) => {
  if (d === null || d === undefined) return <span className="mk-d flat">–</span>;
  if (d > 0) return <span className="mk-d up">▲{d}</span>;
  if (d < 0) return <span className="mk-d down">▼{-d}</span>;
  return <span className="mk-d flat">=</span>;
};

const pileSquare = (id) => squareName(cellOf({ key: `pile-${id}` }));

export const Ticker = () => {
  const m = useMarket();
  if (!m) return null;
  const items = [
    ...m.indices.map((i) => ({ k: i.key, label: i.label, value: i.value, d: i.d1h })),
    ...m.piles.map((p) => ({ k: `p-${p.id}`, label: `▣ ${pileSquare(p.id)}`, value: p.count, d: p.d1h })),
    ...(m.floor ? [{ k: "floor", label: `KERROS ${m.floor.no}`, value: `${m.floor.pct} %`, d: m.floor.d1h }] : []),
    ...(m.floors || []).map((f) => ({ k: `f-${f.id}`, label: `▣ ${pileSquare(f.id)} ◆`, value: f.lit, d: f.d1h })),
  ];
  const row = (suffix) => items.map((it) => (
    <span key={`${it.k}${suffix}`} className="mk-item">
      <b>{it.label}</b> {it.value} <Delta d={it.d} />
    </span>
  ));
  return (
    <div className="ticker" aria-label="Pörssi" data-testid="market-ticker">
      <div className="ticker-track" style={{ animationDuration: `${Math.max(20, items.length * 4)}s` }}>
        {row("a")}{row("b")}
      </div>
    </div>
  );
};

const Spark = ({ values }) => {
  if (!values || values.length < 2) return <svg className="spark" width="64" height="18" />;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * 62 + 1},${17 - ((v - min) / (max - min || 1)) * 16}`).join(" ");
  return (
    <svg className="spark" width="64" height="18" viewBox="0 0 64 18" aria-hidden="true">
      <polyline points={pts} fill="none" stroke="currentColor" strokeWidth="2" />
    </svg>
  );
};

export const MarketTable = () => {
  const m = useMarket();
  if (!m) return <p className="sub dim">...</p>;
  return (
    <div className="mk-table" data-testid="market-table">
      <table>
        <thead><tr><th /><th>nyt</th><th>1 h</th><th>24 h</th><th /></tr></thead>
        <tbody>
          {m.indices.map((i) => (
            <tr key={i.key} data-testid={`market-${i.key}`}>
              <td>{i.label}</td><td>{i.value}</td><td><Delta d={i.d1h} /></td><td><Delta d={i.d24h} /></td>
              <td><Spark values={i.spark} /></td>
            </tr>
          ))}
        </tbody>
      </table>
      {m.floor && (
        <table data-testid="market-floors">
          <thead><tr><th>{`KERROS ${m.floor.no}`}</th><th>{`${m.floor.pct} %`}</th><th><Delta d={m.floor.d1h} /></th></tr></thead>
          <tbody>
            {(m.floors || []).map((f) => (
              <tr key={f.id}><td>▣ {pileSquare(f.id)}</td><td>{f.lit.toLocaleString("fi-FI")} ({f.pct} %)</td><td><Delta d={f.d1h} /></td></tr>
            ))}
          </tbody>
        </table>
      )}
      {m.piles.length > 0 && (
        <table>
          <thead><tr><th>PINOT</th><th>koko</th><th>1 h</th></tr></thead>
          <tbody>
            {m.piles.map((p) => (
              <tr key={p.id}><td>▣ {pileSquare(p.id)}</td><td>{p.count}</td><td><Delta d={p.d1h} /></td></tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};
