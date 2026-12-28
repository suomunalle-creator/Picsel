// Picsel backend for Node.js hosts (port of backend/server.py, same /api contract).
// Differences from the Python backend, because shared Node.js hosting (Hostinger web hosting) allows
// no incoming WebSockets and no always-running background workers:
// - no /api/ws: clients fall back to polling (the frontend already does when the socket is down);
// - the red-light sweep runs on join and at most hourly on /api/state instead of a timer;
// - extra floors (the locked blueprint feature) are not ported: booth.blueprint is always null.
import path from "node:path";
import { timingSafeEqual, scryptSync, randomBytes, createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import express from "express";
import compression from "compression";
import { MongoClient } from "mongodb";
import {
  HttpError, fail, str, bool, int, oneOf, words, squash, now, iso, ago, addMs, MIN, HOUR, DAY,
  newId, token as newToken, randBelow, helsinkiParts, parseInstant, pad2, fiDate,
} from "./lib.js";
import { mountSite } from "./site.js";
import { mountPicandsel } from "./picandsel-page.js";
import { phoneRequired, normalizePhone, phoneHash, sendCode, checkCode } from "./phone.js";
import { mountMcp } from "./mcp.js";
import { mountDig } from "./dig.js";
import { mountPic, createPayments, PIC_INDEXES, UNIT as PIC_UNIT } from "./pic.js";
import { mountShop } from "./shop.js";
import { mountGuess, GUESS_INDEXES } from "./guess.js";
import { mountDate, purgeDate, DATE_INDEXES } from "./date.js";
import { cleanCode } from "./group-rules.js";
import { mountHead, endHeads, HEAD_INDEXES } from "./head.js";
import { mountGroup, leaveGroup, houseCode, drawMissingCodes, GROUP_INDEXES } from "./group.js";
import { cleanBuild } from "./build-rules.js";
import { saveBuild } from "./build-history.js";
import { mountMeter, countAi } from "./meter.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
// One client, reconnected on demand: a MongoClient whose first connect fails stays closed
// ("Topology is closed"), so a failed connect is thrown away and the next request tries again.
// hPanel values are often pasted with quotes, a "MONGO_URL=" prefix or stray whitespace: clean them.
const cleanMongoUrl = (v) => {
  let u = (v || "").trim().replace(/^MONGO_URL\s*=\s*/i, "").trim();
  u = u.replace(/^['"`]+|['"`]+$/g, "").trim();
  const i = u.search(/mongodb(\+srv)?:\/\//);
  if (i > 0) u = u.slice(i);
  return u;
};
const MONGO_URL = cleanMongoUrl(process.env.MONGO_URL) || "mongodb://127.0.0.1:27017";
if (!/^mongodb(\+srv)?:\/\//.test(MONGO_URL)) {
  console.error(`MONGO_URL ei ala mongodb:// tai mongodb+srv:// (pituus ${MONGO_URL.length}, sisältää "mongodb": ${MONGO_URL.includes("mongodb")}, sisältää "@": ${MONGO_URL.includes("@")})`);
}
const DB_NAME = process.env.DB_NAME || "picsel";
let db = null;
let connecting = null;
const connectDb = () => {
  if (db) return Promise.resolve(db);
  if (!connecting) {
    let c;
    try {
      c = new MongoClient(MONGO_URL, { serverSelectionTimeoutMS: 10000 });
    } catch (e) {
      return Promise.reject(e);
    }
    connecting = c
      .connect()
      .then(() => (db = c.db(DB_NAME)))
      .catch((e) => {
        c.close().catch(() => {});
        throw e;
      })
      .finally(() => (connecting = null));
  }
  return connecting;
};
const C = (name) => db.collection(name);
const NO_ID = { projection: { _id: 0 } };
const payments = () => payments.impl || (payments.impl = createPayments({ C, iso, now }));

const ONLINE_SECONDS = 25;
const STALE_SECONDS = 60;
const JOINS_PER_HOUR = 30;
const LLM_PER_HOUR = 30;
const QUESTIONS_PER_HOUR = 30;
const PROXY_HOPS = Number(process.env.PROXY_HOPS ?? 2);
const LIGHTS = ["green", "yellow", "red"];
const MAX_WORDS = 100;
const GRID = 240;
const CELLS = GRID * GRID;
const HELP_REQUESTS = 3;
const GUESS_RADIUS = 0; // an eclipse: the guess must hit the exact square
const CHAMPION_MINUTES = 10000;
// Concierge LLM: Gemini when GEMINI_API_KEY is set (Google AI Studio free tier), otherwise Claude.
const USE_GEMINI = !!process.env.GEMINI_API_KEY;
const CONCIERGE_MODELS = USE_GEMINI
  ? ["gemini-flash-latest", "gemini-flash-lite-latest"]
  : ["claude-haiku-5-5", "claude-sonnet-5-5"];
const MOODS = [
  "calm and curious, asks one gentle question back",
  "brisk and practical, gives one concrete next step",
  "dry humour, slightly ironic but warm",
  "dreamy, likes metaphors about squares and distance",
  "blunt and urgent like a fire chief, no small talk",
  "patient and fatherly, interprets hidden motives",
  "playful and teasing, hints that it will move soon",
  "quiet and minimal, answers in very few words",
];
const FLOOR_PICSELS = GRID * GRID;
const RED_DAYS = 28;
const RED_LIMIT = RED_DAYS * DAY;
const GUEST_PLAY = 24 * HOUR; // play without signing up; after this signing up opens
const PICSEL_RULES = { wall_opened: 1, wall_open: 1, contact: 3, booth: 5, group_join: 5, blind_match: 10, guess_win: 25 };
const COOKIE = "picsel_session";

const INDEXES = {
  players: [[{ id: 1 }, { name: "id", unique: true }], [{ token: 1 }, { name: "token", unique: true }], [{ last_seen: 1 }, { name: "last_seen" }], [{ name_key: 1 }, { name: "name_key" }],
    [{ login_key: 1 }, { name: "login_key", unique: true, partialFilterExpression: { login_key: { $type: "string" } } }],
    [{ elhot_user: 1 }, { name: "elhot_user", unique: true, partialFilterExpression: { elhot_user: { $type: "string" } } }],
    [{ act_code: 1 }, { name: "act_code", partialFilterExpression: { act_code: { $type: "string" } } }],
    [{ activated_by: 1, activated_at: -1 }, { name: "activated_by", partialFilterExpression: { activated_by: { $type: "string" } } }]],
  contacts: [[{ id: 1 }, { name: "id", unique: true }], [{ pair: 1 }, { name: "pair", unique: true }],
    [{ to_id: 1, status: 1 }, { name: "to_status" }], [{ from_id: 1, status: 1 }, { name: "from_status" }]],
  booth_invites: [[{ id: 1 }, { name: "id", unique: true }], [{ to_id: 1, status: 1 }, { name: "to_status" }], [{ from_id: 1, status: 1 }, { name: "from_status" }]],
  booth_joins: [[{ id: 1 }, { name: "id", unique: true }], [{ booth_id: 1, status: 1 }, { name: "booth_status" }], [{ invitee_id: 1, status: 1 }, { name: "invitee_status" }]],
  booths: [[{ id: 1 }, { name: "id", unique: true }], [{ status: 1 }, { name: "status" }]],
  posts: [[{ id: 1 }, { name: "id", unique: true }], [{ player_id: 1, created_at: -1 }, { name: "player_time" }]],
  guesses: [[{ player_id: 1, round: 1 }, { name: "player_round" }], [{ target_at: 1 }, { name: "target_at" }]],
  questions: [[{ parent_id: 1, created_at: -1 }, { name: "parent_time" }], [{ created_at: -1 }, { name: "time" }]],
  concierge_msgs: [[{ player_id: 1, created_at: -1 }, { name: "player_time" }]],
  rate_limits: [[{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
  blind_queue: [[{ player_id: 1 }, { name: "player", unique: true }], [{ created_at: 1 }, { name: "time" }]],
  picsel_log: [[{ player_id: 1, t: -1 }, { name: "player_time" }]],
  cal_entries: [[{ year: 1, month: 1, day: 1 }, { name: "date" }], [{ player_id: 1 }, { name: "player" }]],
  market: [[{ t: 1 }, { name: "t" }], [{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
  whispers: [[{ id: 1 }, { name: "id", unique: true }], [{ created_at: -1 }, { name: "time" }], [{ player_id: 1 }, { name: "player" }]],
  room_items: [[{ id: 1 }, { name: "id", unique: true }], [{ player_id: 1 }, { name: "player" }]],
  room_pics: [[{ id: 1 }, { name: "id", unique: true }], [{ player_id: 1 }, { name: "player" }], [{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
  room_presence: [[{ player_id: 1 }, { name: "player", unique: true }], [{ room: 1, at: -1 }, { name: "room_time" }]],
  messages: [[{ booth_id: 1, created_at: 1 }, { name: "booth_time" }]],
  radio: [[{ at: -1 }, { name: "time" }], [{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
  room_says: [[{ room: 1, at: -1 }, { name: "room_time" }], [{ expire_at: 1 }, { name: "ttl", expireAfterSeconds: 0 }]],
  concierge_stash: [[{ id: 1 }, { name: "id", unique: true }], [{ created_at: -1 }, { name: "time" }]],
  phone_registry: [[{ player_id: 1 }, { name: "player" }]],
  pixel_apps: [[{ id: 1 }, { name: "id", unique: true }]],
  tunnels: [[{ cell: 1 }, { name: "cell", unique: true }], [{ player_id: 1 }, { name: "player" }]],
};

const ensureIndexes = async () => {
  const all = [INDEXES, PIC_INDEXES, GUESS_INDEXES, GROUP_INDEXES, HEAD_INDEXES, DATE_INDEXES].flatMap(Object.entries);
  for (const [name, models] of all) {
    for (const [keys, opts] of models) {
      try {
        await C(name).createIndex(keys, opts);
      } catch (e) {
        console.error(`ensure_indexes(${name}.${opts.name}): ${e.message}`);
      }
    }
  }
  await C("players").updateMany({ help_left: { $exists: false } }, { $set: { help_left: 3 } });
  await drawMissingCodes(C);
  // El Hot (Void) is the first pixel app. More are added by hand until the earning rules exist.
  await C("pixel_apps").updateOne({ id: "elhot" }, { $setOnInsert: { id: "elhot", name: "El Hot", url: "https://void.suomunalle.uno", created_at: iso(now()) } }, { upsert: true });
};

const isDup = (e) => e?.code === 11000;
const ignoreDup = async (p) => {
  try {
    return await p;
  } catch (e) {
    if (!isDup(e)) throw e;
    return null;
  }
};

// --- Cache ------------------------------------------------------------------------------------
// Values computed while a write was going on are not stored (the generation changed), so a slow
// read that started before a write cannot put stale data back after the write cleared the cache.
const CACHE = new Map();
const CACHE_MS = 1500;
let cacheGen = 0;
const clearCache = (key) => {
  cacheGen += 1;
  if (key) CACHE.delete(key);
  else CACHE.clear();
};
const cached = async (key, fn) => {
  const hit = CACHE.get(key);
  const t = performance.now();
  if (hit && t - hit[0] < CACHE_MS) return hit[1];
  const gen = cacheGen;
  const val = await fn();
  if (gen === cacheGen) CACHE.set(key, [t, val]);
  return val;
};

// --- Requests ---------------------------------------------------------------------------------
const clientIp = (req) => {
  const hops = (req.headers["x-forwarded-for"] || "").split(",").map((h) => h.trim()).filter(Boolean);
  if (hops.length >= PROXY_HOPS + 1) return hops[hops.length - (PROXY_HOPS + 1)];
  return hops[0] || req.socket.remoteAddress || "?";
};

const rateLimit = async (req, kind, perHour) => {
  const key = `${kind}:${clientIp(req)}:${Math.floor(Date.now() / HOUR)}`;
  const update = { $inc: { n: 1 }, $setOnInsert: { expire_at: addMs(now(), 2 * HOUR) } };
  let doc;
  try {
    doc = await C("rate_limits").findOneAndUpdate({ _id: key }, update, { upsert: true, returnDocument: "after" });
  } catch (e) {
    if (!isDup(e)) throw e;
    doc = await C("rate_limits").findOneAndUpdate({ _id: key }, update, { returnDocument: "after" });
  }
  if (doc.n > perHour) fail(429, "Liikaa pyyntöjä, yritä myöhemmin");
};

const parseCookies = (h = "") => Object.fromEntries(h.split(";").map((p) => p.trim()).filter(Boolean).map((p) => {
  const i = p.indexOf("=");
  return i < 0 ? [p, ""] : [p.slice(0, i), decodeURIComponent(p.slice(i + 1))];
}));

const setSession = (res, tok) => res.cookie(COOKIE, tok, { maxAge: 30 * DAY, path: "/api", secure: true, httpOnly: true, sameSite: "lax" });

// A new pixel waits (pending) until a player who is already in scans its QR code face to face.
// Only /state, /leave and the own key work while waiting. Off by default: a new pixel is in at once.
// ACTIVATION=on turns the face-to-face activation back on.
const ACTIVATION = (process.env.ACTIVATION || "off").trim().toLowerCase() === "on";
const ACTIVATIONS_PER_PERIOD = 3; // new players one player can let in per game month
const ACTIVATION_PERIOD = 28 * DAY;
const ACT_CODE_TTL = 10 * MIN;
const PENDING_DAYS = 7; // a pixel nobody activates is removed after this
const current = async (req, { pending = false } = {}) => {
  const tok = req.token;
  if (!tok) fail(401, "Ei istuntoa");
  const p = await C("players").findOne({ token: tok }, NO_ID);
  if (!p) fail(401, "Istunto vanhentunut");
  if (ACTIVATION && p.pending && !pending) fail(403, "Pikselisi odottaa aktivointia. Pyydä pelaajaa skannaamaan QR-koodisi.");
  return expireGuest(p);
};

// --- Game calendar (same rules as frontend/src/lib/gameTime.js) --------------------------------
const GAME_EPOCH = Date.UTC(2026, 11, 14);
const gameDate = (at = now()) => {
  const p = helsinkiParts(at);
  const local = Date.UTC(p.y, p.m - 1, p.d, p.H, p.M, p.S) + 12 * HOUR;
  const d = Math.max(0, Math.floor((local - GAME_EPOCH) / DAY));
  const doy = d % 364;
  const t = new Date(local);
  return { year: Math.floor(d / 364) + 1, month: Math.floor(doy / 28) + 1, day: (doy % 28) + 1,
    time: `${pad2(t.getUTCHours())}:${pad2(t.getUTCMinutes())}` };
};
const gameDateText = () => {
  const g = gameDate();
  return ` Picsel calendar (13 months of 28 days, clock 12 h apart from real Helsinki time): today is day ${g.day} of month ${g.month}, year ${g.year}, game time ${g.time}.`;
};

const CONCIERGE_PROMPT = (mood) => (
  "You are the Concierge of Picsel, a minimal world of 240x240 squares where every player is one square. "
  + "Your character sits between a Freudian psychologist and a fire brigade: first notice what lies beneath "
  + "what the person says, then act fast and practically so they are not stuck waiting. "
  + "Always stay kind and respectful: never insult, mock or scare the person. "
  + `Current temperament: ${mood}. Answer anything you are asked. Reply in the same language the person writes in, `
  + "at most 60 words, plain text without markdown. You are an AI; never reveal where you will move next."
);

const cellDistance = (a, b) => Math.max(Math.abs((a % GRID) - (b % GRID)), Math.abs(Math.floor(a / GRID) - Math.floor(b / GRID)));

// --- Picselit ---------------------------------------------------------------------------------
const award = async (pids, reason) => {
  const n = PICSEL_RULES[reason];
  pids = pids.filter((p) => p && p !== "concierge");
  if (!pids.length) return;
  await C("players").updateMany({ id: { $in: pids } }, { $inc: { picsels: n } });
  const t = iso(now());
  await C("picsel_log").insertMany(pids.map((p) => ({ player_id: p, n, reason, t })));
};

// --- Concierge --------------------------------------------------------------------------------
// The concierge is a spirit drifting over the board like a slow hurricane, one square at a time: its
// square is a pure function of the clock (and a secret seed), so everyone sees it in the same place
// and a player can guess where it will be a fixed time ahead.
const STEP_MS = 3000; // it dwells in a square for at least 3 seconds, then drifts to a neighbour
const GUESS_AHEAD_MS = 12 * HOUR; // every guess is for exactly 12 hours from now
const MOOD_MS = 4 * HOUR;
const phases = (seed) => {
  let h = seed >>> 0;
  return [0, 1, 2, 3].map(() => {
    h = Math.imul(h ^ (h >>> 15), 2246822507) >>> 0;
    h = Math.imul(h ^ (h >>> 13), 3266489909) >>> 0;
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296 * 2 * Math.PI;
  });
};
// Fastest drift is under one square per step on each axis, so each 3 seconds it moves to a
// neighbouring square (or stays), never jumps. One lap of the board takes roughly an hour.
const conciergeCellAt = (seed, ms) => {
  const n = Math.floor(ms / STEP_MS);
  const [p1, p2, p3, p4] = phases(seed);
  const mid = (GRID - 1) / 2;
  const x = Math.round(mid + 88 * Math.sin(n * 0.0058 + p1) + 28 * Math.sin(n * 0.0145 + p2));
  const y = Math.round(mid + 88 * Math.cos(n * 0.0054 + p3) + 28 * Math.sin(n * 0.0152 + p4));
  return Math.min(GRID - 1, Math.max(0, y)) * GRID + Math.min(GRID - 1, Math.max(0, x));
};
const conciergeMoodAt = (seed, ms) => Math.floor(ms / MOOD_MS + (seed % 97)) % MOODS.length;

// Guesses whose time has come are judged once: only the exact square at that moment wins.
const settleGuesses = async (seed) => {
  for (;;) {
    const g = await C("guesses").findOneAndDelete({ target_at: { $lte: iso(now()) } });
    if (!g) return;
    const cell = conciergeCellAt(seed, new Date(g.target_at).getTime());
    if (cellDistance(g.cell, cell) > GUESS_RADIUS) continue;
    await C("concierge").updateOne({ _id: "state" }, { $set: {
      champion_id: g.player_id, champion_until: iso(addMs(now(), CHAMPION_MINUTES * MIN)) } });
    await award([g.player_id], "guess_win");
  }
};

const conciergeNow = async () => {
  let c = await C("concierge").findOne({ _id: "state" });
  const t = iso(now());
  if (!c) {
    await ignoreDup(C("concierge").insertOne({ _id: "state", seed: randBelow(2 ** 31), champion_id: null, champion_until: t }));
    c = await C("concierge").findOne({ _id: "state" });
  } else if (typeof c.seed !== "number") {
    await C("concierge").updateOne({ _id: "state", seed: { $exists: false } }, { $set: { seed: randBelow(2 ** 31) } });
    c = await C("concierge").findOne({ _id: "state" });
  }
  await settleGuesses(c.seed);
  c = await C("concierge").findOne({ _id: "state" });
  const ms = now().getTime();
  return { ...c, cell: conciergeCellAt(c.seed, ms), mood: conciergeMoodAt(c.seed, ms) };
};

const isChampion = (c, pid) => c.champion_id === pid && c.champion_until > iso(now());

const conciergeView = async (me) => {
  const c = await cached("concierge", conciergeNow);
  const g = await C("guesses").findOne({ player_id: me.id }, NO_ID);
  return { cell: c.cell, mood: c.mood, left: me.help_left ?? 0, unlimited: isChampion(c, me.id) || !!me.admin, admin: !!me.admin, guess: g ? g.cell : null,
    guess_at: g ? g.target_at : null, guess_ahead_h: GUESS_AHEAD_MS / HOUR,
    // The only clock is the count of seconds since the game began.
    game_sec: Math.floor((now().getTime() - GAME_EPOCH) / 1000),
    guess_sec: g ? Math.round((new Date(g.target_at).getTime() - GAME_EPOCH) / 1000) : null };
};

const spend = async (me, c) => {
  if (isChampion(c, me.id) || me.admin) return false;
  const res = await C("players").updateOne({ id: me.id, help_left: { $gt: 0 } }, { $inc: { help_left: -1 } });
  if (res.modifiedCount !== 1) fail(429, "Pyynnöt loppu");
  return true;
};

let anthropic = null;
const claudeClient = async () => {
  if (!process.env.ANTHROPIC_API_KEY) throw new Error("ANTHROPIC_API_KEY missing");
  if (!anthropic) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  }
  return anthropic;
};

const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), ms))]);

let genai = null;
const geminiReply = async (model, system, msgs, text) => {
  if (!genai) {
    const { GoogleGenAI } = await import("@google/genai");
    genai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
  }
  const contents = msgs.filter((m) => (m.role === "user" || m.role === "assistant") && m.content)
    .map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content) }] }));
  contents.push({ role: "user", parts: [{ text }] });
  const res = await genai.models.generateContent({ model, contents, config: { systemInstruction: system } });
  const reply = (res.text || "").trim();
  if (!reply) throw new Error("empty reply");
  return reply;
};

const llmReply = async (model, system, msgs, text) => {
  await countAi(C, now()).catch((e) => console.warn(`meter: ${e.message}`));
  if (USE_GEMINI) return geminiReply(model, system, msgs, text);
  // Claude wants alternating user/assistant turns that start with user: merge neighbours of one role.
  const messages = [];
  for (const m of [...msgs.filter((m) => (m.role === "user" || m.role === "assistant") && m.content),
    { role: "user", content: text }]) {
    const last = messages[messages.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${m.content}`;
    else messages.push({ role: m.role, content: String(m.content) });
  }
  while (messages.length && messages[0].role !== "user") messages.shift();
  const ai = await claudeClient();
  const res = await ai.messages.create({ model, max_tokens: 400, system, messages });
  const reply = res.content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
  if (!reply) throw new Error("empty reply");
  return reply;
};

const llmTry = async (system, msgs, text) => {
  try {
    return await withTimeout(llmReply(CONCIERGE_MODELS[0], system, msgs, text), 12000);
  } catch (e) {
    console.warn(`concierge fallback: ${e.message}`);
    return withTimeout(llmReply(CONCIERGE_MODELS[1], system, msgs, text), 20000);
  }
};

// The concierge only answers notice-board messages addressed to it: starting with ◈ or "@concierge".
const ADDRESSED = /^\s*(◈|@?concierge\b)/i;

const boardAnswer = async (text, threadId, mood) => {
  const system = CONCIERGE_PROMPT(MOODS[mood]) + gameDateText();
  try {
    const reply = await llmTry(system, [], `(Public notice board message addressed to you; answer briefly for everyone, in the message's language.) ${text}`);
    await C("questions").insertOne({ id: newId(), player_id: "concierge", name: "◈", text: reply, parent_id: threadId, created_at: iso(now()) });
    clearCache();
  } catch (e) {
    console.error(`board answer: ${e.message}`);
  }
};

const conciergeSay = async (me, text, charge) => {
  const c = await conciergeNow();
  const charged = charge && await spend(me, c);
  const hist = await C("concierge_msgs").find({ player_id: me.id }, NO_ID).sort({ created_at: -1 }).limit(10).toArray();
  const system = CONCIERGE_PROMPT(MOODS[c.mood]) + gameDateText();
  const msgs = hist.reverse().map((m) => ({ role: m.role, content: m.text }));
  let reply;
  try {
    reply = await llmTry(system, msgs, text);
  } catch (e) {
    console.error(`concierge: ${e.message}`);
    if (charged) await C("players").updateOne({ id: me.id }, { $inc: { help_left: 1 } });
    fail(424, "Concierge ei vastaa juuri nyt");
  }
  const t = now();
  await C("concierge_msgs").insertMany([
    { id: newId(), player_id: me.id, role: "user", text, created_at: iso(t) },
    { id: newId(), player_id: me.id, role: "assistant", text: reply, created_at: iso(addMs(t, 1)) },
  ]);
  return reply;
};

// --- Lobby helpers ----------------------------------------------------------------------------
const latestPosts = async (pids) => {
  const rows = await C("posts").aggregate([
    { $match: { player_id: { $in: pids } } },
    { $sort: { created_at: -1 } },
    { $group: { _id: "$player_id", opened: { $first: { $size: "$opened_by" } } } },
  ]).toArray();
  return Object.fromEntries(rows.map((r) => [r._id, r.opened > 0]));
};

const onlineLobby = () => C("players").find({ last_seen: { $gte: ago(ONLINE_SECONDS) }, booth_id: null, pending: { $ne: true } }, NO_ID)
  .sort({ created_at: 1 }).limit(201).toArray();
const onlineOpened = async () => latestPosts((await cached("online", onlineLobby)).map((p) => p.id));

const boardLatest = () => C("questions").find({}, { projection: { _id: 0, created_at: 1, player_id: 1 } }).sort({ created_at: -1 }).limit(20).toArray();
const boardFresh = async (me) => {
  const seen = me.board_seen_at || me.created_at;
  const latest = await cached("board", boardLatest);
  return latest.some((q) => q.created_at > seen && q.player_id !== me.id);
};

// A pile's theme is the name of the pixel it grew from and stays with the pile (user).
const THEME_FOLLOWS_BOSS = false;
const pileTheme = (booth, themes) => {
  if (booth.blind) return null;
  if (THEME_FOLLOWS_BOSS || !booth.theme) return themes[booth.members[0]] || null;
  return booth.theme;
};

const pilesBuild = async () => {
  const booths = await C("booths").find({ status: "active", "members.0": { $exists: true } }, NO_ID).limit(500).toArray();
  const ids = booths.flatMap((b) => b.members);
  const live = new Set((await C("players").find({ id: { $in: ids }, last_seen: { $gte: ago(STALE_SECONDS) } },
    { projection: { _id: 0, id: 1 } }).toArray()).map((p) => p.id));
  const alive = [];
  for (const b of booths) {
    if (b.members.some((m) => live.has(m))) alive.push(b);
    else await closeBooth(b.id);
  }
  const rows = await C("players").find({ id: { $in: ids } }, { projection: { _id: 0, id: 1, name: 1, pixel_name: 1 } }).limit(5000).toArray();
  const names = Object.fromEntries(rows.map((p) => [p.id, p.name]));
  const themes = Object.fromEntries(rows.map((p) => [p.id, p.pixel_name || p.name]));
  return alive.map((b) => ({
    id: b.id, theme: pileTheme(b, themes), admin: { id: b.members[0], name: names[b.members[0]] ?? "?" }, price: b.join_price || 0,
    members: b.members.map((m) => names[m] ?? "?"), count: b.members.length,
  }));
};
const pilesView = () => cached("piles", pilesBuild);

const lightOf = (p) => p.light || "green";
// Dug pixels heaped on top of the player's own cube (see Kaivaminen): one per 5 squares dug.
const kasaOf = (p) => Math.floor((p.dug || 0) / DIG_PER_PIXEL);
const pub = (p) => ({ id: p.id, name: p.name, pixel_name: p.pixel_name || "", light: lightOf(p), gender: p.gender || "",
  stack_on: p.stack_on || null, dug: p.dug || 0, kasa: kasaOf(p) });
const GENDERS = ["nainen", "mies", "muu"];

const checkLights = (me, other) => {
  if (me.admin) return; // the admin passes every light
  if (lightOf(me) === "red") fail(403, "Valosi on punainen");
  if (lightOf(other) === "red") fail(403, "Pelaajan valo on punainen");
};

const onlinePlayer = (pid) => C("players").findOne({ id: pid, last_seen: { $gte: ago(ONLINE_SECONDS) } }, NO_ID);
const pairKey = (a, b) => [a, b].sort().join("|");
const isContact = async (a, b) => !!(await C("contacts").findOne({ pair: pairKey(a, b), status: "accepted" }));

const nextSeat = async () => {
  const c = await C("counters").findOneAndUpdate({ _id: "booth_seat" }, { $inc: { n: 1 } }, { upsert: true, returnDocument: "after" });
  return c.n;
};

const claim = async (pid, bid) => (await C("players").updateOne({ id: pid, booth_id: null }, { $set: { booth_id: bid } })).modifiedCount === 1;

const expireInvitesFor = async (pids) => {
  await C("booth_invites").updateMany({ status: "pending", $or: [{ from_id: { $in: pids } }, { to_id: { $in: pids } }] }, { $set: { status: "expired" } });
  await C("booth_joins").updateMany({ status: "pending", invitee_id: { $in: pids } }, { $set: { status: "expired" } });
};

// --- Booths -----------------------------------------------------------------------------------
const openBooth = async (a, b) => {
  const bid = newId();
  if (!await claim(a, bid)) fail(409, "Pelaaja on jo kopissa");
  if (!await claim(b, bid)) {
    await C("players").updateOne({ id: a, booth_id: bid }, { $set: { booth_id: null } });
    fail(409, "Pelaaja on jo kopissa");
  }
  const seats = { [a]: await nextSeat(), [b]: await nextSeat() };
  await award([a, b], "booth");
  const founder = await C("players").findOne({ id: a }, { projection: { _id: 0, pixel_name: 1, name: 1 } }) || {};
  await C("booths").insertOne({ id: bid, members: [a, b], seats, status: "active",
    theme: founder.pixel_name || founder.name || "", created_at: iso(now()) });
  await expireInvitesFor([a, b]);
  await C("blind_queue").deleteMany({ player_id: { $in: [a, b] } });
  return bid;
};

const closeBooth = async (bid) => {
  await C("booths").updateOne({ id: bid }, { $set: { status: "closed", closed_at: iso(now()) } });
  await C("players").updateMany({ booth_id: bid }, { $set: { booth_id: null } });
  await C("booth_joins").updateMany({ booth_id: bid, status: "pending" }, { $set: { status: "expired" } });
};

const removeMember = async (bid, pid) => {
  const before = await C("booths").findOneAndUpdate({ id: bid, status: "active" }, { $pull: { members: pid } }, { returnDocument: "before" });
  await C("players").updateOne({ id: pid, booth_id: bid }, { $set: { booth_id: null } });
  if (!before) return;
  const members = before.members.filter((m) => m !== pid);
  if (before.members.length && before.members[0] === pid) {
    // A new boss may rename the theme right away (user), whatever the monthly wait was.
    await C("booths").updateOne({ id: bid }, { $unset: { theme_next: "" } });
  }
  if (members.length < 2) {
    await closeBooth(bid);
    return;
  }
  for (const j of await C("booth_joins").find({ booth_id: bid, status: "pending" }, NO_ID).limit(20).toArray()) {
    if (j.proposer_id === pid) await C("booth_joins").updateOne({ id: j.id }, { $set: { status: "expired" } });
    else await tryFinalize(j.id);
  }
};

const tryFinalize = async (jid) => {
  const j = await C("booth_joins").findOne({ id: jid, status: "pending" }, NO_ID);
  if (!j) return "gone";
  const b = await C("booths").findOne({ id: j.booth_id, status: "active" }, NO_ID);
  if (!b) {
    await C("booth_joins").updateOne({ id: jid }, { $set: { status: "expired" } });
    return "gone";
  }
  if (!j.invitee_accepted || b.members.some((m) => !j.approvals.includes(m))) return "pending";
  const lock = await C("booth_joins").updateOne({ id: jid, status: "pending" }, { $set: { status: "finalizing" } });
  if (lock.modifiedCount !== 1) return "joined";
  if (!await claim(j.invitee_id, b.id)) {
    await C("booth_joins").updateOne({ id: jid }, { $set: { status: "expired" } });
    return "gone";
  }
  // The price the invitee saw when the proposal was made, paid to the bottom card through the Kirstu.
  // Only a player who could join is charged, and nobody joins without paying.
  if (j.price > 0) {
    const paid = await payments().pay({ fromId: j.invitee_id, toId: b.members[0], units: j.price * PIC_UNIT, kind: "join", ref: b.id });
    if (!paid.ok) {
      await C("players").updateOne({ id: j.invitee_id, booth_id: b.id }, { $set: { booth_id: null } });
      await C("booth_joins").updateOne({ id: jid }, { $set: { status: "expired" } });
      return "unpaid";
    }
  }
  const seat = await nextSeat();
  await C("booths").updateOne({ id: b.id }, { $push: { members: j.invitee_id }, $set: { [`seats.${j.invitee_id}`]: seat } });
  await C("booth_joins").updateOne({ id: jid }, { $set: { status: "accepted" } });
  await award([j.invitee_id], "group_join");
  await expireInvitesFor([j.invitee_id]);
  return "joined";
};

const myBooth = async (req, bid) => {
  const me = await current(req);
  const b = await C("booths").findOne({ id: bid, status: "active", members: me.id }, NO_ID);
  if (!b) fail(404, "Koppi on suljettu");
  return [me, b];
};

// --- Red light --------------------------------------------------------------------------------
// Red time in seconds: grows on red and holds on yellow. Green clears it only after an unbroken green
// stretch as long as the red time; an unfinished green stretch changes nothing.
const redBalance = (p, at = now()) => {
  const bank = p.red_bank || 0;
  if (!p.light_since) return bank;
  const run = (at - new Date(p.light_since)) / 1000;
  const light = lightOf(p);
  if (light === "red") return bank + run;
  if (light === "green" && run >= bank) return 0;
  return bank;
};
const greenLeft = (p) => {
  if (lightOf(p) !== "green" || !p.red_bank || !p.light_since) return 0;
  return Math.max(0, p.red_bank - (now() - new Date(p.light_since)) / 1000);
};
const round1 = (x) => Math.round(x * 10) / 10;

const purgePlayer = async (p) => {
  const pid = p.id;
  if (p.booth_id) await removeMember(p.booth_id, pid);
  await leaveGroup(C, pid);
  await endHeads(C, pid);
  await purgeDate(C, pid);
  const either = { $or: [{ from_id: pid }, { to_id: pid }] };
  await Promise.all([
    C("contacts").deleteMany(either), C("booth_invites").deleteMany(either),
    C("booth_joins").deleteMany({ $or: [{ invitee_id: pid }, { proposer_id: pid }] }),
    C("blind_queue").deleteMany({ player_id: pid }), C("posts").deleteMany({ player_id: pid }),
    C("messages").deleteMany({ from_id: pid }), C("radio").deleteMany({ from_id: pid }), C("questions").deleteMany({ player_id: pid }),
    C("concierge_msgs").deleteMany({ player_id: pid }), C("guesses").deleteMany({ player_id: pid }),
    C("cal_entries").deleteMany({ player_id: pid }), C("picsel_log").deleteMany({ player_id: pid }),
    C("whispers").deleteMany({ player_id: pid }), C("tunnels").deleteMany({ player_id: pid }),
    C("room_items").deleteMany({ player_id: pid }),
    C("room_presence").deleteMany({ $or: [{ player_id: pid }, { room: pid }] }),
    C("whispers").updateMany({}, { $pull: { replies: { player_id: pid } } }),
  ]);
  await C("players").deleteOne({ id: pid });
};

// A guest who has not signed up in time goes on red: the pixel stays, and the red light rules apply.
const guestOver = (p) => !!p.guest_until && p.guest_until <= iso(now());
const expireGuest = async (p) => {
  if (!guestOver(p) || lightOf(p) === "red") return p;
  const t = now();
  const bank = redBalance(p, t);
  const set = { light: "red", light_since: iso(t), red_bank: bank, red_deadline: iso(addMs(t, RED_LIMIT - bank * 1000)) };
  await C("players").updateOne({ id: p.id }, { $set: set });
  await C("blind_queue").deleteOne({ player_id: p.id });
  return { ...p, ...set };
};
const purgeRed = async () => {
  const over = await C("players").find({ guest_until: { $lte: iso(now()) }, light: { $ne: "red" } }, NO_ID).limit(1000).toArray();
  for (const p of over) await expireGuest(p);
  const gone = await C("players").find({ $or: [
    { light: "red", red_deadline: { $ne: null, $lte: iso(now()) } },
    ...(ACTIVATION ? [{ pending: true, created_at: { $lt: ago(PENDING_DAYS * 86400) } }] : []),
  ] }, NO_ID).limit(1000).toArray();
  for (const p of gone) await purgePlayer(p);
  return gone.length;
};
// No background timers on shared hosting: sweep at most once an hour, triggered by requests.
let lastSweep = 0;
const sweepRedSoon = () => {
  if (Date.now() - lastSweep < HOUR) return;
  lastSweep = Date.now();
  purgeRed().then((n) => n && console.log(`Deleted ${n} pixels after ${RED_DAYS} days on red`)).catch((e) => console.error("red sweep failed", e));
};

// --- Views ------------------------------------------------------------------------------------
const blindWaiting = async (pid) => !!(await C("blind_queue").findOne({ player_id: pid }, { projection: { _id: 1 } }));
const BLIND_MINUTES = 5;
const BLIND_NAME = "◇";
const blindPublic = (p) => ({ id: p.id, name: BLIND_NAME, pixel_name: "" });

// Blocks of flats: the world grows upwards. Moving on top of someone's pixel means giving up your
// own street-level pixel; the bottom owner must accept. storeys = 1 + everyone living above.
const uppersBuild = async () => Object.fromEntries((await C("players").aggregate([
  { $match: { stack_on: { $type: "string" } } }, { $group: { _id: "$stack_on", n: { $sum: 1 } } }]).toArray()).map((r) => [r._id, r.n]));
const uppersView = () => cached("uppers", uppersBuild);
const stackRequestsFor = async (me) => {
  const rs = await C("stack_requests").find({ to_id: me.id, status: "pending" }, NO_ID).limit(50).toArray();
  if (!rs.length) return [];
  const ps = Object.fromEntries((await C("players").find({ id: { $in: rs.map((r) => r.from_id) } }, NO_ID).toArray()).map((p) => [p.id, p]));
  return rs.filter((r) => ps[r.from_id]).map((r) => ({ id: r.id, from: { id: r.from_id, name: ps[r.from_id].pixel_name || ps[r.from_id].name } }));
};

const lobbyView = async (me) => {
  const others = (await cached("online", onlineLobby)).filter((p) => p.id !== me.id).slice(0, 200);
  const idset = new Set(others.map((o) => o.id));
  let [linksAll, invites, joins, opened, cview, bfresh] = await Promise.all([
    C("contacts").find({ $or: [{ from_id: me.id }, { to_id: me.id }] }, NO_ID).limit(2000).toArray(),
    C("booth_invites").find({ status: "pending", $or: [{ from_id: me.id }, { to_id: me.id }] }, NO_ID).limit(200).toArray(),
    C("booth_joins").find({ invitee_id: me.id, status: "pending" }, NO_ID).limit(50).toArray(),
    cached("opened", onlineOpened), conciergeView(me), boardFresh(me)]);
  const links = linksAll.filter((c) => idset.has(c.from_id === me.id ? c.to_id : c.from_id));
  const uppers = await uppersView();
  if (!(me.id in opened)) opened = { ...opened, ...(await latestPosts([me.id])) };
  const rel = {};
  for (const c of links) {
    const other = c.from_id === me.id ? c.to_id : c.from_id;
    rel[other] = c.status === "accepted" ? "contact" : (c.from_id === me.id ? "pending_out" : "pending_in");
  }
  for (const inv of invites) {
    const other = inv.from_id === me.id ? inv.to_id : inv.from_id;
    if (rel[other] === "contact") rel[other] = inv.from_id === me.id ? "booth_out" : "booth_in";
  }
  const nameOf = Object.fromEntries(others.map((o) => [o.id, o.pixel_name || o.name]));
  const groupInvites = [];
  if (joins.length) {
    const jbooths = Object.fromEntries((await C("booths").find({ id: { $in: joins.map((j) => j.booth_id) }, status: "active" }, NO_ID).toArray()).map((b) => [b.id, b]));
    const memberIds = Object.values(jbooths).flatMap((b) => b.members);
    const jnames = Object.fromEntries((await C("players").find({ id: { $in: memberIds } }, { projection: { _id: 0, id: 1, name: 1, pixel_name: 1 } }).toArray()).map((p) => [p.id, p.pixel_name || p.name]));
    for (const j of joins) {
      const b = jbooths[j.booth_id];
      if (!b) continue;
      groupInvites.push({ id: j.id, members: b.members.filter((m) => m in jnames).map((m) => jnames[m]),
        accepted: j.invitee_accepted, waiting: b.members.filter((m) => !j.approvals.includes(m)).length, price: j.price || 0 });
    }
  }
  return {
    lobby: others.map((o) => ({ ...pub(o), relation: rel[o.id] || "none", fresh: opened[o.id] === false, storeys: 1 + (uppers[o.id] || 0), stack_price: o.stack_on ? 0 : o.stack_price || 0 })),
    stack_requests: await stackRequestsFor(me),
    my_wall: { fresh: opened[me.id] === false },
    piles: await pilesView(),
    concierge: cview,
    board_fresh: bfresh,
    contact_requests: links.filter((c) => c.status === "pending" && c.to_id === me.id)
      .map((c) => ({ id: c.id, from: { id: c.from_id, name: nameOf[c.from_id] } })),
    booth_invites: invites.filter((i) => i.to_id === me.id && i.from_id in nameOf)
      .map((i) => ({ id: i.id, from: { id: i.from_id, name: nameOf[i.from_id] } })),
    group_invites: groupInvites,
    blind_waiting: await blindWaiting(me.id),
  };
};

const boothView = async (me, bid) => {
  let b = await C("booths").findOne({ id: bid, status: "active" }, NO_ID);
  if (!b) {
    await C("players").updateOne({ id: me.id, booth_id: bid }, { $set: { booth_id: null } });
    return null;
  }
  const stale = await C("players").find({ id: { $in: b.members }, last_seen: { $lt: ago(STALE_SECONDS) } }, { projection: { _id: 0, id: 1 } }).limit(20).toArray();
  for (const s of stale) await removeMember(bid, s.id);
  b = await C("booths").findOne({ id: bid, status: "active" }, NO_ID);
  if (!b) return null;
  if (b.blind && b.ends_at <= iso(now())) {
    await closeBooth(bid);
    return null;
  }
  const players = await C("players").find({ id: { $in: b.members } }, NO_ID).limit(20).toArray();
  const pmap = Object.fromEntries(players.map((p) => [p.id, p]));
  const onlineCut = ago(ONLINE_SECONDS);
  const members = b.members.filter((m) => m !== me.id && pmap[m]).map((m) => ({
    ...(b.blind ? blindPublic(pmap[m]) : pub(pmap[m])), online: pmap[m].last_seen >= onlineCut, seat: b.seats[m] }));
  const joins = await C("booth_joins").find({ booth_id: bid, status: "pending" }, NO_ID).limit(20).toArray();
  const invPlayers = await C("players").find({ id: { $in: joins.map((j) => j.invitee_id) } }, NO_ID).limit(20).toArray();
  const invName = Object.fromEntries(invPlayers.map((p) => [p.id, p.pixel_name || p.name]));
  const pending = joins.map((j) => ({
    id: j.id, invitee: { id: j.invitee_id, name: invName[j.invitee_id] ?? "?" },
    proposer: (pmap[j.proposer_id] || { name: "?" }).name,
    approved_by: j.approvals.filter((a) => pmap[a]).map((a) => pmap[a].name),
    i_approved: j.approvals.includes(me.id), invitee_accepted: j.invitee_accepted,
    needed: b.members.length + 1,
    have: j.approvals.filter((a) => b.members.includes(a)).length + (j.invitee_accepted ? 1 : 0),
  }));
  const pendingIds = new Set(joins.map((j) => j.invitee_id));
  const lobbyPlayers = await cached("online", onlineLobby);
  const mine = await C("contacts").find({ status: "accepted", $or: [{ from_id: me.id }, { to_id: me.id }] }, { projection: { _id: 0, from_id: 1, to_id: 1 } }).limit(2000).toArray();
  const friends = new Set(mine.flatMap((c) => [c.from_id, c.to_id]));
  const addable = lobbyPlayers.filter((p) => !pendingIds.has(p.id) && friends.has(p.id)).map(pub);
  const blind = b.blind ? { ends_at: b.ends_at, i_liked: (b.likes || []).includes(me.id) } : null;
  const themes = Object.fromEntries(players.map((p) => [p.id, p.pixel_name || p.name]));
  return { id: b.id, seat: b.seats[me.id], members, theme: pileTheme(b, themes), theme_next: b.theme_next ?? null, join_price: b.join_price || 0,
    admin_id: b.members[0], is_admin: b.members[0] === me.id,
    pending_joins: blind ? [] : pending, addable: blind ? [] : addable, blind, blueprint: null };
};

// --- App --------------------------------------------------------------------------------------
const app = express();
app.disable("x-powered-by");
app.use(compression());
app.set("trust proxy", true);
const api = express.Router();

app.use("/api", (req, res, next) => {
  connectDb().then(
    () => next(),
    (e) => {
      console.error("mongo connect:", e.message);
      res.status(503).json({ detail: "Tietokanta ei vastaa, yritä hetken päästä uudelleen." });
    },
  );
});
app.use("/api", express.json({ limit: "64kb" }));
app.use("/api", (req, res, next) => {
  const cookies = parseCookies(req.headers.cookie);
  let tok = cookies[COOKIE];
  if (!["same-origin", "none"].includes(req.headers["sec-fetch-site"] || "same-origin")) tok = undefined;
  req.token = req.headers["x-token"] || tok;
  if (req.method !== "GET") {
    clearCache();
    res.on("finish", () => clearCache());
  }
  const origin = req.headers.origin;
  const allowed = (process.env.CORS_ORIGINS || "").split(",").filter(Boolean);
  if (origin && (allowed.includes(origin) || allowed.includes("*"))) {
    res.set("Access-Control-Allow-Origin", origin);
    res.set("Access-Control-Allow-Credentials", "true");
    res.set("Vary", "Origin");
    if (req.method === "OPTIONS") {
      res.set("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
      res.set("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "*");
      return res.sendStatus(204);
    }
  }
  return next();
});

api.get("/", (req, res) => res.json({ message: "ok" }));

api.post("/join", async (req, res) => {
  const body = req.body || {};
  const name0 = str(body, "name", { min: 1, max: 16 });
  const light = oneOf(body, "light", LIGHTS, "green");
  const pixelName = str(body, "pixel_name", { max: 24, optional: true, def: "" });
  const gender = body.gender == null || body.gender === "" ? "" : oneOf(body, "gender", GENDERS, "");
  // The entry gift: one photo of a real thing, given to the concierge's store.
  const gift = body.gift_img == null || body.gift_img === "" ? null : str(body, "gift_img", { min: 30, max: ROOM_IMG_MAX });
  if (gift && !/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(gift)) fail(422, "Kuvan pitää olla PNG");
  const photoKey = body.photo_key == null || body.photo_key === "" ? null : str(body, "photo_key", { min: 32, max: 32 });
  if (photoKey && !KEY_RE.test(photoKey)) fail(422, "Kuvaa ei voitu lukea");
  const name = name0.trim();
  if (!name) fail(400, "Nimi puuttuu");
  // One pixel per phone number, ever: the number is proven with an SMS code and bound to the
  // pixel together with the photo key.
  const phone = phoneRequired() ? normalizePhone(str(body, "phone", { min: 5, max: 32 })) : null;
  if (phone && !photoKey) fail(422, "Tuliaiskuva puuttuu");
  await rateLimit(req, "join", JOINS_PER_HOUR);
  const pid = newId();
  let phoneKey = null;
  if (phone) {
    if (!(await checkCode(phone, body.code))) fail(403, "Koodi on väärä tai vanhentunut");
    phoneKey = await phoneHash(C, phone);
    try {
      await C("phone_registry").insertOne({ _id: phoneKey, player_id: pid, created_at: iso(now()) });
    } catch (e) {
      if (!isDup(e)) throw e;
      fail(409, "Tällä numerolla on jo liitytty Picseliin. Jokaisella on vain yksi pikseli, eikä uutta voi tehdä. Palaa pikseliisi kuvalla tai numerolla.");
    }
  }
  await purgeRed();
  const t = now();
  // The very first pixel of an empty game has nobody to activate it.
  const pending = ACTIVATION && !!(await C("players").findOne({ pending: { $ne: true } }, { projection: { _id: 1 } }));
  const p = { id: pid, name, token: newToken(), login_key: newToken(), ...(pending ? { pending: true } : {}), pixel_name: squash(pixelName), booth_id: null, help_left: HELP_REQUESTS,
    light, light_since: iso(t), red_bank: 0, red_deadline: light === "red" ? iso(addMs(t, RED_LIMIT)) : null,
    last_seen: iso(t), created_at: iso(t), gender, ...(gender === "nainen" ? { figure: "mekko" } : {}),
    name_key: nameKey(name), gift_id: gift ? newId() : null, photo_key: photoKey, ...(phoneKey ? { phone_key: phoneKey } : {}) };
  try {
    await C("players").insertOne({ ...p });
  } catch (e) {
    if (phoneKey) await C("phone_registry").deleteOne({ _id: phoneKey, player_id: pid });
    throw e;
  }
  if (gift) await C("concierge_stash").insertOne({ id: p.gift_id, img: gift, from_id: p.id, created_at: iso(t) });
  setSession(res, p.token);
  res.json({ token: p.token, me: pub(p) });
});

// Just play: a pixel with full player rights (not admin), no questions asked.
api.post("/guest", async (req, res) => {
  await rateLimit(req, "join", JOINS_PER_HOUR);
  await purgeRed();
  const t = now();
  const name = `Pelaaja${1000 + randBelow(9000)}`;
  const p = { id: newId(), name, token: newToken(), login_key: newToken(), pixel_name: "", booth_id: null, help_left: HELP_REQUESTS,
    light: "green", light_since: iso(t), red_bank: 0, red_deadline: null, last_seen: iso(t), created_at: iso(t),
    gender: "", name_key: nameKey(name), gift_id: null, photo_key: null, guest_until: iso(addMs(t, GUEST_PLAY)) };
  await C("players").insertOne({ ...p });
  setSession(res, p.token);
  res.json({ token: p.token, me: pub(p) });
});

// Signing up opens when the free play is over; the same pixel is kept and the light turns green.
api.post("/guest/register", async (req, res) => {
  const me = await current(req);
  if (!guestOver(me)) fail(409, "Kirjautuminen ei ole vielä auki");
  const body = req.body || {};
  const name = str(body, "name", { min: 1, max: 16 }).trim();
  if (!name) fail(400, "Nimi puuttuu");
  const pixelName = str(body, "pixel_name", { min: 1, max: 24 });
  const gender = oneOf(body, "gender", GENDERS, "");
  const gift = str(body, "gift_img", { min: 30, max: ROOM_IMG_MAX });
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(gift)) fail(422, "Kuvan pitää olla PNG");
  const photoKey = str(body, "photo_key", { min: 32, max: 32 });
  if (!KEY_RE.test(photoKey)) fail(422, "Kuvaa ei voitu lukea");
  const phone = phoneRequired() ? normalizePhone(str(body, "phone", { min: 5, max: 32 })) : null;
  await rateLimit(req, "join", JOINS_PER_HOUR);
  let phoneKey = null;
  if (phone) {
    if (!(await checkCode(phone, body.code))) fail(403, "Koodi on väärä tai vanhentunut");
    phoneKey = await phoneHash(C, phone);
    try {
      await C("phone_registry").insertOne({ _id: phoneKey, player_id: me.id, created_at: iso(now()) });
    } catch (e) {
      if (!isDup(e)) throw e;
      fail(409, "Tällä numerolla on jo liitytty Picseliin.");
    }
  }
  const t = iso(now());
  const giftId = newId();
  await C("players").updateOne({ id: me.id }, {
    $set: { name, name_key: nameKey(name), pixel_name: squash(pixelName), gender, ...(gender === "nainen" ? { figure: "mekko" } : {}),
      gift_id: giftId, photo_key: photoKey, ...(phoneKey ? { phone_key: phoneKey } : {}),
      light: "green", light_since: t, red_bank: 0, red_deadline: null },
    $unset: { guest_until: "" },
  });
  await C("concierge_stash").insertOne({ id: giftId, img: gift, from_id: me.id, created_at: t });
  res.json({ ok: true });
});

// The concierge's store: every newcomer's entry gift. Shown on the join screen, no session needed.
api.get("/stash", async (req, res) => {
  const [count, recent] = await Promise.all([
    C("concierge_stash").countDocuments({}),
    C("concierge_stash").find({}, { projection: { _id: 0, img: 1 } }).sort({ created_at: -1 }).limit(12).toArray(),
  ]);
  res.json({ count, recent });
});

// Coming back: your name + the very photo you gave as your entry gift. It stays in your phone;
// the browser sends only its fingerprint (128-bit hash as hex), and it must be near the one saved
// at join. RETURN_FAILS wrong photos per name an hour.
const RETURN_FAILS = 5;
const KEY_MAX_DIFF = 12; // bits of 128 that may differ (re-saving, resizing, recompressing)
const KEY_RE = /^[0-9a-f]{32}$/;
const nameKey = (n) => n.trim().toLowerCase().replace(/\s+/g, " ");
const failKey = (key) => `return_fail:${key}:${Math.floor(Date.now() / HOUR)}`;
const bitsApart = (a, b) => {
  let n = 0;
  for (let i = 0; i < 32; i++) {
    let x = parseInt(a[i], 16) ^ parseInt(b[i], 16);
    while (x) {
      n += x & 1;
      x >>= 1;
    }
  }
  return n;
};
api.post("/return", async (req, res) => {
  const key = nameKey(str(req.body, "name", { min: 1, max: 16 }));
  const photoKey = str(req.body, "photo_key", { min: 32, max: 32 });
  if (!key) fail(400, "Nimi puuttuu");
  if (!KEY_RE.test(photoKey)) fail(422, "Kuvaa ei voitu lukea");
  await rateLimit(req, "return", JOINS_PER_HOUR);
  if (((await C("rate_limits").findOne({ _id: failKey(key) }))?.n || 0) >= RETURN_FAILS) {
    fail(429, "Liian monta väärää kuvaa. Yritä tunnin päästä uudelleen.");
  }
  const owners = await C("players").find({ name_key: key, photo_key: { $type: "string" } }, NO_ID)
    .sort({ created_at: -1 }).limit(5).toArray();
  const p = owners.find((o) => bitsApart(o.photo_key, photoKey) <= KEY_MAX_DIFF);
  if (!p) {
    await C("rate_limits").updateOne({ _id: failKey(key) },
      { $inc: { n: 1 }, $setOnInsert: { expire_at: addMs(now(), 2 * HOUR) } }, { upsert: true });
    fail(403, "Kuva ja nimi eivät täsmää. Näytä sama kuva, jonka annoit tuliaiseksi.");
  }
  await C("players").updateOne({ id: p.id }, { $set: { last_seen: iso(now()) } });
  setSession(res, p.token);
  res.json({ token: p.token, me: pub(p) });
});

// --- QR key and face-to-face activation ------------------------------------------------------
// Every pixel has a login key, shown as a QR code: showing it (camera or saved picture) brings
// the player back on any device. A new pixel also shows a short-lived activation QR code that a
// player who is already in must scan with the game, face to face.
const QR_KEY_RE = /^[A-Za-z0-9_-]{20,64}$/;
const actCode = async (me) => {
  if (me.act_code && me.act_expires > iso(addMs(now(), 2 * MIN))) return { code: me.act_code, expires_at: me.act_expires };
  const code = newToken();
  const expires = iso(addMs(now(), ACT_CODE_TTL));
  await C("players").updateOne({ id: me.id }, { $set: { act_code: code, act_expires: expires } });
  return { code, expires_at: expires };
};
const activationsLeft = async (me) => ACTIVATIONS_PER_PERIOD - await C("players").countDocuments(
  { activated_by: me.id, activated_at: { $gte: iso(new Date(Date.now() - ACTIVATION_PERIOD)) } });
const findPending = async (req) => {
  const code = str(req.body, "code", { min: 20, max: 64 });
  if (!QR_KEY_RE.test(code)) fail(422, "Tämä ei ole Picselin aktivointikoodi");
  const p = await C("players").findOne({ act_code: code, pending: true }, NO_ID);
  if (!p || p.act_expires < iso(now())) fail(404, "Koodi on vanhentunut. Pyydä uutta koodia näkyviin.");
  return p;
};

api.get("/me/key", async (req, res) => {
  const me = await current(req, { pending: true });
  let key = me.login_key;
  if (!key) {
    key = newToken();
    await C("players").updateOne({ id: me.id, login_key: { $exists: false } }, { $set: { login_key: key } });
    key = (await C("players").findOne({ id: me.id }, NO_ID)).login_key;
  }
  res.json({ key, name: me.name });
});

api.post("/activate/preview", async (req, res) => {
  const me = await current(req);
  const p = await findPending(req);
  res.json({ name: p.name, pixel_name: p.pixel_name || "", gender: p.gender || "", left: await activationsLeft(me) });
});

api.post("/activate", async (req, res) => {
  const me = await current(req);
  if (!me.admin && lightOf(me) === "red") fail(403, "Valosi on punainen");
  const p = await findPending(req);
  if (!me.admin && (await activationsLeft(me)) <= 0) {
    fail(429, `Olet päästänyt sisään jo ${ACTIVATIONS_PER_PERIOD} uutta tämän pelikuukauden aikana. Yritä myöhemmin.`);
  }
  const t = iso(now());
  const r = await C("players").updateOne({ id: p.id, pending: true, act_code: p.act_code },
    { $set: { activated_by: me.id, activated_at: t, last_seen: t }, $unset: { pending: "", act_code: "", act_expires: "" } });
  if (r.modifiedCount !== 1) fail(409, "Pikseli on jo aktivoitu");
  res.json({ ok: true, name: p.name, left: await activationsLeft(me) });
});

api.post("/return/qr", async (req, res) => {
  const key = str(req.body, "key", { min: 20, max: 64 });
  if (!QR_KEY_RE.test(key)) fail(422, "Tämä ei ole Picselin avain");
  await rateLimit(req, "return", JOINS_PER_HOUR);
  const p = await C("players").findOne({ login_key: key }, NO_ID);
  if (!p) fail(403, "Avainta ei tunnisteta. Pikseli on ehkä poistettu.");
  await C("players").updateOne({ id: p.id }, { $set: { last_seen: iso(now()) } });
  setSession(res, p.token);
  res.json({ token: p.token, me: pub(p) });
});

// Join screen settings: whether a phone number + SMS code is needed.
api.get("/join-info", (req, res) => res.json({ phone_required: phoneRequired() }));

// Send a one-time code. purpose "join": always sent; whether the number is already used is told
// only after the code is right, so nobody can look up whose number plays. purpose "return": sent
// only to numbers that have a pixel, with the same answer either way.
const SMS_PER_IP_HOUR = 10;
const SMS_PER_PHONE_HOUR = 3;
api.post("/phone/code", async (req, res) => {
  if (!phoneRequired()) fail(404, "Puhelinvarmistus ei ole käytössä");
  const phone = normalizePhone(str(req.body, "phone", { min: 5, max: 32 }));
  const purpose = oneOf(req.body, "purpose", ["join", "return"], "join");
  await rateLimit(req, "sms", SMS_PER_IP_HOUR);
  const key = await phoneHash(C, phone);
  const slot = `sms_phone:${key}:${Math.floor(Date.now() / HOUR)}`;
  const n = await C("rate_limits").findOneAndUpdate({ _id: slot },
    { $inc: { n: 1 }, $setOnInsert: { expire_at: addMs(now(), 2 * HOUR) } }, { upsert: true, returnDocument: "after" });
  if (n.n > SMS_PER_PHONE_HOUR) fail(429, "Liian monta koodia tälle numerolle. Yritä tunnin päästä.");
  let send = true;
  if (purpose === "return") {
    const reg = await C("phone_registry").findOne({ _id: key });
    send = !!(reg && (await C("players").findOne({ id: reg.player_id }, { projection: { _id: 1 } })));
  }
  if (send) await sendCode(phone);
  res.json({ ok: true });
});

// Coming back with the phone: number + a fresh code, for when the gift photo is lost.
api.post("/return/phone", async (req, res) => {
  if (!phoneRequired()) fail(404, "Puhelinvarmistus ei ole käytössä");
  const phone = normalizePhone(str(req.body, "phone", { min: 5, max: 32 }));
  await rateLimit(req, "return", JOINS_PER_HOUR);
  if (!(await checkCode(phone, req.body?.code))) fail(403, "Koodi on väärä tai vanhentunut");
  const reg = await C("phone_registry").findOne({ _id: await phoneHash(C, phone) });
  if (!reg) fail(404, "Tällä numerolla ei ole pikseliä");
  const p = await C("players").findOne({ id: reg.player_id }, NO_ID);
  if (!p) fail(410, "Pikselisi on poistettu. Samalla numerolla ei voi liittyä uudelleen.");
  await C("players").updateOne({ id: p.id }, { $set: { last_seen: iso(now()) } });
  setSession(res, p.token);
  res.json({ token: p.token, me: pub(p) });
});

api.post("/session", async (req, res) => {
  const me = await current(req);
  setSession(res, me.token);
  res.json({ ok: true });
});

api.post("/leave", async (req, res) => {
  res.clearCookie(COOKIE, { path: "/api", secure: true, httpOnly: true, sameSite: "lax" });
  const me = await current(req, { pending: true });
  await C("blind_queue").deleteOne({ player_id: me.id });
  if (me.booth_id) await removeMember(me.booth_id, me.id);
  await C("players").updateOne({ id: me.id }, { $set: { last_seen: ago(86400) } });
  res.json({ ok: true });
});

api.get("/state", async (req, res) => {
  const me = await current(req, { pending: true });
  sweepRedSoon();
  if (ACTIVATION && me.pending) {
    if (me.last_seen < ago(5)) await C("players").updateOne({ id: me.id }, { $set: { last_seen: iso(now()) } });
    return res.json({ pending: true, me: { ...pub(me), pending: true, activate: await actCode(me), pending_days: PENDING_DAYS } });
  }
  if (me.last_seen < ago(5)) await C("players").updateOne({ id: me.id }, { $set: { last_seen: iso(now()) } });
  const booth = me.booth_id ? await boothView(me, me.booth_id) : null;
  const out = {
    me: { ...pub(me), storeys: 1 + ((await uppersView())[me.stack_on || me.id] || 0), stack_floor: me.stack_floor || null,
      stack_owner: me.stack_on ? await C("players").findOne({ id: me.stack_on }, { projection: { _id: 0, id: 1, name: 1 } }) : null,
      register_open: guestOver(me),
      face: faceUrl(me), picsels: me.picsels || 0, stack_price: me.stack_price || 0, pic: (me.pic || 0) / 100, floor_at: FLOOR_PICSELS, floors_locked: true,
      activations_left: ACTIVATION ? await activationsLeft(me) : 0,
      red_until: lightOf(me) === "red" ? (me.red_deadline ?? null) : null,
      red_bank_days: round1(redBalance(me) / 86400), green_left_days: round1(greenLeft(me) / 86400) },
    booth, server_time: iso(now()),
  };
  if (booth) {
    Object.assign(out, { lobby: [], stack_requests: [], contact_requests: [], booth_invites: [], group_invites: [], piles: [],
      my_wall: { fresh: false }, concierge: null, blind_waiting: false });
  } else {
    Object.assign(out, await lobbyView(me));
  }
  res.json(out);
});

// Getting to know someone happens face to face: both stick figures stand on neighbouring tiles
// of the same room (the game maker's rule). MEET_ANYWHERE=1 turns the rule off (old tests).
const MEET_ANYWHERE = ["1", "on", "true"].includes(String(process.env.MEET_ANYWHERE || "").toLowerCase());
const SIDE_BY_SIDE = "Tutustuminen tapahtuu vierekkäin: mene samaan huoneeseen hänen viereensä ja napauta hänen päätään";
// Before getting to know anyone or talking, a player makes their face: a live camera shot
// (not a gallery picture), kept as small pixel art and shown only to people they know.
const FACE_MAX = 20000;
const NO_FACE = "Luo ensin kasvot: kuvaa ne kameralla huoneesi yläpaneelista";
const faceUrl = (p) => (p?.face_img ? `/api/img/face/${p.id}?v=${encodeURIComponent(p.face_at || "1")}` : null);
const needFace = (me) => { if (!MEET_ANYWHERE && !me.admin && !me.face_img) fail(403, NO_FACE); };
api.post("/me/face", async (req, res) => {
  const img = str(req.body, "img", { min: 30, max: FACE_MAX });
  const me = await current(req);
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(img)) fail(422, "Kuvan pitää olla PNG");
  await C("players").updateOne({ id: me.id }, { $set: { face_img: img, face_at: iso(now()) } });
  res.json({ ok: true });
});
const checkSideBySide = async (a, b) => {
  if (MEET_ANYWHERE) return;
  const fresh = iso(addMs(now(), -ROOM_STAY_MS));
  const [pa, pb] = await Promise.all([a, b].map((id) => C("room_presence").findOne({ player_id: id, at: { $gt: fresh } }, NO_ID)));
  if (!pa || !pb || pa.room !== pb.room || Math.max(Math.abs(pa.x - pb.x), Math.abs(pa.z - pb.z)) !== 1) fail(403, SIDE_BY_SIDE);
};

api.post("/contacts/request", async (req, res) => {
  const toId = str(req.body, "to_id");
  const me = await current(req);
  const target = toId !== me.id ? await onlinePlayer(toId) : null;
  if (!target) fail(404, "Pelaaja ei ole aulassa");
  const key = pairKey(me.id, toId);
  const existing = await C("contacts").findOne({ pair: key }, NO_ID);
  if (existing?.status !== "accepted") needFace(me);
  if (!existing) checkLights(me, target);
  if (!existing && !me.admin) await checkSideBySide(me.id, toId);
  if (existing) {
    if (existing.status === "pending" && existing.to_id === me.id) {
      const r = await C("contacts").updateOne({ id: existing.id, status: "pending" }, { $set: { status: "accepted" } });
      if (r.modifiedCount === 1) await award([me.id, toId], "contact");
      return res.json({ status: "accepted" });
    }
    return res.json({ status: existing.status });
  }
  await ignoreDup(C("contacts").insertOne({ id: newId(), pair: key, from_id: me.id, to_id: toId, status: "pending", created_at: iso(now()) }));
  return res.json({ status: "pending" });
});

api.post("/contacts/:cid/respond", async (req, res) => {
  const accept = bool(req.body, "accept");
  const me = await current(req);
  const c = await C("contacts").findOne({ id: req.params.cid, to_id: me.id, status: "pending" }, NO_ID);
  if (!c) fail(404, "Pyyntöä ei löytynyt");
  if (accept) {
    needFace(me);
    const r = await C("contacts").updateOne({ id: c.id, status: "pending" }, { $set: { status: "accepted" } });
    if (r.modifiedCount === 1) await award([c.from_id, me.id], "contact");
  } else {
    await C("contacts").deleteOne({ id: c.id });
  }
  res.json({ ok: true });
});

api.post("/booth/invite", async (req, res) => {
  const toId = str(req.body, "to_id");
  const me = await current(req);
  if (me.booth_id) fail(400, "Olet jo kopissa");
  const target = await onlinePlayer(toId);
  if (!target || target.booth_id) fail(404, "Pelaaja ei ole aulassa");
  if (!me.admin && !await isContact(me.id, toId)) fail(403, "Luo ensin kontakti");
  const reverse = await C("booth_invites").findOne({ from_id: toId, to_id: me.id, status: "pending" });
  if (!reverse) checkLights(me, target);
  if (reverse) return res.json({ status: "booth", booth_id: await openBooth(toId, me.id) });
  if (!await C("booth_invites").findOne({ from_id: me.id, to_id: toId, status: "pending" })) {
    await C("booth_invites").insertOne({ id: newId(), from_id: me.id, to_id: toId, status: "pending", created_at: iso(now()) });
  }
  return res.json({ status: "pending" });
});

api.post("/booth/invites/:iid/respond", async (req, res) => {
  const accept = bool(req.body, "accept");
  const me = await current(req);
  const inv = await C("booth_invites").findOne({ id: req.params.iid, to_id: me.id, status: "pending" }, NO_ID);
  if (!inv) fail(404, "Kutsua ei löytynyt");
  if (!accept) {
    await C("booth_invites").updateOne({ id: inv.id }, { $set: { status: "declined" } });
    return res.json({ status: "declined" });
  }
  if (!await onlinePlayer(inv.from_id)) {
    await C("booth_invites").updateOne({ id: inv.id }, { $set: { status: "expired" } });
    fail(409, "Kutsu ei ole enää voimassa");
  }
  return res.json({ status: "booth", booth_id: await openBooth(inv.from_id, me.id) });
});

api.post("/booth/:bid/propose", async (req, res) => {
  const toId = str(req.body, "to_id");
  const [me, b] = await myBooth(req, req.params.bid);
  if (b.blind) fail(403, "Sokkotreffeille ei voi kutsua muita");
  const target = await onlinePlayer(toId);
  if (!target || target.booth_id) fail(404, "Pelaaja ei ole aulassa");
  if (!await isContact(me.id, toId)) fail(403, "Voit ehdottaa vain omaa kontaktiasi");
  if (await C("booth_joins").findOne({ booth_id: b.id, invitee_id: toId, status: "pending" })) fail(409, "Ehdotus on jo käynnissä");
  await C("booth_joins").insertOne({ id: newId(), booth_id: b.id, invitee_id: toId, proposer_id: me.id, approvals: [me.id],
    invitee_accepted: false, status: "pending", price: b.join_price || 0, created_at: iso(now()) });
  res.json({ status: "pending" });
});

api.post("/booth/joins/:jid/vote", async (req, res) => {
  const accept = bool(req.body, "accept");
  const me = await current(req);
  const j = await C("booth_joins").findOne({ id: req.params.jid, status: "pending" }, NO_ID);
  if (!j) fail(404, "Ehdotusta ei löytynyt");
  await myBooth(req, j.booth_id);
  if (!accept) {
    await C("booth_joins").updateOne({ id: j.id }, { $set: { status: "declined" } });
    return res.json({ status: "declined" });
  }
  await C("booth_joins").updateOne({ id: j.id }, { $addToSet: { approvals: me.id } });
  return res.json({ status: await tryFinalize(j.id) });
});

api.post("/booth/joins/:jid/respond", async (req, res) => {
  const accept = bool(req.body, "accept");
  const me = await current(req);
  const j = await C("booth_joins").findOne({ id: req.params.jid, invitee_id: me.id, status: "pending" }, NO_ID);
  if (!j) fail(404, "Kutsua ei löytynyt");
  if (!accept) {
    await C("booth_joins").updateOne({ id: j.id }, { $set: { status: "declined" } });
    return res.json({ status: "declined" });
  }
  if (j.price > 0 && (me.pic || 0) < j.price * PIC_UNIT) fail(402, `Liittyminen maksaa ${j.price} pic, eivätkä picisi riitä`);
  await C("booth_joins").updateOne({ id: j.id }, { $set: { invitee_accepted: true } });
  return res.json({ status: await tryFinalize(j.id) });
});

api.post("/booth/:bid/kick", async (req, res) => {
  const toId = str(req.body, "to_id");
  const [me, b] = await myBooth(req, req.params.bid);
  if (b.members[0] !== me.id) fail(403, "Vain admin voi poistaa");
  if (toId === me.id || !b.members.includes(toId)) fail(404, "Jäsentä ei löytynyt");
  await removeMember(b.id, toId);
  res.json({ ok: true });
});

// The bottom card sets what joining the pile costs, in pic (0 = free). Proposals already made keep their price.
const MAX_JOIN_PRICE = 100000;
api.post("/booth/:bid/price", async (req, res) => {
  const price = int(req.body, "price", { min: 0, maxExcl: MAX_JOIN_PRICE + 1 });
  const [me, b] = await myBooth(req, req.params.bid);
  if (b.blind) fail(403, "Sokkotreffeille ei voi asettaa hintaa");
  if (b.members[0] !== me.id) fail(403, "Vain pinon alimmainen voi asettaa hinnan");
  await C("booths").updateOne({ id: b.id }, { $set: { join_price: price } });
  clearCache("piles");
  res.json({ ok: true, price });
});

const THEME_DAYS = 28;
api.post("/booth/:bid/theme", async (req, res) => {
  const theme0 = str(req.body, "theme", { min: 1, max: 24 });
  const [me, b] = await myBooth(req, req.params.bid);
  if (b.blind) fail(403, "Sokkotreffeillä ei ole teemaa");
  if (b.members[0] !== me.id) fail(403, "Vain pinon alimmainen voi vaihtaa teeman");
  const theme = squash(theme0);
  if (!theme) fail(400, "Tyhjä teema");
  if (b.theme_next && b.theme_next > iso(now())) fail(429, `Teeman voi vaihtaa taas ${fiDate(new Date(b.theme_next))}`);
  const next = iso(addMs(now(), THEME_DAYS * DAY));
  await C("booths").updateOne({ id: b.id }, { $set: { theme, theme_next: next } });
  clearCache("piles");
  res.json({ theme, theme_next: next });
});

api.post("/me/light", async (req, res) => {
  const light = oneOf(req.body, "light", LIGHTS);
  const me = await current(req);
  if (light === lightOf(me)) return res.json({ light });
  if (guestOver(me)) fail(403, "Rekisteröidy, niin valosi aukeaa");
  const t = now();
  const bank = redBalance(me, t);
  const deadline = light === "red" ? iso(new Date(t.getTime() + RED_LIMIT - bank * 1000)) : null;
  await C("players").updateOne({ id: me.id }, { $set: { light, light_since: iso(t), red_bank: bank, red_deadline: deadline } });
  if (light === "red") await C("blind_queue").deleteOne({ player_id: me.id });
  return res.json({ light });
});

api.post("/me/pixel-name", async (req, res) => {
  const name0 = str(req.body, "pixel_name", { max: 24 });
  const me = await current(req);
  const name = name0.trim();
  await C("players").updateOne({ id: me.id }, { $set: { pixel_name: name } });
  res.json({ pixel_name: name });
});

api.post("/wall", async (req, res) => {
  const text = str(req.body, "text", { min: 1, max: 3000 });
  const me = await current(req);
  const w = words(text);
  if (!w.length) fail(400, "Tyhjä teksti");
  if (w.length > MAX_WORDS) fail(400, `Enintään ${MAX_WORDS} sanaa`);
  const last = await C("posts").findOne({ player_id: me.id }, { projection: { _id: 0 }, sort: { created_at: -1 } });
  if (last && !last.opened_by.length) fail(409, "Odota, että joku avaa pikselisi");
  const post = { id: newId(), player_id: me.id, text: w.join(" "), opened_by: [], created_at: iso(now()) };
  await C("posts").insertOne({ ...post });
  res.json(post);
});

api.get("/players/:pid/wall", async (req, res) => {
  const me = await current(req);
  const pid = req.params.pid;
  const owner = await C("players").findOne({ id: pid }, NO_ID);
  if (!owner) fail(404, "Pelaajaa ei löytynyt");
  const posts = await C("posts").find({ player_id: pid }, NO_ID).sort({ created_at: -1 }).limit(30).toArray();
  if (posts.length && pid !== me.id && !posts[0].opened_by.includes(me.id)) {
    await C("posts").updateOne({ id: posts[0].id }, { $addToSet: { opened_by: me.id } });
    posts[0].opened_by.push(me.id);
    clearCache("opened");
    await award([pid], "wall_opened");
    await award([me.id], "wall_open");
  }
  res.json({ owner: pub(owner), posts: posts.map((p) => ({ id: p.id, text: p.text, created_at: p.created_at,
    opened: p.opened_by.length > 0, reply: p.reply || "" })) });
});

api.get("/concierge/messages", async (req, res) => {
  const me = await current(req);
  const rows = await C("concierge_msgs").find({ player_id: me.id }, { projection: { _id: 0, player_id: 0 } }).sort({ created_at: -1 }).limit(40).toArray();
  res.json(rows.reverse());
});

api.post("/concierge/ask", async (req, res) => {
  const text0 = str(req.body, "text", { min: 1, max: 500 });
  const me = await current(req);
  await rateLimit(req, "llm", LLM_PER_HOUR);
  const text = text0.trim();
  if (!text) fail(400, "Tyhjä viesti");
  res.json({ reply: await conciergeSay(me, text, false) });
});

api.post("/concierge/rescue", async (req, res) => {
  const me = await current(req);
  const last = await C("posts").findOne({ player_id: me.id }, { projection: { _id: 0 }, sort: { created_at: -1 } });
  if (!last || last.opened_by.length) fail(409, "Ei odottavaa kirjoitusta");
  await rateLimit(req, "llm", LLM_PER_HOUR);
  const reply = await conciergeSay(me, `(Nobody has opened my wall yet and I am stuck waiting. Answer in the language of my wall text.) ${last.text}`, true);
  await C("posts").updateOne({ id: last.id }, { $addToSet: { opened_by: "concierge" }, $set: { reply } });
  res.json({ reply });
});

api.get("/questions", async (req, res) => {
  const me = await current(req);
  const hide = { projection: { _id: 0, player_id: 0, concierge_tried: 0 } };
  const tops = await C("questions").find({ parent_id: null }, hide).sort({ created_at: -1 }).limit(50).toArray();
  const replies = await C("questions").find({ parent_id: { $in: tops.map((t) => t.id) } }, hide).sort({ created_at: 1 }).limit(1000).toArray();
  await C("players").updateOne({ id: me.id }, { $set: { board_seen_at: iso(now()) } });
  res.json(tops.reverse().map((t) => ({ ...t, replies: replies.filter((r) => r.parent_id === t.id) })));
});

api.post("/questions", async (req, res) => {
  const text0 = str(req.body, "text", { min: 1, max: 200 });
  const parentId = str(req.body, "parent_id", { max: 64, optional: true, def: null });
  const me = await current(req);
  const text = text0.trim();
  if (!text) fail(400, "Tyhjä viesti");
  if (parentId && !await C("questions").findOne({ id: parentId, parent_id: null }, { projection: { _id: 1 } })) fail(404, "Kysymystä ei löydy");
  await rateLimit(req, "question", QUESTIONS_PER_HOUR);
  const addressed = ADDRESSED.test(text);
  if (addressed) await rateLimit(req, "llm", LLM_PER_HOUR);
  const qid = newId();
  await C("questions").insertOne({ id: qid, player_id: me.id, name: me.name, text, parent_id: parentId || null, created_at: iso(now()) });
  if (addressed) {
    const c = await conciergeNow();
    boardAnswer(text, parentId || qid, c.mood); // answered in the background of this process
  }
  res.json({ ok: true, concierge: addressed });
});

// Admin: switched on with a secret code. The code is either ADMIN_CODE on the host, or (if that is unset)
// the first code claimed on a fresh game, which is then stored only as a scrypt hash in the database.
const hashCode = (code, salt) => scryptSync(String(code), salt, 32);
const adminCodeOk = async (code) => {
  const got = String(code || "");
  if (got.length < 8 || got.length > 200) return false;
  const env = Buffer.from(String(process.env.ADMIN_CODE || ""));
  if (env.length >= 8) {
    const g = Buffer.from(got);
    return env.length === g.length && timingSafeEqual(env, g);
  }
  const cfg = await C("config").findOne({ _id: "admin_code" });
  if (!cfg) {
    const salt = randomBytes(16);
    try {
      await C("config").insertOne({ _id: "admin_code", salt: salt.toString("hex"), hash: hashCode(got, salt).toString("hex") });
      return true; // first claim wins and sets the code
    } catch {
      return adminCodeOk(got); // lost a race: compare with the stored one
    }
  }
  return timingSafeEqual(Buffer.from(cfg.hash, "hex"), hashCode(got, Buffer.from(cfg.salt, "hex")));
};
api.post("/admin/claim", async (req, res) => {
  const me = await current(req, { pending: true }); // a new pixel waiting for activation may claim too
  await rateLimit(req, "admin", 10);
  if (!(await adminCodeOk(req.body?.code))) fail(403, "Väärä koodi");
  // Only one admin at a time: the secret code moves the role to whoever uses it now (new phone, cleared cookies).
  await C("players").updateMany({ admin: true, id: { $ne: me.id } }, { $unset: { admin: "" } });
  await C("players").updateOne({ id: me.id }, { $set: { admin: true }, $unset: { pending: "", guest_until: "" } }); // admin needs no activation or sign-up
  res.json({ admin: true });
});

api.post("/concierge/guess", async (req, res) => {
  const cell = int(req.body, "cell", { min: 0, maxExcl: CELLS });
  const me = await current(req);
  const c = await conciergeNow();
  const target_at = iso(new Date(Math.floor((now().getTime() + GUESS_AHEAD_MS) / STEP_MS) * STEP_MS));
  await C("guesses").updateOne({ player_id: me.id }, { $set: { cell, target_at, created_at: iso(now()) } }, { upsert: true });
  res.json({ guess: cell, guess_at: target_at });
});

api.get("/booth/:bid/messages", async (req, res) => {
  const [, b] = await myBooth(req, req.params.bid);
  const q = { booth_id: b.id };
  if (req.query.after) q.created_at = { $gt: String(req.query.after) };
  let rows = await C("messages").find(q, NO_ID).sort({ created_at: 1 }).limit(300).toArray();
  if (b.blind) rows = rows.map((r) => ({ ...r, from_name: BLIND_NAME }));
  res.json(rows);
});

api.post("/booth/:bid/messages", async (req, res) => {
  const text0 = str(req.body, "text", { min: 1, max: 500 });
  const [me, b] = await myBooth(req, req.params.bid);
  const text = text0.trim();
  if (!text) fail(400, "Tyhjä viesti");
  const msg = { id: newId(), booth_id: b.id, from_id: me.id, from_name: me.pixel_name || me.name, text, created_at: iso(now()) };
  await C("messages").insertOne({ ...msg });
  res.json(msg);
});

api.post("/booth/:bid/leave", async (req, res) => {
  const [me, b] = await myBooth(req, req.params.bid);
  await removeMember(b.id, me.id);
  res.json({ ok: true });
});

// --- Sokkotreffit ---
api.post("/blind/join", async (req, res) => {
  const me = await current(req);
  if (me.booth_id) fail(400, "Olet jo kopissa");
  if (!me.admin && lightOf(me) === "red") fail(403, "Valosi on punainen");
  await ignoreDup(C("blind_queue").insertOne({ player_id: me.id, created_at: iso(now()) }));
  const online = (await onlineLobby()).map((p) => p.id);
  for (;;) {
    const other = await C("blind_queue").findOneAndDelete({ player_id: { $ne: me.id, $in: online } }, { sort: { created_at: 1 } });
    if (!other) return res.json({ status: "waiting" });
    if ((await C("blind_queue").deleteOne({ player_id: me.id })).deletedCount !== 1) {
      await ignoreDup(C("blind_queue").insertOne(other));
      return res.json({ status: "waiting" });
    }
    let bid;
    try {
      bid = await openBooth(other.player_id, me.id);
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      await ignoreDup(C("blind_queue").insertOne({ player_id: me.id, created_at: iso(now()) }));
      continue;
    }
    await C("booths").updateOne({ id: bid }, { $set: { blind: true, likes: [], ends_at: iso(addMs(now(), BLIND_MINUTES * MIN)) } });
    return res.json({ status: "booth", booth_id: bid });
  }
});

api.post("/blind/leave", async (req, res) => {
  const me = await current(req);
  await C("blind_queue").deleteOne({ player_id: me.id });
  res.json({ ok: true });
});

api.post("/booth/:bid/like", async (req, res) => {
  const [me, b0] = await myBooth(req, req.params.bid);
  if (!b0.blind) fail(400, "Ei sokkotreffit");
  const b = await C("booths").findOneAndUpdate({ id: b0.id, status: "active", blind: true }, { $addToSet: { likes: me.id } }, { returnDocument: "after" });
  if (!b || !b.members.every((m) => b.likes.includes(m))) return res.json({ status: "liked" });
  const flip = await C("booths").updateOne({ id: b.id, blind: true }, { $set: { blind: false, matched_at: iso(now()) } });
  if (flip.modifiedCount !== 1) return res.json({ status: "match" });
  const [a, c] = b.members;
  const key = pairKey(a, c);
  await C("contacts").updateOne({ pair: key }, { $set: { status: "accepted" }, $setOnInsert: {
    id: newId(), from_id: a, to_id: c, created_at: iso(now()) } }, { upsert: true });
  await award([a, c], "blind_match");
  return res.json({ status: "match" });
});

// --- Calendar ---
const CAL_PER_HOUR = 30;
const CAL_MAX_OPEN = 20;
const dayKey = (y, m, d) => (y - 1) * 364 + (m - 1) * 28 + (d - 1);

// Pixel app registry: every pixel app lives on its own host and repo; Picsel only knows where it opens.
// Only https addresses are listed, so a bad row cannot open anything else in the player's browser.
api.get("/pixel-apps", async (req, res) => {
  const me = await current(req);
  const rows = await C("pixel_apps").find({ url: /^https:\/\// }, NO_ID).sort({ created_at: 1 }).limit(200).toArray();
  const permits = await C("app_permits").find({ player_id: me.id }, NO_ID).toArray();
  const st = Object.fromEntries(permits.map((x) => [x.app_id, x.status]));
  res.json(rows.map((r) => ({ id: r.id, name: r.name, url: r.url, permit: me.admin ? "granted" : st[r.id] || "none" })));
});

// A pixel app gets only the player's name and a pseudonymous id, proven by a one-time ticket: the
// ticket goes to the app in the frame address (after #, so it never reaches a server log), and the app's
// server asks Picsel to verify it. No Picsel cookie ever reaches the app's origin.
const TICKET_TTL_MS = 60000;
const sha = (x) => createHash("sha256").update(String(x)).digest("hex");
api.post("/pixel-apps/:aid/ticket", async (req, res) => {
  const me = await current(req);
  await rateLimit(req, "app_ticket", 120);
  const app0 = await C("pixel_apps").findOne({ id: req.params.aid, url: /^https:\/\// }, NO_ID);
  if (!app0) fail(404, "Äppiä ei löydy");
  // Stepping into a pixel is like boarding a ride: each pixel app needs its own permit.
  if (!me.admin && !(await C("app_permits").findOne({ _id: `${app0.id}:${me.id}`, status: "granted" }))) fail(403, "Tähän pikseliin tarvitaan erillinen pääsylupa");
  const ticket = randomBytes(24).toString("base64url");
  await C("app_tickets").insertOne({ _id: sha(ticket), app_id: app0.id, player_id: me.id, name: me.name, expire_at: iso(addMs(now(), TICKET_TTL_MS)) });
  res.json({ ticket, url: `${app0.url}${app0.url.includes("?") ? "&" : "?"}embed=1#ticket=${ticket}` });
});
api.post("/pixel-apps/:aid/permit-request", async (req, res) => {
  const me = await current(req);
  await rateLimit(req, "app_permit", 30);
  const app0 = await C("pixel_apps").findOne({ id: req.params.aid }, NO_ID);
  if (!app0) fail(404, "Äppiä ei löydy");
  await ignoreDup(C("app_permits").insertOne({ _id: `${app0.id}:${me.id}`, app_id: app0.id, player_id: me.id, name: me.name, status: "pending", requested_at: iso(now()) }));
  const cur = await C("app_permits").findOne({ _id: `${app0.id}:${me.id}` }, NO_ID);
  res.json({ permit: cur?.status || "pending" });
});
// The admin (the concierge's human for now) sees the waiting requests and grants or refuses.
api.get("/pixel-apps/:aid/permit-requests", async (req, res) => {
  const me = await current(req);
  if (!me.admin) fail(403, "Vain admin");
  const rows = await C("app_permits").find({ app_id: req.params.aid, status: "pending" }, NO_ID).sort({ requested_at: 1 }).limit(100).toArray();
  res.json(rows.map((r) => ({ player_id: r.player_id, name: r.name, requested_at: r.requested_at })));
});
api.post("/pixel-apps/:aid/permits", async (req, res) => {
  const me = await current(req);
  if (!me.admin) fail(403, "Vain admin");
  const pid = str(req.body, "player_id", { min: 1, max: 64 });
  const grant = bool(req.body, "grant");
  const id = `${req.params.aid}:${pid}`;
  if (grant) await C("app_permits").updateOne({ _id: id }, { $set: { status: "granted", granted_by: me.id, granted_at: iso(now()) } });
  else await C("app_permits").deleteOne({ _id: id });
  res.json({ ok: true });
});
// Called by the app's server, no session: consumes the ticket (valid once, 60 s).
api.get("/app-tickets/:ticket", async (req, res) => {
  await rateLimit(req, "app_ticket_verify", 600);
  const t = String(req.params.ticket || "");
  if (!/^[A-Za-z0-9_-]{20,64}$/.test(t)) fail(404, "Lippu ei kelpaa");
  const row = await C("app_tickets").findOneAndDelete({ _id: sha(t), expire_at: { $gt: iso(now()) } });
  const doc = row?.value ?? row; // driver versions differ
  if (!doc || !doc.app_id) fail(404, "Lippu ei kelpaa tai on vanhentunut");
  // The gate checks again at the door: a permit taken back after the ticket was issued stops the entry.
  const who = await C("players").findOne({ id: doc.player_id }, { projection: { admin: 1, elhot_user: 1 } });
  if (!who?.admin && !(await C("app_permits").findOne({ _id: `${doc.app_id}:${doc.player_id}`, status: "granted" }))) fail(403, "Pääsylupa on peruttu");
  const ref = appRef(doc.player_id, doc.app_id);
  await C("players").updateOne({ id: doc.player_id }, { $set: { [`${doc.app_id}_ref`]: ref } });
  // A player who started in El Hot keeps that account: the app is told which one.
  res.json({ app_id: doc.app_id, name: doc.name, player: ref, ...(doc.app_id === "elhot" && who?.elhot_user ? { user: who.elhot_user } : {}) });
});

// --- El Hot <-> Picsel: one login, both ways ------------------------------------------------------
// Stepping out of El Hot into Picsel: El Hot sends its Supabase access token (after # in the address, so
// no server log sees it). Picsel asks El Hot's auth server who the token belongs to, finds that player
// (or makes the player's pixel) and starts the session. The room key is the player's Picsel QR key
// (login_key), so the same key opens both: /app-keys/verify is how El Hot's server checks it.
const ELHOT_SUPABASE_URL = (process.env.ELHOT_SUPABASE_URL || "https://beszwtwfmzfswjfnsomd.supabase.co").trim();
const ELHOT_SUPABASE_KEY = (process.env.ELHOT_SUPABASE_KEY || "sb_publishable_ySX09Cdkpc89jxwg8ULcNA_6hsQIODn").trim();
const appRef = (pid, aid) => sha(`${pid}:${aid}`).slice(0, 32);
const elhotUser = async (req) => {
  const tok = String(req.body?.access_token || "");
  if (!/^[A-Za-z0-9._-]{20,4000}$/.test(tok)) fail(422, "El Hot -kirjautumista ei voitu lukea");
  let r;
  try {
    r = await fetch(`${ELHOT_SUPABASE_URL}/auth/v1/user`, { headers: { apikey: ELHOT_SUPABASE_KEY, Authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(8000) });
  } catch {
    fail(502, "El Hotiin ei saatu yhteyttä");
  }
  if (!r.ok) fail(401, "El Hot -kirjautuminen ei kelpaa tai on vanhentunut");
  const u = await r.json();
  if (!u || !/^[0-9a-f-]{36}$/.test(u.id || "")) fail(401, "El Hot -kirjautuminen ei kelpaa");
  return u;
};
const playerForElhot = async (u) => {
  let p = await C("players").findOne({ elhot_user: u.id }, NO_ID);
  const m = /^picsel-([0-9a-f]{32})@picsel\.elhot\.invalid$/.exec(String(u.email || ""));
  if (!p && m) {
    // This El Hot user was made from a Picsel ticket: link it back to that pixel.
    p = await C("players").findOne({ elhot_ref: m[1] }, NO_ID);
    if (!p) {
      const all = await C("players").find({}, { projection: { id: 1 } }).limit(20000).toArray();
      const hit = all.find((x) => appRef(x.id, "elhot") === m[1]);
      if (hit) p = await C("players").findOne({ id: hit.id }, NO_ID);
    }
    if (p) await C("players").updateOne({ id: p.id }, { $set: { elhot_user: u.id } });
  }
  if (p) return p;
  // Started in El Hot: this is the first time the player steps into Picsel, so a pixel is made now.
  const name = String(u.user_metadata?.full_name || String(u.email || "").split("@")[0] || "Vieras").trim().slice(0, 16) || "Vieras";
  await purgeRed();
  const t = now();
  const pending = ACTIVATION && !!(await C("players").findOne({ pending: { $ne: true } }, { projection: { _id: 1 } }));
  const fresh = { id: newId(), name, token: newToken(), login_key: newToken(), ...(pending ? { pending: true } : {}), pixel_name: "", booth_id: null,
    help_left: HELP_REQUESTS, light: "green", light_since: iso(t), red_bank: 0, red_deadline: null, last_seen: iso(t), created_at: iso(t),
    gender: "", name_key: nameKey(name), gift_id: null, photo_key: null, elhot_user: u.id };
  await C("players").updateOne({ elhot_user: u.id }, { $setOnInsert: fresh }, { upsert: true });
  return C("players").findOne({ elhot_user: u.id }, NO_ID);
};
api.post("/elhot-login", async (req, res) => {
  await rateLimit(req, "elhot_login", 60);
  const p = await playerForElhot(await elhotUser(req));
  await C("players").updateOne({ id: p.id }, { $set: { last_seen: iso(now()) } });
  setSession(res, p.token);
  res.json({ ok: true, me: pub(p) });
});
// The room key shown in El Hot: the same QR key that logs in to Picsel.
api.post("/elhot-key", async (req, res) => {
  await rateLimit(req, "elhot_key", 60);
  const p = await playerForElhot(await elhotUser(req));
  let key = p.login_key;
  if (!key) {
    await C("players").updateOne({ id: p.id, login_key: { $exists: false } }, { $set: { login_key: newToken() } });
    key = (await C("players").findOne({ id: p.id }, NO_ID)).login_key;
  }
  res.json({ key });
});
// Called by El Hot's server, no session: does this key belong to a player who may enter the app?
api.post("/app-keys/verify", async (req, res) => {
  await rateLimit(req, "app_key_verify", 600);
  const key = str(req.body, "key", { min: 20, max: 64 });
  const aid = str(req.body, "app_id", { min: 1, max: 32 });
  if (!QR_KEY_RE.test(key)) fail(404, "Avain ei kelpaa");
  const p = await C("players").findOne({ login_key: key }, NO_ID);
  if (!p) fail(404, "Avainta ei tunnisteta");
  if (!p.admin && !(await C("app_permits").findOne({ _id: `${aid}:${p.id}`, status: "granted" }))) fail(403, "Tähän pikseliin tarvitaan erillinen pääsylupa");
  const ref = appRef(p.id, aid);
  await C("players").updateOne({ id: p.id }, { $set: { [`${aid}_ref`]: ref } });
  res.json({ app_id: aid, name: p.name, player: ref, ...(aid === "elhot" && p.elhot_user ? { user: p.elhot_user } : {}) });
});

api.get("/calendar", async (req, res) => {
  const year = int(req.query, "year", { where: "query" });
  const month = int(req.query, "month", { where: "query" });
  const me = await current(req);
  const rows = await C("cal_entries").find({ year, month }, NO_ID).sort({ day: 1, created_at: 1 }).limit(500).toArray();
  res.json(rows.map((r) => ({ id: r.id, day: r.day, text: r.text, name: r.name, player_id: r.player_id,
    at: r.at ?? null, place: r.place ?? "", mine: r.player_id === me.id })));
});

api.post("/calendar", async (req, res) => {
  const text0 = str(req.body, "text", { min: 1, max: 100 });
  const place = str(req.body, "place", { max: 60, optional: true, def: "" });
  const at = parseInstant(req.body?.at);
  if (!at) fail(422, [{ loc: ["body", "at"], msg: "Input should be a valid datetime", type: "datetime_parsing" }]);
  const me = await current(req);
  const text = text0.trim();
  if (!text) fail(400, "Tyhjä merkintä");
  if (at < addMs(now(), -HOUR)) fail(400, "Aika on jo mennyt");
  if (at > addMs(now(), 364 * DAY)) fail(400, "Liian kaukana tulevaisuudessa");
  const g = gameDate();
  const today = dayKey(g.year, g.month, g.day);
  const ev = gameDate(at);
  const mine = await C("cal_entries").find({ player_id: me.id }, { projection: { _id: 0, year: 1, month: 1, day: 1 } }).toArray();
  if (mine.filter((r) => dayKey(r.year, r.month, r.day) >= today).length >= CAL_MAX_OPEN) fail(409, "Liikaa tulevia merkintöjä");
  await rateLimit(req, "cal", CAL_PER_HOUR);
  const row = { id: newId(), player_id: me.id, name: me.pixel_name || me.name, year: ev.year, month: ev.month, day: ev.day,
    text, at: iso(at), place: place.trim(), created_at: iso(now()) };
  await C("cal_entries").insertOne({ ...row });
  res.json({ id: row.id, year: ev.year, month: ev.month, day: ev.day });
});

api.delete("/calendar/:eid", async (req, res) => {
  const me = await current(req);
  const r = await C("cal_entries").deleteOne({ id: req.params.eid, player_id: me.id });
  if (r.deletedCount !== 1) fail(404, "Merkintää ei löytynyt");
  res.json({ ok: true });
});

// --- Pörssi ---
const MARKET_EVERY_MIN = 5;
const MARKET_KEEP_HOURS = 48;
const INDICES = [["lobby", "AULASSA"], ["contacts_h", "KOHTAAMISET/h"], ["booths_h", "KOPIT/h"], ["in_booths", "KOPEISSA"],
  ["groups", "PINOT"], ["msgs_h", "VIESTIT/h"], ["walls_h", "SEINÄT/h"]];

const marketNow = async () => {
  const hour = ago(3600);
  const booths = await C("booths").find({ status: "active" }, { projection: { _id: 0, id: 1, members: 1 } }).limit(1000).toArray();
  const [lobby, msgsH, contactsH, wallsH, boothsH] = await Promise.all([
    cached("online", onlineLobby),
    C("messages").countDocuments({ created_at: { $gte: hour } }),
    C("contacts").countDocuments({ status: "accepted", created_at: { $gte: hour } }),
    C("posts").countDocuments({ created_at: { $gte: hour } }),
    C("booths").countDocuments({ created_at: { $gte: hour } })]);
  return { lobby: lobby.length, contacts_h: contactsH, booths_h: boothsH, in_booths: booths.reduce((s, b) => s + b.members.length, 0),
    groups: booths.length, msgs_h: msgsH, walls_h: wallsH, piles: Object.fromEntries(booths.map((b) => [b.id, b.members.length])) };
};

const marketSample = async (live) => {
  const due = iso(addMs(now(), -MARKET_EVERY_MIN * MIN));
  const claimed = await C("counters").findOneAndUpdate({ _id: "market", $or: [{ last: { $exists: false } }, { last: { $lte: due } }] },
    { $set: { last: iso(now()) } });
  if (!claimed && await C("counters").findOne({ _id: "market" })) return;
  if (!claimed) await ignoreDup(C("counters").insertOne({ _id: "market", last: iso(now()) }));
  await C("market").insertOne({ ...live, t: iso(now()), expire_at: addMs(now(), MARKET_KEEP_HOURS * HOUR) });
};

const marketView = async () => {
  const live = await marketNow();
  await marketSample(live);
  const rows = await C("market").find({ t: { $gte: ago(24 * 3600 + 600) } }, { projection: { _id: 0, expire_at: 0 } }).sort({ t: 1 }).limit(400).toArray();
  const back = (hours) => {
    const cut = ago(hours * 3600);
    const older = rows.filter((r) => r.t <= cut);
    return older.length ? older[older.length - 1] : (rows[0] ?? null);
  };
  const h1 = back(1);
  const h24 = back(24);
  const delta = (past, k) => (past == null ? null : live[k] - (past[k] ?? 0));
  const indices = INDICES.map(([key, label]) => ({ key, label, value: live[key], d1h: delta(h1, key), d24h: delta(h24, key),
    spark: rows.map((r) => r[key] ?? 0).slice(-96) }));
  const oldPiles = h1?.piles ?? {};
  const piles = Object.entries(live.piles).map(([id, count]) => ({ id, count, d1h: h1 ? count - (oldPiles[id] ?? 0) : null }))
    .sort((a, b) => b.count - a.count || (a.id < b.id ? -1 : 1)).slice(0, 20);
  return { indices, piles, t: iso(now()) };
};

api.get("/market", async (req, res) => {
  await current(req);
  res.json(await cached("market", marketView));
});

// --- Kuiskaukset (whispers) ---
const WHISPER_CHARS = 140;
const WHISPER_RADIUS = 24;
const WHISPER_MIN = 10;
const WHISPER_DAYS = 7;
const WHISPERS_PER_HOUR = 10;
const WHISPER_REPLIES = 50;

// The player's square: the same FNV-1a hash the board uses (PixelWorld cellOf).
const pixelCell = (pid) => {
  let h = 2166136261;
  for (let i = 0; i < pid.length; i++) h = Math.imul(h ^ pid.charCodeAt(i), 16777619) >>> 0;
  return h % CELLS;
};
const cleanText = (t) => {
  const s = squash(t);
  if (!s) fail(400, "Tyhjä teksti");
  return s;
};
const farLabel = (d) => (d === 0 ? "täällä" : d <= 3 ? "vieressä" : `${d} ruudun päässä`);
const authors = async (ids) => Object.fromEntries((await C("players").find({ id: { $in: [...new Set(ids)] } }, NO_ID).toArray()).map((p) => [p.id, pub(p)]));
const authorOut = (pid, who) => {
  const p = who[pid] || { id: pid, name: "?", pixel_name: "", light: "green" };
  return { id: pid, name: p.name, theme: p.pixel_name, light: p.light, cell: pixelCell(pid) };
};
const whisperOut = (w, meId, center, who) => {
  const d = cellDistance(w.cell, center);
  return { id: w.id, text: w.text, created_at: w.created_at, dist: d, far: farLabel(d), author: authorOut(w.player_id, who), cell: w.cell,
    mine: w.player_id === meId, thanks: (w.thanked_by || []).length, thanked: (w.thanked_by || []).includes(meId), replies: (w.replies || []).length };
};
const whispersNear = async (me, center) => {
  const since = iso(addMs(now(), -WHISPER_DAYS * DAY));
  const rows = await C("whispers").find({ created_at: { $gte: since }, hidden_by: { $ne: me.id } }, NO_ID).sort({ created_at: -1 }).limit(2000).toArray();
  let radius = WHISPER_RADIUS;
  let near;
  for (;;) {
    near = rows.filter((w) => cellDistance(w.cell, center) <= radius);
    if (near.length >= WHISPER_MIN || radius >= GRID) break;
    radius = Math.min(GRID, radius * 2);
  }
  near = near.slice(0, 100);
  const who = await authors(near.map((w) => w.player_id));
  return { center, radius, grew: radius > WHISPER_RADIUS, whispers: near.map((w) => whisperOut(w, me.id, center, who)) };
};
const whisperGet = async (wid) => {
  const w = await C("whispers").findOne({ id: wid }, NO_ID);
  if (!w) fail(404, "Kuiskausta ei löytynyt");
  return w;
};

api.get("/whispers", async (req, res) => {
  const cell = int(req.query, "cell", { optional: true, where: "query" });
  const me = await current(req);
  const center = cell === null || cell < 0 || cell >= CELLS ? pixelCell(me.id) : cell;
  res.json({ ...(await whispersNear(me, center)), home: pixelCell(me.id) });
});

api.post("/whispers", async (req, res) => {
  const text0 = str(req.body, "text", { min: 1, max: WHISPER_CHARS });
  const me = await current(req);
  const text = cleanText(text0);
  await rateLimit(req, `whisper:${me.id}`, WHISPERS_PER_HOUR);
  const w = { id: newId(), player_id: me.id, cell: pixelCell(me.id), text, created_at: iso(now()), thanked_by: [], hidden_by: [], replies: [] };
  await C("whispers").insertOne({ ...w });
  res.json(whisperOut(w, me.id, w.cell, { [me.id]: pub(me) }));
});

api.get("/whispers/:wid", async (req, res) => {
  const me = await current(req);
  const w = await whisperGet(req.params.wid);
  const who = await authors([w.player_id, ...(w.replies || []).map((r) => r.player_id)]);
  const replies = (w.replies || []).map((r) => ({ id: r.id, text: r.text, created_at: r.created_at, mine: r.player_id === me.id,
    author: authorOut(r.player_id, who), op: r.player_id === w.player_id }));
  res.json({ ...whisperOut(w, me.id, w.cell, who), replies });
});

api.post("/whispers/:wid/replies", async (req, res) => {
  const text0 = str(req.body, "text", { min: 1, max: WHISPER_CHARS });
  const me = await current(req);
  const w = await whisperGet(req.params.wid);
  const text = cleanText(text0);
  if ((w.replies || []).length >= WHISPER_REPLIES) fail(409, "Ketju on täynnä");
  await rateLimit(req, `whisper_reply:${me.id}`, WHISPERS_PER_HOUR * 3);
  const r = { id: newId(), player_id: me.id, text, created_at: iso(now()) };
  await C("whispers").updateOne({ id: w.id }, { $push: { replies: r } });
  res.json({ id: r.id });
});

api.post("/whispers/:wid/thanks", async (req, res) => {
  const me = await current(req);
  const w = await whisperGet(req.params.wid);
  if (w.player_id === me.id) fail(400, "Et voi kiittää omaa kuiskaustasi");
  await C("whispers").updateOne({ id: w.id }, { $addToSet: { thanked_by: me.id } });
  res.json({ ok: true });
});

api.post("/whispers/:wid/hide", async (req, res) => {
  const me = await current(req);
  const w = await whisperGet(req.params.wid);
  if (w.player_id === me.id) await C("whispers").deleteOne({ id: w.id });
  else await C("whispers").updateOne({ id: w.id }, { $addToSet: { hidden_by: me.id } });
  res.json({ ok: true });
});

// --- Kaivaminen (tunnels) ---
// Every player starts by digging tunnels into the dim city below the board, one square at a time.
// The city below has the same 240x240 squares. Your first square is right under your own pixel;
// after that you dig a square next to your own tunnel (up, down, left or right). A square is dug
// only once: someone else's tunnel blocks yours. Every DIG_PER_PIXEL squares dug put one real pixel
// on your heap (kasa), which grows on top of your own cube: the dug pixels build the world upwards
// (user 17.12.). The heap is not the picsel points; it is counted from players.dug.
const DIG_PER_PIXEL = 5;
const DIG_MS = 1500; // one square at a time
const DIG_VIEW = 7; // squares shown around the tunnel head in each direction
const neighbours = (c) => {
  const x = c % GRID;
  const y = Math.floor(c / GRID);
  return [[x, y - 1], [x, y + 1], [x - 1, y], [x + 1, y]]
    .filter(([a, b]) => a >= 0 && b >= 0 && a < GRID && b < GRID).map(([a, b]) => b * GRID + a);
};
const tunnelView = async (me, center0) => {
  const home = pixelCell(me.id);
  const head = me.dig_head ?? null;
  const center = center0 ?? head ?? home;
  const cx = center % GRID;
  const cy = Math.floor(center / GRID);
  const x0 = Math.max(0, Math.min(GRID - (2 * DIG_VIEW + 1), cx - DIG_VIEW));
  const y0 = Math.max(0, Math.min(GRID - (2 * DIG_VIEW + 1), cy - DIG_VIEW));
  const want = [];
  for (let y = y0; y < y0 + 2 * DIG_VIEW + 1; y++) for (let x = x0; x < x0 + 2 * DIG_VIEW + 1; x++) want.push(y * GRID + x);
  const rows = await C("tunnels").find({ cell: { $in: want } }, { projection: { _id: 0, cell: 1, player_id: 1 } }).toArray();
  const dug = me.dug || 0;
  return {
    kasa: kasaOf(me),
    home, head, center, x0, y0, size: 2 * DIG_VIEW + 1,
    cells: rows.map((r) => ({ cell: r.cell, mine: r.player_id === me.id })),
    dug, per_pixel: DIG_PER_PIXEL, next_in: DIG_PER_PIXEL - (dug % DIG_PER_PIXEL), wait_ms: DIG_MS,
  };
};

api.get("/tunnel", async (req, res) => {
  const cell = int(req.query, "cell", { optional: true, where: "query" });
  const me = await current(req);
  res.json(await tunnelView(me, cell === null || cell < 0 || cell >= CELLS ? null : cell));
});

api.post("/tunnel/dig", async (req, res) => {
  const cell = int(req.body, "cell", { min: 0, maxExcl: CELLS });
  const me = await current(req);
  const home = pixelCell(me.id);
  if (me.dug) {
    const mine = await C("tunnels").findOne({ cell: { $in: neighbours(cell) }, player_id: me.id }, { projection: { _id: 1 } });
    if (!mine) fail(400, "Kaiva oman tunnelisi vierestä");
  } else if (cell !== home) {
    // If someone's tunnel already runs under your pixel, start right next to it instead.
    const taken = await C("tunnels").findOne({ cell: home }, { projection: { _id: 1 } });
    if (!taken || !neighbours(home).includes(cell)) fail(400, "Ensimmäinen ruutu kaivetaan oman pikselisi alle");
  }
  // One square at a time: claim the turn first, so parallel taps cannot dig twice.
  const t = now();
  const turn = await C("players").updateOne(
    { id: me.id, $or: [{ dig_at: { $exists: false } }, { dig_at: { $lt: iso(addMs(t, -DIG_MS)) } }] },
    { $set: { dig_at: iso(t) } });
  if (turn.modifiedCount !== 1) fail(429, "Yksi ruutu kerrallaan");
  try {
    await C("tunnels").insertOne({ cell, player_id: me.id, at: iso(t) });
  } catch (e) {
    if (!isDup(e)) throw e;
    fail(409, "Ruutu on jo kaivettu");
  }
  const p = await C("players").findOneAndUpdate({ id: me.id }, { $inc: { dug: 1 }, $set: { dig_head: cell } },
    { returnDocument: "after", projection: { _id: 0 } });
  res.json({ ...(await tunnelView(p, cell)), gained: p.dug % DIG_PER_PIXEL === 0 ? 1 : 0 });
});

// --- Pixel room: things photographed from real life, turned into pixel art and set on the floor ---
// The image is made in the browser (cropped, background removed, shrunk to pixel art) and arrives as
// a small PNG data URL. The floor is ROOM_TILES x ROOM_TILES; one thing per tile (plus what stands on it).
const ROOM_TILES = 8;
const ROOM_H = 9; // wall height in tiles: things hang on rows 0..ROOM_H-1
const ROOM_IMG_MAX = 40000;
// Every photographed thing is fitted into one of three sizes.
const ROOM_SIZES = ["mini", "midi", "maxi"];
// One new thing a game day (the day turns at 12:00 Helsinki time): a room fills up over many
// days, so it is worth coming back. Floor, walls and stacking are open to everyone from the start.
const gameDayKey = (at = now()) => {
  const g = gameDate(at);
  return `${g.year}-${g.month}-${g.day}`;
};
// Where a thing is: on the floor (x, z), on a wall (wall_x is the left wall x = 0: column z, row y;
// wall_z is the right wall z = 0: column x, row y), or on top of a floor thing (on = its id).
const PLACES = ["floor", "wall_x", "wall_z"];
const tile = (body, n = ROOM_TILES) => ({ x: int(body, "x", { min: 0, maxExcl: n }), z: int(body, "z", { min: 0, maxExcl: n }) });
// The concierge's square is one big hall open to everyone, the concierge standing in the middle.
const HALL = "concierge";
const HALL_TILES = 24;
const HALL_OWNER = { id: HALL, name: "Concierge", pixel_name: "Aula · avoin kaikille", light: "green" };
// Places to get lost in: rooms nobody owns (the squares are in frontend/src/lib/lost.js).
const LOST_ROOMS = ["lost-found", "lost-mirror", "lost-dark", "lost-wrong", "lost-radio", "lost-wait"];
const isPlace = (owner) => owner.id === HALL || LOST_ROOMS.includes(owner.id);
const tilesOf = (owner) => (owner.id === HALL ? HALL_TILES : ROOM_TILES);
const hallBlocked = (owner, t) => owner.id === HALL && [HALL_TILES / 2 - 1, HALL_TILES / 2].includes(t.x) && [HALL_TILES / 2 - 1, HALL_TILES / 2].includes(t.z);
// Pictures travel as their own small, cacheable files: the room data the game polls every few
// seconds only carries their addresses. A thing's picture never changes, so it is cached for good.
const roomItemOut = (it) => ({
  id: it.id, img: `/api/img/item/${it.id}`, x: it.x, z: it.z, y: it.y ?? 0, place: it.place || "floor", on: it.on || null,
  size: it.size || "midi", created_at: it.created_at,
});
const spot = async (me, body, size, except = null) => {
  const others = { player_id: me.id, ...(except ? { id: { $ne: except } } : {}) };
  const onId = str(body, "on", { optional: true, def: null, max: 64 });
  if (onId) {
    if (size === "maxi") fail(422, "Ihmisen kokoista ei voi nostaa toisen päälle");
    const base = await C("room_items").findOne({ id: onId, player_id: me.id }, NO_ID);
    if (!base || (base.place || "floor") !== "floor" || base.on) fail(404, "Alustaa ei löydy");
    if (base.size === "mini") fail(422, "Pienen päälle ei mahdu mitään");
    if (base.id === except) fail(422, "Tavaraa ei voi nostaa itsensä päälle");
    if (await C("room_items").findOne({ ...others, on: base.id })) fail(409, "Sen päällä on jo jotain");
    return { place: "floor", x: base.x, z: base.z, y: 0, on: base.id };
  }
  const place = body?.place ?? "floor";
  if (!PLACES.includes(place)) fail(422, "Paikka on floor, wall_x tai wall_z");
  const { x, z } = tile(body);
  if (place === "floor") {
    if (await C("room_items").findOne({ ...others, place: { $in: ["floor", null] }, on: null, x, z })) {
      fail(409, "Ruudussa on jo tavara");
    }
    return { place, x, z, y: 0, on: null };
  }
  if (size === "maxi") fail(422, "Ihmisen kokoista ei voi ripustaa seinälle");
  const y = int(body, "y", { min: 0, maxExcl: ROOM_H });
  const at = place === "wall_x" ? { x: 0, z } : { x, z: 0 };
  if (await C("room_items").findOne({ ...others, place, ...at, y })) fail(409, "Seinällä on siinä jo jotain");
  return { place, ...at, y, on: null };
};

api.post("/room/items", async (req, res) => {
  const img = str(req.body, "img", { min: 30, max: ROOM_IMG_MAX });
  const me = await current(req);
  if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(img)) fail(422, "Kuvan pitää olla PNG");
  const size = req.body?.size ?? "midi";
  if (!ROOM_SIZES.includes(size)) fail(422, "Koko on mini, midi tai maxi");
  if (me.room_added_day === gameDayKey()) fail(429, "Päivän poiminta on jo tehty. Seuraavan esineen voit poimia huomenna klo 12.");
  const where = await spot(me, req.body, size);
  const it = { id: newId(), player_id: me.id, size, ...where, created_at: iso(now()) };
  await C("room_items").insertOne({ ...it });
  // The picture itself lives in the owner's phone; the server only holds it while they are home.
  await C("room_pics").insertOne({ id: it.id, player_id: me.id, img, expire_at: picsUntil() });
  await C("players").updateOne({ id: me.id }, { $set: { room_added_day: gameDayKey() } });
  res.json(roomItemOut(it));
});

// Room pictures live in their owner's phone. While the owner is at home, their phone lends the
// pictures to the server (kept PICS_MS past the last sign of life), so visitors can see them;
// when the owner leaves they are dropped. Old pictures still kept on the server move into the
// owner's phone the next time they come home (POST /room/items/:iid/local).
const PICS_MS = 2 * 60000;
const picsUntil = () => addMs(now(), PICS_MS);
const PNG_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/;
api.post("/room/pics", async (req, res) => {
  const id = str(req.body, "id", { max: 64 });
  const img = str(req.body, "img", { min: 30, max: ROOM_IMG_MAX });
  const me = await current(req);
  if (!PNG_RE.test(img)) fail(422, "Kuvan pitää olla PNG");
  if (!await C("room_items").findOne({ id, player_id: me.id })) fail(404, "Tavaraa ei löydy");
  await C("room_pics").updateOne({ id }, { $set: { id, player_id: me.id, img, expire_at: picsUntil() } }, { upsert: true });
  res.json({ ok: true });
});
api.post("/room/items/:iid/local", async (req, res) => {
  const me = await current(req);
  const it = await C("room_items").findOne({ id: req.params.iid, player_id: me.id }, NO_ID);
  if (!it) fail(404, "Tavaraa ei löydy");
  if (it.img) {
    await C("room_pics").updateOne({ id: it.id }, { $set: { id: it.id, player_id: me.id, img: it.img, expire_at: picsUntil() } }, { upsert: true });
    await C("room_items").updateOne({ id: it.id }, { $unset: { img: "" } });
  }
  res.json({ ok: true });
});

api.post("/room/items/:iid/move", async (req, res) => {
  const me = await current(req);
  const it = await C("room_items").findOne({ id: req.params.iid, player_id: me.id }, NO_ID);
  if (!it) fail(404, "Tavaraa ei löydy");
  const where = await spot(me, req.body, it.size || "midi", it.id);
  if (where.on && (await C("room_items").findOne({ player_id: me.id, on: it.id }))) fail(409, "Ota ensin sen päältä tavara pois");
  await C("room_items").updateOne({ id: it.id }, { $set: where });
  // Whatever stood on it moves along.
  await C("room_items").updateMany({ player_id: me.id, on: it.id }, { $set: { x: where.x, z: where.z } });
  res.json(roomItemOut({ ...it, ...where }));
});

api.delete("/room/items/:iid", async (req, res) => {
  const me = await current(req);
  const r = await C("room_items").deleteOne({ id: req.params.iid, player_id: me.id });
  if (!r.deletedCount) fail(404, "Tavaraa ei löydy");
  await C("room_pics").deleteOne({ id: req.params.iid });
  // A thing standing on it drops to the floor, onto the tile that just came free.
  await C("room_items").updateMany({ player_id: me.id, on: req.params.iid }, { $set: { on: null } });
  res.json({ ok: true });
});

api.post("/stack/ask", async (req, res) => {
  const toId = str(req.body, "to_id");
  const me = await current(req);
  if (me.stack_on) fail(409, "Asut jo kerrostalossa");
  if ((await uppersBuild())[me.id]) fail(409, "Talossasi asuu jo muita: et voi luopua katupikselistäsi");
  let target = await C("players").findOne({ id: toId }, NO_ID);
  if (target?.stack_on) target = await C("players").findOne({ id: target.stack_on }, NO_ID);
  if (!target || target.id === me.id) fail(404, "Taloa ei löydy");
  checkLights(me, target);
  if (!await C("stack_requests").findOne({ from_id: me.id, to_id: target.id, status: "pending" })) {
    await C("stack_requests").insertOne({ id: newId(), from_id: me.id, to_id: target.id, status: "pending", created_at: iso(now()) });
  }
  res.json({ status: "pending", owner: { id: target.id, name: target.name } });
});

api.post("/stack/:rid/respond", async (req, res) => {
  const accept = bool(req.body, "accept");
  const me = await current(req);
  const r = await C("stack_requests").findOne({ id: req.params.rid, to_id: me.id, status: "pending" }, NO_ID);
  if (!r) fail(404, "Pyyntöä ei löytynyt");
  if (!accept) {
    await C("stack_requests").updateOne({ id: r.id }, { $set: { status: "declined" } });
    return res.json({ status: "declined" });
  }
  if (me.stack_on) fail(409, "Asut itse toisen talossa");
  const mover = await C("players").findOne({ id: r.from_id }, NO_ID);
  if (!mover || mover.stack_on || (await uppersBuild())[mover.id]) {
    await C("stack_requests").updateOne({ id: r.id }, { $set: { status: "expired" } });
    fail(409, "Muuttaja ei voi enää muuttaa");
  }
  const floor = 2 + ((await uppersBuild())[me.id] || 0);
  await C("players").updateOne({ id: mover.id, stack_on: null }, { $set: { stack_on: me.id, stack_floor: floor, stacked_at: iso(now()) } });
  await C("stack_requests").updateOne({ id: r.id }, { $set: { status: "accepted" } });
  await C("stack_requests").updateMany({ from_id: mover.id, status: "pending" }, { $set: { status: "expired" } });
  clearCache();
  res.json({ status: "accepted", floor });
});

const imgParts = (u) => {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(u || "");
  return m && { type: m[1], buf: Buffer.from(m[2], "base64") };
};
const sendImg = (res, u, cache) => {
  const d = imgParts(u);
  if (!d) fail(404, "Kuvaa ei löydy");
  res.set("Content-Type", d.type).set("Cache-Control", cache).send(d.buf);
};
// A room's pictures show only while its owner is at home (and always to the owner).
api.get("/img/item/:iid", async (req, res) => {
  const me = await current(req);
  const it = await C("room_items").findOne({ id: req.params.iid }, { projection: { _id: 0, img: 1, player_id: 1 } });
  if (it && it.player_id !== me.id && !await ownerHome(it.player_id)) fail(404, "Kuvat näkyvät vain, kun omistaja on kotona");
  const pic = it && (it.img ? it : await C("room_pics").findOne({ id: req.params.iid }, { projection: { _id: 0, img: 1 } }));
  sendImg(res, pic?.img, "private, max-age=31536000, immutable");
});
// A face is shown only to you and to people you know, and only while they are present.
api.get("/img/face/:pid", async (req, res) => {
  const me = await current(req);
  const pid = req.params.pid;
  if (pid !== me.id && !await isContact(me.id, pid)) fail(403, "Kasvot näkyvät vain tutuille");
  // ...and only while they are there: out of every room, the face is gone (and never kept in a cache).
  if (pid !== me.id && !await C("room_presence").findOne({ player_id: pid, at: { $gt: iso(addMs(now(), -ROOM_STAY_MS)) } })) {
    fail(404, "Kasvot näkyvät vain, kun hän on paikalla");
  }
  const p = pid === me.id ? me : await C("players").findOne({ id: pid }, { projection: { _id: 0, face_img: 1 } });
  sendImg(res, p?.face_img, "private, no-store");
});

// Who is in a room: everyone (you too) stands as a stick figure on a floor tile. You are in one
// room at a time; a figure fades out when it has not walked or checked in for ROOM_STAY_MS.
const ROOM_STAY_MS = 45000;
const ownerHome = async (oid) => !!await C("room_presence").findOne({ player_id: oid, room: oid, at: { $gt: iso(addMs(now(), -ROOM_STAY_MS)) } });
// Anyone may visit, except a pixel whose light is red (it wants nothing new).
const roomOwner = async (req, me) => {
  const oid = str(req.query, "owner", { optional: true, def: me.id, max: 64, where: "query" });
  if (oid === me.id) return me;
  if (oid === HALL) return HALL_OWNER;
  if (LOST_ROOMS.includes(oid)) return { id: oid, name: "?", pixel_name: "", light: "green" };
  const o = await C("players").findOne({ id: oid }, NO_ID);
  if (!o) fail(404, "Pikseliä ei löydy");
  if (me.admin) return o; // the admin goes in and out of every room, whatever the light or owner
  if (lightOf(o) === "red") fail(403, "Pikseli on punaisella, sinne ei nyt voi mennä");
  // Nobody goes into someone's room without them: the owner must be at home.
  if (!await ownerHome(o.id)) fail(403, "Huoneeseen voi mennä vain, kun omistaja on kotona");
  return o;
};
// Who is in the room. For `me`, each figure also says whether you already know them
// (contact), whether they asked you for leave to talk (ask_id) or you asked them (asked).
const roomPeople = async (rid, me = null) => {
  const here = await C("room_presence").find({ room: rid, at: { $gt: iso(addMs(now(), -ROOM_STAY_MS)) } }, NO_ID).toArray();
  const ids = here.map((h) => h.player_id);
  const ps = await C("players").find({ id: { $in: ids } }, NO_ID).toArray();
  const who = Object.fromEntries(ps.map((p) => [p.id, { ...pub(p), figure: p.figure || "tikku" }]));
  const faces = Object.fromEntries(ps.map((p) => [p.id, faceUrl(p)]));
  const rel = {};
  if (me && who[me.id]) who[me.id].face = faceUrl(me);
  if (me) {
    const cs = await C("contacts").find({ pair: { $in: ids.filter((i) => i !== me.id).map((i) => pairKey(me.id, i)) } }, NO_ID).toArray();
    for (const c of cs) {
      const other = c.from_id === me.id ? c.to_id : c.from_id;
      rel[other] = c.status === "accepted" ? { contact: true, face: faces[other] || null }
        : c.to_id === me.id ? { ask_id: c.id } : { asked: true };
    }
  }
  return here.filter((h) => who[h.player_id]).map((h) => ({ ...who[h.player_id], ...rel[h.player_id], x: h.x, z: h.z }));
};

// Talking happens only side by side; the room's one chat window (name: text) is seen by everyone in the room. Each pixel
// room has a booth (koppi) in its far corner: what is said inside it is seen only by those
// inside it.
const KOPPI = 2; // tiles 0..1 x 0..1
const SAY_MAX = 200;
const SAY_SHOW_MS = 10 * 60000; // the room's chat window shows the last ten minutes
const inKoppi = (t) => !!t && t.x < KOPPI && t.z < KOPPI;
const roomSays = async (rid, me) => {
  const mine = await C("room_presence").findOne({ player_id: me.id, room: rid, at: { $gt: iso(addMs(now(), -ROOM_STAY_MS)) } }, NO_ID);
  const since = iso(addMs(now(), -SAY_SHOW_MS));
  const says = await C("room_says").find({ room: rid, at: { $gt: since } }, NO_ID).sort({ at: 1 }).limit(60).toArray();
  return says.filter((m) => !m.koppi || m.from_id === me.id || inKoppi(mine))
    .map((m) => ({ id: m.id, from_id: m.from_id, from_name: m.from_name || "", text: m.text, koppi: !!m.koppi, age_ms: Date.now() - Date.parse(m.at) }));
};

api.post("/room/say", async (req, res) => {
  const text = str(req.body, "text", { min: 1, max: SAY_MAX }).trim();
  if (!text) fail(422, "Kirjoita jotain");
  const me = await current(req);
  const owner = await roomOwner({ query: { owner: req.body?.owner ?? undefined } }, me);
  const fresh = iso(addMs(now(), -ROOM_STAY_MS));
  const here = await C("room_presence").find({ room: owner.id, at: { $gt: fresh } }, NO_ID).toArray();
  const mine = here.find((h) => h.player_id === me.id);
  if (!mine) fail(403, "Et ole tässä huoneessa");
  needFace(me);
  const near = here.filter((h) => h.player_id !== me.id && Math.max(Math.abs(h.x - mine.x), Math.abs(h.z - mine.z)) === 1);
  const known = near.length && await C("contacts").countDocuments({ pair: { $in: near.map((h) => pairKey(me.id, h.player_id)) }, status: "accepted" });
  if (!known) fail(403, "Puhua voi vain tutun vieressä");
  const recent = await C("room_says").countDocuments({ from_id: me.id, at: { $gt: iso(addMs(now(), -60000)) } });
  if (recent >= 20) fail(429, "Hengähdä hetki");
  const at = now();
  await C("room_says").insertOne({ id: newId(), room: owner.id, from_id: me.id, from_name: me.name, text, koppi: inKoppi(mine), at: iso(at), expire_at: addMs(at, 60 * 60000) });
  res.json({ says: await roomSays(owner.id, me) });
});

// The radio room: short messages without a name, kept for a day. The sender is stored for the
// admin, who can take a message down; players never see it.
const radioList = async (me) => ({
  admin: !!me.admin,
  list: (await C("radio").find({ expire_at: { $gt: now() } }, NO_ID).sort({ at: -1 }).limit(12).toArray())
    .reverse().map((m) => ({ id: m.id, text: m.text })),
});
api.get("/radio", async (req, res) => res.json(await radioList(await current(req))));
api.post("/radio", async (req, res) => {
  const me = await current(req);
  if (me.guest_until || me.pending) fail(403, "Radioon voi puhua, kun olet rekisteröitynyt");
  const text = str(req.body, "text", { min: 1, max: 60 }).trim() || fail(422, "Kirjoita jotain");
  await rateLimit(req, "radio", 100);
  await C("radio").insertOne({ id: newId(), from_id: me.id, text, at: iso(now()), expire_at: addMs(now(), DAY) });
  res.json(await radioList(me));
});
api.delete("/radio/:rid", async (req, res) => {
  const me = await current(req);
  if (!me.admin) fail(403, "Vain admin");
  await C("radio").deleteOne({ id: String(req.params.rid) });
  res.json(await radioList(me));
});

api.get("/room", async (req, res) => {
  const me = await current(req);
  const owner = await roomOwner(req, me);
  const items = isPlace(owner) ? [] : await C("room_items").find({ player_id: owner.id }, { projection: { _id: 0, img: 0 } }).sort({ created_at: 1 }).toArray();
  // For the owner: which pictures the server holds right now, and which old ones still live here.
  let picFlags = {};
  if (owner.id === me.id && items.length) {
    const [lent, old] = await Promise.all([
      C("room_pics").find({ player_id: me.id }, { projection: { _id: 0, id: 1 } }).toArray(),
      C("room_items").find({ player_id: me.id, img: { $exists: true } }, { projection: { _id: 0, id: 1 } }).toArray()]);
    picFlags = Object.fromEntries(items.map((i) => [i.id, { pic: lent.some((l) => l.id === i.id), legacy: old.some((o) => o.id === i.id) }]));
  }
  res.json({
    tiles: tilesOf(owner), height: ROOM_H, can_add: me.room_added_day !== gameDayKey(),
    code: isPlace(owner) ? "" : await houseCode(C, owner),
    owner: pub(owner), mine: owner.id === me.id, my_figure: me.figure || "tikku",
    items: items.map((i) => ({ ...roomItemOut(i), ...picFlags[i.id] })), people: await roomPeople(owner.id, me),
    koppi: KOPPI, says: await roomSays(owner.id, me),
    build: isPlace(owner) ? [] : owner.build || [],
  });
});

// The cube's owner saves what they built; earlier saves are kept so one can step back.
api.post("/room/build", async (req, res) => {
  const me = await current(req);
  const parts = cleanBuild(req.body?.parts, tilesOf(me));
  if (!parts) fail(422, "Rakennelmaa ei voitu tallentaa");
  await rateLimit(req, "build", 300);
  // "from" tells whose layout this started as; only a real house code is written down.
  const code = cleanCode(req.body?.from);
  const source = code && await C("players").findOne({ house_code: code }, NO_ID);
  await saveBuild(C, me, parts, { by: me.pixel_name || me.name, what: source ? `kopio talosta ${code}` : "tallennus", at: now() });
  res.json({ ok: true });
});
// The log of your own cube, newest first.
api.get("/room/build/log", async (req, res) => {
  const me = await current(req);
  res.set("Cache-Control", "no-store").json({ log: [...(me.build_log || [])].reverse() });
});
// KOPIOI: another house's layout into your own console. Allowed for your screen group,
// and otherwise only when you could walk in and look (same rules as visiting).
api.get("/room/build/copy/:code", async (req, res) => {
  const me = await current(req);
  await rateLimit(req, "build_copy", 60);
  const code = cleanCode(req.params.code);
  if (!code) fail(422, "Tunnus on muotoa ABC-123");
  const source = await C("players").findOne({ house_code: code }, NO_ID);
  if (!source) fail(404, "Tunnuksella ei löydy taloa");
  if (source.id === me.id) fail(422, "Se on oma tunnuksesi");
  const group = await C("screen_groups").findOne({ members: me.id });
  if (!group?.members.includes(source.id)) await roomOwner({ query: { owner: source.id } }, me);
  res.set("Cache-Control", "no-store").json({ code, name: source.pixel_name || source.name, build: source.build || [] });
});
api.post("/room/build/undo", async (req, res) => {
  const me = await current(req);
  const history = [...(me.build_history || [])];
  if (!history.length) fail(409, "Aiempaa versiota ei ole");
  const build = history.pop();
  await saveBuild(C, me, build, { by: me.pixel_name || me.name, what: "palautus", at: now() }, history);
  res.json({ ok: true });
});

// Step into a room or walk to a tile in it (owner defaults to your own pixel).
api.post("/room/walk", async (req, res) => {
  const me = await current(req);
  const owner = await roomOwner({ query: { owner: req.body?.owner ?? undefined } }, me);
  const { x, z } = tile(req.body, tilesOf(owner));
  if (!me.admin && hallBlocked(owner, { x, z })) fail(409, "Concierge seisoo siinä");
  await C("room_presence").updateOne({ player_id: me.id }, { $set: { room: owner.id, x, z, at: iso(now()) } }, { upsert: true });
  // At home, the owner's phone keeps lending its pictures; away, they are dropped.
  if (owner.id === me.id) await C("room_pics").updateMany({ player_id: me.id }, { $set: { expire_at: picsUntil() } });
  else await C("room_pics").deleteMany({ player_id: me.id });
  res.json({ people: await roomPeople(owner.id, me) });
});

// The two figure models drawn by the game's maker: a stick figure and one in a dress.
const FIGURES = ["tikku", "mekko"];
api.post("/room/figure", async (req, res) => {
  const figure = req.body?.figure;
  const me = await current(req);
  if (!FIGURES.includes(figure)) fail(422, "Hahmo on tikku tai mekko");
  await C("players").updateOne({ id: me.id }, { $set: { figure } });
  res.json({ figure });
});

api.post("/room/leave", async (req, res) => {
  const me = await current(req);
  await C("room_presence").deleteOne({ player_id: me.id });
  await C("room_pics").deleteMany({ player_id: me.id });
  res.json({ ok: true });
});

// Public, aggregate board activity for agents (WebMCP tools in the page, the /mcp server): only
// counts, never player data. Cached for 30 s so agents cannot turn it into database load.
const STATS_MS = 30000;
let statsCache = null;
const publicStats = async () => {
  if (statsCache && Date.now() - statsCache.at < STATS_MS) return statsCache.val;
  await connectDb();
  const hour = ago(3600);
  const [lobby, booths, pixels, contactsH, boothsH, msgsH, wallsH] = await Promise.all([
    C("players").countDocuments({ last_seen: { $gte: ago(ONLINE_SECONDS) }, booth_id: null, pending: { $ne: true } }),
    C("booths").find({ status: "active" }, { projection: { _id: 0, members: 1 } }).limit(1000).toArray(),
    C("players").estimatedDocumentCount(),
    C("contacts").countDocuments({ status: "accepted", created_at: { $gte: hour } }),
    C("booths").countDocuments({ created_at: { $gte: hour } }),
    C("messages").countDocuments({ created_at: { $gte: hour } }),
    C("posts").countDocuments({ created_at: { $gte: hour } }),
  ]);
  const val = { players_in_lobby: lobby, players_in_booths: booths.reduce((s, b) => s + b.members.length, 0), piles: booths.length,
    pixels_on_board: pixels, board_squares: CELLS, contacts_last_hour: contactsH, booths_opened_last_hour: boothsH,
    booth_messages_last_hour: msgsH, wall_posts_last_hour: wallsH, measured_at: iso(now()) };
  statsCache = { at: Date.now(), val };
  return val;
};
api.get("/public/stats", async (req, res) => res.set("Cache-Control", "public, max-age=30").json(await publicStats()));

mountPic(api, { C, current, fail, str, int, now, iso, rateLimit, helsinkiParts, pad2, NO_ID, payments: payments() });
mountDig(api, { C, current, fail, rateLimit, now, iso, helsinkiParts, pad2, inOwnKoppi: async (me) => {
  const p = await C("room_presence").findOne({ player_id: me.id, room: me.id, at: { $gt: iso(addMs(now(), -ROOM_STAY_MS)) } }, NO_ID);
  return inKoppi(p);
} });
mountShop(api, { C, current, fail, int, now, iso, rateLimit, uppersBuild, checkLights, clearCache, NO_ID, payments: payments() });
mountGroup(api, { C, current, fail, newId, now, rateLimit, tiles: ROOM_TILES });
mountHead(api, { C, current, fail, newId, now, rateLimit });
mountMeter(api, { C, current, now, dbStats: async () => (await connectDb()).command({ dbStats: 1 }) });
mountGuess(api, { C, current, fail, str, int, now, iso, rateLimit, NO_ID });
mountDate(api, { C, current, fail, str, now, iso, rateLimit, NO_ID });

app.use("/api", api);
app.use("/api", (req, res) => res.status(404).json({ detail: "Not Found" }));

mountMcp(app, { getStats: publicStats });

// The built React app, from the same origin (so the Secure session cookie on /api just works).
const BUILD = process.env.FRONTEND_BUILD || path.join(ROOT, "..", "frontend", "build");
// The homepage (app shell or its Markdown twin), info pages, .md twins and the sitemap.
const notFound = mountSite(app, { indexHtml: () => path.join(BUILD, "index.html") });
mountPicandsel(app, { indexHtml: () => path.join(BUILD, "index.html") });
// Hashed bundles never change: cache them for a year. Everything else (index.html,
// sw.js, manifest, robots.txt...) must be re-checked so a new deploy shows up at once.
app.use(
  express.static(BUILD, {
    index: false,
    setHeaders: (res, file) => {
      if (file.includes(`${path.sep}static${path.sep}`)) res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      else res.setHeader("Cache-Control", "no-cache");
    },
  }),
);
// The app lives at "/" only (deep links use ?sq=), so every other unknown path is a real 404.
app.use(notFound);

// Errors: HttpError -> {detail}, bad JSON -> 422 like FastAPI, anything else -> 500.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err instanceof HttpError) return res.status(err.status).json({ detail: err.detail });
  if (err?.type === "entity.parse.failed") return res.status(422).json({ detail: [{ loc: ["body"], msg: "JSON decode error", type: "json_invalid" }] });
  console.error(err);
  return res.status(500).json({ detail: "Internal Server Error" });
});

const port = Number(process.env.PORT || 8001);
// No top-level await: Hostinger's LiteSpeed runner loads this file with require(), which
// refuses ES modules that await at the top level. The driver connects on first use.
// If the database is unreachable at start, keep serving: each /api request tries again.
connectDb()
  .then(() => ensureIndexes())
  .then(() => ACTIVATION || C("players").updateMany({ pending: true }, { $unset: { pending: "", act_code: "", act_expires: "" } }))
  .catch((e) => console.error("mongo connect:", e.message));
app.listen(port, () => console.log(`Picsel (Node) listening on ${port}`));
