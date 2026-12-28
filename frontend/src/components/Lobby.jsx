import { useEffect, useMemo, useState } from "react";
import { Building2, ConciergeBell, Coins, Footprints, LogOut, MessagesSquare, Pickaxe } from "lucide-react";
import { PixelApps } from "./PixelApps";
import { toast } from "sonner";
import { ARCADE_CELL, DATE_CELL, HOTEL_CELL, PUBLIC_CELL, PixelWorld, cellOf, parseSquare, squareName } from "./PixelWorld";
import { MeCard, PileCard, PlayerCard } from "./Cards";
import { HALL, PixelRoom } from "./PixelRoom";
import { PicselDateCard } from "./PicselDate";
import { StreetView, lastStreetCell } from "./StreetView";
import { ConciergeCard, GuessCard, PublicCard } from "./Concierge";
import { Requests } from "./Requests";
import { WhispersCard } from "./Whispers";
import { TunnelCard } from "./Tunnel";
import { KirstuCard } from "./Kirstu";
import { Ticker } from "./Market";
import { GameClock } from "./GameClock";
import { LIGHTS, ORDER } from "./Light";
import { LOST } from "../lib/lost";
import { WordPotCard } from "./WordPot";
import { AdminCard } from "./AdminCard";
import { api, errText } from "../lib/api";
import { Menu, MenuItem } from "./Menu";

const useItems = (state) => useMemo(() => [
  // Living upstairs you have no street-level pixel of your own: your home is the owner's square.
  { key: state.me.id, kind: "me", light: state.me.light, fresh: state.my_wall.fresh, testId: "pixel-me", label: "Sinä",
    storeys: state.me.storeys || 1, dug: state.me.dug || 0, kasa: state.me.kasa || 0, ...(state.me.stack_on ? { cell: cellOf({ key: state.me.stack_on }) } : {}) },
  ...state.lobby.filter((p) => !p.stack_on).map((p) => ({ key: p.id, kind: "player", relation: p.relation, light: p.light, fresh: p.fresh,
    storeys: p.storeys || 1, dug: p.dug || 0, kasa: p.kasa || 0, testId: `pixel-${p.id}`, label: p.name })),
  ...state.piles.map((pl) => ({ key: `pile-${pl.id}`, kind: "pile", count: pl.count, pile: pl, testId: `pile-${pl.id}`, label: pl.theme || `Ryhmä ${pl.count}` })),
  { key: "concierge", kind: "concierge", cell: state.concierge.cell, mood: state.concierge.mood, testId: "pixel-concierge", label: "Concierge" },
  { key: "elhot", kind: "hotel", cell: HOTEL_CELL, testId: "pixel-hotel", label: "El Hot" },
  { key: "wordpot", kind: "game", cell: ARCADE_CELL, testId: "pixel-wordpot", label: "Pelikone" },
  { key: "picandsel", kind: "date", cell: DATE_CELL, testId: "pixel-date", label: "Pic&sel" },
  { key: "public", kind: "public", cell: PUBLIC_CELL, fresh: state.board_fresh, testId: "pixel-public", label: "Ilmoitustaulu" },
  // Places to get lost in: no name on the map or on the door.
  ...LOST.map((p) => ({ key: p.key, kind: "lost", cell: p.cell, testId: p.key, label: "?" })),
], [state]);

