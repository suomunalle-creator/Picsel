import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { PhotoCutout } from "./PhotoCutout";
import { photoKey } from "../lib/photoKey";
import { SiteLinks } from "./SiteLinks";
import { LANGS, getLang, setLang, t } from "../lib/i18n";
import { KEY_PREFIX, QrScanner, readQr } from "./Qr";

const GENDERS = [
  ["nainen", "NAINEN"],
  ["mies", "MIES"],
  ["muu", "MUU"],
];

// Phone number + one-time SMS code. "Send" asks for a code; once sent, the code field appears.
const PhoneCode = ({ phone, setPhone, code, setCode, purpose, disabled, testid }) => {
  const [sending, setSending] = useState(false);
  const [sentTo, setSentTo] = useState(null);
  const send = async () => {
    setSending(true);
    try {
      await api.phoneCode(phone.trim(), purpose);
      setSentTo(phone.trim());
      setCode("");
      toast.success(t("Koodi lähetetty tekstiviestinä"));
    } catch (err) {
      toast.error(t(errText(err)));
    } finally {
      setSending(false);
    }
  };
  const sent = sentTo && sentTo === phone.trim();
  return (
    <div className="join-phone" data-testid={testid}>
      <input aria-label={t("Puhelinnumero")} className="px-input" type="tel" inputMode="tel" autoComplete="tel" maxLength={20}
        value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={t("PUHELINNUMERO")} data-testid={`${testid}-number`} />
      <button type="button" className={`px-btn ${sent ? "ghost" : ""}`} disabled={disabled || sending || phone.trim().length < 6}
        onClick={send} data-testid={`${testid}-send`}>
        {sending ? "..." : sent ? t("LÄHETÄ UUSI KOODI") : t("📱 LÄHETÄ KOODI")}
      </button>
      {sent ? (
        <input aria-label={t("Tekstiviestikoodi")} className="px-input" inputMode="numeric" autoComplete="one-time-code" maxLength={10}
          value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder={t("KOODI")} data-testid={`${testid}-code`} />
      ) : null}
    </div>
  );
};

// Coming back: your name + the very photo you gave as your entry gift (it stays in your phone),
// or, if the photo is lost, your phone number + a fresh code.
const ReturnPanel = ({ onJoined, onCancel, phoneRequired }) => {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [byPhone, setByPhone] = useState(false);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const [scanning, setScanning] = useState(false);
  const fileRef = useRef(null);
  const byQr = async (text) => {
    setScanning(false);
    const key = readQr(text, KEY_PREFIX);
    if (!key) {
      toast.error(t("Tämä ei ole Picselin QR-avain"));
      return;
    }
    setBusy(true);
    try {
      await api.comeBackByQr(key);
      onJoined();
    } catch (err) {
      toast.error(t(errText(err)));
    } finally {
      setBusy(false);
    }
  };
  const show = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !name.trim()) return;
    setBusy(true);
    try {
      await api.comeBack(name.trim(), await photoKey(file));
      onJoined();
    } catch (err) {
      toast.error(err?.response ? errText(err) : err.message || t("Kuvaa ei voitu lukea"));
    } finally {
      setBusy(false);
    }
  };
  const enterByPhone = async () => {
    setBusy(true);
    try {
      await api.comeBackByPhone(phone.trim(), code);
      onJoined();
    } catch (err) {
      toast.error(t(errText(err)));
    } finally {
      setBusy(false);
    }
  };
  if (scanning) {
    return (
      <div className="px-panel join-form rise d2" data-testid="return-panel">
        <p className="join-gift-title">{t("NÄYTÄ QR-AVAIMESI")}</p>
        <QrScanner onText={byQr} onClose={() => setScanning(false)} hint={t("Näytä avain kameralle tai valitse tallentamasi avainkuva.")} />
      </div>
    );
  }
  if (byPhone) {
    return (
      <div className="px-panel join-form rise d2" data-testid="return-panel">
        <p className="join-gift-title">{t("PALAA PUHELINNUMEROLLA")}</p>
        <p className="sub dim">{t("Saat koodin tekstiviestinä numeroon, jolla liityit.")}</p>
        <PhoneCode phone={phone} setPhone={setPhone} code={code} setCode={setCode} purpose="return" disabled={busy} testid="return-phone" />
        <button type="button" className="px-btn big" disabled={busy || code.length < 4} onClick={enterByPhone} data-testid="return-phone-enter">
          {busy ? "..." : "▶"}
        </button>
        <button type="button" className="px-btn ghost" onClick={() => setByPhone(false)}>{t("PALAA KUVALLA")}</button>
      </div>
    );
  }
  return (
    <div className="px-panel join-form rise d2" data-testid="return-panel">
      <p className="join-gift-title">{t("PALAA PIKSELIISI")}</p>
      <button type="button" className="px-btn big" disabled={busy} onClick={() => setScanning(true)} data-testid="return-qr-button">
        {t("🔑 NÄYTÄ QR-AVAIN")}
      </button>
      <p className="sub dim">{t("Tai nimesi ja tuliaiskuvasi:")}</p>
      <input aria-label={t("Nimi")} className="px-input" maxLength={16} autoComplete="off" value={name}
        onChange={(e) => setName(e.target.value)} placeholder={t("NIMESI")} data-testid="return-name-input" />
      <p className="sub dim">{t("Näytä sama kuva, jonka annoit conciergelle tuliaiseksi. Se on avaimesi.")}</p>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={show} data-testid="return-file" />
      <button type="button" className="px-btn" disabled={busy || !name.trim()} onClick={() => fileRef.current?.click()}
        data-testid="return-show-button">
        {busy ? "..." : t("🔑 NÄYTÄ KUVA")}
      </button>
      {phoneRequired ? (
        <button type="button" className="join-return-link" onClick={() => setByPhone(true)} data-testid="return-by-phone">
          {t("Kuva kadonnut? Palaa puhelinnumerolla.")}
        </button>
      ) : null}
      <button type="button" className="px-btn ghost" onClick={onCancel} data-testid="return-cancel">{t("UUSI PELAAJA")}</button>
    </div>
  );
};

