import { getLang } from "../lib/i18n";
import { useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { InstallApp } from "./InstallApp";
import { JoinScreen, ReturnPanel } from "./JoinScreen";
import { PicselDateCard } from "./PicselDate";

export const isDateApp = () => window.location.pathname.startsWith("/picandsel");

const share = async () => {
  const url = `${window.location.origin}/picandsel/?lang=${getLang()}`;
  try {
    if (navigator.share) await navigator.share({ title: "Pic&sel", url });
    else {
      await navigator.clipboard.writeText(url);
      toast.success("Linkki kopioitu");
    }
  } catch (e) {
    if (e?.name !== "AbortError") toast.error(`Jakaminen ei onnistunut. Linkki: ${url}`);
  }
};

// Pic&sel on its own: the dating place without the game around it. Same account, same profiles.
export const PicselDateApp = ({ game }) => {
  const [step, setStep] = useState(""); // "" | return | register
  const [busy, setBusy] = useState(false);
  const me = game.state?.me;
  // Guests and pixels waiting for activation cannot use Pic&sel yet.
  const member = !!me && !me.guest_until && !game.state.pending;

  if (step === "register" && me?.register_open) {
    return <JoinScreen register onJoined={async () => { await game.refresh(); setStep(""); }} onCancel={() => setStep("")} />;
  }
  const start = async () => {
    setBusy(true);
    try {
      await api.guest();
      await game.refresh();
    } catch (e) {
      toast.error(errText(e));
    } finally {
      setBusy(false);
    }
  };
  let body;
  if (member) {
    // Deleting the profile starts the card over.
    body = <PicselDateCard key={step} onDeleted={() => window.location.reload()} />;
  } else if (step === "return") {
    body = <ReturnPanel onJoined={async () => { await game.refresh(); setStep(""); }} onCancel={() => setStep("")} />;
  } else if (game.phase === "check" || (game.phase === "in" && !me)) {
    body = <p className="loading">...</p>;
  } else {
    body = (
      <div className="join-form">
        <p className="sub">Ilmainen deittiäppi. Vain 18 vuotta täyttäneille.</p>
        {!me && <button type="button" className="px-btn big" disabled={busy} onClick={start} data-testid="date-start">OLEN UUSI</button>}
        {me?.guest_until && (me.register_open
          ? <button type="button" className="px-btn big" onClick={() => setStep("register")} data-testid="date-register">REKISTERÖIDY</button>
          : <p className="sub" data-testid="date-wait">Tunnuksesi on aloitettu. Rekisteröityminen aukeaa vuorokauden kuluttua, palaa silloin.</p>)}
        {game.state?.pending && <p className="sub">Tunnuksesi odottaa vielä aktivointia.</p>}
        <button type="button" className="px-btn big" onClick={() => setStep("return")} data-testid="date-return">KIRJAUDU</button>
      </div>
    );
  }
  return (
    <main className="screen date-app" data-testid="date-app">
      {!member && <h1 className="logo">PIC&amp;SEL</h1>}
      {body}
      <button type="button" className="px-btn" onClick={share} data-testid="date-share">📤 JAA PIC&amp;SEL</button>
      <InstallApp />
      <p className="sub dim"><a href="/terms">Käyttöehdot</a> · <a href="/privacy">Tietosuoja</a></p>
    </main>
  );
};
