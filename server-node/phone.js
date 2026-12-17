// One pixel per phone number, ever. A number is proven with a one-time SMS code; only a keyed
// hash of it (HMAC-SHA256) is stored, in phone_registry, and that entry outlives the pixel:
// after 28 days on red the pixel is deleted but the number can never join again.
//
// Verification is on only when an SMS provider is configured:
//   SMS_PROVIDER=twilio + TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SID (Twilio Verify)
//   SMS_PROVIDER=test + SMS_TEST_CODE (tests and local dev only: nothing is sent)
// PHONE_SECRET keys the hash. Without it a random secret is made once and kept in the database.
// PHONE_COUNTRIES lists the allowed calling codes (default "358", Finland only).
import crypto from "node:crypto";
import { fail } from "./lib.js";

const PROVIDER = (process.env.SMS_PROVIDER || "").trim().toLowerCase();
const TW = {
  sid: (process.env.TWILIO_ACCOUNT_SID || "").trim(),
  token: (process.env.TWILIO_AUTH_TOKEN || "").trim(),
  verify: (process.env.TWILIO_VERIFY_SID || "").trim(),
};
const TEST_CODE = (process.env.SMS_TEST_CODE || "").trim();
const COUNTRIES = (process.env.PHONE_COUNTRIES || "358").split(",").map((c) => c.trim().replace(/^\+/, "")).filter(Boolean);

export const phoneProvider = () => {
  if (PROVIDER === "twilio" && TW.sid && TW.token && TW.verify) return "twilio";
  if (PROVIDER === "test" && /^\d{4,8}$/.test(TEST_CODE)) return "test";
  return null;
};
export const phoneRequired = () => phoneProvider() !== null;
if (PROVIDER && !phoneRequired()) console.error(`SMS_PROVIDER=${PROVIDER} mutta tunnukset puuttuvat: puhelinvarmistus on pois päältä`);
if (phoneProvider() === "test") console.warn("SMS_PROVIDER=test: tekstiviestejä ei lähetetä, koodi on SMS_TEST_CODE");

// "040 123 4567", "+358 40-123 4567" and "00358401234567" all become +358401234567.
export const normalizePhone = (raw) => {
  let s = String(raw ?? "").replace(/[\s\-().]/g, "");
  if (s.startsWith("00")) s = `+${s.slice(2)}`;
  else if (/^0\d/.test(s)) s = `+358${s.slice(1)}`;
  if (!/^\+[1-9]\d{6,14}$/.test(s)) fail(422, "Tarkista puhelinnumero");
  if (!COUNTRIES.some((c) => s.startsWith(`+${c}`))) fail(422, "Picseliin voi liittyä vain suomalaisella numerolla");
  return s;
};

let secret = (process.env.PHONE_SECRET || "").trim() || null;
const getSecret = async (C) => {
  if (secret) return secret;
  const fresh = crypto.randomBytes(32).toString("hex");
  await C("settings").updateOne({ _id: "phone_secret" }, { $setOnInsert: { value: fresh } }, { upsert: true });
  secret = (await C("settings").findOne({ _id: "phone_secret" })).value;
  return secret;
};
export const phoneHash = async (C, phone) => crypto.createHmac("sha256", await getSecret(C)).update(phone).digest("hex");

const twilio = async (pathName, form) => {
  const res = await fetch(`https://verify.twilio.com/v2/Services/${TW.verify}/${pathName}`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${TW.sid}:${TW.token}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(form),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
};

export const sendCode = async (phone) => {
  if (phoneProvider() === "test") return;
  const { status, data } = await twilio("Verifications", { To: phone, Channel: "sms", Locale: "fi" });
  if (status < 300) return;
  console.error("twilio send", status, data?.code, data?.message);
  if (data?.code === 60203) fail(429, "Liian monta koodia tälle numerolle. Yritä myöhemmin.");
  if (data?.code === 60200 || data?.code === 60205) fail(422, "Numeroon ei voi lähettää tekstiviestiä");
  fail(502, "Koodin lähetys epäonnistui, yritä hetken päästä uudelleen");
};

// true when the code is right; false when it is wrong or has expired.
export const checkCode = async (phone, code) => {
  const c = String(code ?? "").replace(/\s/g, "");
  if (!/^\d{4,10}$/.test(c)) return false;
  if (phoneProvider() === "test") return crypto.timingSafeEqual(Buffer.from(c.padEnd(10)), Buffer.from(TEST_CODE.padEnd(10)));
  const { status, data } = await twilio("VerificationCheck", { To: phone, Code: c });
  if (status < 300) return data?.status === "approved";
  if (status === 404 || data?.code === 20404) return false; // no pending code: expired or already used
  if (data?.code === 60202) fail(429, "Liian monta väärää koodia. Pyydä uusi koodi.");
  console.error("twilio check", status, data?.code, data?.message);
  fail(502, "Koodin tarkistus epäonnistui, yritä hetken päästä uudelleen");
};
