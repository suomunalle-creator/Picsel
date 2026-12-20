// Pure rules of the word pot (sana-arvauspeli): no database, so they can be tested alone.
export const GUESS_COST = 1; // pics per guess
export const HINT_EVERY = 1000; // one more letter is shown after this many guesses
export const MAX_SEED = 100000; // most the admin can add to the pot at once (pics)

// A word is 2-30 letters (Finnish letters included), compared in upper case.
export const normalizeWord = (s) => {
  const w = String(s ?? "").trim().toLocaleUpperCase("fi");
  return /^\p{L}{2,30}$/u.test(w) ? w : null;
};

// The hint is the first letters of the word, one more for every HINT_EVERY guesses.
// It never shows the whole word and never tells the length.
export const hintOf = (word, guesses, every = HINT_EVERY) => {
  const letters = Array.from(word || "");
  const n = Math.min(Math.floor(Math.max(0, guesses) / every), Math.max(0, letters.length - 1));
  return letters.slice(0, n).join("");
};

// One guess: the Kirstu keeps feePct %, the rest goes to the pot. Nothing is lost.
export const splitGuess = (units, feePct) => {
  const fee = Math.round((units * feePct) / 100);
  return { fee, pot: units - fee };
};
