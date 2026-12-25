// Shared screens: invite a house by its register code; after it accepts, both see the same lines.
// Sharing a screen gives no right to build in another cube.
import { cleanCode, newCode, GROUP_MAX, INVITE_DAYS, LINES, TEXT_MAX } from "./group-rules.js";

export const GROUP_INDEXES = {
  players: [[{ house_code: 1 }, { name: "house_code", unique: true, partialFilterExpression: { house_code: { $type: "string" } } }]],
  screen_groups: [[{ id: 1 }, { name: "id", unique: true }], [{ members: 1 }, { name: "members" }]],
  screen_invites: [[{ to_id: 1, from_id: 1 }, { name: "pair", unique: true }], [{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
};

const nameOf = (p) => p?.pixel_name || p?.name || "?";

// Every house gets its code the first time it is needed.
export const houseCode = async (C, player) => {
  if (player.house_code) return player.house_code;
  for (let i = 0; i < 8; i++) {
    try {
      await C("players").updateOne({ id: player.id, house_code: { $exists: false } }, { $set: { house_code: newCode() } });
      const saved = await C("players").findOne({ id: player.id });
      if (saved?.house_code) return saved.house_code;
    } catch (e) {
      if (e?.code !== 11000) throw e;
    }
  }
  return "";
};

// Houses that were there before the lottery get their codes at startup.
export const drawMissingCodes = async (C) => {
  for (const p of await C("players").find({ house_code: { $exists: false } }).toArray()) await houseCode(C, p);
};

export const leaveGroup = async (C, pid) => {
  await C("screen_invites").deleteMany({ $or: [{ from_id: pid }, { to_id: pid }] });
  const g = await C("screen_groups").findOne({ members: pid });
  if (!g) return;
  await C("screen_groups").updateOne({ id: g.id }, { $pull: { members: pid } });
  // A group of one is no group.
  await C("screen_groups").deleteOne({ id: g.id, "members.1": { $exists: false } });
};

export const mountGroup = (api, { C, current, fail, newId, now, rateLimit }) => {
  const player = async (req) => {
    const me = await current(req);
    if (me.guest_until || me.pending) fail(403, "Ryhmänäyttö vaatii rekisteröidyn talon");
    return me;
  };
  const namesOf = async (ids) => {
    const rows = await C("players").find({ id: { $in: ids } }).toArray();
    return Object.fromEntries(rows.map((p) => [p.id, nameOf(p)]));
  };

  api.get("/group", async (req, res) => {
    const me = await current(req);
    const code = await houseCode(C, me);
    const g = await C("screen_groups").findOne({ members: me.id });
    const invites = await C("screen_invites").find({ to_id: me.id, expire_at: { $gt: now() } }).limit(10).toArray();
    const names = await namesOf([...(g?.members || []), ...invites.map((i) => i.from_id)]);
    res.set("Cache-Control", "no-store").json({
      code,
      members: (g?.members || []).map((id) => ({ id, name: names[id] || "?", me: id === me.id })),
      lines: (g?.lines || []).map((l) => ({ name: l.name, text: l.text })),
      invites: invites.map((i) => ({ from_id: i.from_id, name: names[i.from_id] || "?" })),
    });
  });

  api.post("/group/invite", async (req, res) => {
    const me = await player(req);
    await rateLimit(req, "group_invite", 20);
    const code = cleanCode(req.body?.code);
    if (!code) fail(422, "Tunnus on muotoa ABC-123");
    const to = await C("players").findOne({ house_code: code });
    if (!to || to.guest_until || to.pending) fail(404, "Tunnuksella ei löydy taloa");
    if (to.id === me.id) fail(422, "Se on oma tunnuksesi");
    const g = await C("screen_groups").findOne({ members: me.id });
    if (g?.members.includes(to.id)) fail(409, "Talo on jo ryhmässäsi");
    if (g && g.members.length >= GROUP_MAX) fail(409, `Ryhmään mahtuu ${GROUP_MAX} taloa`);
    await C("screen_invites").updateOne({ to_id: to.id, from_id: me.id },
      { $set: { expire_at: new Date(now().getTime() + INVITE_DAYS * 86400000) } }, { upsert: true });
    res.json({ name: nameOf(to) });
  });

  api.post("/group/respond", async (req, res) => {
    const me = await player(req);
    const invite = { to_id: me.id, from_id: String(req.body?.from_id || "") };
    if (!(await C("screen_invites").findOne({ ...invite, expire_at: { $gt: now() } }))) fail(404, "Kutsu ei ole enää voimassa");
    if (req.body?.accept === true) {
      if (await C("screen_groups").findOne({ members: me.id })) fail(409, "Poistu ensin nykyisestä ryhmästä");
      const theirs = await C("screen_groups").findOne({ members: invite.from_id });
      if (!theirs) {
        await C("screen_groups").insertOne({ id: newId(), members: [invite.from_id, me.id], lines: [] });
      } else {
        // The size check is part of the update, so two accepts cannot both take the last place.
        const r = await C("screen_groups").updateOne({ id: theirs.id, [`members.${GROUP_MAX - 1}`]: { $exists: false } },
          { $push: { members: me.id } });
        if (!r.modifiedCount) fail(409, "Ryhmä on täynnä");
      }
    }
    await C("screen_invites").deleteOne(invite);
    res.json({ ok: true });
  });

  api.post("/group/say", async (req, res) => {
    const me = await player(req);
    await rateLimit(req, "group_say", 600);
    const text = String(req.body?.text || "").replace(/\s+/g, " ").trim().slice(0, TEXT_MAX);
    if (!text) fail(422, "Tyhjä rivi");
    const r = await C("screen_groups").updateOne({ members: me.id },
      { $push: { lines: { $each: [{ name: nameOf(me), text }], $slice: -LINES } } });
    if (!r.modifiedCount) fail(409, "Et ole ryhmässä");
    res.json({ ok: true });
  });

  api.post("/group/leave", async (req, res) => {
    const me = await current(req);
    await leaveGroup(C, me.id);
    res.json({ ok: true });
  });
};
