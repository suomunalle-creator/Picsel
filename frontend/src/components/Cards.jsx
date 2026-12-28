import { useState } from "react";
import { toast } from "sonner";
import { Link2, X } from "lucide-react";
import { api, errText } from "../lib/api";
import { WallPosts, WallWriter } from "./Wall";
import { RescueButton } from "./Concierge";
import { LIGHTS, LightPicker } from "./Light";
import { ACT_PREFIX, KeyQr, QrScanner, readQr } from "./Qr";
import { InstallApp } from "./InstallApp";
import { SendPic } from "./SendPic";
import { SendMarkka } from "./SendMarkka";
import { BuyFloor, FloorPrice } from "./Shop";

const LABELS = {
  none: "+ KONTAKTI",
  pending_out: "...",
  pending_in: "\u2713 KONTAKTI",
  contact: "KOPPIIN",
  booth_out: "...",
  booth_in: "\u2713 KOPPIIN",
};

export const Shell = ({ title, square, onClose, children }) => (
  <section className="px-panel card blink-in" data-testid="pixel-card">
    {onClose && <button className="card-close" onClick={onClose} aria-label="Sulje" data-testid="pixel-card-close"><X size={18} /></button>}
    {title}
    {square && <span className="card-square" data-testid="pixel-card-square">{square}</span>}
    <div className="card-body">{children}</div>
  </section>
);

export const Title = ({ text }) => <p className="card-name" data-testid="pixel-card-name">{text}</p>;

// Moving on top of someone's pixel: you give up your own street-level pixel and live on a new
// floor of their block of flats. The bottom owner accepts or declines.
const MoveUp = ({ player }) => {
  const [step, setStep] = useState("idle");
  const ask = async () => {
    setStep("busy");
    try {
      const r = await api.stackAsk(player.id);
      toast(`Pyyntö lähti: ${r?.owner?.name || player.name} hyväksyy tai hylkää`);
      setStep("sent");
    } catch (e) {
      toast.error(errText(e));
      setStep("idle");
    }
  };
  if (step === "sent") return <p className="sub dim" data-testid="move-up-sent">Pyyntö lähetetty talon omistajalle.</p>;
  if (step === "idle") {
    return <button className="px-btn ghost" onClick={() => setStep("confirm")} data-testid="move-up">🏢 MUUTA YLÄKERTAAN</button>;
  }
  return (
    <div className="move-up-confirm" data-testid="move-up-confirm">
      <p className="sub">Luovut katutason pikselistäsi ja muutat tämän talon uuteen kerrokseen. Talon alin omistaja hyväksyy tai hylkää.</p>
      <button className="px-btn" disabled={step === "busy"} onClick={ask} data-testid="move-up-yes">LÄHETÄ PYYNTÖ</button>
      <button className="px-btn ghost" onClick={() => setStep("idle")}>PERU</button>
    </div>
  );
};

export const PlayerCard = ({ player, square, refresh, onClose, onVisit, canMoveUp }) => {
  const [busy, setBusy] = useState(false);
  const r = player.relation;
  const waiting = r === "pending_out" || r === "booth_out";
  const l = LIGHTS[player.light] || LIGHTS.green;
  // A red light blocks new requests; answering their own request is still allowed.
  const blocked = player.light === "red" && (r === "none" || r === "contact");
  const act = async () => {
    setBusy(true);
    try {
      if (r === "none" || r === "pending_in") await api.requestContact(player.id);
      else await api.inviteBooth(player.id);
    } catch (e) {
      toast.error(errText(e));
    }
    setBusy(false);
    refresh();
  };
  return (
    <Shell title={<Title text={player.name} />} square={square} onClose={onClose}>
      {player.pixel_name && <p className="theme-line" data-testid="player-theme">✧ {player.pixel_name}</p>}
      <span className="light-tag" style={{ "--l": l.color }} data-testid="player-light"><span className="light-dot" />{l.text}</span>
      <WallPosts pid={player.id} onOpened={refresh} />
      {r === "none" ? (
        <p className="sub dim" data-testid="pixel-card-meet">
          Tutustuminen tapahtuu vierekkäin: mene samaan huoneeseen, kävele viereen ja napauta mustaa päätä.
        </p>
      ) : (
        <button className="px-btn big" disabled={busy || waiting || blocked} onClick={act} data-testid="pixel-card-action">
          {blocked ? "\u25cf" : LABELS[r]}
        </button>
      )}
      {onVisit && player.light !== "red" && (
        <button className="px-btn ghost" onClick={onVisit} data-testid="pixel-card-visit">VIERAILE HUONEESSA</button>
      )}
      <SendPic player={player} refresh={refresh} />
      <SendMarkka player={player} />
      {player.storeys > 1 && <p className="sub dim" data-testid="player-storeys">🏢 {player.storeys} kerrosta</p>}
      {canMoveUp && player.light !== "red" && player.stack_price > 0 && <BuyFloor player={player} refresh={refresh} />}
      {canMoveUp && player.light !== "red" && <MoveUp player={player} />}
    </Shell>
  );
};

