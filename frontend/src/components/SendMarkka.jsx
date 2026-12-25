import { useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

// On a player's card: send one markka. Both need to be signed up.
export const SendMarkka = ({ player }) => {
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const r = await api.wordpotSend(player.id);
      toast(`1 mk \u2192 ${player.name}. Sinulla ${r.markka} mk`);
    } catch (err) {
      toast.error(errText(err));
    }
    setSure(false);
    setBusy(false);
  };
  return (
    <button type="button" className="px-btn ghost" disabled={busy} onClick={sure ? send : () => setSure(true)} data-testid="send-markka">
      {sure ? "VAHVISTA: LÄHETÄ 1 MK" : "LÄHETÄ MARKKA"}
    </button>
  );
};
