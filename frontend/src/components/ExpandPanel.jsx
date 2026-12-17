import { useState } from "react";
import { toast } from "sonner";
import { api, errText } from "../lib/api";

const act = async (fn, refresh) => {
  try {
    await fn();
  } catch (e) {
    toast.error(errText(e));
  }
  refresh();
};

const PendingJoin = ({ j, refresh }) => (
  <li className="req-row" data-testid={`join-${j.invitee.id}`}>
    <span className="req-text">
      <b>{j.invitee.name}</b> {j.have}/{j.needed}
    </span>
    {j.i_approved ? (
      <span className="req-wait">✓</span>
    ) : (
      <span className="req-actions">
        <button className="px-btn" onClick={() => act(() => api.vote(j.id, true), refresh)} data-testid={`join-approve-${j.invitee.id}`}>OK</button>
        <button className="px-btn ghost" onClick={() => act(() => api.vote(j.id, false), refresh)} data-testid={`join-reject-${j.invitee.id}`}>EI</button>
      </span>
    )}
  </li>
);

export const ExpandPanel = ({ booth, refresh }) => {
  const needsMe = booth.pending_joins.some((j) => !j.i_approved);
  const [open, setOpen] = useState(false);
  const show = open || needsMe;
  return (
    <section className="px-panel expand" data-testid="expand-panel">
      <button className="expand-toggle" onClick={() => setOpen(!open)} data-testid="expand-toggle">
        {show ? "▼" : "▶"} + {booth.pending_joins.length ? `(${booth.pending_joins.length})` : ""}
      </button>
      {show && (
        <div className="expand-body">
          {booth.pending_joins.length > 0 && (
            <ul className="req-list">{booth.pending_joins.map((j) => <PendingJoin key={j.id} j={j} refresh={refresh} />)}</ul>
          )}
          {booth.addable.length > 0 && (
            <ul className="req-list">
              {booth.addable.map((p) => (
                <li key={p.id} className="req-row">
                  <span className="req-text">{p.pixel_name || p.name}</span>
                  <button className="px-btn" onClick={() => act(() => api.propose(booth.id, p.id), refresh)} data-testid={`propose-${p.id}`}>+</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </section>
  );
};
