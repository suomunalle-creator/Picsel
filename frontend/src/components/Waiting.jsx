import { useEffect, useState } from "react";
import { api } from "../lib/api";
import { toast } from "sonner";
import { ACT_PREFIX, KeyQr, QrImage } from "./Qr";
import { SiteLinks } from "./SiteLinks";

// A new pixel waits here until a player who is already in scans this code with the game,
// face to face. The state poll brings a fresh code before the old one expires.
export const WaitingScreen = ({ me, onLeave, onClaimed }) => {
  const [key, setKey] = useState(null);
  // The admin link opens /?admin=CODE: a brand-new pixel claims it here and skips the activation wait.
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const code = qs.get("admin");
    if (!code) return;
    qs.delete("admin");
    const rest = qs.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    api.claimAdmin(code).then(() => { toast("Admin päällä"); onClaimed && onClaimed(); }).catch(() => toast.error("Admin-koodi ei kelvannut"));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    api.myKey().then((k) => setKey(k.key)).catch(() => setKey(null));
  }, []);
  return (
    <main className="screen join-screen" data-testid="waiting-screen">
      <div className="join-title rise">
        <h1 className="logo">PICSEL</h1>
      </div>
      <div className="px-panel join-form rise d1">
        <p className="join-gift-title">{`HEI ${me.name.toUpperCase()}! PIKSELISI ODOTTAA`}</p>
        <p className="sub">Picseliin pääsee vain toisen pelaajan kautta. Näytä tämä koodi jollekin, joka jo pelaa. Kun hän skannaa sen Picselissä kasvokkain, pikselisi aukeaa.</p>
        <QrImage text={`${ACT_PREFIX}${me.activate.code}`} label="Aktivointikoodi" testid="activate-qr" />
        <p className="sub dim">{`Koodi vaihtuu itsestään. Jos kukaan ei aktivoi pikseliäsi ${me.pending_days} päivässä, se poistuu.`}</p>
      </div>
      <div className="px-panel join-form rise d2">
        <p className="join-gift-title">AVAIMESI</p>
        {key ? <KeyQr keyText={key} name={me.name} /> : <p className="sub dim">...</p>}
      </div>
      <button type="button" className="px-btn ghost" onClick={onLeave} data-testid="waiting-leave">KIRJAUDU ULOS</button>
      <SiteLinks />
    </main>
  );
};
