// Pages for people and agents next to the game: about, contact, terms and privacy, each written once
// in server-node/pages/*.md and served as HTML or as Markdown (Accept: text/markdown, or a .md URL).
// Also: the homepage's Markdown twin, Link headers, a sitemap with lastmod and a real 404.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
export const SITE = "https://picsel.suomunalle.uno";
export const EMAIL = "suomunalle@suomunalle.uno";

// --- Markdown -----------------------------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const safeHref = (u) => (/^(https?:|mailto:|\/|#)/i.test(u) ? u : "#");

// Inline: `code`, [text](url), **bold**, *em*. Text is escaped first; code spans are kept aside.
const inline = (src) => {
  const codes = [];
  let s = esc(src).replace(/`([^`]+)`/g, (m, c) => `\u0000${codes.push(c) - 1}\u0000`);
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (m, t, u) => `<a href="${esc(safeHref(u.replace(/&amp;/g, "&")))}">${t}</a>`);
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  return s.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[i]}</code>`);
};

// Block level: headings, paragraphs, "- " lists, "1. " lists and "> " quotes. Enough for our pages.
export const mdToHtml = (md) => {
  const out = [];
  let para = [];
  let list = null;
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "))}</p>`);
    para = [];
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${inline(i)}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  for (const raw of md.split("\n")) {
    const line = raw.trimEnd();
    let m;
    if (!line.trim()) flush();
    else if ((m = /^(#{1,4})\s+(.*)$/.exec(line))) {
      flush();
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
    } else if ((m = /^>\s?(.*)$/.exec(line))) {
      flush();
      out.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`);
    } else if ((m = /^(-|\d+\.)\s+(.*)$/.exec(line))) {
      const tag = m[1] === "-" ? "ul" : "ol";
      if (para.length || (list && list.tag !== tag)) flush();
      list = list || { tag, items: [] };
      list.items.push(m[2]);
    } else if (list && /^\s+\S/.test(raw)) list.items[list.items.length - 1] += ` ${line.trim()}`;
    else {
      if (list) flush();
      para.push(line.trim());
    }
  }
  flush();
  return out.join("\n");
};

// "---\nkey: value\n---\nbody" -> { meta, body }
const parsePage = (txt) => {
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(txt);
  if (!m) return { meta: {}, body: txt };
  const meta = Object.fromEntries(m[1].split("\n").map((l) => l.split(/:\s*(.*)/s)).filter((kv) => kv[0]).map(([k, v]) => [k.trim(), (v || "").trim()]));
  return { meta, body: txt.slice(m[0].length) };
};

// --- Pages ----------------------------------------------------------------------------------------
const SLUGS = ["index", "about", "contact", "terms", "privacy"];
export const PAGES = Object.fromEntries(SLUGS.map((slug) => {
  const { meta, body } = parsePage(fs.readFileSync(path.join(ROOT, "pages", `${slug}.md`), "utf8"));
  const url = slug === "index" ? `${SITE}/` : `${SITE}/${slug}`;
  return [slug, { slug, url, md: `${body.trim()}\n`, title: meta.title || "Picsel", description: meta.description || "",
    updated: meta.updated || null, type: meta.type || "WebPage", path: slug === "index" ? "/" : `/${slug}` }];
}));
const mdUrl = (p) => `${SITE}/${p.slug}.md`;

const NAV = [["about", "Tietoa"], ["contact", "Yhteystiedot"], ["terms", "Käyttöehdot"], ["privacy", "Tietosuoja"]];
const ORG = { "@type": "Organization", "@id": `${SITE}/#organization`, name: "Picsel", url: `${SITE}/`, email: EMAIL,
  logo: { "@type": "ImageObject", url: `${SITE}/icons/icon-512.png`, width: 512, height: 512 },
  contactPoint: { "@type": "ContactPoint", contactType: "customer support", email: EMAIL, availableLanguage: ["fi"], url: `${SITE}/contact` } };

const CSS = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;background:#1a0933;color:#fff0fb;font:17px/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
a{color:#2de2e6}
header,main,footer{max-width:720px;margin:0 auto;padding:16px 20px}
header{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:baseline;border-bottom:2px solid #ff2e88}
header .home{font:700 22px monospace;color:#ff2e88;text-decoration:none;margin-right:auto}
nav a{margin-right:12px}
h1,h2,h3{color:#ff2e88;line-height:1.25}
blockquote{margin:0;padding:4px 16px;border-left:4px solid #2de2e6;color:#d9c8f0}
code{background:#2a1050;padding:1px 5px;border-radius:3px}
footer{border-top:2px solid #ff2e88;font-size:14px;color:#d9c8f0}
.updated{font-size:14px;color:#d9c8f0}`;

const htmlPage = ({ title, description, canonical, alternateMd, body, jsonLd, updated }) => `<!doctype html>
<html lang="fi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
${description ? `<meta name="description" content="${esc(description)}">` : ""}
${canonical ? `<link rel="canonical" href="${esc(canonical)}">` : `<meta name="robots" content="noindex">`}
${alternateMd ? `<link rel="alternate" type="text/markdown" href="${esc(alternateMd)}">` : ""}
<meta name="theme-color" content="#ff2e88">
<link rel="icon" type="image/png" href="/icons/icon-192.png">
<link rel="manifest" href="/manifest.json">
<style>${CSS}</style>
${jsonLd ? `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, "\\u003c")}</script>` : ""}
</head>
<body>
<header><a class="home" href="/">PICSEL</a><nav aria-label="Sivut">${NAV.map(([s, t]) => `<a href="/${s}">${t}</a>`).join("")}</nav></header>
<main>
${body}
${updated ? `<p class="updated">Päivitetty ${esc(updated)}</p>` : ""}
</main>
<footer><p><a href="/">Pelaa Picseliä</a> · <a href="mailto:${EMAIL}">${EMAIL}</a> · <a href="/llms.txt">llms.txt</a></p></footer>
</body>
</html>
`;

const pageJsonLd = (p) => ({ "@context": "https://schema.org", "@graph": [
  ORG,
  { "@type": p.type, "@id": `${p.url}#webpage`, url: p.url, name: p.title, description: p.description, inLanguage: "fi",
    ...(p.updated ? { dateModified: p.updated } : {}),
    isPartOf: { "@type": "WebSite", "@id": `${SITE}/#website`, url: `${SITE}/`, name: "Picsel" },
    publisher: { "@id": `${SITE}/#organization` } },
] });

// --- Content negotiation ---------------------------------------------------------------------------
// Markdown when the client names text/markdown and likes it at least as much as HTML. A browser's
// "text/html,...,*/*;q=0.8" never matches: wildcards do not count as asking for Markdown.
export const wantsMarkdown = (req) => {
  let md = 0;
  let html = 0;
  for (const part of String(req.headers.accept || "").split(",")) {
    const [type, ...params] = part.split(";").map((s) => s.trim().toLowerCase());
    const qp = params.find((x) => x.startsWith("q="));
    const q = qp ? Number(qp.slice(2)) : 1;
    if (!Number.isFinite(q)) continue;
    if (type === "text/markdown" || type === "text/x-markdown") md = Math.max(md, q);
    else if (type === "text/html" || type === "application/xhtml+xml") html = Math.max(html, q);
  }
  return md > 0 && md >= html;
};

const linkHeader = (p) => [
  `<${mdUrl(p)}>; rel="alternate"; type="text/markdown"`,
  `<${SITE}/llms.txt>; rel="describedby"; type="text/plain"`,
].join(", ");

const sendMarkdown = (res, p, status = 200) => {
  res.status(status).set({ "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "no-cache" });
  if (p) res.append("Link", `<${p.url}>; rel="canonical"`);
  res.send(p ? p.md : NOT_FOUND_MD);
};

const NOT_FOUND_MD = `# Sivua ei löytynyt\n\nTätä sivua ei ole. Siirry [Picseliin](${SITE}/) tai katso [sivut](${SITE}/index.md).\n`;

// --- Express wiring --------------------------------------------------------------------------------
// Call before express.static: the homepage, info pages, .md twins and sitemap. Returns the 404 handler
// to mount after everything else.
export const mountSite = (app, { indexHtml }) => {
  // Homepage: the React app for browsers, the Markdown twin for agents that ask for it.
  app.get(["/", "/index.html"], (req, res, next) => {
    const p = PAGES.index;
    res.vary("Accept").set("Link", linkHeader(p));
    if (wantsMarkdown(req)) return sendMarkdown(res, p);
    res.set("Cache-Control", "no-cache");
    return res.sendFile(indexHtml(), (err) => err && next(err));
  });
  for (const p of Object.values(PAGES)) {
    if (p.slug !== "index") {
      app.get(p.path, (req, res) => {
        res.vary("Accept").set("Link", linkHeader(p));
        if (wantsMarkdown(req)) return sendMarkdown(res, p);
        return res.set({ "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" }).send(htmlPage({
          title: `${p.title} – Picsel`, description: p.description, canonical: p.url, alternateMd: mdUrl(p),
          body: mdToHtml(p.md), jsonLd: pageJsonLd(p), updated: p.updated,
        }));
      });
    }
    app.get(`/${p.slug}.md`, (req, res) => sendMarkdown(res, p));
  }

  // lastmod: the date written in each page; for the homepage the later of that and the app build.
  app.get("/sitemap.xml", (req, res) => {
    let built = null;
    try {
      built = fs.statSync(indexHtml()).mtime.toISOString().slice(0, 10);
    } catch {
      built = null;
    }
    const urls = Object.values(PAGES).map((p) => {
      const last = [p.updated, p.slug === "index" ? built : null].filter(Boolean).sort().pop();
      return `  <url><loc>${p.url}</loc>${last ? `<lastmod>${last}</lastmod>` : ""}</url>`;
    });
    res.set({ "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "no-cache" })
      .send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`);
  });

  // Anything not matched by now does not exist: a real 404, never the app shell.
  return (req, res) => {
    if (req.method !== "GET" && req.method !== "HEAD") return res.status(404).json({ detail: "Not Found" });
    res.vary("Accept").set("Cache-Control", "no-cache");
    if (wantsMarkdown(req)) return sendMarkdown(res, null, 404);
    return res.status(404).set("Content-Type", "text/html; charset=utf-8").send(htmlPage({
      title: "Sivua ei löytynyt – Picsel",
      body: mdToHtml(NOT_FOUND_MD),
    }));
  };
};
