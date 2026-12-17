import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Lock } from "lucide-react";
import { api, errText } from "../lib/api";

const MAX = 100;
const countWords = (t) => t.trim().split(/\s+/).filter(Boolean).length;

export const WallPosts = ({ pid, reloadKey, onOpened }) => {
  const [posts, setPosts] = useState(null);
  useEffect(() => {
    let alive = true;
    api.readWall(pid)
      .then((d) => {
        if (alive) setPosts(d.posts);
        onOpened?.();
      })
      .catch(() => alive && setPosts([]));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pid, reloadKey]);
  if (!posts) return <p className="sub dim">...</p>;
  if (!posts.length) return null;
  return (
    <ul className="wall" data-testid="wall-posts">
      {posts.map((p) => (
        <li key={p.id} className="wall-post" data-testid="wall-post">
          {p.text}
          {p.reply && <span className="wall-reply" data-testid="wall-reply">◈ {p.reply}</span>}
        </li>
      ))}
    </ul>
  );
};

export const WallWriter = ({ locked, onWritten }) => {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const n = countWords(text);
  const submit = useCallback(async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.writeWall(text);
      setText("");
      onWritten();
    } catch (err) {
      toast.error(errText(err));
    }
    setBusy(false);
  }, [text, onWritten]);

  if (locked) {
    return <p className="locked" data-testid="wall-locked" aria-label="Lukittu"><Lock size={18} /></p>;
  }
  return (
    <form className="wall-form" onSubmit={submit} data-testid="wall-form">
      <textarea className="px-input wall-input" rows={3} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="..." data-testid="wall-input" />
      <div className="wall-row">
        <span className={`count ${n > MAX ? "over" : ""}`} data-testid="wall-word-count">{n}/{MAX}</span>
        <button className="px-btn" disabled={busy || n === 0 || n > MAX} aria-label="Kirjoita" data-testid="wall-submit">▶</button>
      </div>
    </form>
  );
};
