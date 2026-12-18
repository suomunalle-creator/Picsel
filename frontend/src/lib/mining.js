// Mining: while it is on and the game is open on screen, the app tells the server "I am here"
// every 30 seconds and the server pays for the time. Nothing is computed on the phone.
// The switch is remembered on this device; the state is shared by everything that shows it.
import { useEffect, useSyncExternalStore } from "react";
import { api } from "./api";

const KEY = "picsel_mine";
const EVERY_MS = 30000;

const readOn = () => {
  try {
    return localStorage.getItem(KEY) === "1";
  } catch (e) {
    return false;
  }
};

let state = { on: readOn(), box: null };
const subs = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  subs.forEach((f) => f());
};
const subscribe = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};

let timer = null;
const tick = async () => {
  if (document.visibilityState !== "visible") return;
  try {
    set({ box: await api.mine() });
  } catch (e) {
    // a lost session ends the run; other errors are tried again at the next beat
    if (e?.response?.status === 401 || e?.response?.status === 403) stop();
  }
};
const start = () => {
  if (timer) return;
  tick();
  timer = setInterval(tick, EVERY_MS);
};
function stop() {
  clearInterval(timer);
  timer = null;
}

export const setMining = (on) => {
  try {
    localStorage.setItem(KEY, on ? "1" : "0");
  } catch (e) {
    // storage may be blocked: the switch then lasts until the page closes
  }
  set({ on });
};

export const useMiningState = () => useSyncExternalStore(subscribe, () => state);

// Mounted once, while a player is in the game: runs the beat when mining is on.
export const useMiningRunner = (active) => {
  const { on } = useMiningState();
  useEffect(() => {
    if (!active || !on) return undefined;
    start();
    return stop;
  }, [active, on]);
};

export const fmtPic = (n) => (n ?? 0).toLocaleString("fi-FI", { maximumFractionDigits: 2 });
