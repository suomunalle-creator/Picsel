// Cutting a thing out of a photo so it keeps its own shape. The player draws round the thing with
// a finger (the lasso); the cut then snaps to the thing's own edges inside that line:
// - everything outside the lasso is background;
// - colours just outside the line teach what the background looks like, the middle of the lasso
//   what the thing looks like (a few k-means colours each);
// - from those seeds, regions grow pixel by pixel (cheapest first), where crossing a strong edge
//   or entering a pixel that looks like the other side is expensive (seeded region growing);
// - small specks are dropped and small holes filled.
// If the snapping finds next to nothing, the lasso itself is the cut.
// Pure functions on RGBA arrays (no DOM), so they run in tests too.

const FG = 1;
const BG = 2;

// Lasso -> mask (1 inside), even-odd fill at pixel centres. points: [[x, y], ...] in pixels.
export const polygonMask = (points, w, h) => {
  const mask = new Uint8Array(w * h);
  const n = points.length;
  if (n < 3) return mask;
  const xs = [];
  for (let y = 0; y < h; y++) {
    const cy = y + 0.5;
    xs.length = 0;
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [xi, yi] = points[i];
      const [xj, yj] = points[j];
      if ((yi > cy) !== (yj > cy)) xs.push(xi + ((cy - yi) / (yj - yi)) * (xj - xi));
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const from = Math.max(0, Math.ceil(xs[k] - 0.5));
      const to = Math.min(w - 1, Math.floor(xs[k + 1] - 0.5));
      for (let x = from; x <= to; x++) mask[y * w + x] = 1;
    }
  }
  return mask;
};

export const countOn = (mask) => {
  let c = 0;
  for (let i = 0; i < mask.length; i++) c += mask[i] ? 1 : 0;
  return c;
};

// Chamfer distance of every `on` pixel to the nearest pixel that is off. `edge` is the distance
// value of the world outside the image (0: the frame counts as off; Infinity: it does not).
const R2 = Math.SQRT2;
const distanceIn = (on, w, h, edge) => {
  const d = new Float32Array(w * h);
  for (let i = 0; i < d.length; i++) d[i] = on[i] ? Infinity : 0;
  const get = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? edge : d[y * w + x]);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], get(x - 1, y) + 1, get(x, y - 1) + 1, get(x - 1, y - 1) + R2, get(x + 1, y - 1) + R2);
    }
  }
  for (let y = h - 1; y >= 0; y--) {
    for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x;
      if (!d[i]) continue;
      d[i] = Math.min(d[i], get(x + 1, y) + 1, get(x, y + 1) + 1, get(x + 1, y + 1) + R2, get(x - 1, y + 1) + R2);
    }
  }
  return d;
};

// A few representative colours of a set of pixels (k-means, deterministic start), each with its
// share of the pixels and spread: [{ c: [r, g, b], share, v }] (v = mean squared distance).
const kmeans = (rgba, idx, k, iters = 8) => {
  const m = idx.length;
  if (!m) return [];
  const lum = (i) => rgba[i * 4] * 0.3 + rgba[i * 4 + 1] * 0.59 + rgba[i * 4 + 2] * 0.11;
  const sorted = [...idx].sort((a, b) => lum(a) - lum(b));
  const kk = Math.min(k, m);
  let centers = Array.from({ length: kk }, (_, c) => {
    const i = sorted[Math.floor(((c + 0.5) / kk) * m)];
    return [rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]];
  });
  let counts = [];
  for (let it = 0; it < iters; it++) {
    const sum = centers.map(() => [0, 0, 0, 0, 0]);
    for (const i of idx) {
      const r = rgba[i * 4];
      const g = rgba[i * 4 + 1];
      const b = rgba[i * 4 + 2];
      let best = 0;
      let bd = Infinity;
      for (let c = 0; c < centers.length; c++) {
        const dr = r - centers[c][0];
        const dg = g - centers[c][1];
        const db = b - centers[c][2];
        const dd = dr * dr + dg * dg + db * db;
        if (dd < bd) {
          bd = dd;
          best = c;
        }
      }
      const s = sum[best];
      s[0] += r;
      s[1] += g;
      s[2] += b;
      s[3] += 1;
      s[4] += bd;
    }
    centers = centers.map((c, j) => (sum[j][3] ? [sum[j][0] / sum[j][3], sum[j][1] / sum[j][3], sum[j][2] / sum[j][3]] : c));
    counts = sum.map((s) => [s[3], s[3] ? s[4] / s[3] : 0]);
  }
  return centers.map((c, j) => ({ c, share: counts[j][0] / m, v: counts[j][1] })).filter((x) => x.share > 0);
};

