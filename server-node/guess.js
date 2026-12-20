// The word pot (sana-arvauspeli) as a public pixel: everybody can guess, only the admin runs it.
//
// - One guess costs 1 pic. The Kirstu keeps its usual share (PIC_FEE_PERCENT, 7 %); the rest goes to the pot.
// - Pic has no money value, so the pot is paid in pics to the box of whoever guesses the word first.
// - One more letter of the word is shown after every 1000 guesses.
// - The admin sets the word. A new word while a game is open carries the pot over to the new game.
import { newId } from "./lib.js";
import { UNIT, picConfig } from "./pic.js";
import { GUESS_COST, MAX_SEED, hintOf, normalizeWord, splitGuess } from "./guess-rules.js";

const hintEvery = () => {
  const v = Number(process.env.GUESS_HINT_EVERY);
  return Number.isInteger(v) && v > 0 ? v : undefined;
};

export const GUESS_INDEXES = {
  wordpot_games: [[{ id: 1 }, { name: "id", unique: true }], [{ status: 1, created_at: -1 }, { name: "status_time" }]],
  wordpot_guesses: [[{ game_id: 1, t: -1 }, { name: "game_time" }]],
};

export const mountGuess = (api, { C, current, fail, str, int, now, iso, rateLimit, NO_ID }) => {
  const pics = (u) => u / UNIT;
  const latest = async () => (await C("wordpot_games").find({}, NO_ID).sort({ created_at: -1 }).limit(1).toArray())[0] || null;

  const view = async (game, me) => {
    if (!game) return { status: "none", cost: GUESS_COST, admin: !!me.admin };
    const recent = await C("wordpot_guesses").find({ game_id: game.id }, { projection: { _id: 0, name: 1, word: 1, t: 1 } }).sort({ t: -1 }).limit(50).toArray();
    return {
      status: game.status,
      cost: GUESS_COST,
      pot: pics(game.pot),
      guesses: game.guesses,
      hint: hintOf(game.word, game.guesses, hintEvery()),
      next_hint_in: (hintEvery() || 1000) - (game.guesses % (hintEvery() || 1000)),
      winner: game.status === "won" ? { name: game.winner_name, word: game.word, won: pics(game.won_pot) } : null,
      recent,
      admin: !!me.admin,
    };
  };

  api.get("/wordpot", async (req, res) => {
    const me = await current(req);
    res.set("Cache-Control", "no-store").json(await view(await latest(), me));
  });

  api.post("/wordpot/guess", async (req, res) => {
    const me = await current(req);
    const word = normalizeWord(req.body?.word);
    if (!word) fail(422, "Arvaus on 2–30 kirjainta");
    await rateLimit(req, "wordpot", 600);
    const open = await C("wordpot_games").findOne({ status: "open" }, NO_ID);
    if (!open) fail(409, "Peli ei ole käynnissä");
    const units = GUESS_COST * UNIT;
    // Pay first; the debit only goes through if the box holds enough.
    const debit = await C("players").updateOne({ id: me.id, pic: { $gte: units } }, { $inc: { pic: -units } });
    if (!debit.modifiedCount) fail(402, "Picit eivät riitä");
    const refund = () => C("players").updateOne({ id: me.id }, { $inc: { pic: units } });
    const { fee, pot } = splitGuess(units, picConfig().feePct);
    // Filtered on status: if the game was closed meanwhile, the guess is not counted and the pic comes back.
    const game = await C("wordpot_games").findOneAndUpdate(
      { id: open.id, status: "open" }, { $inc: { pot, guesses: 1 } }, { returnDocument: "after", projection: { _id: 0 } },
    );
    if (!game) {
      await refund();
      fail(409, "Peli ehti päättyä");
    }
    await C("pic_kirstu").updateOne({ _id: "kirstu" }, { $inc: { fees: fee, volume: units, trades: 1 } }, { upsert: true });
    await C("pic_ledger").insertOne({ id: newId(), t: iso(now()), kind: "wordpot", from: me.id, to: "wordpot", gross: units, fee, net: pot, ref: game.id });
    const correct = word === game.word;
    await C("wordpot_guesses").insertOne({ id: newId(), game_id: game.id, player_id: me.id, name: me.name, word, t: iso(now()), correct });
    let won = null;
    if (correct) {
      // Only one winner: the status filter lets exactly one guess close the game.
      const closed = await C("wordpot_games").findOneAndUpdate(
        { id: game.id, status: "open" },
        { $set: { status: "won", winner_id: me.id, winner_name: me.name, won_at: iso(now()), won_pot: game.pot } },
        { returnDocument: "after", projection: { _id: 0 } },
      );
      if (closed) {
        await C("players").updateOne({ id: me.id }, { $inc: { pic: closed.won_pot } });
        await C("pic_ledger").insertOne({ id: newId(), t: iso(now()), kind: "wordpot-win", from: "wordpot", to: me.id, gross: closed.won_pot, fee: 0, net: closed.won_pot, ref: game.id });
        won = pics(closed.won_pot);
      }
    }
    res.json({ correct, won, ...(await view(await latest(), me)) });
  });

  // --- Admin: the word and the pot ---
  const needAdmin = (me) => {
    if (!me.admin) fail(403, "Vain admin");
  };

  // Admin sees the secret word and the numbers of the open game.
  api.get("/wordpot/admin", async (req, res) => {
    const me = await current(req);
    needAdmin(me);
    const game = await C("wordpot_games").findOne({ status: "open" }, NO_ID);
    res.set("Cache-Control", "no-store").json(game ? { open: true, word: game.word, pot: pics(game.pot), guesses: game.guesses } : { open: false });
  });

  // Set a new word. An open game is closed and its pot moves to the new one; `seed` pics from the admin's box are added.
  api.post("/wordpot/admin/word", async (req, res) => {
    const me = await current(req);
    needAdmin(me);
    const word = normalizeWord(req.body?.word);
    if (!word) fail(422, "Sana on 2–30 kirjainta");
    const seed = req.body?.seed === undefined ? 0 : int(req.body, "seed", { min: 0, maxExcl: MAX_SEED + 1 });
    const seedUnits = seed * UNIT;
    if (seedUnits) {
      const d = await C("players").updateOne({ id: me.id, pic: { $gte: seedUnits } }, { $inc: { pic: -seedUnits } });
      if (!d.modifiedCount) fail(402, "Picit eivät riitä");
    }
    const old = await C("wordpot_games").findOneAndUpdate({ status: "open" }, { $set: { status: "closed", closed_at: iso(now()) } }, { returnDocument: "after", projection: { _id: 0 } });
    const game = { id: newId(), word, status: "open", pot: (old?.pot || 0) + seedUnits, guesses: 0, created_at: iso(now()) };
    await C("wordpot_games").insertOne({ ...game });
    res.json({ ok: true, pot: pics(game.pot) });
  });

  // Admin closes the game and takes the pot back to the box.
  api.post("/wordpot/admin/close", async (req, res) => {
    const me = await current(req);
    needAdmin(me);
    const old = await C("wordpot_games").findOneAndUpdate({ status: "open" }, { $set: { status: "closed", closed_at: iso(now()) } }, { returnDocument: "after", projection: { _id: 0 } });
    if (!old) fail(409, "Peli ei ole käynnissä");
    await C("players").updateOne({ id: me.id }, { $inc: { pic: old.pot } });
    res.json({ ok: true, returned: pics(old.pot) });
  });
};
