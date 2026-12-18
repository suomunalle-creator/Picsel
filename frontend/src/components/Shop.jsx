import { useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { fmtPic } from "../lib/mining";

// On a building owner's card: buy a floor. You give up your street-level pixel's place (the pixel
// itself stays yours); the owner gets the price minus the Kirstu's 7 %.
export const BuyFloor = ({ player, refresh }) => {
  const [step, setStep] = useState("idle");
  const [feePct, setFeePct] = useState(7);
  const price = player.stack_price;
  const open = async () => {
    setStep("confirm");
    try {
      setFeePct((await api.box()).fee_percent);
    } catch (e) {
      toast.error(errText(e));
    }
  };
  const buy = async () => {
    setStep("busy");
    try {
      const r = await api.shopBuy(player.id, price);
      toast(`\ud83c\udfe2 ${r.floor}. kerros ostettu: ${fmtPic(r.paid)} pic`);
      refresh?.();
    } catch (e) {
      toast.error(errText(e));
      setStep("idle");
      refresh?.();
    }
  };
  if (step === "idle") {
    return <button type="button" className="px-btn" onClick={open} data-testid="buy-floor-open">{"\ud83c\udfe2"} OSTA KERROS {fmtPic(price)} pic</button>;
  }
  return (
    <div className="send-pic" data-testid="buy-floor-confirm">
      <p className="sub">Luovut katutason pikselisi paikasta ja muutat tämän talon uuteen kerrokseen. Pikseli pysyy sinun. Maksat {fmtPic(price)} pic, {player.name} saa {fmtPic(price - (price * feePct) / 100)}, Kirstu pitää {fmtPic((price * feePct) / 100)}. Kauppaa ei voi perua.</p>
      <button type="button" className="px-btn" disabled={step === "busy"} onClick={buy} data-testid="buy-floor-go">OSTA</button>
      <button type="button" className="px-btn ghost" onClick={() => setStep("idle")}>PERU</button>
    </div>
  );
};

// On my own card: the price of a floor in my building (0 or empty = not for sale).
export const FloorPrice = ({ me, refresh }) => {
  const [text, setText] = useState(me.stack_price ? String(me.stack_price) : "");
  const [busy, setBusy] = useState(false);
  if (me.stack_owner) return null; // living upstairs: no street-level pixel to sell a floor in
  const n = text === "" ? 0 : Number(text);
  const ok = Number.isInteger(n) && n >= 0 && n <= 1000000;
  const save = async (e) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    try {
      await api.shopPrice(n);
      toast(n ? `Kerros myynnissä: ${fmtPic(n)} pic` : "Kerros ei ole myynnissä");
      refresh?.();
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  };
  return (
    <form className="send-pic" onSubmit={save} data-testid="floor-price-form">
      <p className="sub">Kerroksen hinta talossasi (tyhjä tai 0 = ei myynnissä)</p>
      <input className="px-input" inputMode="numeric" value={text} maxLength={7} placeholder="pic" aria-label="Kerroksen hinta"
        onChange={(e) => setText(e.target.value.replace(/\D/g, ""))} data-testid="floor-price-input" />
      <button type="submit" className="px-btn ghost" disabled={!ok || busy} data-testid="floor-price-save">TALLENNA HINTA</button>
    </form>
  );
};
