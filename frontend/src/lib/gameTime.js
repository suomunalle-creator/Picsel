// Picsel calendar: 13 months x 28 days = 364-day year. A game day is a real day, but the clock
// runs 12 hours apart from Helsinki time: game noon is real midnight (and game midnight real noon).
// Year 1, month 1, day 1 started at game midnight = 2026-12-13 12:00 Helsinki.
const DAY = 86400000;
const EPOCH = Date.UTC(2026, 11, 14); // game-local midnight that starts day 1
export const MONTHS = 13;
export const MONTH_DAYS = 28;

const helsinkiLocalMs = (ms) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Helsinki", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
};

export const gameTime = (ms = Date.now()) => {
  const local = helsinkiLocalMs(ms) + 12 * 3600000;
  const d = Math.max(0, Math.floor((local - EPOCH) / DAY));
  const doy = d % (MONTHS * MONTH_DAYS);
  const t = new Date(local);
  const hour = t.getUTCHours();
  return {
    year: Math.floor(d / (MONTHS * MONTH_DAYS)) + 1,
    month: Math.floor(doy / MONTH_DAYS) + 1,
    day: (doy % MONTH_DAYS) + 1,
    hour,
    minute: t.getUTCMinutes(),
    daylight: hour >= 6 && hour < 18,
  };
};

// Real Helsinki date (YYYY-MM-DD) whose noon starts the given game day.
export const realDateOf = (year, month, day) => {
  const idx = (year - 1) * MONTHS * MONTH_DAYS + (month - 1) * MONTH_DAYS + (day - 1);
  return new Date(Date.UTC(2026, 11, 13) + idx * DAY).toISOString().slice(0, 10);
};
