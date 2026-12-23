// Build Yuzu into docs/ (served by GitHub Pages): bundle with esbuild, hash assets, fill index.html and sw.js.
import * as esbuild from "esbuild";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execSync } from "node:child_process";
import { buildLibrary } from "./library.mjs";

const root = path.resolve(new URL(".", import.meta.url).pathname, "..");
const dist = path.join(root, "docs"); // output folder (GitHub Pages serves /docs)
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const watch = process.argv.includes("--watch");

fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(path.join(dist, "assets"), { recursive: true });

const hash = (buf) => crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10);

// 2.6: the reading library (texts/*.txt → docs/library/, its shelf into the app)
const lib = buildLibrary(root, path.join(dist, "library")); console.log(`library: ${lib.books} texts in ${lib.chapters} parts, ${lib.words} words, ${(lib.bytes / 1024).toFixed(0)} KB`);

// Type errors never reach the site: refuse to build on them.
if (!watch) { try { execSync("npx tsc --noEmit -p .", { cwd: root, stdio: "inherit" }); } catch { console.error("build aborted: type errors"); process.exit(1); } }

const result = await esbuild.build({
  entryPoints: [path.join(root, "src/main.tsx")],
  bundle: true, minify: !watch && !process.env.YUZU_NOMINIFY, sourcemap: watch ? "inline" : false,
  format: "esm", target: ["es2022", "chrome110", "safari16"],
  splitting: true, entryNames: "main", chunkNames: "part-[name]-[hash]", // parts loaded on first use (the reader, PDF) stay out of the first download
  jsx: "automatic",
  define: { __VERSION__: JSON.stringify(pkg.version), "process.env.NODE_ENV": JSON.stringify(watch ? "development" : "production") },
  write: false,
  outdir: path.join(dist, "assets"),
  nodePaths: [path.join(root, "node_modules")],
  external: ["https://*"],
  logLevel: "info",
});
const mainOut = result.outputFiles.find((f) => path.basename(f.path) === "main.js");
const js = mainOut.contents;
const parts = result.outputFiles.filter((f) => f !== mainOut && f.path.endsWith(".js"));
for (const f of parts) fs.writeFileSync(path.join(dist, "assets", path.basename(f.path)), f.contents);
// 2.4: every part is stored with the app for offline use. Only parts under 400 KB were, and two sat a few KB under that line
// (PdfView 397 KB): the next library update would have made PDFs, or a whole screen, need the network once after every update.
const partFiles = parts.map((f) => `./assets/${path.basename(f.path)}`);
// styles.css first, then every src/css/*.css in name order (so separate pieces of work can add styles without editing the same file)
const cssDir = path.join(root, "src/css");
const css = Buffer.concat([fs.readFileSync(path.join(root, "src/styles.css")), ...(fs.existsSync(cssDir) ? fs.readdirSync(cssDir).filter((f) => f.endsWith(".css")).sort().map((f) => Buffer.concat([Buffer.from(`\n/* ---- ${f} */\n`), fs.readFileSync(path.join(cssDir, f))])) : [])]);
const jsName = `app-${hash(js)}.js`, cssName = `app-${hash(css)}.css`;
fs.writeFileSync(path.join(dist, "assets", jsName), js);
fs.writeFileSync(path.join(dist, "assets", cssName), css);

// the PDF worker runs in its own thread and is fetched only when a PDF is opened (the reader asks for ./assets/pdf.worker.min.mjs)
fs.copyFileSync(path.join(root, "node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs"), path.join(dist, "assets", "pdf.worker.min.mjs"));
// static files
for (const f of fs.readdirSync(path.join(root, "public"))) {
  const src = path.join(root, "public", f);
  if (fs.statSync(src).isDirectory()) fs.cpSync(src, path.join(dist, f), { recursive: true });
  else fs.copyFileSync(src, path.join(dist, f));
}
const icons = fs.existsSync(path.join(dist, "icons")) ? fs.readdirSync(path.join(dist, "icons")).map((f) => `./icons/${f}`) : [];

let html = fs.readFileSync(path.join(root, "src/index.html"), "utf8")
  .replace("__JS__", `assets/${jsName}`).replace("__CSS__", `assets/${cssName}`).replace("__VERSION__", pkg.version);
fs.writeFileSync(path.join(dist, "index.html"), html);

const version = `${pkg.version}-${hash(Buffer.concat([js, css]))}`;
const fonts = fs.existsSync(path.join(dist, "fonts")) ? fs.readdirSync(path.join(dist, "fonts")).map((f) => `./fonts/${f}`) : [];
// 2.1: the PDF worker is kept with the app too. It used to be stored only after a PDF was first opened, and every update threw that
// copy away, so PDFs would not open offline until one had been opened online again.
const precache = ["./", "./index.html", "./manifest.webmanifest", `./assets/${jsName}`, `./assets/${cssName}`, "./assets/pdf.worker.min.mjs", ...partFiles, ...icons, ...fonts];
let sw = fs.readFileSync(path.join(root, "src/sw.js"), "utf8")
  .replace("__VERSION__", version).replace("__PRECACHE__", JSON.stringify(precache)).replace("__SHELL__", JSON.stringify([`assets/${jsName}`, `assets/${cssName}`]));
fs.writeFileSync(path.join(dist, "sw.js"), sw);
console.log(`built ${version} → docs/ (${(js.length / 1024).toFixed(0)} KB js first load; parts: ${parts.map((f) => `${path.basename(f.path).replace(/-[A-Z0-9]+\.js$/, "")} ${(f.contents.length / 1024).toFixed(0)} KB`).join(", ") || "none"})`);
