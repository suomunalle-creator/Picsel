// The pic economy: mining, boxes (laatikot) and the Kirstu.
//
// - Every player has a box: players.pic, counted in units (1 pic = UNIT units, so 7 % of whole
//   pics is exact).
// - Mining is time-based and done by the server: the app only says "I am here" (POST /api/mine).
//   One pic a minute while the app is open, a daily cap, and the rate halves every time the
//   whole game has mined another PIC_HALVING_EVERY pics. Calling it more often earns nothing.
// - Every payment between players goes through the Kirstu: the sender pays the whole amount,
//   the Kirstu keeps PIC_FEE_PERCENT (7 %) and the rest goes to the receiver. The Kirstu only
//   collects; nothing ever leaves it. Its balance is public.
// - Pic is game points with no money value; it cannot be bought, sold for money or paid out.
//
// The settings can be changed with environment variables (no new version needed):
//   PIC_RATE (pic per minute, 1), PIC_DAILY_CAP (500), PIC_FEE_PERCENT (7),
//   PIC_HALVING_EVERY (pics mined by everyone between halvings, 1000000).
import { newId } from "./lib.js";

export const UNIT = 100;
const MAX_GAP_SEC = 90; // time between two "I am here" calls that still counts (a missed call or two)
const MIN_GAP_SEC = 5; // calls closer than this change nothing
const MAX_PAY = 1_000_000;

const envNum = (key, def) => {
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v >= 0 ? v : def;
};

export const picConfig = () => ({
  rate: Math.round(envNum("PIC_RATE", 1) * UNIT), // units per minute at the start
  dailyCap: Math.round(envNum("PIC_DAILY_CAP", 500) * UNIT),
  feePct: Math.min(100, envNum("PIC_FEE_PERCENT", 7)),
  halvingEvery: Math.round(envNum("PIC_HALVING_EVERY", 1_000_000) * UNIT),
});

// Units per minute for a game that has mined `minted` units so far.
export const rateAt = (minted, cfg) => {
  if (cfg.rate <= 0) return 0;
  const halvings = cfg.halvingEvery > 0 ? Math.floor(minted / cfg.halvingEvery) : 0;
  return Math.max(1, Math.floor(cfg.rate / 2 ** Math.min(halvings, 60)));
};

// What a stretch of time earns. `room` is what is left of today's cap; at the cap nothing is saved up.
export const accrue = ({ elapsedSec, carry, rate, room }) => {
  const exact = (Math.min(Math.max(elapsedSec, 0), MAX_GAP_SEC) / 60) * rate + carry;
  let units = Math.floor(exact);
  let rest = exact - units;
  if (units >= room) {
    units = Math.max(0, room);
    rest = 0;
  }
  return { units, carry: rest };
};

export const feeOf = (units, pct) => Math.round((units * pct) / 100);

const pics = (units) => units / UNIT;

// One way to move pic between boxes, used by payments and by pile join prices: the sender
// gives the whole amount, the Kirstu keeps its share, the receiver gets the rest.
export const createPayments = ({ C, iso, now }) => ({
  async pay({ fromId, toId, units, kind = "pay", ref = null }) {
    const fee = feeOf(units, picConfig().feePct);
    const net = units - fee;
    // The debit only goes through if the box holds enough; two payments at once cannot overdraw it.
    const debit = await C("players").updateOne({ id: fromId, pic: { $gte: units } }, { $inc: { pic: -units } });
    if (!debit.modifiedCount) return { ok: false, reason: "funds" };
    const credit = await C("players").updateOne({ id: toId }, { $inc: { pic: net } });
    if (!credit.matchedCount) {
      await C("players").updateOne({ id: fromId }, { $inc: { pic: units } }); // the receiver vanished: give it back
      return { ok: false, reason: "gone" };
    }
    await C("pic_kirstu").updateOne({ _id: "kirstu" }, { $inc: { fees: fee, volume: units, trades: 1 } }, { upsert: true });
    await C("pic_ledger").insertOne({ id: newId(), t: iso(now()), kind, from: fromId, to: toId, gross: units, fee, net, ...(ref ? { ref } : {}) });
    return { ok: true, gross: units, fee, net };
  },
});

