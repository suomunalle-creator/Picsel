import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

// Pixel apps: each runs on its own host. The list opens one as a full-screen layer.
// The frame gets no Picsel cookies (different origin) and cannot reach the Picsel page.
export const PixelApps = ({ onClose, admin = false, only = null }) => {
  const [list, setList] = useState(null);
  const [open, setOpen] = useState(null);
  const [asks, setAsks] = useState({}); // admin: waiting permit requests per app

  const load = () => api.pixelApps().then((l) => setList(only ? l.filter((a) => a.id === only) : l));
  useEffect(() => {
    load().catch((e) => {
      toast.error(errText(e));
      onClose();
    });
  }, [onClose]);

  // Boarding a ride: each pixel needs its own permit. Ask once, the admin (the concierge's human) grants it.
  const askPermit = async (a) => {
    try {
      await api.appPermitRequest(a.id);
      toast("Lupa pyydetty");
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };
  useEffect(() => {
    if (!admin || !list) return;
    Promise.all(list.map((a) => api.appPermitRequests(a.id).then((r) => [a.id, r]).catch(() => [a.id, []]))).then((rs) => setAsks(Object.fromEntries(rs)));
  }, [admin, list]);
  const decide = async (a, pid, grant) => {
    try {
      await api.appPermitSet(a.id, pid, grant);
      load();
    } catch (e) {
      toast.error(errText(e));
    }
  };
  // The app gets a one-time ticket in the address (#ticket=...), never a Picsel cookie.
  const openApp = async (a) => {
    try {
      const t = await api.pixelAppTicket(a.id);
      setOpen({ ...a, url: t.url });
    } catch (e) {
      toast.error(errText(e));
    }
  };

  // Opened from a door in the world (only = one app): with a permit you walk straight in.
  const tried = useRef(false);
  useEffect(() => {
    if (!only || tried.current || !list || open) return;
    tried.current = true;
    if (list[0]?.permit === "granted") openApp(list[0]);
  }, [only, list, open]); // eslint-disable-line react-hooks/exhaustive-deps
  // The app's own exit door sends a message to the page above it: stepping out closes the layer.
  useEffect(() => {
    if (!open) return undefined;
    let origin = "";
    try {
      origin = new URL(open.url).origin;
    } catch (e) {
      return undefined;
    }
    const on = (e) => {
      if (e.origin !== origin || e.data?.type !== "pixel-app-exit") return;
      setOpen(null);
      onClose();
    };
    window.addEventListener("message", on);
    return () => window.removeEventListener("message", on);
  }, [open, onClose]);

  if (open) {
    return (
      <div className="pixel-app-layer" data-testid="pixel-app-layer">
        <button className="icon-btn pixel-app-close" onClick={() => { setOpen(null); if (only) onClose(); }} aria-label="Sulje" data-testid="pixel-app-close">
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
      <h2 className="card-name">{only && list?.[0] ? list[0].name : "Pikseliäpit"}</h2>
      {list === null && <p className="card-status">…</p>}
      {list && list.length === 0 && <p className="card-status">Ei vielä äppejä</p>}
      {list && list.map((a) => (
        <div key={a.id}>
          {a.permit === "granted" && (
            <button className="px-btn big" onClick={() => openApp(a)} data-testid={`pixel-app-${a.id}`}>{a.name}</button>
          )}
          {a.permit === "pending" && <button className="px-btn big ghost" disabled data-testid={`pixel-app-${a.id}`}>{a.name} · LUPA ODOTTAA</button>}
          {a.permit === "none" && <button className="px-btn big ghost" onClick={() => askPermit(a)} data-testid={`pixel-app-${a.id}`}>{a.name} · PYYDÄ LUPA</button>}
          {admin && (asks[a.id] || []).map((r) => (
            <p key={r.player_id} className="card-status">
              {`${r.name} pyytää lupaa `}
              <button className="px-btn" onClick={() => decide(a, r.player_id, true)}>ANNA</button>{" "}
              <button className="px-btn ghost" onClick={() => decide(a, r.player_id, false)}>EI</button>
            </p>
          ))}
        </div>
      ))}
    </div>
  );
};