// The start is just PLAY. The full form (register) opens when the free day is over.
export const JoinScreen = ({ onJoined, register = false, onCancel }) => {
  const [lang, pickLang] = useState(getLang);
  const [returning, setReturning] = useState(false);
  const [name, setName] = useState("");
  const [theme, setTheme] = useState("");
  const [gender, setGender] = useState("");
  const [gift, setGift] = useState(null); // the entry gift: one photo for the concierge's store
  const [key, setKey] = useState(null); // fingerprint of the gift's original photo: the way back in
  const [original, setOriginal] = useState(null); // the photo itself, so it can be saved to the phone
  const [making, setMaking] = useState(false);
  const [cutFile, setCutFile] = useState(null); // a photo being cut out
  const [busy, setBusy] = useState(false);
  const [stash, setStash] = useState(null);
  const [phoneRequired, setPhoneRequired] = useState(false);
  const [phone, setPhone] = useState("");
  const [code, setCode] = useState("");
  const fileRef = useRef(null);

  useEffect(() => {
    api.stash().then(setStash).catch(() => setStash(null));
    api.joinInfo().then((i) => setPhoneRequired(!!i.phone_required)).catch(() => {});
  }, []);

  // A photo first goes to the cutout: you draw round the thing and it becomes a black-and-white
  // sprite. The way back in stays the fingerprint of the original photo.
  const snap = (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) setCutFile(file);
  };
  const cutDone = async (sprites) => {
    const file = cutFile;
    setCutFile(null);
    setMaking(true);
    try {
      const k = await photoKey(file);
      setGift(sprites.midi);
      setKey(k);
      setOriginal((old) => {
        if (old) URL.revokeObjectURL(old.url);
        return { url: URL.createObjectURL(file), name: file.name || "picsel-avain.jpg" };
      });
    } catch (err) {
      toast.error(err.message || t("Kuvaa ei voitu käyttää"));
    } finally {
      setMaking(false);
    }
  };

  const ready = name.trim() && theme.trim() && gender && gift && key && (!phoneRequired || code.length >= 4);
  const submit = async (e) => {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      await api.register({
        name: name.trim(), pixel_name: theme.trim(), gender, gift_img: gift, photo_key: key,
        ...(phoneRequired ? { phone: phone.trim(), code } : {}),
      });
      onJoined();
    } catch (err) {
      toast.error(t(errText(err)));
    } finally {
      setBusy(false);
    }
  };

  const play = async () => {
    setBusy(true);
    try {
      await api.guest();
      await onJoined();
    } catch (err) {
      toast.error(t(errText(err)));
    } finally {
      setBusy(false);
    }
  };

  const langs = (
    <div className="join-gender" role="radiogroup" aria-label="Language" data-testid="lang-picker">
      {LANGS.map(([k, label]) => (
        <button key={k} type="button" role="radio" aria-checked={lang === k} className={`px-btn ${lang === k ? "" : "ghost"}`}
          onClick={() => { setLang(k); pickLang(k); }} data-testid={`lang-${k}`}>
          {label}
        </button>
      ))}
    </div>
  );

  if (!register) {
    return (
      <main className="screen join-screen" data-testid="join-screen">
        <div className="join-title rise">
          <h1 className="logo" data-testid="app-title">PICSEL</h1>
        </div>
        {returning ? <ReturnPanel onJoined={onJoined} onCancel={() => setReturning(false)} phoneRequired={phoneRequired} /> : (
          <div className="join-form rise d2">
            <button type="button" className="px-btn big" disabled={busy} onClick={play} data-testid="play-button">
              {busy ? "..." : "GUEST QUEST"}
            </button>
            <button type="button" className="join-return-link" onClick={() => setReturning(true)} data-testid="join-return-link">
              {t("Palaa omaan pikseliin")}
            </button>
          </div>
        )}
        {langs}
        <SiteLinks />
      </main>
    );
  }

  return (
    <main className="screen join-screen" data-testid="join-screen">
      <div className="join-title rise">
        <h1 className="logo" data-testid="app-title">PICSEL</h1>
        {/* pic & sel = pick & select */}
        <p className="join-motto" data-testid="app-motto">{t("Poimi esine oikeasta elämästä. Valitse sille paikka huoneessasi.")}</p>
      </div>
      {stash?.recent?.length ? (
        <div className="join-stash rise d1" data-testid="join-stash">
          <div className="join-stash-row">
            {stash.recent.map((s, i) => (
              <img key={i} src={s.img} alt="" style={{ animationDelay: `${i * 0.25}s` }} />
            ))}
          </div>
          <p className="sub dim">{t("Conciergen varastossa {n} esinettä tulijoilta. Mitä sinä tuot?").replace("{n}", stash.count)}</p>
        </div>
      ) : null}
      <form onSubmit={submit} className="px-panel join-form rise d2" data-testid="join-form">
        <input
          id="nick"
          aria-label={t("Nimi")}
          data-testid="join-name-input"
          className="px-input"
          maxLength={16}
          autoComplete="off"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={t("NIMI")}
        />
        <div className="join-gender" role="radiogroup" aria-label={t("Sukupuoli")} data-testid="join-gender">
          {GENDERS.map(([k, label]) => (
            <button key={k} type="button" role="radio" aria-checked={gender === k}
              className={`px-btn ${gender === k ? "" : "ghost"}`} onClick={() => setGender(k)} data-testid={`join-gender-${k}`}>
              {t(label)}
            </button>
          ))}
        </div>
        <input
          aria-label={t("Pikselin teema")}
          data-testid="join-theme-input"
          className="px-input"
          maxLength={24}
          autoComplete="off"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
          placeholder={t("PIKSELIN TEEMA")}
        />
        <p className="sub dim join-hint">{t("Teema kertoo, mistä pikselillesi kasvava pino kertoo.")}</p>
        <div className="join-gift" data-testid="join-gift">
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={snap} data-testid="join-gift-file" />
          {gift ? (
            <button type="button" className="join-gift-shot" onClick={() => fileRef.current?.click()} aria-label={t("Ota uusi kuva")}>
              <img src={gift} alt={t("Lahjasi conciergelle")} />
            </button>
          ) : null}
          <div>
            <p className="join-gift-title">{t("TULIAINEN CONCIERGELLE")}</p>
            <p className="sub dim">{t("Kuvaa yksi esine ympäriltäsi. Se jää conciergen varastoon, ja joku löytää sen vielä.")}</p>
            <p className="sub join-gift-key">{t("🔑 Pidä kuva tallessa puhelimessasi: näyttämällä sen pääset takaisin pikseliisi.")}</p>
            {original ? (
              <a className="px-btn ghost join-gift-save" href={original.url} download={original.name} data-testid="join-gift-save">
                {t("💾 TALLENNA KUVA")}
              </a>
            ) : null}
            <button type="button" className={`px-btn ${gift ? "ghost" : ""}`} disabled={making}
              onClick={() => fileRef.current?.click()} data-testid="join-gift-button">
              {making ? "..." : gift ? t("OTA UUSI") : t("📷 KUVAA ESINE")}
            </button>
          </div>
        </div>
        {phoneRequired ? (
          <div data-testid="join-phone-step">
            <p className="join-gift-title">{t("PUHELINNUMERO")}</p>
            <p className="sub dim">{t("Jokaisella on vain yksi pikseli. Numeroosi tulee koodi, joka sitoo kuvan ja numeron pikseliisi. Muut eivät näe numeroa, ja samalla numerolla voi liittyä vain kerran.")}</p>
            <PhoneCode phone={phone} setPhone={setPhone} code={code} setCode={setCode} purpose="join" disabled={busy} testid="join-phone" />
          </div>
        ) : null}
        <button type="submit" disabled={busy || !ready} className="px-btn big" data-testid="join-submit-button">
          {busy ? "..." : "▶"}
        </button>
        <button type="button" className="px-btn ghost" onClick={onCancel} data-testid="register-cancel">{t("TAKAISIN")}</button>
      </form>
      {cutFile ? <PhotoCutout file={cutFile} onDone={cutDone} onCancel={() => setCutFile(null)} /> : null}
      {langs}
      <SiteLinks />
    </main>
  );
};
