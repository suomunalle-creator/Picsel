// The consumption meter the Concierge shows: AI requests today, database size and server memory,
// with an estimate of when a limit is reached.
//
// - AI requests are counted by the game itself (each call to the model, fallbacks included).
//   The day is the UTC day; the provider's own reset may be at another time.
// - Limits are only what is set in the environment: CONCIERGE_DAILY_LIMIT (requests) and
//   DB_LIMIT_MB. Without a limit the meter shows use only and makes no estimate.
import { daysLeft, growthPerDay, hoursLeft } from "./meter-rules.js";

const limit = (key) => {
  const v = Number(process.env[key]);
  return Number.isFinite(v) && v > 0 ? v : null;
};
const dayOf = (t) => t.toISOString().slice(0, 10);

export const countAi = (C, t) => C("usage").updateOne({ _id: dayOf(t) }, { $inc: { ai: 1 } }, { upsert: true });

export const mountMeter = (api, { C, current, now, dbStats }) => {
  api.get("/meter", async (req, res) => {
    await current(req);
    const t = now();
    const today = dayOf(t);
    const ai = (await C("usage").findOne({ _id: today }))?.ai || 0;
    let db = null;
    try {
      const s = await dbStats();
      const bytes = s.dataSize + s.indexSize;
      // One size sample a day; growth is measured from the oldest one of the last two weeks.
      await C("usage").updateOne({ _id: today }, { $min: { db_ms: t.getTime() }, $set: { db_last: bytes } }, { upsert: true });
      await C("usage").updateOne({ _id: today, db_bytes: { $exists: false } }, { $set: { db_bytes: bytes } });
      const since = dayOf(new Date(t.getTime() - 14 * 86400000));
      const [first] = await C("usage").find({ _id: { $gte: since }, db_bytes: { $exists: true } }).sort({ _id: 1 }).limit(1).toArray();
      const perDay = growthPerDay(first && { ms: first.db_ms, bytes: first.db_bytes }, bytes, t.getTime());
      const mb = limit("DB_LIMIT_MB");
      db = { bytes, limit: mb && mb * 1048576, per_day: perDay, days_left: daysLeft(mb && mb * 1048576, bytes, perDay) };
    } catch (e) {
      console.warn(`meter: ${e.message}`);
    }
    const max = limit("CONCIERGE_DAILY_LIMIT");
    const hoursGone = (t.getTime() - Date.parse(`${today}T00:00:00Z`)) / 3600000;
    res.set("Cache-Control", "no-store").json({
      ai: { used: ai, limit: max, hours_left: hoursLeft(max, ai, hoursGone) },
      db,
      memory: process.memoryUsage().rss,
    });
  });
};
