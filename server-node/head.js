// "Into the head": a private space two players share. The owner of the head must say yes every
// time, only the two see it, and nothing is kept: the visit and its lines are deleted when it ends
// or when neither side has been there for a while.
export const ASK_MS = 60 * 1000;
export const KEEP_MS = 60 * 1000;
export const LINES = 10;
export const TEXT_MAX = 120;
export const WORLD = 1e9; // metres: no walls to meet, this only keeps the numbers sensible

export const HEAD_INDEXES = {
  head_visits: [[{ id: 1 }, { name: "id", unique: true }], [{ guest_id: 1 }, { name: "guest", unique: true }],
    [{ owner_id: 1 }, { name: "owner" }], [{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
};

export const clampPos = (v) => (Number.isFinite(v) ? Math.max(-WORLD, Math.min(WORLD, Math.round(v * 10) / 10)) : null);

export const endHeads = (C, pid) => C("head_visits").deleteMany({ $or: [{ owner_id: pid }, { guest_id: pid }] });

export const mountHead = (api, { C, current, fail, newId, now, rateLimit }) => {
  const player = async (req) => {
    const me = await current(req);
    if (me.guest_until || me.pending) fail(403, "Päähän pääsee vasta rekisteröityneenä");
    return me;
  };
  const later = (ms) => new Date(now().getTime() + ms);
  const live = () => ({ expire_at: { $gt: now() } });
  const nameOf = (p) => p?.pixel_name || p?.name || "?";
  const person = async (id) => {
    const p = await C("players").findOne({ id });
    return { id, name: nameOf(p), color: p?.color || "#39ff14", figure: p?.figure || "tikku" };
  };
  // My own side of a visit that is still alive.
  const mine = async (me, id) => {
    const v = await C("head_visits").findOne({ id: String(id || ""), ...live() });
    if (!v || (v.owner_id !== me.id && v.guest_id !== me.id)) fail(404, "Vierailu on päättynyt");
    return v;
  };

  api.get("/head", async (req, res) => {
    const me = await current(req);
    res.set("Cache-Control", "no-store");
    const all = await C("head_visits").find({ $or: [{ owner_id: me.id }, { guest_id: me.id }], ...live() }).limit(20).toArray();
    const open = all.find((v) => v.status === "open");
    if (open) {
      await C("head_visits").updateOne({ id: open.id }, { $set: { expire_at: later(KEEP_MS) } });
      const people = await Promise.all([open.owner_id, open.guest_id].map(person));
      return res.json({
        visit: { id: open.id, mine: open.owner_id === me.id, me: me.id,
          people: people.map((p) => ({ ...p, ...(open.pos?.[p.id] || { x: 0, y: 0 }) })),
          lines: (open.lines || []).map((l) => ({ from_id: l.from_id, text: l.text, at: l.at })) },
        asks: [], waiting: null,
      });
    }
    const asks = await Promise.all(all.filter((v) => v.owner_id === me.id)
      .map(async (v) => ({ id: v.id, name: (await person(v.guest_id)).name })));
    const sent = all.find((v) => v.guest_id === me.id);
    res.json({ visit: null, asks, waiting: sent ? { id: sent.id, name: (await person(sent.owner_id)).name } : null });
  });

  api.post("/head/ask", async (req, res) => {
    const me = await player(req);
    await rateLimit(req, "head_ask", 30);
    const to = await C("players").findOne({ id: String(req.body?.to_id || "") });
    if (!to || to.id === me.id || to.guest_until || to.pending) fail(404, "Sinne ei voi mennä");
    if ((to.light || "green") === "red") fail(403, "Pikseli on punaisella, häneltä ei voi nyt kysyä");
    // Asking needs meeting: both must be in the same room right now.
    const [a, b] = await Promise.all([me.id, to.id].map((id) => C("room_presence").findOne({ player_id: id })));
    if (!a || !b || a.room !== b.room) fail(409, "Menkää ensin samaan huoneeseen");
    const busy = await C("head_visits").findOne({ guest_id: me.id, status: "open", ...live() });
    if (busy) fail(409, "Olet jo jonkun päässä");
    await C("head_visits").deleteMany({ guest_id: me.id });
    await C("head_visits").insertOne({ id: newId(), owner_id: to.id, guest_id: me.id, status: "asked", lines: [], pos: {}, expire_at: later(ASK_MS) });
    res.json({ name: nameOf(to) });
  });

  api.post("/head/answer", async (req, res) => {
    const me = await player(req);
    const v = await mine(me, req.body?.id);
    if (v.owner_id !== me.id) fail(403, "Vain pään omistaja voi vastata");
    if (req.body?.accept !== true) {
      await C("head_visits").deleteOne({ id: v.id });
      return res.json({ ok: true });
    }
    // Two only: not while you are in another visit yourself.
    const other = await C("head_visits").findOne({ $or: [{ owner_id: me.id }, { guest_id: me.id }], status: "open", ...live() });
    if (other) fail(409, "Sinulla on jo vierailu käynnissä");
    await C("head_visits").updateOne({ id: v.id, status: "asked" },
      { $set: { status: "open", expire_at: later(KEEP_MS), pos: { [me.id]: { x: 2, y: 0 }, [v.guest_id]: { x: -2, y: 0 } } } });
    res.json({ ok: true });
  });

  const inside = async (req) => {
    const me = await player(req);
    const v = await mine(me, req.body?.id);
    if (v.status !== "open") fail(409, "Lupaa ei ole vielä annettu");
    return { me, v };
  };

  api.post("/head/say", async (req, res) => {
    const { me, v } = await inside(req);
    await rateLimit(req, "head_say", 600);
    const text = String(req.body?.text || "").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);
    if (!text) fail(422, "Tyhjä viesti");
    await C("head_visits").updateOne({ id: v.id }, { $push: { lines: { $each: [{ from_id: me.id, text, at: now().toISOString() }], $slice: -LINES } } });
    res.json({ ok: true });
  });

  // Starting to write something new takes your own earlier bubble away, for both.
  api.post("/head/typing", async (req, res) => {
    const { me, v } = await inside(req);
    await C("head_visits").updateOne({ id: v.id }, { $pull: { lines: { from_id: me.id } } });
    res.json({ ok: true });
  });

  api.post("/head/move", async (req, res) => {
    const { me, v } = await inside(req);
    const x = clampPos(req.body?.x);
    const y = clampPos(req.body?.y);
    if (x === null || y === null) fail(422, "Virheellinen paikka");
    await C("head_visits").updateOne({ id: v.id }, { $set: { [`pos.${me.id}`]: { x, y } } });
    res.json({ ok: true });
  });

  // Either side can end it at any time; the owner can throw the guest out this way.
  api.post("/head/leave", async (req, res) => {
    const me = await current(req);
    const v = await mine(me, req.body?.id);
    await C("head_visits").deleteOne({ id: v.id });
    res.json({ ok: true });
  });
};
