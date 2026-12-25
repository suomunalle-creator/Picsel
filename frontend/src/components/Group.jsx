import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

// The shared screen: your house code, invites, and the lines everyone in the group sees.
export const useGroup = (active) => {
  const [data, setData] = useState(null);
  const load = useCallback(() => api.group().then(setData).catch(() => {}), []);
  useEffect(() => {
    if (!active) return undefined;
    load();
    const id = setInterval(load, 4000);
    return () => clearInterval(id);
  }, [active, load]);
  const run = async (call) => {
    try {
      const r = await call();
      await load();
      return r || true;
    } catch (e) {
      toast.error(errText(e));
      return null;
    }
  };
  const grouped = !!data?.members?.length;
  return {
    code: data?.code || "",
    members: data?.members || [],
    invites: data?.invites || [],
    lines: data?.lines || [],
    grouped,
    invite: async (code) => {
      const r = await run(() => api.groupInvite(code));
      if (r) toast(`Kutsu lähti: ${r.name}`);
      return r;
    },
    respond: (fromId, accept) => run(() => api.groupRespond(fromId, accept)),
    say: (text) => run(() => api.groupSay(text)),
    // Commands are shared quietly; alone there is nobody to tell.
    share: (text) => (grouped ? api.groupSay(text).then(load).catch(() => {}) : null),
    leave: () => run(() => api.groupLeave()),
  };
};

export const GroupPanel = ({ g, onSent }) => {
  const [code, setCode] = useState("");
  const [text, setText] = useState("");
  const send = (e, value, call, clear) => {
    e.preventDefault();
    if (value.trim()) call(value).then((ok) => ok && clear(""));
  };
  return (
    <div className="group-panel" data-testid="group-panel">
      <p className="build-line">Talosi tunnus: <b>{g.code}</b></p>
      {g.invites.map((i) => (
        <div className="build-row" key={i.from_id}>
          <span className="build-line">{i.name} kutsuu</span>
          <button type="button" className="px-btn" onClick={() => g.respond(i.from_id, true)}>KYLLÄ</button>
          <button type="button" className="px-btn ghost" onClick={() => g.respond(i.from_id, false)}>EI</button>
        </div>
      ))}
      <form className="build-row" onSubmit={(e) => send(e, code, async (v) => { const r = await g.invite(v); if (r) onSent?.(v); return r; }, setCode)}>
        <span className="build-line">KUTSU</span>
        <input className="group-input" value={code} onChange={(e) => setCode(e.target.value)} maxLength={8} placeholder="ABC-123" autoCapitalize="characters" autoComplete="off" aria-label="Kutsuttavan talon tunnus" />
        <button type="submit" className="px-btn">LÄHETÄ</button>
      </form>
      {g.grouped && (
        <>
          <p className="build-line">Ryhmässä: {g.members.map((m) => (m.me ? "sinä" : m.name)).join(", ")}</p>
          <form className="build-row" onSubmit={(e) => send(e, text, g.say, setText)}>
            <input className="group-input" value={text} onChange={(e) => setText(e.target.value)} maxLength={80} placeholder="Viesti ryhmälle" aria-label="Viesti ryhmälle" />
            <button type="submit" className="px-btn">LÄHETÄ</button>
          </form>
          <button type="button" className="px-btn ghost" onClick={g.leave}>POISTU RYHMÄSTÄ</button>
        </>
      )}
    </div>
  );
};
