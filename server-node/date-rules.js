// Pic&sel: the dating place in the hall. Pure rules and the marked AI profiles.
export const GENDERS = ["nainen", "mies"];
export const MIN_AGE = 18;

// Both sides have to be looking for the other's gender.
export const fits = (a, b) => a.seeking.includes(b.gender) && b.seeking.includes(a.gender);

// Returns the cleaned profile, or a Finnish error message.
export const checkProfile = (d) => {
  const age = Number(d?.age);
  if (!Number.isInteger(age) || age < MIN_AGE || age > 120) return { error: "Pic&sel on vain 18 vuotta täyttäneille" };
  if (!GENDERS.includes(d.gender)) return { error: "Valitse sinua kuvaava sydän" };
  const seeking = Array.isArray(d.seeking) ? GENDERS.filter((g) => d.seeking.includes(g)) : [];
  if (!seeking.length) return { error: "Valitse, mitä sydäntä etsit" };
  if (d.consent !== true) return { error: "Tarvitsemme suostumuksesi näiden tietojen käsittelyyn" };
  const city = String(d.city ?? "").trim().slice(0, 40);
  const bio = String(d.bio ?? "").trim().slice(0, 300);
  // AI profiles are offered only when the player has ticked the box.
  return { profile: { age, gender: d.gender, seeking, city, bio, ai_ok: d.ai_ok === true } };
};

// A warning is never automatic: enough different reporters, then the admin, after the other side was heard.
export const REASONS = { hairinta: "häiritsevät viestit", uhkailu: "uhkailu", raha: "rahan pyytäminen", valeprofiili: "valeprofiili" };
export const REPORTS_NEEDED = 3;
export const REPLY_DAYS = 7;
export const WARNING_DAYS = 28;
const DAY = 86400000;

// Different people who reported since the admin last decided.
export const reporters = (reports, flag) =>
  new Set(reports.filter((r) => !flag?.decided_at || r.t > flag.decided_at).map((r) => r.from_id)).size;

// The label others see, or "" when there is no warning in force.
export const warningOf = (flag, at) => (flag?.until && flag.until > at.toISOString() ? REASONS[flag.category] : "");

export const canWarn = (flag, at) => !!flag?.asked_at && (!!flag.reply || at - new Date(flag.asked_at) >= REPLY_DAYS * DAY);
export const warningEnd = (at) => new Date(at.getTime() + WARNING_DAYS * DAY);

// A profile saved before the box existed keeps getting them.
export const aiOffered = (mine) => (mine.ai_ok === false ? [] : AI.filter((a) => fits(mine, a)));

// An AI profile likes a player when both bios share a word stem.
const stems = (t) => new Set((String(t || "").toLowerCase().match(/[a-zåäö]{4,}/g) || []).map((w) => w.slice(0, 5)));
export const aiLikes = (bot, player) => {
  const mine = stems(player.bio);
  return [...stems(bot.bio)].some((w) => mine.has(w));
};

const REPLIES = ["Moi! Kiva osuma. Mitä teet tänään?", "Kerro lisää, kuulostaa kiinnostavalta.", "Haha, hyvä. Entä mikä on lempipaikkasi?"];
export const aiReply = (n) => `${REPLIES[n % REPLIES.length]} (automaattivastaus)`;

export const AI = [
  ["Amina", 29, "Helsinki", "Sairaanhoitaja, juuret Somaliassa. Yövuorojen jälkeen paistan lettuja ja nukun koiran vieressä."],
  ["Linnea", 34, "Oulu", "Hitsaaja. Kädet aina vähän mustat. Rakennan saunaa, neuvot kelpaavat."],
  ["Mei", 27, "Espoo", "Koodari, sukua Chengdusta. Häviän sinulle shakissa vain kerran."],
  ["Priya", 31, "Tampere", "Hammaslääkäri. Teen liian tulista ruokaa ja pahoittelen jälkikäteen."],
  ["Fatima", 38, "Turku", "Opettaja ja kahden kissan henkilökunta. Kirpputorit ovat heikkouteni."],
  ["Saana", 24, "Rovaniemi", "Poroperheestä, opiskelen biologiaa. Moottorikelkka käynnistyy, herätyskello ei."],
  ["Grace", 33, "Vantaa", "Bussikuski, Ghanasta Suomeen lapsena. Laulan kuorossa ja ratissa hiljaa."],
  ["Yuki", 41, "Helsinki", "Keramiikkaa ja kylmäuintia. Mukini ovat vinoja tahallaan, yleensä."],
  ["Valentina", 28, "Lahti", "Kokki Kolumbiasta. Opettelen suomea, puhekieli voittaa vielä."],
  ["Hilla", 45, "Joensuu", "Metsuri. Puhun vähän, mutta kahvi on hyvää."],
  ["Noor", 26, "Jyväskylä", "Arkkitehtiopiskelija. Piirrän taloja, joihin en itse haluaisi muuttaa."],
  ["Aino-Kaisa", 36, "Kuopio", "Lypsän aamulla, tanssin lavatansseissa illalla."],
  ["Leila", 44, "Espoo", "Tilitoimiston pyörittäjä, Iranista. Runoja en kirjoita, kuitteja luen."],
  ["Ronja", 23, "Pori", "Automaalari ja rullaluistelija. Polvet täynnä tarinoita."],
  ["Thandiwe", 30, "Tampere", "Tutkin vesistöjä. Tulen Etelä-Afrikasta, avantoon en vieläkään."],
  ["Kerttu", 52, "Mikkeli", "Eläkepäivät ovat kaukana, mökki lähellä. Sienestän tosissani."],
  ["Daniela", 39, "Vaasa", "Sähköasentaja Romaniasta. Korjaan lamppusi, en huumorintajuasi."],
  ["Siru", 29, "Helsinki", "Tatuoija, hiljainen aamuisin. Piirrän sinut, jos istut paikallasi."],
  ["Ngoc", 35, "Vantaa", "Kukkakauppias, juuret Vietnamissa. Perjantaisin pho-keittoa."],
  ["Marja", 48, "Seinäjoki", "Rekkakuski. Kuuntelen äänikirjoja ja tiedän parhaat taukopaikat."],
  ["Elif", 32, "Turku", "Fysioterapeutti Turkista. Istut huonosti, tiedän sen jo."],
  ["Vilma", 25, "Oulu", "Pelaan roolipelejä ja myyn rautakaupassa. Tunnen ruuvisi."],
  ["Isabel", 46, "Porvoo", "Kuvataiteilija Chilestä. Maalia on hiuksissa useimpina päivinä."],
  ["Katja", 37, "Kotka", "Merivartija. Rauhallinen myrskyssä, hermostun palapeleistä."],
  ["Aaliyah", 27, "Helsinki", "Lastentarhanopettaja. Vapaapäivinä kiipeilen ja syön paahtoleipää."],
  ["Olga", 42, "Lappeenranta", "Pianonvirittäjä. Kuulen, jos tuolisi narisee."],
  ["Meeri", 31, "Hämeenlinna", "Eläintenhoitaja. Tuoksun joskus alpakalle."],
  ["Sofia", 33, "Rauma", "Laivansuunnittelija Kreikasta. Kaipaan aurinkoa, jäin silti."],
  ["Tuuli", 40, "Kajaani", "Palomies ja pitsinnyplääjä. Kyllä, molempia."],
  ["Rahel", 28, "Jyväskylä", "Leipuri, juuret Eritreassa. Herään kolmelta, treffit mieluiten päivällä."]
].map(([name, age, city, bio], i) => ({ id: `ai${i}`, name, age, city, bio, gender: "nainen", seeking: [...GENDERS], ai: true }));
