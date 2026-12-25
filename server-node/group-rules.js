// Screen groups: houses that share one terminal for planning together.
import crypto from "node:crypto";

export const GROUP_MAX = 4;
export const LINES = 20;
export const TEXT_MAX = 80;
export const INVITE_DAYS = 7;

// A house's register code, like a number plate. Letters that look like digits or each other are left out.
const LETTERS = "ABCEFGHJKLMNPRSTUVXYZ";
export const newCode = (rand = (n) => crypto.randomInt(n)) =>
  `${[0, 1, 2].map(() => LETTERS[rand(LETTERS.length)]).join("")}-${[0, 1, 2].map(() => rand(10)).join("")}`;

// Whatever the player typed ("abc123", "ABC 123") in the stored form, or null.
export const cleanCode = (value) => {
  const m = /^([A-Z]{3})[\s-]*(\d{3})$/.exec(String(value ?? "").trim().toUpperCase());
  return m ? `${m[1]}-${m[2]}` : null;
};
