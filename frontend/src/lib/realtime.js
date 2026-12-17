// One WebSocket per tab to /api/ws. The server only sends nudges ({t: "state"} or
// {t: "msg", booth}); components refetch over HTTP when nudged. Polling stays as the
// fallback and slows down while the socket is connected.
import { useEffect, useState } from "react";

const PING_MS = 20000;
const listeners = new Set();
const statusListeners = new Set();
let ws = null;
let connected = false;
let wanted = false;
let retry = 0;
let retryTimer = null;
let pingTimer = null;

const wsUrl = () => {
  const base = process.env.REACT_APP_BACKEND_URL || window.location.origin;
  return `${base.replace(/^http/, "ws")}/api/ws`;
};

const setConnected = (v) => {
  if (connected === v) return;
  connected = v;
  statusListeners.forEach((fn) => fn(v));
};

const open = () => {
  if (!wanted || ws) return;
  const sock = new WebSocket(wsUrl());
  ws = sock;
  sock.onopen = () => {
    retry = 0;
    setConnected(true);
    pingTimer = setInterval(() => sock.readyState === 1 && sock.send("p"), PING_MS);
  };
  sock.onmessage = (e) => {
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    listeners.forEach((fn) => fn(msg));
  };
  sock.onclose = () => {
    clearInterval(pingTimer);
    ws = null;
    setConnected(false);
    if (!wanted) return;
    const delay = Math.min(30000, 1000 * 2 ** retry++);
    retryTimer = setTimeout(open, delay);
  };
};

// Hosts without incoming WebSockets (shared Node.js hosting) build with REACT_APP_REALTIME=off;
// the app then only polls.
const DISABLED = process.env.REACT_APP_REALTIME === "off";

export const startRealtime = () => {
  if (DISABLED) return;
  wanted = true;
  open();
};

export const stopRealtime = () => {
  wanted = false;
  clearTimeout(retryTimer);
  ws?.close();
};

// Calls fn(msg) for every nudge while the component is mounted.
export const useNudge = (fn) => {
  useEffect(() => {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }, [fn]);
};

export const useRealtimeConnected = () => {
  const [v, setV] = useState(connected);
  useEffect(() => {
    statusListeners.add(setV);
    setV(connected);
    return () => statusListeners.delete(setV);
  }, []);
  return v;
};
