import { useEffect, useState } from "react";

// "Asenna sovellukseksi": shown only to a logged-in player (on their own card), so the
// installed app opens straight into their pixel. Android/Chrome gets the browser's own
// install prompt; iPhone and other browsers get the steps.
const appName = () => (window.location.pathname.startsWith("/picandsel") ? "Pic&sel" : "Picsel");
const standalone = () =>
  window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent)
  || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);

export const InstallApp = () => {
  const [prompt, setPrompt] = useState(() => window.__picselInstall || null);
  const [help, setHelp] = useState(false);
  const [done, setDone] = useState(standalone);
  useEffect(() => {
    const ready = () => setPrompt(window.__picselInstall || null);
    const installed = () => setDone(true);
    window.addEventListener("picsel-installable", ready);
    window.addEventListener("appinstalled", installed);
    return () => {
      window.removeEventListener("picsel-installable", ready);
      window.removeEventListener("appinstalled", installed);
    };
  }, []);
  if (done) return null;
  const install = async () => {
    if (!prompt) return setHelp((h) => !h);
    prompt.prompt();
    const { outcome } = await prompt.userChoice.catch(() => ({}));
    window.__picselInstall = null;
    setPrompt(null);
    if (outcome === "accepted") setDone(true);
  };
  const ios = isIOS();
  return (
    <div className="install-app" data-testid="install-app">
      <button type="button" className="px-btn" onClick={install} data-testid="install-app-button">
        📲 ASENNA SOVELLUKSEKSI
      </button>
      {help && (
        <div className="install-help" data-testid="install-help">
          {ios ? (
            <ol>
              <li>Avaa {appName()} <b>Safarilla</b>.</li>
              <li>Paina <b>Jaa</b>-painiketta (neliö ja nuoli ylös).</li>
              <li>Valitse <b>Lisää Koti-valikkoon</b> ja paina <b>Lisää</b>.</li>
            </ol>
          ) : (
            <ol>
              <li>Avaa selaimen valikko (⋮ tai ☰).</li>
              <li>Valitse <b>Asenna sovellus</b> tai <b>Lisää aloitusnäyttöön</b>.</li>
            </ol>
          )}
          {ios && (
            <p className="dim">
              iPhonen sovellus ei näe Safarin kirjautumista. Kun avaat sen ensimmäisen kerran, valitse
              ”Oletko jo pelannut?” ja palaa tuliaiskuvallasi tai puhelinnumerollasi.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
