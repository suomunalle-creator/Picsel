// Your room's pictures live in your own phone (the browser's own storage for this game). While you
// are at home, your phone lends them to the server so visitors can see them; when you leave, the
// server drops them. Lose this storage and the pictures are gone: you look after your own things.
const DB = "picsel";
const STORE = "room_pics";

const open = () => new Promise((resolve, reject) => {
  const r = indexedDB.open(DB, 1);
  r.onupgradeneeded = () => r.result.createObjectStore(STORE);
  r.onsuccess = () => resolve(r.result);
  r.onerror = () => reject(r.error);
});
let dbp = null;
const db = () => {
  if (!dbp) dbp = open().catch((e) => { dbp = null; throw e; });
  return dbp;
};
const run = async (mode, fn) => {
  const d = await db();
  return new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req?.result);
    tx.onerror = () => reject(tx.error);
  });
};

export const localPics = {
  get: (id) => run("readonly", (s) => s.get(id)).catch(() => undefined),
  put: async (id, img) => {
    // Ask the phone not to clear the game's storage on its own.
    navigator.storage?.persist?.().catch(() => {});
    return run("readwrite", (s) => s.put(img, id));
  },
  del: (id) => run("readwrite", (s) => s.delete(id)).catch(() => {}),
};

// Server picture (an address) to a data URL that can be kept in the phone.
export const fetchAsDataUrl = async (url) => {
  const r = await fetch(url, { credentials: "include" });
  if (!r.ok) return null;
  const b = await r.blob();
  return new Promise((resolve) => {
    const fr = new FileReader();
    fr.onload = () => resolve(fr.result);
    fr.onerror = () => resolve(null);
    fr.readAsDataURL(b);
  });
};
