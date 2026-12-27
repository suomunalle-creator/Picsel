// Pic&sel, the dating place in the hall. A player opts in with their own pixel: no new account.
// Free and without limits. Two players who like each other can write to each other.
import { newId } from "./lib.js";
import { AI, REASONS, REPLY_DAYS, REPORTS_NEEDED, aiLikes, aiReply, canWarn, checkProfile, fits, reporters, warningEnd, warningOf } from "./date-rules.js";
import { isRegistered } from "./guess-rules.js";

export const DATE_INDEXES = {
  date_profiles: [[{ player_id: 1 }, { name: "player", unique: true }]],
  date_swipes: [[{ from_id: 1, to_id: 1 }, { name: "pair", unique: true }], [{ to_id: 1 }, { name: "to" }]],
  date_msgs: [[{ pair: 1, t: 1 }, { name: "pair_time" }]],
  date_reports: [[{ t: -1 }, { name: "time" }]],
  date_flags: [[{ player_id: 1 }, { name: "player", unique: true }]],
};

// Leaving Pic&sel keeps the blocks and warnings: remaking a profile must not lift them.
// When the whole pixel is removed, they go too.
export const purgeDate = (C, pid, { keepBlocks = false } = {}) => Promise.all([
  C("date_profiles").deleteOne({ player_id: pid }),
  C("date_swipes").deleteMany({ $or: [{ from_id: pid }, { to_id: pid }], ...(keepBlocks ? { type: { $ne: "block" } } : {}) }),
  C("date_msgs").deleteMany({ $or: [{ from_id: pid }, { to_id: pid }] }),
  ...(keepBlocks ? [] : [C("date_flags").deleteOne({ player_id: pid })]),
]);

