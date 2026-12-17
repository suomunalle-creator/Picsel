import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

// Your face is made with the camera, live: there is no way to pick a picture from the gallery.
// It is kept as small pixel art (FACE_W x FACE_H) and shown only to people you know.
const FACE_W = 30;
const FACE_H = 40;

// Black and white like the room's things (lib/photoSprite.js): greyscale, tones stretched to a
// full range, a little sharpening so a tiny face keeps its features.
const toGrey = (g) => {
  const im = g.getImageData(0, 0, FACE_W, FACE_H);
  const d = im.data;
  const n = FACE_W * FACE_H;
  const lum = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) {
    const v = 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2];
    lum[i] = v;
    hist[Math.round(v)]++;
  }
  const pct = (q) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) if ((acc += hist[v]) >= q * n) return v;
    return 255;
  };
  const lo = pct(0.02);
  const hi = pct(0.98);
  const span = Math.max(16, hi - lo);
  for (let y = 0; y < FACE_H; y++) {
    for (let x = 0; x < FACE_W; x++) {
      const i = y * FACE_W + x;
      let sum = 0;
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= FACE_W || yy >= FACE_H) continue;
          sum += lum[yy * FACE_W + xx];
          m++;
        }
      }
      const sharp = lum[i] + 0.6 * (lum[i] - sum / m);
      const v = Math.round(Math.max(30, Math.min(250, 40 + ((sharp - lo) / span) * 210)));
      d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v;
      d[i * 4 + 3] = 255;
    }
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.putImageData(im, 0, 0);
};

export const FaceCamera = ({ onDone, onCancel }) => {
  const video = useRef(null);
  const [err, setErr] = useState("");
  const [shot, setShot] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let stream = null;
    let gone = false;
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
        if (gone) return stream.getTracks().forEach((t) => t.stop());
        if (video.current) video.current.srcObject = stream;
      } catch (e) {
        setErr("Kamera ei aukea. Salli kameran käyttö selaimen asetuksista ja yritä uudelleen.");
      }
    })();
    return () => {
      gone = true;
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);
  const take = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    // The middle of the picture, in the head's shape (3:4), mirrored like a mirror.
    const h = Math.min(v.videoHeight, (v.videoWidth * 4) / 3) * 0.8;
    const w = (h * 3) / 4;
    const c = document.createElement("canvas");
    c.width = FACE_W;
    c.height = FACE_H;
    const g = c.getContext("2d");
    g.imageSmoothingQuality = "high";
    g.translate(FACE_W, 0);
    g.scale(-1, 1);
    g.drawImage(v, (v.videoWidth - w) / 2, (v.videoHeight - h) / 2, w, h, 0, 0, FACE_W, FACE_H);
    toGrey(g);
    setShot(c.toDataURL("image/png"));
  };
  const save = async () => {
    setBusy(true);
    try {
      await api.setFace(shot);
      toast.success("Kasvot luotu. Tutut näkevät ne, muille olet kasvoton.");
      onDone();
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
  };
  return (
    <div className="face-cam" role="dialog" aria-label="Luo kasvot" data-testid="face-camera">
      <p className="room-label">LUO KASVOT · KUVAA ITSESI NYT</p>
      <div className="face-stage">
        {shot ? (
          <img src={shot} alt="Kasvosi" className="face-shot" data-testid="face-shot" />
        ) : (
          <>
            <video ref={video} autoPlay playsInline muted className="face-video" data-testid="face-video" />
            <div className="face-guide" />
          </>
        )}
      </div>
      {err ? <p className="red-note">{err}</p> : (
        <p className="sub dim">Kasvot otetaan vain kameralla, ei galleriasta. Muut näkevät ne vasta, kun olette tutustuneet.</p>
      )}
      <div className="face-actions">
        <button className="px-btn ghost" onClick={onCancel}>PERU</button>
        {shot ? (
          <>
            <button className="px-btn ghost" onClick={() => setShot(null)} data-testid="face-retake">UUDESTAAN</button>
            <button className="px-btn" disabled={busy} onClick={save} data-testid="face-save">KÄYTÄ</button>
          </>
        ) : (
          <button className="px-btn" disabled={!!err} onClick={take} data-testid="face-take">📸 OTA KUVA</button>
        )}
      </div>
    </div>
  );
};
