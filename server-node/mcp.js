// A small read-only MCP server at /mcp (Streamable HTTP, JSON responses, no sessions) and its Server
// Card. It only tells what Picsel is and how busy the board is: no player data, no writes.
// Speaks the stateless 2026-07-28 revision (server/discover, version in every request) and, for
// older clients, the initialize handshake of 2025-03-26 .. 2025-11-25.
import express from "express";
import { PAGES, SITE, EMAIL } from "./site.js";

const VERSION = "1.0.0";
const SUPPORTED = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];
const LEGACY = SUPPORTED.slice(1);
const SERVER_INFO = { name: "picsel", title: "Picsel", version: VERSION, websiteUrl: `${SITE}/` };
const CAPABILITIES = { tools: {}, resources: {} };
const INSTRUCTIONS = "Picsel on suomenkielinen tutustumispeli (Finnish-language social game). "
  + "This server is read-only: get_picsel_info explains the game, get_lobby_stats gives live board activity, "
  + "get_square_link builds a link to a square. Pages are also readable as resources (Markdown).";
const META_VERSION = "io.modelcontextprotocol/protocolVersion";

const N = 240;
const colName = (i) => {
  let n = i + 1;
  let out = "";
  while (n > 0) {
    out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
};
// Same rule as the board (frontend PixelWorld parseSquare): letters = column, number = row.
const parseSquare = (txt) => {
  const m = /^([a-z]{1,3})\s*(\d{1,4})$/i.exec(String(txt || "").trim());
  if (!m) return null;
  const col = [...m[1].toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
  const row = Number(m[2]) - 1;
  return col < N && row >= 0 && row < N ? `${colName(col)}${row + 1}` : null;
};

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const STATS_SCHEMA = {
  type: "object",
  properties: {
    players_in_lobby: { type: "integer", description: "Pelaajat laudalla juuri nyt (ei kopissa)" },
    players_in_booths: { type: "integer", description: "Pelaajat kopeissa juuri nyt" },
    piles: { type: "integer", description: "Avoimet kopit eli pinot" },
    pixels_on_board: { type: "integer", description: "Kaikki pikselit (pelaajat) laudalla" },
    board_squares: { type: "integer", description: "Ruutujen määrä laudalla (240 × 240)" },
    contacts_last_hour: { type: "integer" },
    booths_opened_last_hour: { type: "integer" },
    booth_messages_last_hour: { type: "integer" },
    wall_posts_last_hour: { type: "integer" },
    measured_at: { type: "string", format: "date-time" },
  },
  required: ["players_in_lobby", "players_in_booths", "piles", "pixels_on_board", "board_squares", "measured_at"],
};

export const TOOLS = [
  {
    name: "get_picsel_info",
    title: "Tietoa Picselistä",
    description: "Kertoo, mikä Picsel on, miten peli toimii, missä ovat käyttöehdot ja tietosuojaseloste ja miten ylläpitoon saa yhteyden. Palauttaa Markdownia.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    name: "get_lobby_stats",
    title: "Laudan tilanne nyt",
    description: "Picselin laudan tilanne juuri nyt: montako pelaajaa on laudalla ja kopeissa, montako pinoa on auki ja paljonko viimeisen tunnin aikana on syntynyt yhteyksiä, koppeja ja viestejä. Vain yhteenlasketut luvut, ei pelaajien tietoja.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    outputSchema: STATS_SCHEMA,
    annotations: { ...READ_ONLY, idempotentHint: false },
  },
  {
    name: "get_square_link",
    title: "Linkki ruutuun",
    description: "Muodostaa linkin, joka avaa Picselin laudan annetussa ruudussa. Ruutu on sarakekirjaimet ja rivinumero, esimerkiksi A1, DH120 tai IF240 (lauta on 240 × 240). Linkki avaa ruudun pelaajalle, joka on liittynyt peliin.",
    inputSchema: {
      type: "object",
      properties: { square: { type: "string", pattern: "^[A-Za-z]{1,3}\\s*[0-9]{1,4}$", description: "Ruutu, esimerkiksi DH120" } },
      required: ["square"],
      additionalProperties: false,
    },
    outputSchema: { type: "object", properties: { square: { type: "string" }, url: { type: "string", format: "uri" } }, required: ["square", "url"] },
    annotations: READ_ONLY,
  },
];

const RESOURCES = Object.values(PAGES).map((p) => ({
  uri: `${SITE}/${p.slug}.md`, name: p.slug, title: p.title, description: p.description, mimeType: "text/markdown",
}));

export const serverCard = () => ({
  // Current Server Card fields (MCP extension "server-card", SEP-2127) ...
  name: "uno.suomunalle/picsel",
  title: "Picsel",
  description: "Read-only MCP server for Picsel, a Finnish-language social game on a 240 × 240 pixel board: what the game is, live board activity and links to squares.",
  version: VERSION,
  websiteUrl: `${SITE}/`,
  icons: [{ src: `${SITE}/icons/icon-512.png`, mimeType: "image/png", sizes: ["512x512"] }],
  remotes: [{ type: "streamable-http", url: `${SITE}/mcp`, supportedProtocolVersions: SUPPORTED }],
  // ... and the earlier SEP-1649 layout, which some discovery tools still read.
  serverInfo: SERVER_INFO,
  protocolVersion: SUPPORTED[0],
  transport: { type: "streamable-http", endpoint: `${SITE}/mcp` },
  endpoint: `${SITE}/mcp`,
  capabilities: CAPABILITIES,
  authentication: { required: false, schemes: [] },
  instructions: INSTRUCTIONS,
  tools: TOOLS.map(({ name, title, description, inputSchema, annotations }) => ({ name, title, description, inputSchema, annotations })),
  resources: RESOURCES,
  documentationUrl: `${SITE}/index.md`,
  contact: { email: EMAIL, url: `${SITE}/contact` },
});

class RpcError extends Error {
  constructor(code, message, { data, http = 200 } = {}) {
    super(message);
    Object.assign(this, { code, data, http });
  }
}

const text = (t) => [{ type: "text", text: t }];

const callTool = async (name, args, { getStats }) => {
  if (name === "get_picsel_info") return { content: text(PAGES.index.md) };
  if (name === "get_lobby_stats") {
    try {
      const stats = await getStats();
      return { content: text(JSON.stringify(stats)), structuredContent: stats };
    } catch (e) {
      console.error("mcp stats:", e.message);
      return { content: text("Tilastoja ei saatu juuri nyt (tietokanta ei vastaa). Yritä hetken päästä uudelleen."), isError: true };
    }
  }
  if (name === "get_square_link") {
    const square = parseSquare(args?.square);
    if (!square) return { content: text("Ruutu ei kelpaa. Anna sarakekirjaimet ja rivinumero väliltä A1–IF240, esimerkiksi DH120."), isError: true };
    const out = { square, url: `${SITE}/?sq=${square}` };
    return { content: text(`${square}: ${out.url}`), structuredContent: out };
  }
  throw new RpcError(-32602, `Unknown tool: ${name}`);
};

const listed = (extra) => ({ ...extra, ttlMs: 3600000, cacheScope: "public" });

const dispatch = async (msg, version, deps) => {
  const p = msg.params || {};
  switch (msg.method) {
    case "initialize":
      return { protocolVersion: LEGACY.includes(p.protocolVersion) ? p.protocolVersion : LEGACY[0],
        capabilities: CAPABILITIES, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS };
    case "server/discover":
      return { supportedVersions: SUPPORTED, capabilities: CAPABILITIES, instructions: INSTRUCTIONS, ttlMs: 3600000, cacheScope: "public" };
    case "ping":
      return {};
    case "tools/list":
      return listed({ tools: TOOLS });
    case "tools/call":
      if (typeof p.name !== "string") throw new RpcError(-32602, "params.name is required");
      return callTool(p.name, p.arguments, deps);
    case "resources/list":
      return listed({ resources: RESOURCES });
    case "resources/templates/list":
      return listed({ resourceTemplates: [] });
    case "resources/read": {
      const r = RESOURCES.find((x) => x.uri === p.uri);
      if (!r) throw new RpcError(-32002, "Resource not found", { data: { uri: p.uri } });
      return { contents: [{ uri: r.uri, mimeType: r.mimeType, text: PAGES[r.name].md }] };
    }
    default:
      throw new RpcError(-32601, `Method not found: ${msg.method}`, { http: version === SUPPORTED[0] ? 404 : 200 });
  }
};

// One JSON-RPC message -> { status, body } (body null = nothing to send back).
const handle = async (msg, headerVersion, deps) => {
  const isRequest = msg && typeof msg === "object" && "id" in msg && msg.id !== null && typeof msg.method === "string";
  const reply = (body, status = 200) => ({ status, body: { jsonrpc: "2.0", ...(isRequest ? { id: msg.id } : {}), ...body } });
  if (!msg || typeof msg !== "object" || msg.jsonrpc !== "2.0") return reply({ error: { code: -32600, message: "Invalid Request" } }, 400);
  if (!isRequest) return { status: 202, body: null }; // notifications and client responses: accepted, nothing to say
  try {
    let version = null;
    if (msg.method !== "initialize") {
      const metaVersion = msg.params?._meta?.[META_VERSION];
      if (headerVersion && metaVersion && headerVersion !== metaVersion) {
        throw new RpcError(-32600, "HeaderMismatch: MCP-Protocol-Version header does not match _meta protocolVersion", { http: 400 });
      }
      version = metaVersion || headerVersion || "2025-03-26";
      if (!SUPPORTED.includes(version)) {
        throw new RpcError(-32022, "Unsupported protocol version", { data: { supported: SUPPORTED, requested: version }, http: 400 });
      }
    }
    const result = await dispatch(msg, version, deps);
    return reply({ result: { resultType: "complete", ...result, _meta: { "io.modelcontextprotocol/serverInfo": SERVER_INFO } } });
  } catch (e) {
    if (!(e instanceof RpcError)) {
      console.error("mcp:", e);
      return reply({ error: { code: -32603, message: "Internal error" } }, 500);
    }
    return reply({ error: { code: e.code, message: e.message, ...(e.data ? { data: e.data } : {}) } }, e.http);
  }
};

const cors = (req, res, next) => {
  // Public, read-only and without cookies or user data, so any origin (and DNS rebinding) learns
  // nothing it could not fetch directly: Origin is accepted from anywhere on purpose.
  res.set({
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Session-Id, Last-Event-ID",
    "Access-Control-Max-Age": "86400",
  });
  if (req.method === "OPTIONS") return res.sendStatus(204);
  return next();
};

export const mountMcp = (app, deps) => {
  const sendCard = (req, res) => res.set("Cache-Control", "public, max-age=3600").json(serverCard());
  app.use(["/.well-known/mcp/server-card.json", "/mcp/server-card"], cors);
  app.get(["/.well-known/mcp/server-card.json", "/mcp/server-card"], sendCard);

  const mcp = express.Router();
  mcp.use(cors);
  mcp.post("/", express.json({ limit: "32kb", type: () => true }), async (req, res) => {
    const headerVersion = req.get("mcp-protocol-version") || null;
    const body = req.body;
    if (Array.isArray(body)) { // JSON-RPC batches (2025-03-26 only)
      if (!body.length) return res.status(400).json({ jsonrpc: "2.0", error: { code: -32600, message: "Empty batch" } });
      const out = (await Promise.all(body.map((m) => handle(m, headerVersion, deps)))).map((r) => r.body).filter(Boolean);
      return out.length ? res.json(out) : res.sendStatus(202);
    }
    const { status, body: reply } = await handle(body, headerVersion, deps);
    return reply ? res.status(status).json(reply) : res.sendStatus(status);
  });
  // No server-to-client stream and no sessions: GET and DELETE are not offered.
  mcp.all("/", (req, res) => res.set("Allow", "POST, OPTIONS").status(405)
    .json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: send JSON-RPC with POST" } }));
  // Bad JSON in the body: a JSON-RPC parse error instead of the API's FastAPI-style 422.
  mcp.use((err, req, res, next) => {
    if (err?.type === "entity.parse.failed") return res.status(400).json({ jsonrpc: "2.0", error: { code: -32700, message: "Parse error" } });
    if (err?.type === "entity.too.large") return res.status(413).json({ jsonrpc: "2.0", error: { code: -32600, message: "Request too large" } });
    return next(err);
  });
  app.use("/mcp", mcp);
};
