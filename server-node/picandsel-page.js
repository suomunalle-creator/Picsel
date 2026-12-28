// Pic&sel as an app of its own, at /picandsel/: the same React build, with its own name, icon,
// manifest and link preview, so it installs and shares separately from the game.
import fs from "node:fs";
import { SITE } from "./site.js";

const NAME = "Pic&amp;sel";
const ABOUT = "Ilmainen suomenkielinen deittiäppi. Vain 18 vuotta täyttäneille.";
const URL_ = `${SITE}/picandsel/`;
const ICON = `${SITE}/icons/picandsel-512.png`;

export const picandselHtml = (html) => html
  .replace(/<title>[\s\S]*?<\/title>/, `<title>${NAME}</title>`)
  .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, "")
  .replace(/<link rel="alternate" type="text\/markdown"[^>]*>/, "")
  .replace(/<noscript>[\s\S]*?<\/noscript>/, `<noscript><p>${NAME} vaatii JavaScriptin.</p></noscript>`)
  .replaceAll("/manifest.json", "/picandsel/manifest.json")
  .replace(/(<link rel="(?:icon|apple-touch-icon)"[^>]*href=")[^"]*(")/g, "$1/icons/picandsel-192.png$2")
  .replace(/(<link rel="canonical" href=")[^"]*/, `$1${URL_}`)
  .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]*/g, `$1${ABOUT}`)
  .replace(/(<meta property="og:(?:title|site_name)" content=")[^"]*/g, `$1${NAME}`)
  .replace(/(<meta property="og:url" content=")[^"]*/, `$1${URL_}`)
  .replace(/(<meta property="og:image" content=")[^"]*/, `$1${ICON}`)
  .replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*/, `$1${NAME}`)
  .replace(/(<meta name="theme-color" content=")[^"]*/, "$1#33091a")
  // The loading title in the static HTML, before the app takes over.
  .replace('<h1 class="logo">PICSEL</h1>', `<h1 class="logo">${NAME}</h1>`);

export const mountPicandsel = (app, { indexHtml }) => {
  app.get(["/picandsel", "/picandsel/"], (req, res, next) => {
    // Without the slash the page would fall outside the app's scope.
    if (req.path === "/picandsel") return res.redirect(301, "/picandsel/");
    return fs.readFile(indexHtml(), "utf8", (err, html) => (err ? next(err) : res.set("Cache-Control", "no-cache").type("html").send(picandselHtml(html))));
  });
};
