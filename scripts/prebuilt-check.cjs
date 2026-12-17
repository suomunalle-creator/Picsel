// Hostinger build step. The frontend is prebuilt (npm run build:web) and committed, so the
// server only checks it is there. On Hostinger it also removes package caches and leftovers
// of earlier failed builds: they only take disk space (the quota ran out in Dec 2026) and are
// re-created when needed. The game, its data and the live version are not touched.
const fs = require("fs");
const os = require("os");
const path = require("path");

fs.accessSync(path.join("frontend", "build", "index.html"));
console.log("Using prebuilt frontend/build (see build:web)");

const home = os.homedir();
if (!/^\/home\/u\d+$/.test(home) || process.env.PICSEL_KEEP_CACHES) process.exit(0);

const dirs = [
  path.join(home, ".npm", "_cacache"),
  path.join(home, ".cache", "yarn"),
  path.join("frontend", ".yarn-cache"),
  path.join("frontend", "node_modules"),
];
for (const d of dirs) {
  try {
    if (!fs.existsSync(d)) continue;
    fs.rmSync(d, { recursive: true, force: true });
    console.log(`Removed cache ${d}`);
  } catch (e) {
    console.log(`Could not remove ${d}: ${e.code || e.message}`);
  }
}
