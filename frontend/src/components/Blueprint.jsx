import { useEffect, useMemo, useRef, useState } from "react";

// Pohjapiirros: the next floor, 240 x 240 squares, shared by everyone. Every minute a pile spends
// together lights one square per member present; when every square is lit the floor opens for all.
const N = 240;

const order = (seed) => {
  // Same lighting order for every member: a shuffle seeded by the pile id.
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const rnd = () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const a = new Uint32Array(N * N);
  for (let i = 0; i < a.length; i++) a[i] = i;
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const x = a[i];
    a[i] = a[j];
    a[j] = x;
  }
  return a;
};

const fmt = (n) => n.toLocaleString("fi-FI");
const clock = (iso) => new Date(iso).toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" });

export const Blueprint = ({ booth }) => {
  const bp = booth.blueprint;
  const [big, setBig] = useState(false);
  const ref = useRef(null);
  const seq = useMemo(() => order(`floor-${bp.floor_no}`), [bp.floor_no]);
  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    cv.width = N;
    cv.height = N;
    const ctx = cv.getContext("2d");
    const img = ctx.createImageData(N, N);
    const d = img.data;
    for (let i = 0; i < N * N; i++) {
      d[i * 4] = 0x2e;
      d[i * 4 + 1] = 0x1f;
      d[i * 4 + 2] = 0x4d;
      d[i * 4 + 3] = 255;
    }
    for (let k = 0; k < Math.min(bp.lit, seq.length); k++) {
      const i = seq[k] * 4;
      d[i] = 0x2d;
      d[i + 1] = 0xe2;
      d[i + 2] = 0xe6;
    }
    ctx.putImageData(img, 0, 0);
  }, [bp.lit, seq]);
  const pct = ((bp.lit / bp.total) * 100).toFixed(bp.lit < bp.total / 100 ? 2 : 1);
  return (
    <button type="button" className={`blueprint${big ? " big" : ""}`} onClick={() => setBig((b) => !b)}
      aria-label="Seuraavan kerroksen pohjapiirros" data-testid="blueprint">
      <canvas ref={ref} className="blueprint-map" />
      <span className="blueprint-text">
        <b>{`KERROS ${bp.floor_no} RAKENTEILLA`}</b>
        <span data-testid="blueprint-lit">{`◆ ${fmt(bp.lit)} / ${fmt(bp.total)} (${pct} %)`}</span>
        <span data-testid="blueprint-mine">{`Teidän pinonne: ${fmt(bp.mine)} ruutua`}</span>
        <span>{bp.rate ? `+${bp.rate} / min, kun olette yhdessä` : "Ruudut syttyvät, kun vähintään kaksi on paikalla"}</span>
        {bp.my_pending > 0 && (
          <span className={bp.i_wrote ? "" : "bp-warn"} data-testid="blueprint-check">
            {bp.i_wrote
              ? `Sinun ${bp.my_pending} ruutua kirjataan klo ${clock(bp.check_at)} \u2713`
              : `Kirjoita pinoon ennen klo ${clock(bp.check_at)}, tai ${bp.my_pending} ruutuasi sammuu`}
          </span>
        )}
      </span>
    </button>
  );
};
