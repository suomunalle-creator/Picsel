import { useEffect, useRef } from "react";

// Arriving in the world: every login starts with a slow fall from high above the whole city down to the
// street in front of your own cube. The game begins only when you have landed.
// StreetView draws the fall with its own camera; here are the fall's course, the city seen from up high
// (one bitmap of the 240 x 240 cubes) and the falling figure.
export const FALL_MS = 9000;
const TOP = 1500; // distance to the landing spot at the start (the whole board is 3360 wide)
const TURN = 100; // straight down until this close, then the view tilts into the play view
const DOWN = -Math.PI / 2;
const mix = (a, b, t) => a + (b - a) * t;
const ease = (t) => t * t * (3 - 2 * t);
const unit = (v) => Math.max(0, Math.min(1, v));

export const stillness = () => !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

// Where the fall is at p = 0..1. `end` = { depth, yaw, pitch } of the play view it lands in.
// The distance shrinks by the same share every moment, so the city grows evenly all the way down.
export const fallAt = (p, end) => {
  const depth = TOP * (end.depth / TOP) ** ease(unit(p));
  const turn = ease(unit(Math.log(TURN / depth) / Math.log(TURN / end.depth)));
  return { depth, turn, yaw: end.yaw * ease(unit(p)), pitch: mix(DOWN, end.pitch, turn) };
};

const DOT = 7; // bitmap pixels per block: 4 of cube and 3 of street, exactly the city's own 8 : 6

// `corners` are the screen places of the board's north-west, north-east and south-west corners.
export const CityFromAbove = ({ n, lights, corners, opacity }) => {
  const ref = useRef(null);
  useEffect(() => {
    const ctx = ref.current.getContext("2d");
    ctx.clearRect(0, 0, n * DOT, n * DOT);
    ctx.fillStyle = "#4b2a78";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) ctx.fillRect(x * DOT, y * DOT, 4, 4);
    for (const { cell, color, mine } of lights) {
      const x = (cell % n) * DOT;
      const y = Math.floor(cell / n) * DOT;
      ctx.fillStyle = color;
      ctx.globalAlpha = mine ? 0.45 : 0.25;
      ctx.fillRect(x - 3, y - 3, 10, 10);
      ctx.globalAlpha = 1;
      ctx.fillRect(x, y, 4, 4);
    }
  }, [n, lights]);
  const [o, e, s] = corners;
  const w = n * DOT;
  const m = [(e[0] - o[0]) / w, (e[1] - o[1]) / w, (s[0] - o[0]) / w, (s[1] - o[1]) / w, o[0], o[1]];
  return (
    <canvas ref={ref} width={w} height={w} className="fall-city" data-testid="fall-city"
      style={{ opacity, transform: `matrix(${m.join(",")})`, imageRendering: Math.hypot(m[0], m[1]) > 1 ? "pixelated" : "auto" }} />
  );
};

// The figure falls arms out, always right above its landing spot, and shrinks to its street size on landing.
export const Faller = ({ fig, p, scr }) => {
  const land = ease(unit((p - 0.75) / 0.25));
  const h = mix(46, fig.y1 - fig.y2, land);
  const w = Math.sin(p * 55) * 0.05 * (1 - land);
  const arm = h * 0.34 * (1 - land);
  const hr = Math.max(2, h * 0.18);
  const { x1: x, y1: y } = fig;
  const neck = y - h + hr * 2;
  return (
    <svg className="fall-figure" viewBox={`0 0 ${scr.W} ${scr.H}`} aria-hidden="true">
      <g className="street-me" transform={`rotate(${(w * 57).toFixed(2)} ${x} ${y - h / 2})`} data-testid="fall-figure">
        <line x1={x} y1={mix(y - h * 0.28, y, land)} x2={x} y2={neck} />
        {land < 1 && (
          <>
            <line x1={x} y1={y - h * 0.28} x2={x - arm * 0.7} y2={y} />
            <line x1={x} y1={y - h * 0.28} x2={x + arm * 0.7} y2={y} />
            <line x1={x} y1={neck + h * 0.12} x2={x - arm} y2={neck - h * (0.12 + w)} />
            <line x1={x} y1={neck + h * 0.12} x2={x + arm} y2={neck - h * (0.12 - w)} />
          </>
        )}
        <circle cx={x} cy={y - h + hr} r={hr} />
      </g>
    </svg>
  );
};
