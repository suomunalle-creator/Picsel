// Language choice. The app is written in Finnish; for other languages the texts on the page
// are translated as they appear (translations.json: Finnish -> [en, ru, zh], {} = a value).
// Canvas drawings and players' own writing are not translated.
import T from "./translations.json";

const KEY = "picsel_lang";
export const LANGS = [["fi", "FI"], ["en", "EN"], ["ru", "RU"], ["zh", "中文"]];
const ATTRS = ["placeholder", "aria-label", "alt", "title"];
const clean = (s) => s.replace(/\s+/g, " ").trim();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const PATTERNS = Object.keys(T)
  // Keys with very little text of their own, like "{} pv", only fit a number: never a player's words.
  .filter((k) => k.includes("{}") && /[a-zåäö]/i.test(k))
  .sort((a, b) => b.length - a.length)
  .map((k) => [new RegExp(`^${k.split("{}").map(esc).join(k.replace(/[^a-zåäö]/gi, "").length >= 4 ? "(.*?)" : "(\\d+)")}$`), k]);

// A shared link can open the game in its language: ?lang=en. The choice is remembered.
const fromLink = () => {
  const l = new URLSearchParams(window.location.search).get("lang");
  if (!LANGS.some(([k]) => k === l)) return null;
  try {
    localStorage.setItem(KEY, l);
  } catch { /* private mode */ }
  return l;
};
export const getLang = () => {
  try {
    return localStorage.getItem(KEY) || "fi";
  } catch {
    return "fi";
  }
};
let lang = fromLink() || getLang();

export const translate = (text) => {
  const i = ["en", "ru", "zh"].indexOf(lang);
  const key = clean(text);
  if (i < 0 || !key) return text;
  let out = T[key]?.[i];
  if (!out) {
    for (const [re, k] of PATTERNS) {
      const m = re.exec(key);
      if (!m) continue;
      let n = 1;
      out = T[k][i].replace(/\{\}/g, () => m[n++]);
      break;
    }
  }
  return out ? text.match(/^\s*/)[0] + out + text.match(/\s*$/)[0] : text;
};

// node -> { src: the Finnish text, out: what we put there }, so the language can change on the fly.
const seen = new WeakMap();
const swap = (node, slot, value, write) => {
  const slots = seen.get(node) || {};
  const src = slots[slot] && slots[slot].out === value ? slots[slot].src : value;
  const out = translate(src);
  slots[slot] = { src, out };
  seen.set(node, slots);
  if (out !== value) write(out);
};
const walk = (node) => {
  if (node.nodeType === Node.TEXT_NODE) {
    swap(node, "text", node.nodeValue, (v) => { node.nodeValue = v; });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE || node.tagName === "SCRIPT" || node.tagName === "STYLE") return;
  ATTRS.forEach((a) => {
    if (node.hasAttribute(a)) swap(node, a, node.getAttribute(a), (v) => node.setAttribute(a, v));
  });
  node.childNodes.forEach(walk);
};

export const startTranslating = () => {
  document.documentElement.lang = lang;
  new MutationObserver((list) => list.forEach((m) => {
    if (m.type === "childList") m.addedNodes.forEach(walk);
    else walk(m.target);
  })).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  walk(document.body);
};

export const setLang = (l) => {
  lang = l;
  document.documentElement.lang = l;
  try {
    localStorage.setItem(KEY, l);
  } catch { /* private mode: the choice lasts until reload */ }
  walk(document.body);
};