// Colour model of one side: a small mixture of round Gaussians, one per k-means colour. Returns
// the log of how likely the colour (r, g, b) is on that side.
const model = (clusters) => clusters.map(({ c, share, v }) => {
  const s2 = Math.max(v / 3, 36) + 16; // per channel, never too sharp (noise, compression)
  return { c, s2, w: Math.log(share) - 1.5 * Math.log(2 * Math.PI * s2) };
});
const logLikely = (m, r, g, b) => {
  let best = -Infinity;
  let sum = 0;
  const terms = m.map(({ c, s2, w }) => w - ((r - c[0]) ** 2 + (g - c[1]) ** 2 + (b - c[2]) ** 2) / (2 * s2));
  for (const t of terms) if (t > best) best = t;
  for (const t of terms) sum += Math.exp(t - best);
  return best + Math.log(sum);
};

// Every `step`-th index, so samples stay a few thousand pixels at most.
const thin = (idx, most) => {
  if (idx.length <= most) return idx;
  const step = idx.length / most;
  const out = [];
  for (let k = 0; k < most; k++) out.push(idx[Math.floor(k * step)]);
  return out;
};

// Minimum heap of (priority, pixel, label) for the region growing.
class Heap {
  constructor(cap) {
    this.p = new Float32Array(cap);
    this.i = new Int32Array(cap);
    this.l = new Uint8Array(cap);
    this.n = 0;
  }
  push(p, i, l) {
    let k = this.n++;
    while (k > 0) {
      const up = (k - 1) >> 1;
      if (this.p[up] <= p) break;
      this.p[k] = this.p[up];
      this.i[k] = this.i[up];
      this.l[k] = this.l[up];
      k = up;
    }
    this.p[k] = p;
    this.i[k] = i;
    this.l[k] = l;
  }
  pop(out) {
    out[0] = this.i[0];
    out[1] = this.l[0];
    const n = --this.n;
    const p = this.p[n];
    const i = this.i[n];
    const l = this.l[n];
    let k = 0;
    for (;;) {
      let c = 2 * k + 1;
      if (c >= n) break;
      if (c + 1 < n && this.p[c + 1] < this.p[c]) c++;
      if (this.p[c] >= p) break;
      this.p[k] = this.p[c];
      this.i[k] = this.i[c];
      this.l[k] = this.l[c];
      k = c;
    }
    this.p[k] = p;
    this.i[k] = i;
    this.l[k] = l;
  }
}

// Connected parts (4-neighbours) of the pixels where on[i] is true: [{ size, touchesOut, pixels }].
const parts = (on, w, h, isOut) => {
  const seen = new Uint8Array(w * h);
  const out = [];
  const stack = [];
  for (let s = 0; s < on.length; s++) {
    if (!on[s] || seen[s]) continue;
    const pixels = [];
    let touchesOut = false;
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop();
      pixels.push(i);
      const x = i % w;
      const y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touchesOut = true;
      const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
      for (const j of nb) {
        if (j < 0) continue;
        if (isOut && isOut[j]) touchesOut = true;
        if (on[j] && !seen[j]) {
          seen[j] = 1;
          stack.push(j);
        }
      }
    }
    out.push({ size: pixels.length, touchesOut, pixels });
  }
  return out;
};

// Edge strength per pixel (Sobel on each colour channel, summed), scaled to about 0..1.
const edges = (rgba, w, h) => {
  const g = new Float32Array(w * h);
  const v = (x, y, c) => rgba[((Math.min(h - 1, Math.max(0, y)) * w) + Math.min(w - 1, Math.max(0, x))) * 4 + c];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let c = 0; c < 3; c++) {
        const gx = v(x + 1, y - 1, c) + 2 * v(x + 1, y, c) + v(x + 1, y + 1, c) - v(x - 1, y - 1, c) - 2 * v(x - 1, y, c) - v(x - 1, y + 1, c);
        const gy = v(x - 1, y + 1, c) + 2 * v(x, y + 1, c) + v(x + 1, y + 1, c) - v(x - 1, y - 1, c) - 2 * v(x, y - 1, c) - v(x + 1, y - 1, c);
        s += Math.sqrt(gx * gx + gy * gy);
      }
      g[y * w + x] = s;
    }
  }
  const sorted = Float32Array.from(g).sort();
  const top = sorted[Math.floor(sorted.length * 0.95)] || 1;
  for (let i = 0; i < g.length; i++) g[i] = Math.min(1, g[i] / top);
  return g;
};

