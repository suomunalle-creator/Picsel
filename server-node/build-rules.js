// Pure rules of the building console: what a player may build in their own cube.
export const KINDS = ["seina", "hylly", "poyta", "ovi", "valo"];
export const COLORS = 6;
export const MAX_PARTS = 64; // one thing per floor tile of an 8 x 8 room
export const HISTORY = 20; // earlier saves kept, newest last

const int = (v, max) => Number.isInteger(v) && v >= 0 && v < max;

// The whole layout as sent by the app: returns a clean copy, or null if anything is off.
export const cleanBuild = (parts, tiles) => {
  if (!Array.isArray(parts) || parts.length > MAX_PARTS) return null;
  const taken = new Set();
  const out = [];
  for (const p of parts) {
    if (!p || !KINDS.includes(p.kind) || !int(p.x, tiles) || !int(p.z, tiles) || !int(p.rot, 4) || !int(p.color, COLORS)) return null;
    const key = `${p.x}-${p.z}`;
    if (taken.has(key)) return null;
    taken.add(key);
    out.push({ kind: p.kind, x: p.x, z: p.z, rot: p.rot, color: p.color });
  }
  return out;
};
