// Pure arithmetic of the consumption meter.

// Days until the storage limit at the recent growth. null = no limit set, or not growing.
export const daysLeft = (limit, used, perDay) => (limit > 0 && perDay > 0 ? Math.max(0, Math.floor((limit - used) / perDay)) : null);

// Growth per day from the oldest sample to now; needs at least a day of history.
export const growthPerDay = (oldest, nowBytes, nowMs) => {
  if (!oldest) return null;
  const days = (nowMs - oldest.ms) / 86400000;
  return days >= 1 ? (nowBytes - oldest.bytes) / days : null;
};

// Hours until today's quota runs out at today's average pace. null = no limit, no use yet,
// or it lasts past the reset.
export const hoursLeft = (limit, used, hoursGone) => {
  if (!(limit > 0)) return null;
  if (used >= limit) return 0;
  if (used <= 0) return null;
  const h = ((limit - used) * Math.max(hoursGone, 1)) / used;
  return h < 24 - hoursGone ? Math.round(h * 10) / 10 : null;
};