export const Lobby = ({ state, refresh, onLeave, arriving = false, onArrived }) => {
  const [openKey, setOpenKey] = useState(null);
  // The Pic&sel home screen shortcut opens the app straight here.
  const [dateApp, setDateApp] = useState(() => new URLSearchParams(window.location.search).get("app") === "picandsel");
  const [menu, setMenu] = useState(null); // the open drop-down of the top bar
  const [cell, setCell] = useState(null);
  const items = useItems(state);
  const open = items.find((i) => i.key === openKey);
  const [meCard, setMeCard] = useState(false);
  const [visit, setVisit] = useState(null); // id of the pixel whose room you are visiting
  const [askConcierge, setAskConcierge] = useState(false); // the concierge's card, opened in the hall
  const [kirstu, setKirstu] = useState(false); // the Kirstu card: box, mining and the public Kirstu
  const close = () => {
    setOpenKey(null);
    setMeCard(false);
    setVisit(null);
    setAskConcierge(false);
  };
  // The street outside the pixels: { cell } of the door you stand at, or null on the map.
  // Every login lands you there: you fall from the sky in front of your own cube, and only then does the game begin.
  const myCell = cellOf(items[0]);
  const [street, setStreet] = useState(() => (arriving ? { cell: myCell } : null));
  const toStreet = (c) => {
    close();
    setCell(null);
    setStreet({ cell: c });
  };
  // Straight to the street where you last were; the first time, outside your own pixel.
  const goStreet = () => {
    setWhispers(null);
    setKirstu(false);
    toStreet(lastStreetCell(state.me.id) ?? myCell);
  };
  // The concierge's card from anywhere: it opens as if you stood in the hall.
  const callConcierge = () => {
    setWhispers(null);
    setKirstu(false);
    setStreet(null);
    setCell(null);
    setMeCard(false);
    setVisit(null);
    setOpenKey("concierge");
    setAskConcierge(true);
  };
  const toMap = (c) => {
    setStreet(null);
    setJump({ cell: c });
  };
  // Through a door: your own room, a neighbour's room (unless they are on red), else their card.
  const enter = (it) => {
    setStreet({ cell: cellOf(it) });
    setMeCard(false);
    setOpenKey(it.key);
    setVisit(it.kind === "player" && it.light !== "red" ? it.key : null);
  };
  // The admin QR opens /?admin=CODE: claim once, then wipe the code from the address bar.
  useEffect(() => {
    const qs = new URLSearchParams(window.location.search);
    const code = qs.get("admin");
    if (!code) return;
    qs.delete("admin");
    const rest = qs.toString();
    window.history.replaceState(null, "", window.location.pathname + (rest ? `?${rest}` : ""));
    api.claimAdmin(code).then(() => { toast("Admin päällä"); refresh(); }).catch((e) => toast.error(errText(e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [jump, setJump] = useState(() => {
    const c = parseSquare(new URLSearchParams(window.location.search).get("sq") || "");
    return c === null ? null : { cell: c, link: true };
  });
  useEffect(() => {
    if (!jump?.link) return;
    const hit = items.find((i) => cellOf(i) === jump.cell);
    if (hit) setOpenKey(hit.key);
    else setCell(jump.cell);
    window.history.replaceState(null, "", window.location.pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Whispers are read around what you are looking at: an opened pixel, a picked square, else home.
  const [whispers, setWhispers] = useState(null);
  const [apps, setApps] = useState(false);
  const [tunnel, setTunnel] = useState(false);
  const [admin, setAdmin] = useState(""); // "" closed, "menu" or "reports"
  // Open a place on the board from the admin menu, from the map or from the street.
  const adminGo = (key) => {
    setAdmin("");
    close();
    setCell(null);
    setStreet(null);
    setOpenKey(key);
  };
  const openWhispers = () => {
    setWhispers({ center: open && open.kind !== "me" ? cellOf(open) : cell });
    setOpenKey(null);
    setCell(null);
  };
  // From a whisper to its writer's pixel (or their square, if they are not on the board right now).
  const goAuthor = (a) => {
    setWhispers(null);
    const hit = items.find((i) => i.key === a.id);
    setJump({ cell: a.cell });
    if (hit) {
      setOpenKey(hit.key);
      setCell(null);
    } else {
      setOpenKey(null);
      setCell(a.cell);
    }
  };
  const sq = open ? squareName(cellOf(open)) : null;
  const pickItem = (k) => {
    setOpenKey(k);
    setCell(null);
  };
  const blind = async () => {
    try {
      if (state.blind_waiting) await api.blindLeave();
      else await api.blindJoin();
    } catch (e) {
      toast.error(errText(e));
    }
    refresh();
  };
  const cycleLight = async () => {
    const next = ORDER[(ORDER.indexOf(state.me.light) + 1) % ORDER.length];
    try {
      await api.setLight(next);
      toast(`${LIGHTS[next].label}: ${LIGHTS[next].text}`);
    } catch (e) {
      toast.error(errText(e));
    }
    refresh();
  };
  const pickCell = (c) => {
    setCell(c);
    setOpenKey(null);
  };

  return (
    <main className="screen lobby" data-testid="lobby-screen">
      <header className="topbar slim end" inert={arriving}>
        {/* Buttons of one subject share a drop-down; the light stays in sight. */}
        <Menu id="explore" label="Seikkailu" open={menu} setOpen={setMenu}>
          <MenuItem icon={<Footprints />} text="Kadulle" onClick={goStreet} testid="street-button" />
          <MenuItem icon={<Pickaxe />} text="Kaiva tunnelia" onClick={() => setTunnel(true)} testid="tunnel-button" />
        </Menu>
        <Menu id="people" label="Ihmiset" open={menu} setOpen={setMenu} mark={state.blind_waiting}>
          <MenuItem icon={<ConciergeBell />} text="Concierge" onClick={callConcierge} testid="concierge-button" />
          <MenuItem icon={<MessagesSquare />} text="Kuiskaukset" onClick={openWhispers} testid="whispers-button" />
          <MenuItem icon={"\u2665"} text={state.blind_waiting ? "Peru sokkotreffit" : "Sokkotreffit"} onClick={blind}
            disabled={state.me.light === "red" && !state.blind_waiting} testid="blind-button" />
        </Menu>
        <Menu id="own" label="Oma" open={menu} setOpen={setMenu}>
          <MenuItem icon={<Coins />} text="Kirstu" onClick={() => setKirstu((v) => !v)} testid="kirstu-button" />
          {/* Players find El Hot in the world; the list of pixel apps is the admin's tool (permits). */}
          {state.concierge.admin && <MenuItem icon={<Building2 />} text="Ylläpito" onClick={() => setAdmin("menu")} testid="admin-button" />}
          <MenuItem icon={<LogOut />} text="Poistu" onClick={onLeave} testid="lobby-leave-button" />
        </Menu>
        <button className="icon-btn light-btn" onClick={cycleLight} style={{ "--l": (LIGHTS[state.me.light] || LIGHTS.green).color }}
          aria-label={`Liikennevalo: ${(LIGHTS[state.me.light] || LIGHTS.green).text}`} data-testid="light-button">
          <span className="light-dot" />
        </button>
      </header>
      <div className="infobar">
        <GameClock />
        <Ticker />
      </div>
      <PixelWorld items={items} selected={openKey} guess={state.concierge.guess} pickedCell={cell} jump={jump}
        onPick={pickItem} onPickCell={pickCell} />
      <div className="overlay">
        {street && (arriving || (!open && cell === null)) && (
          <StreetView key={street.cell} items={items} meId={state.me.id} startCell={street.cell}
            onEnter={enter} onMap={toMap} onClose={() => enter(items[0])}
            falling={arriving} onLanded={() => {
              if (dateApp) setStreet(null); // the Pic&sel card opens on the map, not under the street
              onArrived?.();
            }} />
        )}
        {!arriving && <>
        {open?.kind === "me" && !meCard && (
          <PixelRoom me={state.me} refresh={refresh} onCard={() => setMeCard(true)} onClose={close}
            onOut={() => toStreet(myCell)} />
        )}
        {open?.kind === "me" && meCard && (
          <MeCard me={state.me} fresh={state.my_wall.fresh} concierge={state.concierge} square={sq} refresh={refresh}
            onClose={() => setMeCard(false)} />
        )}
        {open?.kind === "player" && !visit && (
          <PlayerCard key={open.key} player={state.lobby.find((p) => p.id === open.key)} square={sq} refresh={refresh}
            onClose={close} onVisit={() => setVisit(open.key)} canMoveUp={!state.me.stack_on && (state.me.storeys || 1) === 1} />
        )}
        {open?.kind === "player" && visit && (
          <PixelRoom me={state.me} ownerId={visit} refresh={refresh} onClose={() => setVisit(null)}
            onOut={() => toStreet(cellOf(open))} />
        )}
        {open?.kind === "pile" && <PileCard pile={open.pile} square={sq} onClose={close} />}
        {open?.kind === "concierge" && !askConcierge && (
          <PixelRoom me={state.me} ownerId={HALL} refresh={refresh} onClose={close} onOut={() => toStreet(cellOf(open))}
            onConcierge={() => setAskConcierge(true)} />
        )}
        {open?.kind === "concierge" && askConcierge && (
          <ConciergeCard concierge={state.concierge} square={sq} refresh={refresh} onClose={() => setAskConcierge(false)} />
        )}
        {open?.kind === "lost" && (
          <PixelRoom key={open.key} me={state.me} ownerId={open.key} refresh={refresh} onClose={close} />
        )}
        {open?.kind === "public" && <PublicCard square={sq} onClose={close} />}
        {open?.kind === "game" && <WordPotCard onClose={close} />}
        {open?.kind === "date" && <PicselDateCard onClose={close} />}
        {open?.kind === "hotel" && <PixelApps only="elhot" admin={!!state.concierge.admin} onClose={close} />}
        {cell !== null && <GuessCard cell={cell} guess={state.concierge.guess} guessSec={state.concierge.guess_sec} gameSec={state.concierge.game_sec} ahead={state.concierge.guess_ahead_h} refresh={refresh} onClose={() => setCell(null)} />}
        {whispers && !open && cell === null && (
          <WhispersCard center={whispers.center} onClose={() => setWhispers(null)} onGo={goAuthor} />
        )}
        {tunnel && <TunnelCard onClose={() => setTunnel(false)} onDug={refresh} />}
        {admin === "menu" && state.concierge.admin && (
          <AdminCard onClose={() => setAdmin("")} onApps={() => { setAdmin(""); setApps(true); }}
            onWordPot={() => adminGo("wordpot")} onReports={() => setAdmin("reports")} onRadio={() => adminGo("lost-radio")} />
        )}
        {admin === "reports" && <PicselDateCard reportsFirst onClose={() => setAdmin("")} />}
        {apps && <PixelApps admin={!!state.concierge.admin} onClose={() => setApps(false)} />}
        {kirstu && !open && cell === null && <KirstuCard onClose={() => setKirstu(false)} />}
        {dateApp && <PicselDateCard onClose={() => setDateApp(false)} />}
        <Requests state={state} refresh={refresh} />
        </>}
      </div>
    </main>
  );
};
