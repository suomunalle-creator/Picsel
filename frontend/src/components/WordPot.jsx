import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { Shell, Title } from "./Cards";

// The arcade machine's game: guess the hidden word for 1 markka. The pot goes to the first right guess.
export const WordPotCard = ({ onClose }) => {
  const [g, setG] = useState(null);
  const [word, setWord] = useState("");
  const [busy, setBusy] = useState(false);
  const [adm, setAdm] = useState(null); // admin: secret word and numbers
  const [newWord, setNewWord] = useState("");

  const load = useCallback(async () => {
    try {
      const s = await api.wordpot();
      setG(s);
      if (s.admin) setAdm(await api.wordpotAdmin());
    } catch (e) {
      toast.error(errText(e));
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 10000);
    return () => clearInterval(t);
  }, [load]);

  const guess = async (e) => {
    e.preventDefault();
    if (busy || !word.trim()) return;
    setBusy(true);
    try {
      const r = await api.wordpotGuess(word);
      setG(r);
      setWord("");
      if (r.correct && r.won) toast.success(`Oikein! Voitit ${r.won} mk`);
      else if (r.correct) toast("Oikein, mutta joku ehti ensin");
      else toast("Väärin");
    } catch (err) {
      toast.error(errText(err));
    } finally {
      setBusy(false);
    }
  };
  const setNew = async (e) => {
    e.preventDefault();
    try {
      await api.wordpotSetWord(newWord);
      setNewWord("");
      toast("Uusi sana asetettu");
      load();
    } catch (err) {
      toast.error(errText(err));
    }
  };
  const close = async () => {
    try {
      const r = await api.wordpotClose();
      toast(`Peli suljettu, ${r.pot} mk jää pottiin`);
      load();
    } catch (err) {
      toast.error(errText(err));
    }
  };

  return (
    <Shell title={<Title text="PELIKONE: SANA" />} onClose={onClose}>
      {!g && <p className="sub dim">…</p>}
      {g?.status === "none" && <p className="sub dim" data-testid="wordpot-none">Peli ei ole vielä käynnissä</p>}
      {g && g.status !== "none" && (
        <>
          <p className="sub kirstu-big" data-testid="wordpot-pot">Potti {g.pot} mk</p>
          <p className="sub" data-testid="wordpot-mine">{g.registered ? `Sinulla ${g.markka} mk` : "Markan saa rekisteröitymällä"}</p>
          <p className="sub dim">{g.guesses} arvausta · arvaus {g.cost} mk · uusi kirjain {g.next_hint_in} arvauksen päästä</p>
          {g.hint && <p className="sub" data-testid="wordpot-hint">VIHJE: {g.hint}</p>}
          {g.status === "won" && g.winner && (
            <p className="sub" data-testid="wordpot-won">{g.winner.name} arvasi sanan {g.winner.word} ja voitti {g.winner.won} mk</p>
          )}
          {g.status === "open" && (
            <form onSubmit={guess}>
              <input className="px-input" value={word} onChange={(e) => setWord(e.target.value)} maxLength={30}
                placeholder="arvaa sana" autoComplete="off" data-testid="wordpot-input" />
              <button className="px-btn big" disabled={busy || !g.markka} data-testid="wordpot-guess">ARVAA</button>
            </form>
          )}
          {g.recent?.length > 0 && (
            <ul className="sub dim" data-testid="wordpot-list">
              {g.recent.slice(0, 15).map((r, i) => <li key={`${r.t}-${i}`}>{r.name}: {r.word}</li>)}
            </ul>
          )}
        </>
      )}
      {g?.admin && (
        <div data-testid="wordpot-admin">
          <p className="sub dim">ADMIN{adm?.open ? ` · sana: ${adm.word}` : ""}</p>
          {adm && <p className="sub dim" data-testid="wordpot-spread">Markkoja {adm.held} mk {adm.holders} talolla · suurin {adm.biggest} mk</p>}
          <form onSubmit={setNew}>
            <input className="px-input" value={newWord} onChange={(e) => setNewWord(e.target.value)} maxLength={30} placeholder="uusi sana" />
            <button className="px-btn">ASETA</button>
          </form>
          {adm?.open && <button className="px-btn ghost" onClick={close} data-testid="wordpot-close">SULJE PELI</button>}
        </div>
      )}
    </Shell>
  );
};
