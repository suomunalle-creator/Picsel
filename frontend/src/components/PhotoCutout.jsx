import { useCallback, useEffect, useRef, useState } from "react";
import { polygonMask, refineMask } from "../lib/cutout";
import { cutSprites, loadImage, workImage } from "../lib/photoSprite";

// Cutting a photographed thing out: the player draws round it with a finger, the cut snaps to the
// thing's own edges (lib/cutout.js) and the thing becomes a black-and-white sprite. Used for the
// entry gift (JoinScreen) and for the things picked into your own pixel (PixelRoom).
// onDone(sprites) gets { mini, midi, maxi } PNG data URLs.
const MIN_POINTS = 8;

const area = (pts) => {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return Math.abs(a / 2);
};

export const PhotoCutout = ({ file, onDone, onCancel }) => {
  const canvasRef = useRef(null);
  const [work, setWork] = useState(null);
  const [cut, setCut] = useState(null); // { mask, sprites, shade }
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const points = useRef([]);
  const drawing = useRef(false);

  useEffect(() => {
    let live = true;
    loadImage(file)
      .then((img) => live && setWork(workImage(img)))
      .catch((err) => live && setNote(err.message || "Kuvaa ei voitu lukea"));
    return () => {
      live = false;
    };
  }, [file]);

  // The photo, the darkened outside of the cut, and the line being drawn.
  const paint = useCallback(() => {
    const c = canvasRef.current;
    if (!c || !work) return;
    const g = c.getContext("2d");
    g.drawImage(work.canvas, 0, 0);
    if (cut) g.drawImage(cut.shade, 0, 0);
    const pts = points.current;
    if (pts.length > 1) {
      const k = c.clientWidth ? work.w / c.clientWidth : 1; // drawn about the same width on any screen
      g.lineJoin = "round";
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(pts[0][0], pts[0][1]);
      for (const [x, y] of pts) g.lineTo(x, y);
      if (!drawing.current) g.closePath();
      g.strokeStyle = "#0b0218";
      g.lineWidth = 6 * k;
      g.stroke();
      g.strokeStyle = "#ff2e88";
      g.lineWidth = 3 * k;
      g.setLineDash(cut ? [6 * k, 5 * k] : []);
      g.stroke();
      g.setLineDash([]);
    }
  }, [work, cut]);

  useEffect(paint, [paint]);

  // Screen point -> photo pixel (inside the canvas border).
  const at = (e) => {
    const c = canvasRef.current;
    const rect = c.getBoundingClientRect();
    return [
      Math.max(0, Math.min(work.w, ((e.clientX - rect.left - c.clientLeft) / c.clientWidth) * work.w)),
      Math.max(0, Math.min(work.h, ((e.clientY - rect.top - c.clientTop) / c.clientHeight) * work.h)),
    ];
  };

  const down = (e) => {
    if (!work || busy) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drawing.current = true;
    points.current = [at(e)];
    setNote("");
    if (cut) setCut(null);
    else paint();
  };

  const move = (e) => {
    if (!drawing.current) return;
    const p = at(e);
    const last = points.current[points.current.length - 1];
    if (Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.5) return;
    points.current.push(p);
    paint();
  };

  const up = () => {
    if (!drawing.current) return;
    drawing.current = false;
    const pts = points.current;
    if (pts.length < MIN_POINTS || area(pts) < 0.002 * work.w * work.h) {
      points.current = [];
      paint();
      setNote("Piirrä koko esineen ympäri, alusta loppuun");
      return;
    }
    paint();
    setBusy(true);
    // Let the closed line show before the cut, which takes a moment on a phone.
    setTimeout(() => {
      try {
        const mask = refineMask(work.data.data, work.w, work.h, polygonMask(pts, work.w, work.h));
        const sprites = cutSprites(work, mask);
        const shade = document.createElement("canvas");
        shade.width = work.w;
        shade.height = work.h;
        const sg = shade.getContext("2d");
        const im = sg.createImageData(work.w, work.h);
        for (let i = 0; i < mask.length; i++) {
          if (mask[i]) continue;
          im.data[i * 4 + 3] = 190;
        }
        sg.putImageData(im, 0, 0);
        setCut({ mask, sprites, shade });
      } catch (err) {
        points.current = [];
        setNote(err.message || "Rajaus ei onnistunut, piirrä uudelleen");
        paint();
      }
      setBusy(false);
    }, 30);
  };

  const again = () => {
    points.current = [];
    setNote("");
    setCut(null);
    paint();
  };

  return (
    <div className="cutout" role="dialog" aria-label="Rajaa esine" data-testid="cutout">
      <p className="cutout-title">RAJAA ESINE</p>
      <p className="cutout-hint">{cut ? "Näin esine irtoaa kuvasta. Piirrä uudelleen, jos jotain puuttuu." : "PIIRRÄ SORMELLA ESINEEN YMPÄRI"}</p>
      <div className="cutout-stage">
        {work ? (
          <canvas ref={canvasRef} width={work.w} height={work.h} className="cutout-canvas" data-testid="cutout-canvas"
            onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} />
        ) : (
          <p className="cutout-hint">{note || "Ladataan kuvaa…"}</p>
        )}
        {busy ? <p className="cutout-busy">RAJATAAN…</p> : null}
      </div>
      {work && note ? <p className="cutout-note" role="alert">{note}</p> : null}
      <div className="cutout-foot">
        <div className="cutout-preview" aria-label="Esine pikseleinä">
          {cut ? <img src={cut.sprites.midi} alt="Rajattu esine mustavalkoisena" data-testid="cutout-preview" /> : <span>?</span>}
        </div>
        <p className="cutout-sub">Esine muuttuu mustavalkoiseksi pikselikuvaksi.</p>
      </div>
      <div className="cutout-go">
        <button type="button" className="px-btn ghost" onClick={onCancel} data-testid="cutout-cancel">PERU</button>
        <button type="button" className="px-btn ghost" onClick={again} disabled={busy || !cut}
          data-testid="cutout-again">UUDELLEEN</button>
        <button type="button" className="px-btn" disabled={!cut || busy} onClick={() => onDone(cut.sprites)}
          data-testid="cutout-done">VALMIS</button>
      </div>
    </div>
  );
};
