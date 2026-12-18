import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { fmtPic, setMining, useMiningState } from "../lib/mining";
import { Shell, Title } from "./Cards";

// The Kirstu card: your box, the mining switch, and what the public Kirstu holds.
export const KirstuCard = ({ onClose }) => {
  const mining = useMiningState();
  const [box, setBox] = useState(null);
  const [kirstu, setKirstu] = useState(null);
  const load = useCallback(async () => {
    try {
      const [b, k] = await Promise.all([api.box(), api.kirstu()]);
      setBox(b);
      setKirstu(k);
    } catch (e) {
      toast.error(errText(e));
    }
  }, []);
  useEffect(() => {
    load();
    const t = setInterval(load, 15000);
    return () => clearInterval(t);
  }, [load]);
  // While mining, the beat brings fresher numbers than the 15 s refresh.
  const mine = mining.box || box;
  const rate = mine?.rate ?? kirstu?.rate;
  return (
    <Shell title={<Title text={"\u25c8 KIRSTU"} />} onClose={onClose}>
      <p className="sub kirstu-big" data-testid="box-pic">{fmtPic(mine?.pic)} pic</p>
      <p className="sub dim" data-testid="box-today">
        Tänään louhittu {fmtPic(mine?.today)} / {fmtPic(mine?.daily_cap ?? kirstu?.daily_cap)}
      </p>
      <button type="button" className={`px-btn big${mining.on ? "" : " ghost"}`} onClick={() => setMining(!mining.on)}
        data-testid="mine-toggle">
        {mining.on ? "\u25a0 LOUHINTA PÄÄLLÄ" : "\u25b6 LOUHI"}
      </button>
      <p className="sub dim" data-testid="mine-rate">Tahti nyt {fmtPic(rate)} pic/min</p>
      <p className="sub dim">Louhinta kertyy vain, kun peli on auki ruudulla. Palvelin laskee ajan, joten useampi puhelin ei tuo lisää.</p>
      {kirstu && (
        <div className="kirstu-box" data-testid="kirstu-public">
          <p className="sub">{"\u25c8"} Kirstussa {fmtPic(kirstu.balance)} pic</p>
          <p className="sub dim">
            Jokaisesta maksusta {kirstu.fee_percent} % jää Kirstuun, eikä sieltä makseta mitään pois.
            Louhittu yhteensä {fmtPic(kirstu.minted)} pic, {kirstu.trades} maksua.
            {kirstu.next_halving_at != null ? ` Louhintatahti puolittuu, kun yhteensä on louhittu ${fmtPic(kirstu.next_halving_at)} pic.` : ""}
          </p>
        </div>
      )}
      <p className="sub dim">Pic on pelipistettä. Sillä ei ole rahallista arvoa, eikä sitä voi vaihtaa rahaksi.</p>
    </Shell>
  );
};
