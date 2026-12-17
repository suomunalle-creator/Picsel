// WebMCP (https://webmachinelearning.github.io/webmcp/): Picsel's tools for AI agents in the browser.
// Plain script, independent of the React app, so the tools are there as soon as the page loads.
// Registered on document.modelContext (current spec) and navigator.modelContext (earlier drafts and
// polyfills), whichever exist. Browsers without WebMCP skip all of this.
(function () {
  "use strict";
  var N = 240;
  var SQUARE = /^([a-z]{1,3})\s*(\d{1,4})$/i;

  function colName(i) {
    var n = i + 1;
    var out = "";
    while (n > 0) {
      out = String.fromCharCode(65 + ((n - 1) % 26)) + out;
      n = Math.floor((n - 1) / 26);
    }
    return out;
  }
  // Same rule as the board: letters = column (A..IF), number = row (1..240). Returns e.g. "DH120".
  function parseSquare(txt) {
    var m = SQUARE.exec(String(txt || "").trim());
    if (!m) return null;
    var letters = m[1].toUpperCase();
    var c = 0;
    for (var i = 0; i < letters.length; i++) c = c * 26 + letters.charCodeAt(i) - 64;
    var col = c - 1;
    var row = Number(m[2]) - 1;
    return col < N && row >= 0 && row < N ? colName(col) + (row + 1) : null;
  }
  function text(t, isError) {
    var out = { content: [{ type: "text", text: t }] };
    if (isError) out.isError = true;
    return out;
  }
  function getJson(url) {
    return fetch(url, { headers: { Accept: "application/json" }, credentials: "omit" }).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }
  var READ_ONLY = { readOnlyHint: true };

  var tools = [
    {
      name: "picsel_get_info",
      title: "Tietoa Picselistä",
      description: "Kertoo, mikä Picsel on ja miten peli toimii, sekä linkit tietoa-, yhteystieto-, käyttöehto- ja tietosuojasivuille. Palauttaa Markdownia.",
      inputSchema: { type: "object", properties: {} },
      annotations: READ_ONLY,
      execute: function () {
        return fetch("/index.md", { headers: { Accept: "text/markdown" }, credentials: "omit" })
          .then(function (r) {
            if (!r.ok) throw new Error("HTTP " + r.status);
            return r.text();
          })
          .then(function (md) { return text(md); })
          .catch(function () { return text("Tietoja ei saatu juuri nyt. Katso https://picsel.suomunalle.uno/about", true); });
      },
    },
    {
      name: "picsel_get_lobby_stats",
      title: "Laudan tilanne nyt",
      description: "Picselin laudan tilanne juuri nyt: pelaajat laudalla ja kopeissa, avoimet pinot sekä viimeisen tunnin yhteydet, kopit ja viestit. Vain yhteenlasketut luvut.",
      inputSchema: { type: "object", properties: {} },
      annotations: READ_ONLY,
      execute: function () {
        return getJson("/api/public/stats")
          .then(function (stats) { return { content: [{ type: "text", text: JSON.stringify(stats) }], structuredContent: stats }; })
          .catch(function () { return text("Laudan tilannetta ei saatu juuri nyt. Yritä hetken päästä uudelleen.", true); });
      },
    },
    {
      name: "picsel_open_square",
      title: "Avaa ruutu laudalla",
      description: "Avaa Picselin laudan annetussa ruudussa (esimerkiksi A1, DH120 tai IF240; lauta on 240 × 240). Jos ruudussa on pelaaja tai pino, sen kortti aukeaa. Toimii pelaajalle, joka on liittynyt peliin; muuten näkyy liittymissivu. Sivu latautuu uudelleen.",
      inputSchema: {
        type: "object",
        properties: { square: { type: "string", pattern: "^[A-Za-z]{1,3}\\s*[0-9]{1,4}$", description: "Ruutu: sarakekirjaimet ja rivinumero, esimerkiksi DH120" } },
        required: ["square"],
      },
      execute: function (input) {
        var sq = parseSquare(input && input.square);
        if (!sq) return text("Ruutu ei kelpaa. Anna sarakekirjaimet ja rivinumero väliltä A1–IF240, esimerkiksi DH120.", true);
        // Answer first, then navigate: the page (and this tool) goes away with the navigation.
        setTimeout(function () { window.location.assign("/?sq=" + sq); }, 50);
        return text("Avataan ruutu " + sq + ": " + window.location.origin + "/?sq=" + sq);
      },
    },
  ];

  var done = [];
  function register() {
    var targets = [];
    try {
      [document.modelContext, navigator.modelContext].forEach(function (mc) {
        if (mc && typeof mc.registerTool === "function" && targets.indexOf(mc) < 0 && done.indexOf(mc) < 0) targets.push(mc);
      });
    } catch (e) {
      return;
    }
    targets.forEach(function (mc) {
      done.push(mc);
      tools.forEach(function (tool) {
        try {
          var p = mc.registerTool(tool);
          if (p && typeof p.catch === "function") p.catch(function (e) { console.warn("WebMCP:", tool.name, e); });
        } catch (e) {
          console.warn("WebMCP:", tool.name, e);
        }
      });
    });
  }

  register();
  // A WebMCP polyfill or extension may arrive a little later than this script.
  if (document.readyState !== "complete") window.addEventListener("load", register);
})();
