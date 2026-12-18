// Digging in the koppi (the booth in the corner of your own pixel).
//
// - You dig only while standing in your own koppi: the server checks where you are.
// - One usable minipicsel takes SEC_PER_PIECE seconds; one full koppi a day (DAILY_CAP).
// - What is dug is TUNNEL_FACTOR times the usable material: the rest is payment, waste and
//   by-product that vanishes in the digging. The tunnel is that whole volume.
// - No pic is paid for digging yet (not decided). Material is only counted.
// - Like mining, the app only says "I am here" (POST /api/dig); calling more often earns nothing.
export const SEC_PER_PIECE = 2.7;
export const DAILY_CAP = 31850; // usable minipicsels a day: one full koppi
export const TUNNEL_FACTOR = 2.55;
const MAX_GAP_SEC = 90;
const MIN_GAP_SEC = 5;

// What a stretch of time in the koppi earns. `room` is what is left of today's cap.
export const accrueDig = ({ elapsedSec, carry, room }) => {
  const exact = Math.min(Math.max(elapsedSec, 0), MAX_GAP_SEC) / SEC_PER_PIECE + carry;
  let pieces = Math.floor(exact);
  let rest = exact - pieces;
  if (elapsedSec <= 0) return { pieces: 0, carry };
  if (pieces >= room) {
    pieces = Math.max(0, room);
    rest = 0;
  }
  return { pieces, carry: rest };
};

// The rules the concierge reads out when it lends the pickaxe.
export const RULES = [
  "Pikselisi on kotisi, ja paikka maksaa 1 pic päivässä pankille (Kirstu).",
  "Maksua voi olla edellä tai jäljessä enintään 27 päivää.",
  "Jos maksu on yli 27 päivää myöhässä, paikkasi siirtyy pankille ennallaan ja menee käyttökieltoon, kunnes joku maksaa vuokran.",
  "Louhit kopissa hakulla: yksi minipicsel kestää 2,7 sekuntia, ja päivässä saa louhia yhden täyden kopin.",
  "Pikseli kasvaa vain louhimalla ja viemällä materiaali katolle. Louhinta jättää myös tunnelia.",
  "Jokainen omistaa itse louhimansa ja rakentamansa.",
  "Pankki ottaa kaupoista 7 %. Pic on pelipistettä eikä sillä ole rahallista arvoa.",
];

// The pickaxe is lent for free, on one condition: you have read the rules.
export const canBorrow = ({ read } = {}) => read === true;

export const canDig = ({ hasPickaxe, inKoppi }) => {
  if (!hasPickaxe) return { ok: false, reason: "pickaxe" };
  if (!inKoppi) return { ok: false, reason: "koppi" };
  return { ok: true };
};

export const tunnelOf = (pieces) => Math.round(pieces * TUNNEL_FACTOR);

export const mountDig = (api, { C, current, fail, rateLimit, now, iso, helsinkiParts, pad2, inOwnKoppi }) => {
  const dayKey = (t) => {
    const p = helsinkiParts(t);
    return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
  };
  const view = (me, active) => {
    const used = me.dig_day?.d === dayKey(now()) ? me.dig_day.n : 0;
    return { material: me.dug_total || 0, tunnel: tunnelOf(me.dug_total || 0), today: used, daily_cap: DAILY_CAP, in_koppi: active, has_pickaxe: !!me.pickaxe_at };
  };

  api.get("/dig", async (req, res) => {
    const me = await current(req);
    res.set("Cache-Control", "no-store").json(view(me, await inOwnKoppi(me)));
  });

  // The concierge's rules and whether I already have the pickaxe.
  api.get("/rules", async (req, res) => {
    const me = await current(req);
    res.set("Cache-Control", "no-store").json({ rules: RULES, has_pickaxe: !!me.pickaxe_at });
  });

  // Borrow the pickaxe: free, once, after reading the rules (the app sends read: true when the player confirms).
  api.post("/pickaxe/borrow", async (req, res) => {
    const me = await current(req);
    if (!canBorrow({ read: req.body?.read })) fail(422, "Lue säännöt ensin");
    if (!me.pickaxe_at) await C("players").updateOne({ id: me.id, pickaxe_at: { $exists: false } }, { $set: { pickaxe_at: iso(now()) } });
    res.json({ has_pickaxe: true });
  });

  // "I am here, in my koppi": the server pays for the time since the last call.
  api.post("/dig", async (req, res) => {
    const me = await current(req);
    await rateLimit(req, "dig", 240);
    const can = canDig({ hasPickaxe: !!me.pickaxe_at, inKoppi: await inOwnKoppi(me) });
    if (!can.ok) fail(can.reason === "pickaxe" ? 403 : 409, can.reason === "pickaxe" ? "Lainaa hakku conciergelta" : "Mene oman pikselisi koppiin louhimaan");
    const t = now();
    const today = dayKey(t);
    const prev = me.dig_at || null;
    const used = me.dig_day?.d === today ? me.dig_day.n : 0;
    let pieces = 0;
    let carry = me.dig_carry || 0;
    if (prev) {
      const elapsed = (t - new Date(prev)) / 1000;
      if (elapsed < MIN_GAP_SEC) return res.json(view(me, true));
      ({ pieces, carry } = accrueDig({ elapsedSec: elapsed, carry, room: DAILY_CAP - used }));
    }
    // The old dig_at is part of the filter: two calls at once cannot both be paid for the same time.
    const r = await C("players").findOneAndUpdate(
      { id: me.id, dig_at: prev },
      { $set: { dig_at: iso(t), dig_carry: carry, dig_day: { d: today, n: used + pieces } }, ...(pieces ? { $inc: { dug_total: pieces } } : {}) },
      { returnDocument: "after", projection: { _id: 0 } },
    );
    res.json(view(r || me, true));
  });
};
