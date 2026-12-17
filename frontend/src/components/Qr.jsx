import { useEffect, useRef, useState } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";

// What the game's QR codes hold: your own login key, or a new pixel's activation code.
export const KEY_PREFIX = "PICSEL-KEY:";
export const ACT_PREFIX = "PICSEL-ACT:";
export const readQr = (text, prefix) => (text && text.startsWith(prefix) ? text.slice(prefix.length).trim() : null);

const QR_OPTS = { margin: 2, width: 512, errorCorrectionLevel: "M", color: { dark: "#14051fff", light: "#ffffffff" } };

export const useQrDataUrl = (text) => {
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let live = true;
    if (!text) return undefined;
    QRCode.toDataURL(text, QR_OPTS).then((u) => live && setUrl(u)).catch(() => live && setUrl(null));
    return () => {
      live = false;
    };
  }, [text]);
  return url;
};

export const QrImage = ({ text, label, testid }) => {
  const url = useQrDataUrl(text);
  return url ? <img className="qr-img" src={url} alt={label} data-testid={testid} /> : <div className="qr-img qr-wait">...</div>;
};

const scan = (source, w, h, canvas) => {
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.drawImage(source, 0, 0, w, h);
  const hit = jsQR(g.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: "dontInvert" });
  return hit?.data || null;
};

// A saved picture of a QR code (from the phone's gallery or a screenshot).
export const qrFromFile = (file) =>
  new Promise((ok, fail) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      const s = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
      const text = scan(img, Math.round(img.naturalWidth * s), Math.round(img.naturalHeight * s), document.createElement("canvas"));
      if (text) ok(text);
      else fail(new Error("Kuvasta ei löytynyt QR-koodia"));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      fail(new Error("Kuvaa ei voitu lukea"));
    };
    img.src = url;
  });

// Camera scanner. Calls onText once with the first QR code it sees; a picture can be chosen instead.
export const QrScanner = ({ onText, onClose, hint }) => {
  const video = useRef(null);
  const fileRef = useRef(null);
  const [error, setError] = useState(null);
  const done = useRef(false);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => {
    let stream = null;
    let timer = null;
    const canvas = document.createElement("canvas");
    const found = (text) => {
      if (done.current) return;
      done.current = true;
      cb.current(text);
    };
    const tick = () => {
      const v = video.current;
      if (v && v.readyState >= 2 && v.videoWidth) {
        const s = Math.min(1, 640 / v.videoWidth);
        const text = scan(v, Math.round(v.videoWidth * s), Math.round(v.videoHeight * s), canvas);
        if (text) return found(text);
      }
      timer = setTimeout(tick, 200);
      return undefined;
    };
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Kamera ei ole käytettävissä. Valitse kuva QR-koodista.");
    } else {
      navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false })
        .then((s) => {
          stream = s;
          if (video.current) {
            video.current.srcObject = s;
            video.current.play().catch(() => {});
          }
          tick();
        })
        .catch(() => setError("Kameraa ei saatu auki. Salli kamera tai valitse kuva QR-koodista."));
    }
    return () => {
      done.current = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  const pick = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await qrFromFile(file);
      done.current = true;
      onText(text);
    } catch (err) {
      setError(err.message);
    }
  };

  return (
    <div className="qr-scanner" data-testid="qr-scanner">
      {hint ? <p className="sub dim">{hint}</p> : null}
      <video ref={video} className="qr-video" playsInline muted />
      {error ? <p className="sub red-note">{error}</p> : null}
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={pick} data-testid="qr-file" />
      <button type="button" className="px-btn ghost" onClick={() => fileRef.current?.click()}>🖼 VALITSE KUVA</button>
      <button type="button" className="px-btn ghost" onClick={onClose} data-testid="qr-close">PERUUTA</button>
    </div>
  );
};

// Your own login key as a QR code, with a button to save it as a picture.
export const KeyQr = ({ keyText, name }) => {
  const text = keyText ? `${KEY_PREFIX}${keyText}` : null;
  const url = useQrDataUrl(text);
  return (
    <div className="qr-key" data-testid="key-qr">
      {url ? <img className="qr-img" src={url} alt="QR-avaimesi" /> : <div className="qr-img qr-wait">...</div>}
      <p className="sub">🔑 Tämä QR-koodi on avaimesi. Tallenna se puhelimeesi: näyttämällä sen pääset takaisin pikseliisi millä laitteella tahansa. Älä näytä sitä muille.</p>
      {url ? (
        <a className="px-btn" href={url} download={`picsel-avain-${(name || "").replace(/[^\p{L}\p{N}]+/gu, "") || "oma"}.png`}
          data-testid="key-save">💾 TALLENNA AVAIN</a>
      ) : null}
    </div>
  );
};
