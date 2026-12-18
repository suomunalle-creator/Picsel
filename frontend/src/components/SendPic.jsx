import { useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { fmtPic } from "../lib/mining";

// On a player's card: send pic. The receiver gets the amount minus the Kirstu's share.
export const SendPic = ({ player, refresh }) => {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [box, setBox] = useState(null);
  const [busy, setBusy] = useState(false);
  const show = async () => {
    setOpen(true);
    try {
      setBox(await api.box());
    } catch (e) {
      toast.error(errText(e));
    }
  };
  const n = Number(amount);
  const ok = Number.isInteger(n) && n >= 1;
  const fee = ok && box ? (n * box.fee_percent) / 100 : 0;
  const send = async (e) => {
    e.preventDefault();
    if (!ok) return;
    setBusy(true);
    try {
      const r = await api.picPay(player.id, n);
      toast(`\u25c6 ${fmtPic(r.received)} pic \u2192 ${player.name}`);
      setOpen(false);
      setAmount("");
      refresh?.();
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  };
  if (!open) return <button type="button" className="px-btn ghost" onClick={show} data-testid="send-pic-open">{"\u25c6"} LÄHETÄ PIC</button>;
  return (
    <form className="send-pic" onSubmit={send} data-testid="send-pic-form">
      <p className="sub dim">Laatikossasi {fmtPic(box?.pic)} pic</p>
      <input className="px-input" inputMode="numeric" value={amount} maxLength={7} placeholder="pic" aria-label="Määrä"
        onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))} data-testid="send-pic-amount" />
      {ok && box ? <p className="sub dim" data-testid="send-pic-split">{player.name} saa {fmtPic(n - fee)}, Kirstu pitää {fmtPic(fee)}. Maksua ei voi perua.</p> : null}
      <button type="submit" className="px-btn" disabled={!ok || busy} data-testid="send-pic-go">LÄHETÄ</button>
      <button type="button" className="px-btn ghost" onClick={() => setOpen(false)}>PERU</button>
    </form>
  );
};