export const mountDate = (api, { C, current, fail, str, now, iso, rateLimit, NO_ID }) => {
  const pairOf = (a, b) => [a, b].sort().join("|");
  const bot = (id) => AI.find((a) => a.id === id) || null;

  const player = async (req) => {
    const me = await current(req);
    if (!isRegistered(me)) fail(403, "Pic&sel aukeaa, kun olet rekisteröitynyt");
    return me;
  };
  const profileOf = (id) => C("date_profiles").findOne({ player_id: id }, NO_ID);
  const flagOf = (id) => C("date_flags").findOne({ player_id: id }, NO_ID);
  const closed = async (id) => !!(await flagOf(id))?.closed;
  const open = async (id) => { if (await closed(id)) fail(403, "Ylläpito on sulkenut Pic&selin sinulta"); };
  const joined = async (id) => {
    await open(id);
    return (await profileOf(id)) || fail(409, "Tee ensin Pic&sel-profiili");
  };

  // What another player may see: never who they are looking for.
  const card = async (id) => {
    const a = bot(id);
    if (a) return { id: a.id, name: a.name, age: a.age, city: a.city, bio: a.bio, ai: true };
    const [d, p, flag] = await Promise.all([profileOf(id), C("players").findOne({ id }, NO_ID), flagOf(id)]);
    if (!d || !p || flag?.closed) return null;
    return { id, name: p.name, age: d.age, city: d.city, bio: d.bio, face: p.face || "", ai: false, warning: warningOf(flag, now()) };
  };

  const swipesBy = (id) => C("date_swipes").find({ from_id: id }, NO_ID).toArray();
  const swipe = (from, to) => C("date_swipes").findOne({ from_id: from, to_id: to }, NO_ID);
  const likes = async (from, to, mine) => {
    const a = bot(from);
    if (a) return aiLikes(a, mine);
    return (await swipe(from, to))?.type === "like";
  };
  const blocked = async (a, b) => (await swipe(a, b))?.type === "block" || (await swipe(b, a))?.type === "block";
  const matched = async (mine, other) => !(await blocked(mine.player_id, other)) && !(await closed(other))
    && (await likes(mine.player_id, other, mine)) && (await likes(other, mine.player_id, mine));

  const other = async (mine, id) => {
    const b = bot(id) || (await profileOf(id));
    if (!b || id === mine.player_id || !fits(mine, b) || (await closed(id)) || (await blocked(mine.player_id, id))) fail(404, "Profiili ei ole saatavilla");
  };

  api.get("/date", async (req, res) => {
    const me = await player(req);
    const [mine, flag] = await Promise.all([profileOf(me.id), flagOf(me.id)]);
    const warning = warningOf(flag, now());
    const notice = flag?.closed ? { closed: true }
      : flag?.asked_at ? { asked: REASONS[flag.category], reply: flag.reply || "", days: REPLY_DAYS }
      : warning ? { warning, until: flag.until } : null;
    res.set("Cache-Control", "no-store").json({ profile: mine || null, admin: !!me.admin, notice });
  });

  api.post("/date/profile", async (req, res) => {
    const me = await player(req);
    await open(me.id);
    const { profile, error } = checkProfile(req.body);
    if (error) fail(422, error);
    await C("date_profiles").updateOne({ player_id: me.id },
      { $set: { ...profile, consent_at: iso(now()) }, $setOnInsert: { player_id: me.id } }, { upsert: true });
    res.json({ profile: await profileOf(me.id) });
  });

  api.post("/date/leave", async (req, res) => {
    const me = await player(req);
    await purgeDate(C, me.id, { keepBlocks: true });
    res.json({ ok: true });
  });

  // The next profile to look at: players first, the AI profiles after them.
  api.get("/date/next", async (req, res) => {
    const me = await player(req);
    const mine = await joined(me.id);
    const seen = new Set((await swipesBy(me.id)).map((s) => s.to_id));
    const people = await C("date_profiles").find({ player_id: { $ne: me.id }, gender: { $in: mine.seeking }, seeking: mine.gender }, NO_ID).toArray();
    let next = null;
    for (const id of [...people.map((p) => p.player_id), ...AI.filter((a) => fits(mine, a)).map((a) => a.id)]) {
      if (seen.has(id) || (await blocked(me.id, id))) continue;
      next = await card(id);
      if (next) break;
    }
    res.set("Cache-Control", "no-store").json({ profile: next });
  });

  api.post("/date/swipe", async (req, res) => {
    const me = await player(req);
    const mine = await joined(me.id);
    const to = str(req.body, "to_id", { min: 1, max: 64 });
    const type = req.body?.type;
    if (!["like", "pass"].includes(type)) fail(422, "Tuntematon toiminto");
    await rateLimit(req, "date_swipe", 2000);
    await other(mine, to);
    await C("date_swipes").updateOne({ from_id: me.id, to_id: to },
      { $set: { type, t: iso(now()) }, $setOnInsert: { from_id: me.id, to_id: to } }, { upsert: true });
    res.json({ match: type === "like" && (await matched(mine, to)) });
  });

  api.get("/date/matches", async (req, res) => {
    const me = await player(req);
    const mine = await joined(me.id);
    const out = [];
    for (const s of await swipesBy(me.id)) {
      if (s.type !== "like" || !(await matched(mine, s.to_id))) continue;
      const c = await card(s.to_id);
      if (c) out.push(c);
    }
    res.set("Cache-Control", "no-store").json({ matches: out });
  });

  const thread = async (a, b) => (await C("date_msgs").find({ pair: pairOf(a, b) }, NO_ID).sort({ t: 1 }).toArray())
    .slice(-200).map((m) => ({ id: m.id, mine: m.from_id === a, text: m.text }));
  const chat = async (req, id) => {
    const me = await player(req);
    const mine = await joined(me.id);
    if (!(await matched(mine, id))) fail(403, "Ei osumaa");
    return me;
  };

  api.get("/date/msgs/:id", async (req, res) => {
    const id = String(req.params.id);
    const me = await chat(req, id);
    res.set("Cache-Control", "no-store").json({ list: await thread(me.id, id) });
  });

  api.post("/date/msgs/:id", async (req, res) => {
    const id = String(req.params.id);
    const me = await chat(req, id);
    const text = str(req.body, "text", { min: 1, max: 500 }).trim() || fail(422, "Tyhjä viesti");
    await rateLimit(req, "date_msg", 300);
    const pair = pairOf(me.id, id);
    await C("date_msgs").insertOne({ id: newId(), pair, from_id: me.id, to_id: id, text, t: iso(now()) });
    if (bot(id)) {
      const n = (await C("date_msgs").find({ pair }, NO_ID).toArray()).filter((m) => m.from_id === id).length;
      await C("date_msgs").insertOne({ id: newId(), pair, from_id: id, to_id: me.id, text: aiReply(n), t: iso(new Date(now().getTime() + 1)) });
    }
    res.json({ list: await thread(me.id, id) });
  });

  // Block, and with a reason also report to the admin.
  api.post("/date/block", async (req, res) => {
    const me = await player(req);
    await joined(me.id);
    const to = str(req.body, "to_id", { min: 1, max: 64 });
    const reason = str(req.body, "reason", { max: 300, optional: true, def: "" }).trim();
    await rateLimit(req, "date_block", 100);
    if (to === me.id || !(bot(to) || (await profileOf(to)))) fail(404, "Profiili ei ole saatavilla");
    await C("date_swipes").updateOne({ from_id: me.id, to_id: to },
      { $set: { type: "block", t: iso(now()) }, $setOnInsert: { from_id: me.id, to_id: to } }, { upsert: true });
    if (reason) await C("date_reports").insertOne({ id: newId(), from_id: me.id, about_id: to, reason, t: iso(now()) });
    res.json({ ok: true });
  });

  // The reported person's own side, asked for before any warning. One answer per request.
  api.post("/date/reply", async (req, res) => {
    const me = await player(req);
    const flag = await flagOf(me.id);
    if (!flag?.asked_at || flag.reply) fail(409, "Vastinetta ei juuri nyt pyydetä");
    const text = str(req.body, "text", { min: 1, max: 500 }).trim() || fail(422, "Tyhjä vastine");
    await C("date_flags").updateOne({ player_id: me.id }, { $set: { reply: text } });
    res.json({ ok: true });
  });

  const admin = async (req) => {
    const me = await current(req);
    if (!me.admin) fail(403, "Vain admin");
  };

  // Reports by reported person. The reporters' own words are shown here and nowhere else.
  api.get("/date/reports", async (req, res) => {
    await admin(req);
    const rows = await C("date_reports").find({}, NO_ID).sort({ t: -1 }).limit(500).toArray();
    const flags = await C("date_flags").find({}, NO_ID).toArray();
    const people = [];
    for (const id of new Set([...flags.map((f) => f.player_id), ...rows.map((r) => r.about_id)])) {
      const about = rows.filter((r) => r.about_id === id);
      const flag = flags.find((f) => f.player_id === id);
      const p = bot(id) || (await C("players").findOne({ id }, NO_ID));
      people.push({
        id, name: p?.name || "poistunut", ai: !!bot(id), count: reporters(about, flag),
        reasons: about.map((r) => r.reason).slice(0, 10),
        closed: !!flag?.closed, asked: !!flag?.asked_at, reply: flag?.reply || "",
        warning: warningOf(flag, now()), can_warn: canWarn(flag, now()),
      });
    }
    res.set("Cache-Control", "no-store").json({ people, needed: REPORTS_NEEDED, reasons: REASONS });
  });

  // ask: request the other side. warn: show the label. close: shut Pic&sel after one checked report. clear: undo.
  api.post("/date/flag", async (req, res) => {
    await admin(req);
    const id = str(req.body, "about_id", { min: 1, max: 64 });
    const action = req.body?.action;
    const [rows, flag] = await Promise.all([C("date_reports").find({ about_id: id }, NO_ID).toArray(), flagOf(id)]);
    if (!(await C("players").findOne({ id }, NO_ID))) fail(404, "Pelaajaa ei löydy");
    const decided = { asked_at: "", reply: "", decided_at: iso(now()) };
    let set;
    if (action === "ask") {
      if (reporters(rows, flag) < REPORTS_NEEDED) fail(409, `Tarvitaan ilmianto ${REPORTS_NEEDED} eri ihmiseltä`);
      if (flag?.asked_at) fail(409, "Vastine on jo pyydetty");
      if (!Object.hasOwn(REASONS, req.body?.category)) fail(422, "Valitse syy");
      set = { asked_at: iso(now()), reply: "", category: req.body.category };
    } else if (action === "warn") {
      if (!canWarn(flag, now())) fail(409, `Odota vastinetta tai ${REPLY_DAYS} päivää`);
      set = { ...decided, until: iso(warningEnd(now())) };
    } else if (action === "close") {
      if (!rows.length) fail(409, "Ei ilmiantoa");
      set = { ...decided, closed: true };
    } else if (action === "clear") {
      set = { ...decided, closed: false, until: "" };
    } else fail(422, "Tuntematon toiminto");
    await C("date_flags").updateOne({ player_id: id }, { $set: set, $setOnInsert: { player_id: id } }, { upsert: true });
    res.json({ ok: true });
  });
};
