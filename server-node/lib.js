// Small helpers shared by the Node.js backend: errors, request validation, time and ids.
// The Node backend is a port of backend/server.py for hosts that run Node.js but not Python
// (Hostinger web hosting). It keeps the same /api contract, so the frontend and the pytest suite
// in backend/tests work against either backend.
import crypto from "node:crypto";

export class HttpError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : "validation error");
    this.status = status;
    this.detail = detail;
  }
}

export const fail = (status, detail) => {
  throw new HttpError(status, detail);
};

// Validation errors look like FastAPI's: 422 with detail = [{loc, msg, type}].
const invalid = (loc, msg, type = "value_error") => fail(422, [{ loc, msg, type }]);

const chars = (s) => [...s].length;

export const str = (obj, key, { min = 0, max = Infinity, optional = false, def = undefined, where = "body" } = {}) => {
  const v = obj?.[key];
  if (v === undefined || v === null) {
    if (optional) return def;
    return invalid([where, key], "Field required", "missing");
  }
  if (typeof v !== "string") return invalid([where, key], "Input should be a valid string", "string_type");
  if (chars(v) < min) return invalid([where, key], `String should have at least ${min} character${min === 1 ? "" : "s"}`, "string_too_short");
  if (chars(v) > max) return invalid([where, key], `String should have at most ${max} characters`, "string_too_long");
  return v;
};

export const bool = (obj, key) => {
  const v = obj?.[key];
  if (v === undefined || v === null) return invalid(["body", key], "Field required", "missing");
  if (typeof v === "boolean") return v;
  if (v === 1 || v === 0) return v === 1;
  if (typeof v === "string" && ["true", "false", "1", "0", "yes", "no", "on", "off"].includes(v.toLowerCase())) {
    return ["true", "1", "yes", "on"].includes(v.toLowerCase());
  }
  return invalid(["body", key], "Input should be a valid boolean", "bool_type");
};

export const int = (obj, key, { min = -Infinity, maxExcl = Infinity, optional = false, where = "body" } = {}) => {
  let v = obj?.[key];
  if (v === undefined || v === null || v === "") {
    if (optional) return null;
    return invalid([where, key], "Field required", "missing");
  }
  if (typeof v === "string" && /^-?\d+$/.test(v.trim())) v = Number(v.trim());
  if (typeof v !== "number" || !Number.isInteger(v)) return invalid([where, key], "Input should be a valid integer", "int_type");
  if (v < min) return invalid([where, key], `Input should be greater than or equal to ${min}`, "greater_than_equal");
  if (v >= maxExcl) return invalid([where, key], `Input should be less than ${maxExcl}`, "less_than");
  return v;
};

export const oneOf = (obj, key, options, def) => {
  const v = obj?.[key];
  if (v === undefined || v === null) {
    if (def !== undefined) return def;
    return invalid(["body", key], "Field required", "missing");
  }
  if (!options.includes(v)) return invalid(["body", key], `Input should be ${options.map((o) => `'${o}'`).join(", ")}`, "literal_error");
  return v;
};

// Python's " ".join(text.split()) and text.split().
export const words = (s) => s.split(/\s+/u).filter(Boolean);
export const squash = (s) => words(s).join(" ");

export const now = () => new Date();
export const iso = (d) => d.toISOString();
export const ago = (seconds) => iso(new Date(Date.now() - seconds * 1000));
export const addMs = (d, ms) => new Date(d.getTime() + ms);
export const MIN = 60 * 1000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const newId = () => crypto.randomUUID();
export const token = () => crypto.randomBytes(24).toString("base64url");
export const randBelow = (n) => crypto.randomInt(n);

// Helsinki wall-clock parts of an instant.
const HEL = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Helsinki", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});
export const helsinkiParts = (d) => {
  const p = Object.fromEntries(HEL.formatToParts(d).map((x) => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, H: +p.hour, M: +p.minute, S: +p.second };
};
const offsetAt = (ms) => {
  const p = helsinkiParts(new Date(ms));
  return Date.UTC(p.y, p.m - 1, p.d, p.H, p.M, p.S) - Math.floor(ms / 1000) * 1000;
};
// An ISO string without an offset is read as Helsinki time (like the Python backend).
export const parseInstant = (s) => {
  if (typeof s !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(s.trim());
  if (!m) return null;
  if (m[8]) {
    const d = new Date(s.trim().replace(" ", "T"));
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const ms = (m[7] || "0").padEnd(3, "0").slice(0, 3);
  const naive = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0), +ms);
  const guess = naive - offsetAt(naive);
  return new Date(naive - offsetAt(guess));
};
export const pad2 = (n) => String(n).padStart(2, "0");
export const fiDate = (d) => {
  const p = helsinkiParts(d);
  return `${pad2(p.d)}.${pad2(p.m)}.${p.y}`;
};
