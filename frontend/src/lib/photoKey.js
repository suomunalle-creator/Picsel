// The photo key: the entry gift's original photo stays in the player's phone, and showing the
// same photo again proves who they are. The browser turns the whole photo into a short
// fingerprint (difference hash + average hash of a tiny greyscale copy, 128 bits as hex).
// The same picture still matches after the phone re-saves, resizes or recompresses it; a
// different photo, even of the same thing, does not. Only the fingerprint goes to the server.

const loadImage = (file) =>
  new Promise((ok, fail) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      ok(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      fail(new Error("Kuvaa ei voitu lukea"));
    };
    img.src = url;
  });

const grey = (img, w, h) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const out = [];
  for (let i = 0; i < d.length; i += 4) out.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
  return out;
};

const toHex = (bits) => {
  let s = "";
  for (let i = 0; i < bits.length; i += 4) s += ((bits[i] << 3) | (bits[i + 1] << 2) | (bits[i + 2] << 1) | bits[i + 3]).toString(16);
  return s;
};

export const photoKey = async (file) => {
  const img = await loadImage(file);
  // Difference hash: is each pixel brighter than its right neighbour (9 x 8 -> 64 bits).
  const g9 = grey(img, 9, 8);
  const dbits = [];
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) dbits.push(g9[y * 9 + x] > g9[y * 9 + x + 1] ? 1 : 0);
  // Average hash: is each pixel brighter than the mean (8 x 8 -> 64 bits).
  const g8 = grey(img, 8, 8);
  const mean = g8.reduce((a, b) => a + b, 0) / g8.length;
  const abits = g8.map((v) => (v > mean ? 1 : 0));
  return toHex([...dbits, ...abits]);
};
