import { useCallback, useEffect, useRef, useState } from "react";
import "@/App.css";
import { Toaster, toast } from "sonner";
import { api, adoptLegacy, errText } from "./lib/api";
import { startRealtime, stopRealtime, useNudge, useRealtimeConnected } from "./lib/realtime";
import { usePalette } from "./hooks/usePalette";
import { useMiningRunner } from "./lib/mining";
import { JoinScreen } from "./components/JoinScreen";
import { Lobby } from "./components/Lobby";
import { Booth } from "./components/Booth";
import { OfflineBanner } from "./components/OfflineBanner";
import { SiteLinks } from "./components/SiteLinks";
import { WaitingScreen } from "./components/Waiting";
import { PicselDateApp, isDateApp } from "./components/PicselDateApp";

const useGameState = () => {
  const [phase, setPhase] = useState("check");
  const [state, setState] = useState(null);

  const refresh = useCallback(async () => {
    try {
      setState(await api.state());
      setPhase("in");
    } catch (e) {
      if (e?.response?.status === 401) {
        setState(null);
        setPhase("out");
      }
    }
  }, []);

  useEffect(() => {
    // Stepped out of El Hot: its login arrives after the # of the address and is traded for a Picsel session.
    const m = /(?:^#|&)elhot=([A-Za-z0-9._-]{20,4000})/.exec(window.location.hash);
    const viaElHot = m
      ? (window.history.replaceState(null, "", window.location.pathname + window.location.search), api.elhotLogin(m[1]).catch((e) => toast.error(errText(e))))
      : Promise.resolve();
    viaElHot.then(adoptLegacy).then(refresh);
  }, [refresh]);

  const picsels = state?.me?.picsels;
  const lastPicsels = useRef(null);
  useEffect(() => {
    if (picsels === undefined) return;
    if (lastPicsels.current !== null && picsels > lastPicsels.current) toast(`+${picsels - lastPicsels.current} \u25c6`);
    lastPicsels.current = picsels;
  }, [picsels]);

  const crowded = (state?.lobby?.length || 0) > 100;
  const live = useRealtimeConnected();

  useEffect(() => {
    if (phase !== "in") return undefined;
    startRealtime();
    return stopRealtime;
  }, [phase]);

  const onNudge = useCallback((msg) => {
    if (msg.t === "state") refresh();
  }, [refresh]);
  useNudge(onNudge);

  useEffect(() => {
    if (phase !== "in") return undefined;
    // While the socket is up, polling only keeps presence and catches timeouts.
    const t = setInterval(refresh, live ? 10000 : crowded ? 4000 : 2000);
    return () => clearInterval(t);
  }, [phase, refresh, crowded, live]);

  const leave = async () => {
    try {
      await api.leave();
    } catch (e) {
      console.error("leave failed", e);
    }
    setState(null);
    setPhase("out");
  };

  return { phase, state, refresh, leave };
};

const Screen = ({ game }) => {
  const [registering, setRegistering] = useState(false);
  // Every login begins with the fall from the sky; whoever comes back to an ongoing booth is already in the game.
  const [arrived, setArrived] = useState(false);
  const out = game.phase === "out";
  const inBooth = !!game.state?.booth;
  useEffect(() => {
    if (out) setArrived(false);
    else if (inBooth) setArrived(true);
  }, [out, inBooth]);
  if (isDateApp()) return <PicselDateApp game={game} />;
  if (game.phase === "out") return <JoinScreen onJoined={game.refresh} />;
  if (!game.state) {
    return (
      <main className="screen join-screen">
        <div className="join-title"><h1 className="logo">PICSEL</h1></div>
        <p className="loading" data-testid="loading" style={{ textAlign: "center" }}>...</p>
        <SiteLinks />
      </main>
    );
  }
  if (game.state.pending) return <WaitingScreen me={game.state.me} onLeave={game.leave} onClaimed={game.refresh} />;
  const open = !!game.state.me.register_open;
  if (open && registering) {
    return <JoinScreen register onJoined={async () => { await game.refresh(); setArrived(false); setRegistering(false); }} onCancel={() => setRegistering(false)} />;
  }
  const signUp = open ? (
    <button type="button" className="px-btn big" onClick={() => setRegistering(true)} data-testid="register-open">
      REKISTERÖIDY
    </button>
  ) : null;
  if (game.state.booth) {
    return <>{signUp}<Booth key={game.state.booth.id} booth={game.state.booth} me={game.state.me} refresh={game.refresh} /></>;
  }
  return <>{signUp}<Lobby state={game.state} refresh={game.refresh} onLeave={game.leave}
    arriving={!arrived} onArrived={() => setArrived(true)} /></>;
};

function App() {
  usePalette();
  const game = useGameState();
  useMiningRunner(game.phase === "in" && !game.state?.pending && !isDateApp());
  return (
    <div className="app">
      <OfflineBanner />
      <Screen game={game} />
      <Toaster position="top-center" offset={72} toastOptions={{ className: "px-toast" }} />
    </div>
  );
}

export default App;