export const mountPic = (api, { C, current, fail, str, int, now, iso, rateLimit, helsinkiParts, pad2, NO_ID, payments }) => {
  const dayKey = (t) => {
    const p = helsinkiParts(t);
    return `${p.y}-${pad2(p.m)}-${pad2(p.d)}`;
  };
  // The document is created by whichever of mining or paying happens first, so fill in what is missing.
  const kirstu = async () => ({ minted: 0, fees: 0, volume: 0, trades: 0, ...(await C("pic_kirstu").findOne({ _id: "kirstu" })) });

  const boxView = async (me, k) => {
    const cfg = picConfig();
    k = k || (await kirstu());
    const used = me.mine_day?.d === dayKey(now()) ? me.mine_day.n : 0;
    return {
      pic: pics(me.pic || 0),
      mined_total: pics(me.mined_total || 0),
      today: pics(used),
      daily_cap: pics(cfg.dailyCap),
      rate: pics(rateAt(k.minted, cfg)),
      fee_percent: cfg.feePct,
    };
  };

  // "I am here": the server pays for the time since the last call.
  api.post("/mine", async (req, res) => {
    const me = await current(req);
    const cfg = picConfig();
    const t = now();
    const today = dayKey(t);
    const k = await kirstu();
    const prev = me.mine_at || null;
    const used = me.mine_day?.d === today ? me.mine_day.n : 0;
    let units = 0;
    let carry = me.mine_carry || 0;
    if (prev) {
      const elapsed = (t - new Date(prev)) / 1000;
      if (elapsed < MIN_GAP_SEC) return res.json(await boxView(me, k));
      ({ units, carry } = accrue({ elapsedSec: elapsed, carry, rate: rateAt(k.minted, cfg), room: cfg.dailyCap - used }));
    }
    // The old mine_at is part of the filter: two calls at once cannot both be paid for the same time.
    const r = await C("players").findOneAndUpdate(
      { id: me.id, mine_at: prev },
      { $set: { mine_at: iso(t), mine_carry: carry, mine_day: { d: today, n: used + units } }, ...(units ? { $inc: { pic: units, mined_total: units } } : {}) },
      { returnDocument: "after", projection: { _id: 0 } },
    );
    if (!r) return res.json(await boxView((await C("players").findOne({ id: me.id }, NO_ID)) || me, k));
    if (units) await C("pic_kirstu").updateOne({ _id: "kirstu" }, { $inc: { minted: units } }, { upsert: true });
    return res.json(await boxView(r, units ? { ...k, minted: k.minted + units } : k));
  });

  api.get("/box", async (req, res) => {
    const me = await current(req);
    res.json({ ...(await boxView(me)), mining_since: me.mine_at || null });
  });

  // Pay another player: the sender gives the whole amount, the Kirstu keeps its share.
  api.post("/pic/pay", async (req, res) => {
    const me = await current(req);
    const toId = str(req.body, "to_id", { min: 1, max: 64 });
    const amount = int(req.body, "amount", { min: 1, maxExcl: MAX_PAY + 1 });
    if (toId === me.id) fail(400, "Et voi maksaa itsellesi");
    await rateLimit(req, "pay", 120);
    const to = await C("players").findOne({ id: toId, pending: { $ne: true } }, { projection: { _id: 0, id: 1 } });
    if (!to) fail(404, "Pikseliä ei löydy");
    const gross = amount * UNIT;
    const r = await payments.pay({ fromId: me.id, toId, units: gross });
    if (!r.ok) fail(r.reason === "funds" ? 402 : 404, r.reason === "funds" ? "Picit eivät riitä" : "Pikseliä ei löydy");
    res.json({ ok: true, sent: pics(r.gross), fee: pics(r.fee), received: pics(r.net), box: await boxView({ ...me, pic: (me.pic || 0) - gross }) });
  });

  // My own payments, newest first.
  api.get("/pic/log", async (req, res) => {
    const me = await current(req);
    const rows = await C("pic_ledger").find({ $or: [{ from: me.id }, { to: me.id }] }, NO_ID).sort({ t: -1 }).limit(30).toArray();
    res.json(rows.map((r) => ({ t: r.t, kind: r.kind, dir: r.from === me.id ? "out" : "in", amount: pics(r.from === me.id ? r.gross : r.net), fee: pics(r.fee) })));
  });

  // The Kirstu is public: how much it holds, and the rules everyone plays by. No names.
  api.get("/kirstu", async (req, res) => {
    const cfg = picConfig();
    const k = await kirstu();
    const recent = await C("pic_ledger").find({ kind: { $in: ["pay", "join", "stack"] } }, { projection: { _id: 0, t: 1, gross: 1, fee: 1 } }).sort({ t: -1 }).limit(20).toArray();
    const next = cfg.halvingEvery > 0 ? (Math.floor(k.minted / cfg.halvingEvery) + 1) * cfg.halvingEvery : null;
    res.set("Cache-Control", "no-store").json({
      balance: pics(k.fees),
      minted: pics(k.minted),
      trades: k.trades || 0,
      volume: pics(k.volume || 0),
      fee_percent: cfg.feePct,
      rate: pics(rateAt(k.minted, cfg)),
      daily_cap: pics(cfg.dailyCap),
      next_halving_at: next === null ? null : pics(next),
      recent: recent.map((r) => ({ t: r.t, amount: pics(r.gross), fee: pics(r.fee) })),
    });
  });
};

export const PIC_INDEXES = {
  pic_ledger: [
    [{ from: 1, t: -1 }, { name: "from_time" }],
    [{ to: 1, t: -1 }, { name: "to_time" }],
    [{ kind: 1, t: -1 }, { name: "kind_time" }],
  ],
};
