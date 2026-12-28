import axios from "axios";

const API = `${process.env.REACT_APP_BACKEND_URL}/api`;
const LEGACY = "pikselikoppi_token";

const http = axios.create({ baseURL: API, withCredentials: true });

// Pictures (room things, faces) come as addresses of their own cacheable files: point them at the
// game's server, wherever it runs.
const ORIGIN = process.env.REACT_APP_BACKEND_URL || "";
const fixPics = (v) => {
  if (Array.isArray(v)) v.forEach(fixPics);
  else if (v && typeof v === "object") {
    for (const k of ["img", "face"]) if (typeof v[k] === "string" && v[k].startsWith("/api/img/")) v[k] = ORIGIN + v[k];
    Object.values(v).forEach((x) => typeof x === "object" && fixPics(x));
  }
  return v;
};
http.interceptors.response.use((r) => {
  fixPics(r.data);
  return r;
});

export const adoptLegacy = async () => {
  const old = localStorage.getItem(LEGACY);
  if (!old) return;
  localStorage.removeItem(LEGACY);
  await http.post("/session", null, { headers: { "X-Token": old } }).catch(() => {});
};

export const errText = (e) => {
  const d = e?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d[0]?.msg) return d[0].msg;
  return "Yhteysvirhe, yritä uudelleen";
};