const NameTitle = ({ current, fallback, onSaved }) => {
  const [val, setVal] = useState(current);
  const save = async (e) => {
    e?.preventDefault();
    if (val.trim() === current) return;
    try {
      await api.setPixelName(val);
      onSaved();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  return (
    <form onSubmit={save} data-testid="pixel-name-form">
      <label className="theme-line">✧ <input className="name-edit theme-edit" maxLength={24} value={val} onChange={(e) => setVal(e.target.value)}
        onBlur={save} placeholder={fallback} aria-label="Pikselin teema" data-testid="pixel-name-input" /></label>
    </form>
  );
};

const ShareButton = ({ square }) => {
  const copy = async () => {
    const url = `${window.location.origin}/?sq=${square}`;
    if (navigator.share) {
      navigator.share({ title: "Picsel", text: square, url }).catch(() => {});
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success(`\u2713 ${square}`);
    } catch (e) {
      toast(url);
    }
  };
  return (
    <button className="px-btn" onClick={copy} aria-label="Jaa linkki ruutuusi" data-testid="share-square-button">
      <Link2 size={18} />
    </button>
  );
};

// Own picsels from meeting people, towards 57 600 (one per square of a floor). Extra floors are
// locked for now, so reaching the goal opens nothing yet.
const Picsels = ({ me }) => {
  const pct = Math.min(100, ((me.picsels || 0) / me.floor_at) * 100);
  return (
    <div className="picsels" data-testid="my-picsels">
      <span>{"\u25c6"} {(me.picsels || 0).toLocaleString("fi-FI")} / {me.floor_at.toLocaleString("fi-FI")}{me.floors_locked ? " \ud83d\udd12" : ""}</span>
      <span className="picsel-bar"><span style={{ width: `${pct}%` }} /></span>
    </div>
  );
};

// Let a new player in: scan the QR code on their phone, face to face, and confirm who it is.
const ActivatePanel = ({ me, refresh }) => {
  const [mode, setMode] = useState(null); // null | "scan" | { code, name, pixel_name }
  const [busy, setBusy] = useState(false);
  const scanned = async (text) => {
    const code = readQr(text, ACT_PREFIX);
    if (!code) {
      toast.error("Tämä ei ole Picselin aktivointikoodi");
      setMode(null);
      return;
    }
    try {
      setMode({ code, ...(await api.activatePreview(code)) });
    } catch (err) {
      toast.error(errText(err));
      setMode(null);
    }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      const r = await api.activate(mode.code);
      toast.success(`${r.name} pääsi sisään. Sinulla on ${r.left} aktivointia jäljellä.`);
      setMode(null);
      refresh();
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const left = me.activations_left ?? 0;
  if (mode === "scan") {
    return <QrScanner onText={scanned} onClose={() => setMode(null)} hint="Skannaa uuden pelaajan puhelimessa näkyvä koodi." />;
  }
  if (mode) {
    return (
      <div className="activate-confirm" data-testid="activate-confirm">
        <p className="sub">{`Päästätkö ${mode.name}${mode.pixel_name ? ` (${mode.pixel_name})` : ""} Picseliin? Hyväksy vain ihminen, joka on edessäsi ja jolla ei ole jo pikseliä.`}</p>
        <button type="button" className="px-btn" disabled={busy} onClick={confirm} data-testid="activate-yes">{busy ? "..." : "✓ PÄÄSTÄ SISÄÄN"}</button>
        <button type="button" className="px-btn ghost" onClick={() => setMode(null)}>EI</button>
      </div>
    );
  }
  return (
    <button type="button" className="px-btn ghost" disabled={left <= 0 || me.light === "red"} onClick={() => setMode("scan")}
      data-testid="activate-open">
      {`📷 PÄÄSTÄ UUSI PELAAJA SISÄÄN (${left})`}
    </button>
  );
};

const MyKey = ({ me }) => {
  const [key, setKey] = useState(null);
  const open = () => api.myKey().then((k) => setKey(k.key)).catch((e) => toast.error(errText(e)));
  if (!key) return <button type="button" className="px-btn ghost" onClick={open} data-testid="key-open">🔑 OMA QR-AVAIN</button>;
  return <KeyQr keyText={key} name={me.name} />;
};

const RedCountdown = ({ me }) => {
  if (me.red_until) {
    const end = new Date(me.red_until);
    const days = Math.max(0, Math.ceil((end - Date.now()) / 86400000));
    return (
      <p className="red-note" data-testid="red-countdown">
        {`Punaisella ${days} pv j\u00e4ljell\u00e4: ${end.toLocaleDateString("fi-FI")} pikselisi ja kaikki sen tiedot poistetaan lopullisesti, eik\u00e4 samalla numerolla voi liitty\u00e4 uudelleen. Laskuri nollautuu vasta, kun olet ollut vihre\u00e4ll\u00e4 yht\u00e4 kauan putkeen.`}
      </p>
    );
  }
  if (!me.red_bank_days) return null;
  return (
    <p className="red-note dim" data-testid="red-countdown">
      {me.light === "green"
        ? `Punaista aikaa ${me.red_bank_days} pv. Vihre\u00e4\u00e4 viel\u00e4 ${me.green_left_days} pv putkeen, niin se nollautuu.`
        : `Punaista aikaa ${me.red_bank_days} pv. Se nollautuu vasta yht\u00e4 pitk\u00e4ll\u00e4 vihre\u00e4ll\u00e4 jaksolla.`}
    </p>
  );
};

export const MeCard = ({ me, fresh, concierge, square, refresh, onClose }) => {
  const [reload, setReload] = useState(0);
  const written = () => {
    setReload((n) => n + 1);
    refresh();
  };
  return (
    <Shell title={<Title text={me.name} />} square={square} onClose={onClose}>
      <NameTitle current={me.pixel_name} fallback="Pikselin teema" onSaved={refresh} />
      {me.stack_owner ? (
        <p className="sub" data-testid="me-stacked">🏢 Asut talossa, jonka omistaa {me.stack_owner.name} · {me.stack_floor || 2}. kerros</p>
      ) : (me.storeys || 1) > 1 ? (
        <p className="sub" data-testid="me-owner">🏢 Omistat kerrostalon: {me.storeys} kerrosta</p>
      ) : null}
      <Picsels me={me} />
      <FloorPrice me={me} refresh={refresh} />
      <LightPicker value={me.light} onPick={async (k) => { await api.setLight(k).catch((e) => toast.error(errText(e))); refresh(); }} />
      <RedCountdown me={me} />
      <WallWriter locked={fresh} onWritten={written} />
      {fresh && <RescueButton concierge={concierge} onDone={written} />}
      <WallPosts pid={me.id} reloadKey={reload} />
      <ActivatePanel me={me} refresh={refresh} />
      <MyKey me={me} />
      <ShareButton square={square} />
      <InstallApp />
    </Shell>
  );
};

export const PileCard = ({ pile, square, onClose }) => (
  <Shell title={<Title text={pile.theme ? `\u2727 ${pile.theme}` : `\u25a3 ${pile.count}`} />} square={square} onClose={onClose}>
    {pile.theme && <p className="theme-line dim">{`\u25a3 ${pile.count}`}</p>}
    {pile.price > 0 && <p className="theme-line" data-testid="pile-price">{`\u25c6 Liittyminen ${pile.price.toLocaleString("fi-FI")} pic`}</p>}
    <ul className="pile-list" data-testid="pile-members">
      {pile.members.map((m, i) => <li key={`${m}-${i}`}>{i === 0 ? `\u25a3 ${m}` : `\u25a1 ${m}`}</li>)}
    </ul>
  </Shell>
);