// The cut: 1 where the thing is. rgba: Uint8ClampedArray (w * h * 4), lasso: polygonMask().
export const refineMask = (rgba, w, h, lasso) => {
  const n = w * h;
  const area = countOn(lasso);
  if (area < 64) return Uint8Array.from(lasso);
  const outside = new Uint8Array(n);
  for (let i = 0; i < n; i++) outside[i] = lasso[i] ? 0 : 1;
  const dIn = distanceIn(lasso, w, h, 0);
  const dOut = distanceIn(outside, w, h, Infinity);
  let deepest = 0;
  for (let i = 0; i < n; i++) if (lasso[i] && dIn[i] > deepest) deepest = dIn[i];
  // The band next to the line may be either; deeper inside is most likely the thing.
  const band = Math.max(2, Math.min(0.18 * Math.sqrt(area), 0.55 * deepest));

  const ring = [];
  const core = [];
  for (let i = 0; i < n; i++) {
    if (!lasso[i] && dOut[i] <= Math.max(band, 6)) ring.push(i);
    else if (lasso[i] && dIn[i] > band) core.push(i);
  }
  if (ring.length < 16 || core.length < 16) return Uint8Array.from(lasso);
  // Colour models of the two sides. A colour seen on both sides counts for the side where it is
  // more common: a little background in the middle stays background, and where the line crosses
  // the thing, the thing's colour outside the line still counts as the thing.
  const fgM = model(kmeans(rgba, thin(core, 3000), 6));
  const bgM = model(kmeans(rgba, thin(ring, 3000), 6));

  // How much each lasso pixel looks like the background (1) rather than the thing (0).
  const looksBg = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!lasso[i]) continue;
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const d = logLikely(fgM, r, g, b) - logLikely(bgM, r, g, b);
    looksBg[i] = 1 / (1 + Math.exp(Math.max(-30, Math.min(30, d))));
  }
  // The line ran over the thing itself (outside looks like the middle): keep the line.
  let mixed = 0;
  for (const i of core) mixed += looksBg[i];
  if (mixed / core.length > 0.42) return Uint8Array.from(lasso);

  // Seeds: the thing = the deep middle where it looks like the thing; the background = all of
  // the outside, and lasso pixels that clearly look like the outside (gaps, holes).
  const label = new Uint8Array(n);
  let seeds = 0;
  for (let i = 0; i < n; i++) {
    if (!lasso[i]) label[i] = BG;
    else if (looksBg[i] > 0.75) label[i] = BG;
    else if (dIn[i] > band && looksBg[i] < 0.5) {
      label[i] = FG;
      seeds++;
    }
  }
  if (!seeds) return Uint8Array.from(lasso);

  const grad = edges(rgba, w, h);
  const cost = (i, l) => grad[i] + 0.9 * (l === FG ? looksBg[i] : 1 - looksBg[i]);
  const heap = new Heap(5 * n);
  const pushNeighbours = (i, l) => {
    const x = i % w;
    const y = (i - x) / w;
    if (x > 0 && !label[i - 1]) heap.push(cost(i - 1, l), i - 1, l);
    if (x < w - 1 && !label[i + 1]) heap.push(cost(i + 1, l), i + 1, l);
    if (y > 0 && !label[i - w]) heap.push(cost(i - w, l), i - w, l);
    if (y < h - 1 && !label[i + w]) heap.push(cost(i + w, l), i + w, l);
  };
  for (let i = 0; i < n; i++) if (label[i]) pushNeighbours(i, label[i]);
  const top = [0, 0];
  while (heap.n) {
    heap.pop(top);
    const [i, l] = top;
    if (label[i]) continue;
    label[i] = l;
    pushNeighbours(i, l);
  }

  // Tidy up: smooth the edge once (3 x 3 majority), keep the big parts, fill small holes.
  let cut = new Uint8Array(n);
  for (let i = 0; i < n; i++) cut[i] = label[i] === FG ? 1 : 0;
  const smooth = new Uint8Array(n);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!lasso[i]) continue;
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx;
        const yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < w && yy < h) c += cut[yy * w + xx];
      }
      smooth[i] = c >= 5 ? 1 : 0;
    }
  }
  cut = smooth;
  const things = parts(cut, w, h, null).sort((a, b) => b.size - a.size);
  if (!things.length) return Uint8Array.from(lasso);
  const keepFrom = things[0].size * 0.15;
  cut = new Uint8Array(n);
  let kept = 0;
  for (const t of things) {
    if (t.size < keepFrom) continue;
    for (const i of t.pixels) cut[i] = 1;
    kept += t.size;
  }
  const gaps = new Uint8Array(n);
  for (let i = 0; i < n; i++) gaps[i] = cut[i] ? 0 : 1;
  for (const hole of parts(gaps, w, h, null)) {
    if (!hole.touchesOut && hole.size < kept * 0.02) for (const i of hole.pixels) cut[i] = 1;
  }
  // Snapping found almost nothing: trust the line instead.
  if (countOn(cut) < area * 0.04) return Uint8Array.from(lasso);
  return cut;
};

// Smallest box round the cut: { x, y, w, h }, or null when the cut is empty.
export const maskBounds = (mask, w, h) => {
  let x0 = w;
  let y0 = h;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (!mask[y * w + x]) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
};
