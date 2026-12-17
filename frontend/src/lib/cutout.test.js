import { countOn, maskBounds, polygonMask, refineMask } from "./cutout";

const W = 200;
const H = 150;

// A test photo: background and thing colours per pixel, with a little deterministic noise.
const photo = (bg, thing, isThing) => {
  let seed = 3;
  const noise = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff - 0.5) * 20;
  const rgba = new Uint8ClampedArray(W * H * 4);
  const truth = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      truth[i] = isThing(x, y) ? 1 : 0;
      const c = truth[i] ? thing(x, y) : bg(x, y);
      rgba.set([c[0] + noise(), c[1] + noise(), c[2] + noise(), 255], i * 4);
    }
  }
  return { rgba, truth };
};
const ring = (cx, cy, r, k = 40) => Array.from({ length: k }, (_, i) => [cx + r * Math.cos((i / k) * 2 * Math.PI), cy + r * Math.sin((i / k) * 2 * Math.PI)]);
const disc = (cx, cy, r) => (x, y) => (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
const iou = (a, b) => {
  let both = 0;
  let any = 0;
  for (let i = 0; i < a.length; i++) {
    if (a[i] && b[i]) both++;
    if (a[i] || b[i]) any++;
  }
  return both / any;
};

test("polygonMask fills the inside of the line", () => {
  const m = polygonMask([[10, 10], [30, 10], [30, 20], [10, 20]], W, H);
  expect(countOn(m)).toBe(200);
  expect(maskBounds(m, W, H)).toEqual({ x: 10, y: 10, w: 20, h: 10 });
});

test("a loose line snaps to the thing on a plain background", () => {
  const { rgba, truth } = photo(() => [200, 200, 195], () => [180, 40, 40], disc(100, 75, 35));
  const cut = refineMask(rgba, W, H, polygonMask(ring(100, 75, 55), W, H));
  expect(iou(cut, truth)).toBeGreaterThan(0.95);
});

test("a busy patchwork background is cut away", () => {
  const cols = [[200, 180, 90], [60, 90, 160], [230, 230, 230], [40, 120, 60], [150, 70, 140]];
  const { rgba, truth } = photo((x, y) => cols[((x >> 3) * 7 + (y >> 3) * 13) % 5], () => [220, 110, 20], disc(100, 75, 32));
  const cut = refineMask(rgba, W, H, polygonMask(ring(100, 75, 55), W, H));
  expect(iou(cut, truth)).toBeGreaterThan(0.9);
});

test("where the line crosses the thing, the cut follows the line", () => {
  const { rgba, truth } = photo(() => [200, 190, 170], () => [40, 160, 80], disc(100, 75, 38));
  const line = polygonMask(ring(92, 75, 55).map(([x, y]) => [Math.min(x, 125), y]), W, H);
  const cut = refineMask(rgba, W, H, line);
  let lost = 0;
  let extra = 0;
  for (let i = 0; i < cut.length; i++) {
    if (line[i] && truth[i] && !cut[i]) lost++;
    if (cut[i] && !truth[i]) extra++;
  }
  expect(lost).toBeLessThan(40);
  expect(extra).toBeLessThan(40);
});

test("a line drawn over the thing all round keeps the line", () => {
  const { rgba } = photo(() => [200, 200, 195], () => [30, 30, 30], disc(100, 75, 50));
  const line = polygonMask(ring(100, 75, 40), W, H);
  const cut = refineMask(rgba, W, H, line);
  expect(countOn(cut)).toBeGreaterThan(countOn(line) * 0.95);
  for (let i = 0; i < cut.length; i++) if (cut[i]) expect(line[i]).toBe(1);
});
