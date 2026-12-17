import { useEffect } from "react";

// Miami Vice: neon pink, aqua, purple and sunset orange. Each pair is [background, accent, hue].
// The whole game moves from one pair to the next once an hour, on the hour, the same for every player.
const PAIRS = [
  ["#ff2e88", "#2de2e6", 330],
  ["#7b2cbf", "#2de2e6", 275],
  ["#00b8c4", "#ff2e88", 185],
  ["#ff8c42", "#5a189a", 25],
  ["#f72585", "#80ffdb", 325],
];
const HOUR = 3600000;

export const pairNow = (t = Date.now()) => PAIRS[Math.floor(t / HOUR) % PAIRS.length];

export function usePalette() {
  useEffect(() => {
    const root = document.documentElement;
    let timer;
    const step = () => {
      const [a, b, hue] = pairNow();
      root.style.setProperty("--hue", hue);
      root.style.setProperty("--a", a);
      root.style.setProperty("--b", b);
      document.querySelector('meta[name="theme-color"]')?.setAttribute("content", a);
      timer = setTimeout(step, HOUR - (Date.now() % HOUR) + 50);
    };
    step();
    return () => clearTimeout(timer);
  }, []);
}