export const api = {
  join: (name, light, pixel_name, extra = {}) => http.post("/join", { name, light, pixel_name, ...extra }).then((r) => r.data),
  guest: () => http.post("/guest").then((r) => r.data),
  register: (body) => http.post("/guest/register", body).then((r) => r.data),
  stash: () => http.get("/stash").then((r) => r.data),
  comeBack: (name, photo_key) => http.post("/return", { name, photo_key }).then((r) => r.data),
  elhotLogin: (access_token) => http.post("/elhot-login", { access_token }).then((r) => r.data),
  comeBackByQr: (key) => http.post("/return/qr", { key }).then((r) => r.data),
  myKey: () => http.get("/me/key").then((r) => r.data),
  activatePreview: (code) => http.post("/activate/preview", { code }).then((r) => r.data),
  activate: (code) => http.post("/activate", { code }).then((r) => r.data),
  joinInfo: () => http.get("/join-info").then((r) => r.data),
  phoneCode: (phone, purpose) => http.post("/phone/code", { phone, purpose }).then((r) => r.data),
  comeBackByPhone: (phone, code) => http.post("/return/phone", { phone, code }).then((r) => r.data),
  leave: () => http.post("/leave"),
  state: () => http.get("/state").then((r) => r.data),
  requestContact: (to_id) => http.post("/contacts/request", { to_id }).then((r) => r.data),
  respondContact: (id, accept) => http.post(`/contacts/${id}/respond`, { accept }),
  stackAsk: (toId) => http.post("/stack/ask", { to_id: toId }),
  respondStack: (id, accept) => http.post(`/stack/${id}/respond`, { accept }),
  inviteBooth: (to_id) => http.post("/booth/invite", { to_id }).then((r) => r.data),
  respondBooth: (id, accept) => http.post(`/booth/invites/${id}/respond`, { accept }).then((r) => r.data),
  messages: (bid, after) => http.get(`/booth/${bid}/messages`, { params: after ? { after } : {} }).then((r) => r.data),
  send: (bid, text) => http.post(`/booth/${bid}/messages`, { text }).then((r) => r.data),
  leaveBooth: (bid) => http.post(`/booth/${bid}/leave`),
  propose: (bid, to_id) => http.post(`/booth/${bid}/propose`, { to_id }).then((r) => r.data),
  vote: (jid, accept) => http.post(`/booth/joins/${jid}/vote`, { accept }).then((r) => r.data),
  respondJoin: (jid, accept) => http.post(`/booth/joins/${jid}/respond`, { accept }).then((r) => r.data),
  setPrice: (bid, price) => http.post(`/booth/${bid}/price`, { price }).then((r) => r.data),
  setTheme: (bid, theme) => http.post(`/booth/${bid}/theme`, { theme }).then((r) => r.data),
  kick: (bid, to_id) => http.post(`/booth/${bid}/kick`, { to_id }),
  writeWall: (text) => http.post("/wall", { text }).then((r) => r.data),
  setLight: (light) => http.post("/me/light", { light }).then((r) => r.data),
  setPixelName: (pixel_name) => http.post("/me/pixel-name", { pixel_name }).then((r) => r.data),
  meter: () => http.get("/meter").then((r) => r.data),
  conciergeMessages: () => http.get("/concierge/messages").then((r) => r.data),
  askConcierge: (text) => http.post("/concierge/ask", { text }).then((r) => r.data),
  claimAdmin: (code) => http.post("/admin/claim", { code }).then((r) => r.data),
  rescue: () => http.post("/concierge/rescue").then((r) => r.data),
  questions: () => http.get("/questions").then((r) => r.data),
  askAll: (text, parent_id) => http.post("/questions", { text, parent_id }).then((r) => r.data),
  guess: (cell) => http.post("/concierge/guess", { cell }).then((r) => r.data),
  readWall: (pid) => http.get(`/players/${pid}/wall`).then((r) => r.data),
  market: () => http.get("/market").then((r) => r.data),
  blindJoin: () => http.post("/blind/join").then((r) => r.data),
  blindLeave: () => http.post("/blind/leave"),
  like: (bid) => http.post(`/booth/${bid}/like`).then((r) => r.data),
  calendar: (year, month) => http.get("/calendar", { params: { year, month } }).then((r) => r.data),
  calendarAdd: (text, at, place) => http.post("/calendar", { text, at, place }).then((r) => r.data),
  pixelApps: () => http.get("/pixel-apps").then((r) => r.data),
  appPermitRequest: (id) => http.post(`/pixel-apps/${encodeURIComponent(id)}/permit-request`).then((r) => r.data),
  appPermitRequests: (id) => http.get(`/pixel-apps/${encodeURIComponent(id)}/permit-requests`).then((r) => r.data),
  appPermitSet: (id, player_id, grant) => http.post(`/pixel-apps/${encodeURIComponent(id)}/permits`, { player_id, grant }).then((r) => r.data),
  pixelAppTicket: (id) => http.post(`/pixel-apps/${encodeURIComponent(id)}/ticket`).then((r) => r.data),
  whispers: (cell) => http.get("/whispers", { params: cell == null ? {} : { cell } }).then((r) => r.data),
  whisper: (id) => http.get(`/whispers/${id}`).then((r) => r.data),
  whisperWrite: (text) => http.post("/whispers", { text }).then((r) => r.data),
  whisperReply: (id, text) => http.post(`/whispers/${id}/replies`, { text }).then((r) => r.data),
  whisperThanks: (id) => http.post(`/whispers/${id}/thanks`),
  whisperHide: (id) => http.post(`/whispers/${id}/hide`),
  tunnel: (cell) => http.get("/tunnel", { params: cell == null ? {} : { cell } }).then((r) => r.data),
  dig: (cell) => http.post("/tunnel/dig", { cell }).then((r) => r.data),
  calendarDelete: (id) => http.delete(`/calendar/${id}`),
  room: (owner) => http.get("/room", { params: owner ? { owner } : {} }).then((r) => r.data),
  roomWalk: (x, z, owner) => http.post("/room/walk", { x, z, owner }).then((r) => r.data),
  roomLeave: () => http.post("/room/leave"),
  setFace: (img) => http.post("/me/face", { img }).then((r) => r.data),
  roomBuild: (parts, from) => http.post("/room/build", { parts, from }).then((r) => r.data),
  roomBuildLog: () => http.get("/room/build/log").then((r) => r.data),
  roomBuildCopy: (code) => http.get(`/room/build/copy/${encodeURIComponent(code)}`).then((r) => r.data),
  roomBuildUndo: () => http.post("/room/build/undo").then((r) => r.data),
  head: (params) => http.get("/head", { params }).then((r) => r.data),
  headOwn: () => http.post("/head/own").then((r) => r.data),
  headBuild: (id, at, color, remove) => http.post("/head/build", { id, at, color, remove }).then((r) => r.data),
  headBuildAsk: (id) => http.post("/head/build/ask", { id }).then((r) => r.data),
  headBuildAnswer: (id, allow) => http.post("/head/build/answer", { id, allow }).then((r) => r.data),
  headAsk: (toId) => http.post("/head/ask", { to_id: toId }).then((r) => r.data),
  headAnswer: (id, accept) => http.post("/head/answer", { id, accept }).then((r) => r.data),
  headSay: (id, text) => http.post("/head/say", { id, text }).then((r) => r.data),
  headTyping: (id) => http.post("/head/typing", { id }).then((r) => r.data),
  headMove: (id, x, y) => http.post("/head/move", { id, x, y }).then((r) => r.data),
  headLeave: (id) => http.post("/head/leave", { id }).then((r) => r.data),
  group: () => http.get("/group").then((r) => r.data),
  groupInvite: (code) => http.post("/group/invite", { code }).then((r) => r.data),
  groupRespond: (fromId, accept) => http.post("/group/respond", { from_id: fromId, accept }).then((r) => r.data),
  groupSay: (text) => http.post("/group/say", { text }).then((r) => r.data),
  groupBuild: (id) => http.get(`/group/build/${encodeURIComponent(id)}`).then((r) => r.data),
  groupPropose: (toId, parts, base) => http.post("/group/propose", { to_id: toId, parts, base }).then((r) => r.data),
  groupDecide: (fromId, accept) => http.post("/group/decide", { from_id: fromId, accept }).then((r) => r.data),
  groupLeave: () => http.post("/group/leave").then((r) => r.data),
  roomSay: (text, owner) => http.post("/room/say", { text, owner }).then((r) => r.data),
  roomFigure: (figure) => http.post("/room/figure", { figure }).then((r) => r.data),
  // spot: { place: "floor" | "wall_x" | "wall_z", x, z, y } or { on: itemId }
  radio: () => http.get("/radio").then((r) => r.data),
  radioSend: (text) => http.post("/radio", { text }).then((r) => r.data),
  radioDelete: (id) => http.delete(`/radio/${id}`).then((r) => r.data),
  roomAdd: (img, spot, size) => http.post("/room/items", { img, size, ...spot }).then((r) => r.data),
  roomMove: (id, spot) => http.post(`/room/items/${id}/move`, spot).then((r) => r.data),
  roomDelete: (id) => http.delete(`/room/items/${id}`),
  roomLend: (id, img) => http.post("/room/pics", { id, img }),
  roomKeepLocal: (id) => http.post(`/room/items/${id}/local`),
  // The pic economy: my box, mining ("I am here"), payments through the Kirstu.
  box: () => http.get("/box").then((r) => r.data),
  mine: () => http.post("/mine").then((r) => r.data),
  // Digging in the koppi: "I am here" while standing in your own koppi.
  digInfo: () => http.get("/dig").then((r) => r.data),
  rules: () => http.get("/rules").then((r) => r.data),
  borrowPickaxe: () => http.post("/pickaxe/borrow", { read: true }).then((r) => r.data),
  dig: () => http.post("/dig").then((r) => r.data),
  kirstu: () => http.get("/kirstu").then((r) => r.data),
  picPay: (to_id, amount) => http.post("/pic/pay", { to_id, amount }).then((r) => r.data),
  // The shop: only floors in a block of flats are for sale, never pixels.
  shopPrice: (price) => http.post("/shop/price", { price }).then((r) => r.data),
  shopBuy: (to_id, price) => http.post("/shop/buy", { to_id, price }).then((r) => r.data),
  // Pic&sel, the dating place in the hall.
  date: () => http.get("/date").then((r) => r.data),
  dateSave: (body) => http.post("/date/profile", body).then((r) => r.data),
  dateLeave: () => http.post("/date/leave"),
  dateNext: () => http.get("/date/next").then((r) => r.data),
  dateSwipe: (to_id, type) => http.post("/date/swipe", { to_id, type }).then((r) => r.data),
  dateMatches: () => http.get("/date/matches").then((r) => r.data),
  dateMsgs: (id) => http.get(`/date/msgs/${encodeURIComponent(id)}`).then((r) => r.data),
  dateSend: (id, text) => http.post(`/date/msgs/${encodeURIComponent(id)}`, { text }).then((r) => r.data),
  dateBlock: (to_id, reason) => http.post("/date/block", { to_id, reason }),
  dateReply: (text) => http.post("/date/reply", { text }),
  dateFlag: (about_id, action, category) => http.post("/date/flag", { about_id, action, category }),
  dateReports: () => http.get("/date/reports").then((r) => r.data),
  // The word pot in the arcade machine.
  wordpot: () => http.get("/wordpot").then((r) => r.data),
  wordpotGuess: (word) => http.post("/wordpot/guess", { word }).then((r) => r.data),
  wordpotAdmin: () => http.get("/wordpot/admin").then((r) => r.data),
  wordpotSetWord: (word, seed) => http.post("/wordpot/admin/word", { word, seed }).then((r) => r.data),
  wordpotSend: (to_id) => http.post("/wordpot/send", { to_id }).then((r) => r.data),
  wordpotClose: () => http.post("/wordpot/admin/close").then((r) => r.data),
};
