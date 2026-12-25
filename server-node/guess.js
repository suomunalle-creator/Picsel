// The word pot (sana-arvauspeli) as a public pixel: everybody can guess, only the admin runs it.
//
// - Every signed-up house gets 1 markka, once. Guests get none. No other markkas are ever made,
//   and they cannot be bought: not with money and not with pic.
// - One guess costs 1 markka, which goes whole into the pot. The first right guess takes the pot.
// - A markka can be sent to another signed-up house.
// - One more letter of the word is shown after every 1000 guesses.
// - The admin sets the word. The pot carries over from game to game until somebody wins it.
import { newId } from "./lib.js";
import { GUESS_COST, START_MARKKA, hintOf, isRegistered, normalizeWord } from "./guess-rules.js";

const hintEvery = () => {
  const v = Number(process.env.GUESS_HINT_EVERY);
  return Number.isInteger(v) && v > 0 ? v : undefined;
};

export const GUESS_INDEXES = {
  wordpot_games: [[{ id: 1 }, { name: "id", unique: true }], [{ status: 1, created_at: -1 }, { name: "status_time" }]],
  wordpot_guesses: [[{ game_id: 1, t: -1 }, { name: "game_time" }]],
};

export const mountGuess = (api, { C, current, fail, str, int, now, iso, rateLimit, NO_ID }) => {
  const latest = async () => (await C("wordpot_games").find({}, NO_ID).sort({ created_at: -1 }).limit(1).toArray())[0] || null;

  // The starting markka: handed out the first time a signed-up house is seen, never twice.
  const grant = async (id) => {
    await C("players").updateOne(
      { id, markka_given: { $ne: true }, guest_until: { $exists: false }, pending: { $ne: true } },
      { $set: { markka_given: true }, $inc: { markka: START_MARKKA } },
    );
  };
  const mine = async (me) => {
    await grant(me.id);
    return (await C("players").findOne({ id: me.id }, NO_ID))?.markka || 0;
  };
  // Pot left over from the time guesses were paid in pics (units).
  const oldPot = (game) => game?.pot || 0;

  const view = async (game, me) => {
    const base = { markka: await mine(me), registered: isRegistered(me), cost: GUESS_COST, admin: !!me.admin };
    if (!game) return { ...base, status: "none", pot: 0 };
    const recent = await C("wordpot_guesses").find({ game_id: game.id }, { projection: { _id: 0, name: 1, word: 1, t: 1 } }).sort({ t: -1 }).limit(50).toArray();
    return {
      ...base,
      status: game.status,
      pot: game.markat || 0,
      guesses: game.guesses,
      hint: hintOf(game.word, game.guesses, hintEvery()),
      next_hint_in: (hintEvery() || 1000) - (game.guesses % (hintEvery() || 1000)),
      winner: game.status === "won" ? { name: game.winner_name, word: game.word, won: game.won_markat || 0 } : null,
      recent,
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
    await grant(me.id);
    // Pay first; the debit only goes through if the house holds a markka.
    const debit = await C("players").updateOne({ id: me.id, markka: { $gte: GUESS_COST } }, { $inc: { markka: -GUESS_COST } });
    if (!debit.modifiedCount) fail(402, isRegistered(me) ? "Sinulla ei ole markkaa" : "Markan saa vasta rekisteröitynyt pelaaja");
    // Filtered on status: if the game was closed meanwhile, the guess is not counted and the markka comes back.
    const game = await C("wordpot_games").findOneAndUpdate(
      { id: open.id, status: "open" }, { $inc: { markat: GUESS_COST, guesses: 1 } }, { returnDocument: "after", projection: { _id: 0 } },
    );
    if (!game) {
      await C("players").updateOne({ id: me.id }, { $inc: { markka: GUESS_COST } });
      fail(409, "Peli ehti päättyä");
    }
    const correct = word === game.word;
    await C("wordpot_guesses").insertOne({ id: newId(), game_id: game.id, player_id: me.id, name: me.name, word, t: iso(now()), correct });
    let won = null;
    if (correct) {
      // Only one winner: the status filter lets exactly one guess close the game.
      const closed = await C("wordpot_games").findOneAndUpdate(
        { id: game.id, status: "open" },
        { $set: { status: "won", winner_id: me.id, winner_name: me.name, won_at: iso(now()), won_markat: game.markat } },
        { returnDocument: "after", projection: { _id: 0 } },
      );
      if (closed) {
        await C("players").updateOne({ id: me.id }, { $inc: { markka: closed.won_markat, pic: oldPot(closed) } });
        won = closed.won_markat;
      }
    }
    res.json({ correct, won, ...(await view(await latest(), me)) });
  });

  // Give one markka to another signed-up house.
  api.post("/wordpot/send", async (req, res) => {
    const me = await current(req);
    const toId = str(req.body, "to_id", { min: 1, max: 64 });
    if (toId === me.id) fail(400, "Et voi lähettää itsellesi");
    await rateLimit(req, "markka", 120);
    const to = await C("players").findOne({ id: toId }, NO_ID);
    if (!isRegistered(to)) fail(409, "Vastaanottajan pitää olla rekisteröitynyt");
    await grant(me.id);
    await grant(toId);
    const debit = await C("players").updateOne({ id: me.id, markka: { $gte: 1 } }, { $inc: { markka: -1 } });
    if (!debit.modifiedCount) fail(402, isRegistered(me) ? "Sinulla ei ole markkaa" : "Markan saa vasta rekisteröitynyt pelaaja");
    const credit = await C("players").updateOne({ id: toId }, { $inc: { markka: 1 } });
    if (!credit.matchedCount) {
      await C("players").updateOne({ id: me.id }, { $inc: { markka: 1 } });
      fail(404, "Pikseliä ei löydy");
    }
    res.json({ ok: true, markka: await mine(me) });
  });

  // --- Admin: the word ---
  const needAdmin = (me) => {
    if (!me.admin) fail(403, "Vain admin");
  };
  // How the markkas have spread: how many houses hold any, and the biggest holding.
  const spread = async () => {
    const rows = await C("players").find({ markka: { $gt: 0 } }, { projection: { _id: 0, markka: 1 } }).toArray();
    return { holders: rows.length, held: rows.reduce((n, p) => n + p.markka, 0), biggest: rows.reduce((n, p) => Math.max(n, p.markka), 0) };
  };
  const shut = () => C("wordpot_games").findOneAndUpdate(
    { status: "open" }, { $set: { status: "closed", closed_at: iso(now()) } }, { returnDocument: "after", projection: { _id: 0 } },
  );

  // Admin sees the secret word, the open game and the spread of markkas.
  api.get("/wordpot/admin", async (req, res) => {
    const me = await current(req);
    needAdmin(me);
    const game = await C("wordpot_games").findOne({ status: "open" }, NO_ID);
    res.set("Cache-Control", "no-store").json({
      ...(game ? { open: true, word: game.word, pot: game.markat || 0, guesses: game.guesses } : { open: false }),
      ...(await spread()),
    });
  });

  // Set a new word. An open game is closed; an unwon pot moves to the new game.
  api.post("/wordpot/admin/word", async (req, res) => {
    const me = await current(req);
    needAdmin(me);
    const word = normalizeWord(req.body?.word);
    if (!word) fail(422, "Sana on 2–30 kirjainta");
    await shut();
    const last = await latest();
    const markat = last && last.status !== "won" ? last.markat || 0 : 0;
    if (oldPot(last) && last.status !== "won") await C("players").updateOne({ id: me.id }, { $inc: { pic: oldPot(last) } });
    await C("wordpot_games").insertOne({ id: newId(), word, status: "open", markat, guesses: 0, created_at: iso(now()) });
    res.json({ ok: true, pot: markat });
  });

  // Admin closes the game. The markkas stay in the pot and wait for the next word.
  api.post("/wordpot/admin/close", async (req, res) => {
    const me = await current(req);
    needAdmin(me);
    const old = await shut();
    if (!old) fail(409, "Peli ei ole käynnissä");
    res.json({ ok: true, pot: old.markat || 0 });
  });
};
