// Copy the pdf.js worker (and its wasm/font support files) into public/pdfjs/
// so the tool can load its worker from this site's own origin, offline and
// CORS-free. Run before dev and build (see package.json scripts).
import { cpSync, existsSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pdfjs = require.resolve("pdfjs-dist/package.json");
const root = new URL(".", `file://${pdfjs}`).pathname;
const out = "public/pdfjs";
mkdirSync(out, { recursive: true });

const worker = `${root}build/pdf.worker.min.mjs`;
if (!existsSync(worker)) throw new Error(`pdf.worker.min.mjs not found at ${worker}`);
cpSync(worker, `${out}/pdf.worker.min.mjs`);

for (const dir of ["cmaps", "standard_fonts", "wasm"]) {
  const from = `${root}${dir}`;
  if (existsSync(from)) cpSync(from, `${out}/${dir}`, { recursive: true });
}
console.log("copied pdfjs assets to public/pdfjs");
