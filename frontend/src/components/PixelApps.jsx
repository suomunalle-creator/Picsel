import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

// Pixel apps: each runs on its own host. The list opens one as a full-screen layer.
// The frame gets no Picsel cookies (different origin) and cannot reach the Picsel page.
export const PixelApps = ({ onClose }) => {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);

  useEffect(() => {
    api.pixelApps().then(setList).catch((e) => {
      toast.error(errText(e));
      onClose();
    });
  }, [onClose]);

  // The app gets a one-time ticket in the address (#ticket=...), never a Picsel cookie.
  const openApp = async (a) => {
    try {
      const t = await api.pixelAppTicket(a.id);
      setOpen({ ...a, url: t.url });
    } catch (e) {
      toast.error(errText(e));
    }
  };

  if (open) {
    return (
      <div className="pixel-app-layer" data-testid="pixel-app-layer">
        <button className="icon-btn pixel-app-close" onClick={() => setOpen(null)} aria-label="Sulje" data-testid="pixel-app-close">
          <X size={20} />
        </button>
        <iframe
          title={open.name}
          src={open.url}
          sandbox="allow-scripts allow-forms allow-same-origin allow-popups"
          referrerPolicy="no-referrer"
          allow=""
        />
      </div>
    );
  }

  return (
    <div className="pixel-app-layer pixel-app-list" data-testid="pixel-apps">
      <button className="icon-btn pixel-app-close" onClick={onClose} aria-label="Sulje" data-testid="pixel-apps-close">
        <X size={20} />
      </button>
      <h2 className="card-name">Pikseliäpit</h2>
      {list === null && <p className="card-status">…</p>}
      {list && list.length === 0 && <p className="card-status">Ei vielä äppejä</p>}
      {list && list.map((a) => (
        <button key={a.id} className="px-btn big" onClick={() => openApp(a)} data-testid={`pixel-app-${a.id}`}>
          {a.name}
        </button>
      ))}
    </div>
  );
};
