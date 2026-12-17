// The concierge's temperament changes every 4 hours (server-node MOODS, same order). Its jet in the
// street view takes the temperament's colour, so you can see its mood before you ask it anything.
export const CONCIERGE_MOODS = [
  { color: "#2de2e6", name: "Utelias" }, // calm and curious
  { color: "#39ff14", name: "Käytännöllinen" }, // brisk and practical
  { color: "#ffd23f", name: "Kuiva huumori" }, // dry humour
  { color: "#9d4edd", name: "Uneksiva" }, // dreamy
  { color: "#ff8c42", name: "Kiireinen" }, // blunt and urgent like a fire chief
  { color: "#4d7cff", name: "Isällinen" }, // patient and fatherly
  { color: "#ff2e88", name: "Leikkisä" }, // playful and teasing
  { color: "#c9b8ff", name: "Hiljainen" }, // quiet and minimal
];
export const conciergeMood = (m) => (Number.isInteger(m) && CONCIERGE_MOODS[m]) || CONCIERGE_MOODS[0];
