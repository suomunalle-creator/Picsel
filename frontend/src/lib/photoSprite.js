// Turns a photo of a real thing (a flower pot, a chair...) into a black-and-white sprite for the
// pixel room. The player draws round the thing (PhotoCutout); the cut keeps the thing's own
// shape (lib/cutout.js). The sprite is the thing alone on a transparent square, standing on the
// square's bottom edge, in full greyscale with its tones stretched and a little sharpening, and
// a black outline round the shape like a console sprite. Returns PNG data URLs.
import { maskBounds } from "./cutout";

export const loadImage = (file) =>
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

// The photo at a working size: big enough to cut neatly and to shrink into a sprite, small
// enough to cut quickly on a phone.
const WORK_MAX = 420;
export const workImage = (img) => {
  const k = Math.min(1, WORK_MAX / Math.max(img.width, img.height));
  const w = Math.max(1, Math.round(img.width * k));
  const h = Math.max(1, Math.round(img.height * k));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const g = canvas.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, w, h);
  return { canvas, w, h, data: g.getImageData(0, 0, w, h) };
};

const MAX_LEN = 39000; // the server takes PNG data URLs up to 40 000 characters

// Three sizes a photographed thing is fitted into; bigger things get more pixels.
// Heights are in floor tiles; a tile is about two metres and a person (the stick figure) is
// FIGURE_H tall, so MAXI is person-sized, MIDI chair-sized and MINI bottle-sized.
export const FIGURE_H = 0.9;
export const ITEM_SIZES = {
  mini: { label: "MINI", px: 48, h: 0.17, hint: "haarukka, tulitikkuaski, olutpullo" },
  midi: { label: "MIDI", px: 72, h: 0.5, hint: "tuoli, ruukku, lamppu" },
  maxi: { label: "MAXI", px: 96, h: 0.93, hint: "kaappi, ovi, ihmisen kokoiset" },
};

const canvasOf = (w, h) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

// The cut thing alone (transparent elsewhere), cropped to its own box.
const cutOut = (work, mask) => {
  const box = maskBounds(mask, work.w, work.h);
  if (!box) throw new Error("Rajaa esine piirtämällä sen ympäri");
  const c = canvasOf(box.w, box.h);
  const g = c.getContext("2d");
  const out = g.createImageData(box.w, box.h);
  const src = work.data.data;
  for (let y = 0; y < box.h; y++) {
    for (let x = 0; x < box.w; x++) {
      const i = (box.y + y) * work.w + box.x + x;
      if (!mask[i]) continue;
      const o = (y * box.w + x) * 4;
      out.data[o] = src[i * 4];
      out.data[o + 1] = src[i * 4 + 1];
      out.data[o + 2] = src[i * 4 + 2];
      out.data[o + 3] = 255;
    }
  }
  g.putImageData(out, 0, 0);
  return c;
};

// Shrinks in halves first: one big jump loses detail and shimmers.
const shrink = (src, w, h) => {
  let cur = src;
  while (cur.width / 2 > w * 1.2 && cur.height / 2 > h * 1.2) {
    const half = canvasOf(Math.max(1, Math.round(cur.width / 2)), Math.max(1, Math.round(cur.height / 2)));
    const g = half.getContext("2d");
    g.imageSmoothingEnabled = true;
    g.imageSmoothingQuality = "high";
    g.drawImage(cur, 0, 0, half.width, half.height);
    cur = half;
  }
  return cur;
};

const spriteOf = (thing, SIZE) => {
  const k = (SIZE - 2) / Math.max(thing.width, thing.height); // 1 px left for the outline
  const dw = Math.max(1, Math.round(thing.width * k));
  const dh = Math.max(1, Math.round(thing.height * k));
  const c = canvasOf(SIZE, SIZE);
  const g = c.getContext("2d", { willReadFrequently: true });
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  // Standing on the bottom edge, in the middle: the room draws a thing from its foot.
  g.drawImage(shrink(thing, dw, dh), Math.floor((SIZE - dw) / 2), SIZE - 1 - dh, dw, dh);
  const im = g.getImageData(0, 0, SIZE, SIZE);
  const d = im.data;
  const n = SIZE * SIZE;
  const solid = new Uint8Array(n);
  const lum = new Float32Array(n);
  const hist = new Uint32Array(256);
  let count = 0;
  for (let k2 = 0; k2 < n; k2++) {
    const p = k2 * 4;
    if (d[p + 3] < 128) continue;
    solid[k2] = 1;
    const v = 0.2126 * d[p] + 0.7152 * d[p + 1] + 0.0722 * d[p + 2];
    lum[k2] = v;
    hist[Math.round(v)]++;
    count++;
  }
  // Levels: a dim or washed-out photo is stretched to a full range of greys, a good one is left
  // as it is. The darkest grey stays well off black, so the black outline always shows.
  const pct = (q) => {
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= q * count) return v;
    }
    return 255;
  };
  const lo = pct(0.02);
  const hi = pct(0.98);
  const span = hi - lo;
  const toLo = Math.max(56, Math.min(100, lo));
  const toHi = Math.max(225, Math.min(250, hi));
  const tone = (v) => (span < 16 ? v : toLo + ((v - lo) / span) * (toHi - toLo));
  const at = (x, y) => y * SIZE + x;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = at(x, y);
      const p = i * 4;
      if (!solid[i]) {
        d[p] = d[p + 1] = d[p + 2] = d[p + 3] = 0;
        continue;
      }
      // A little unsharp masking against the solid neighbours: small sprites lose edges.
      let sum = 0;
      let m = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          const yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= SIZE || yy >= SIZE || !solid[at(xx, yy)]) continue;
          sum += lum[at(xx, yy)];
          m++;
        }
      }
      const sharp = lum[i] + 0.6 * (lum[i] - sum / m);
      const v = Math.round(Math.max(48, Math.min(252, tone(sharp))));
      d[p] = d[p + 1] = d[p + 2] = v;
      d[p + 3] = 255;
    }
  }
  // Outline: empty pixels touching the shape become black.
  const ink = [];
  const isSolid = (x, y) => x >= 0 && y >= 0 && x < SIZE && y < SIZE && solid[at(x, y)];
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      if (!solid[at(x, y)] && (isSolid(x + 1, y) || isSolid(x - 1, y) || isSolid(x, y + 1) || isSolid(x, y - 1))) ink.push(at(x, y) * 4);
    }
  }
  for (const p of ink) {
    d[p] = d[p + 1] = d[p + 2] = 0;
    d[p + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL("image/png");
};

const fit = (thing, px) => {
  for (let size = px; size >= 24; size -= 8) {
    const url = spriteOf(thing, size);
    if (url.length <= MAX_LEN) return url;
  }
  throw new Error("Kuva on liian kirjava, kokeile toista");
};

// All three sizes at once, so switching size in the photo mode is instant.
export const cutSprites = (work, mask) => {
  const thing = cutOut(work, mask);
  return Object.fromEntries(Object.entries(ITEM_SIZES).map(([k, v]) => [k, fit(thing, v.px)]));
};
