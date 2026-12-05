// desktop/scripts/sync-shared.js — copy the shared reading engine + eye-test
// from the repo's overlay/ (the single source of truth, also used by the web
// bookmarklet) into desktop/renderer/shared/ so they ship INSIDE the packaged
// .app. Run by both `npm start` and `npm run package`, so dev and the built app
// use the same bundled copies and nothing is referenced from outside desktop/.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");            // desktop/
const src = path.join(root, "..", "overlay");       // repo overlay/
const dst = path.join(root, "renderer", "shared");

const FILES = ["inject.js", "calibrate.html"];

fs.mkdirSync(dst, { recursive: true });
for (const f of FILES) {
  const from = path.join(src, f), to = path.join(dst, f);
  if (!fs.existsSync(from)) { console.error("sync-shared: missing " + from); process.exit(1); }
  fs.copyFileSync(from, to);
  console.log("synced", f);
}

// OpenDyslexic (OFL) so the font choice actually renders in the desktop app.
const fontsSrc = path.join(root, "..", "src", "reader", "fonts");
const fontsDst = path.join(dst, "fonts");
fs.mkdirSync(fontsDst, { recursive: true });
for (const f of ["opendyslexic-400-normal.woff2", "opendyslexic-700-normal.woff2", "OFL.txt"]) {
  fs.copyFileSync(path.join(fontsSrc, f), path.join(fontsDst, f));
}
console.log("synced fonts");
