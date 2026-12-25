// Screen groups: houses that share one terminal for planning together.
import crypto from "node:crypto";

export const GROUP_MAX = 4;
export const LINES = 20;
export const TEXT_MAX = 80;
export const INVITE_DAYS = 7;

// The lottery of house register codes, AAA-000 ... ZZZ-999. Every code is one ticket with the same
// chance (crypto randomness); a ticket already given out is drawn again (the unique index decides).
export const CODES = 26 ** 3 * 1000;
export const codeOf = (n) => {
  const letter = (d) => String.fromCharCode(65 + (Math.floor(n / 1000 / 26 ** d) % 26));
  return `${letter(2)}${letter(1)}${letter(0)}-${String(n % 1000).padStart(3, "0")}`;
};
export const newCode = (rand = (n) => crypto.randomInt(n)) => codeOf(rand(CODES));

// Whatever the player typed ("abc123", "ABC 123") in the stored form, or null.
export const cleanCode = (value) => {
  const m = /^([A-Z]{3})[\s-]*(\d{3})$/.exec(String(value ?? "").trim().toUpperCase());
  return m ? `${m[1]}-${m[2]}` : null;
};
