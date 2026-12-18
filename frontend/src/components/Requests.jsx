import { toast } from "sonner";
import { api, errText } from "../lib/api";
import { fmtPic } from "../lib/mining";

const Row = ({ testId, text, okLabel, onAnswer, waiting }) => (
  <li className="req-row blink-in" data-testid={testId}>
    <span className="req-text">{text}</span>
    {waiting ? (
      <span className="req-wait">...</span>
    ) : (
      <span className="req-actions">
        <button className="px-btn" onClick={() => onAnswer(true)} data-testid={`${testId}-accept`}>{okLabel}</button>
        <button className="px-btn ghost" onClick={() => onAnswer(false)} data-testid={`${testId}-decline`}>✕</button>
      </span>
    )}
  </li>
);

export const Requests = ({ state, refresh }) => {
  const run = (fn) => async (accept) => {
    try {
      await fn(accept);
    } catch (e) {
      toast.error(errText(e));
    }
    refresh();
  };
  const stacks = state.stack_requests || [];
  const total = stacks.length + state.contact_requests.length + state.booth_invites.length + state.group_invites.length;
  if (!total) return null;
  return (
    <section className="px-panel alert requests" data-testid="requests-panel">
      <ul className="req-list">
        {stacks.map((r) => (
          <Row key={r.id} testId={`stack-request-${r.from.id}`} okLabel="✓ YLÄKERTAAN"
            text={<><b>{r.from.name}</b> haluaa muuttaa taloosi yläkertaan</>}
            onAnswer={run((a) => api.respondStack(r.id, a))} />
        ))}
        {state.group_invites.map((g) => (
          <Row key={g.id} testId={`group-invite-${g.id}`} okLabel="✓ ▣"
            text={<><b>{g.members.join(", ")}</b>{g.price ? ` \u00b7 \u25c6 ${fmtPic(g.price)} pic` : ""}</>}
            waiting={g.accepted} onAnswer={run((a) => api.respondJoin(g.id, a))} />
        ))}
        {state.booth_invites.map((i) => (
          <Row key={i.id} testId={`booth-request-${i.from.id}`} okLabel="✓ KOPPIIN"
            text={<b>{i.from.name}</b>}
            onAnswer={run((a) => api.respondBooth(i.id, a))} />
        ))}
        {state.contact_requests.map((c) => (
          <Row key={c.id} testId={`contact-request-${c.from.id}`} okLabel="✓ KONTAKTI"
            text={<b>{c.from.name}</b>}
            onAnswer={run((a) => api.respondContact(c.id, a))} />
        ))}
      </ul>
    </section>
  );
};
