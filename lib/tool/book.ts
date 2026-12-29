// Book engine: text extraction, cleaning, chapter split, diff.
// Pure logic, no DOM. Ported from the plan's prototype; the ToolSpec wins
// where they disagree. Runs entirely in the visitor's browser.

export type Chapter = {
  title: string;
  raw: string; // source text of this chapter (before cleaning edits)
  text: string; // cleaned, editable narration text
  dirty: boolean;
  skipped?: boolean;
};

export type CleanOptions = {
  headers: boolean;
  pages: boolean;
  notes: boolean;
};

export const DEFAULT_CLEAN: CleanOptions = { headers: true, pages: true, notes: true };

const PAGE_NUM = /^(page\s+)?\d+(\s*(of|\/)\s*\d+)?$/i;

/** Clean one page's text: cross-page frequency filter for repeated
 * headers/footers, page numbers, footnote lines. Returns cleaned page text
 * and the list of removed lines with their line numbers (deletion evidence). */
export function cleanPage(
  s: string,
  opts: CleanOptions,
  freq: Map<string, number> = new Map()
): { text: string; removed: { line: number; text: string; reason: string }[] } {
  const lines = s.replace(/\r/g, "").split("\n");
  const removed: { line: number; text: string; reason: string }[] = [];
  const kept: string[] = [];
  lines.forEach((x, i) => {
    const t = x.trim();
    if (opts.headers && t && (freq.get(t) || 0) >= 3 && t.length < 100) {
      removed.push({ line: i + 1, text: t, reason: "Repeated on 3+ pages" });
      return;
    }
    if (opts.pages && t && PAGE_NUM.test(t)) {
      removed.push({ line: i + 1, text: t, reason: "Page number" });
      return;
    }
    if (opts.notes && /^\s*\d+\s+\S/.test(x) && t.length < 180 && /^\s*\d+\s/.test(x)) {
      removed.push({ line: i + 1, text: t, reason: "Footnote line" });
      return;
    }
    kept.push(x);
  });
  const text = kept
    .join("\n")
    .replace(/(\p{L})-\n(\p{Ll})/gu, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { text, removed };
}

/** Frequency map of identical non-empty lines across pages (T6). */
export function lineFrequency(pages: string[]): Map<string, number> {
  const freq = new Map<string, number>();
  for (const p of pages) {
    const seen = new Set<string>();
    for (const x of p.replace(/\r/g, "").split("\n")) {
      const t = x.trim();
      if (t && t.length < 100 && !seen.has(t)) {
        seen.add(t);
        freq.set(t, (freq.get(t) || 0) + 1);
      }
    }
  }
  return freq;
}

const CHAPTER_RE = /^\s*((?:chapter|part|book|act)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)[^\n]*)$/im;

/** Split cleaned text into chapters by heading lines. */
export function splitChapters(all: string, fallbackTitle = "Full text"): { title: string; text: string }[] {
  const marker = "\n§CHAPTER§";
  const withMarks = all.replace(new RegExp(CHAPTER_RE.source, "gim"), (m) => `${marker}${m.trim()}`);
  const parts = withMarks.split(marker).map((x) => x.trim()).filter(Boolean);
  if (!parts.length) return [{ title: fallbackTitle, text: all.trim() }];
  return parts.map((p, i) => {
    const first = p.split("\n")[0];
    if (CHAPTER_RE.test(first)) {
      return { title: first.trim(), text: p.split("\n").slice(1).join("\n").trim() };
    }
    return { title: `Section ${i + 1}`, text: p };
  });
}

/** Build chapters from per-page raw text (cleaning evidence per page). */
export function buildFromPages(
  pages: string[],
  opts: CleanOptions,
  fallbackTitle = "Full text"
): { chapters: Chapter[]; removed: { line: number; text: string; reason: string }[]; pagesAffected: number } {
  const freq = lineFrequency(pages);
  const cleanedPages: string[] = [];
  const removed: { line: number; text: string; reason: string }[] = [];
  let pagesAffected = 0;
  for (const p of pages) {
    const r = cleanPage(p, opts, freq);
    if (r.removed.length) pagesAffected += 1;
    removed.push(...r.removed);
    cleanedPages.push(r.text);
  }
  const all = cleanedPages.filter(Boolean).join("\n\n");
  const split = splitChapters(all, fallbackTitle);
  const chapters = split.map((c) => ({ title: c.title, raw: c.text, text: c.text, dirty: false }));
  return { chapters, removed, pagesAffected };
}

/** Word-level diff of raw vs cleaned text, as flat tokens for rendering. */
export type DiffToken = { text: string; kind: "same" | "del" | "ins" };
export function wordDiff(a: string, b: string): DiffToken[] {
  const aa = a.split(/\s+/).filter(Boolean);
  const bb = b.split(/\s+/).filter(Boolean);
  const out: DiffToken[] = [];
  let i = 0, j = 0, guard = 0;
  while (i < aa.length && j < bb.length && guard++ < 400000) {
    if (aa[i] === bb[j]) {
      out.push({ text: aa[i], kind: "same" });
      i++; j++;
    } else {
      const k = aa.slice(i, i + 30).indexOf(bb[j]);
      if (k >= 0) {
        out.push({ text: aa.slice(i, i + k).join(" "), kind: "del" });
        i += k;
      } else {
        out.push({ text: bb[j], kind: "ins" });
        j++;
      }
    }
  }
  if (i < aa.length) out.push({ text: aa.slice(i).join(" "), kind: "del" });
  if (j < bb.length) out.push({ text: bb.slice(j).join(" "), kind: "ins" });
  return out;
}

export function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

/* ---------------- ZIP / EPUB ---------------- */

async function inflate(data: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("deflate-raw");
  const res = new Response(new Blob([data as BlobPart]).stream().pipeThrough(ds));
  return new Uint8Array(await res.arrayBuffer());
}

export type ZipEntry = { name: string; bytes: Uint8Array; text?: string };

/** Minimal ZIP central-directory reader (enough for EPUB). */
export async function readZip(buf: ArrayBuffer): Promise<ZipEntry[]> {
  const d = new DataView(buf);
  const u = new Uint8Array(buf);
  let e = buf.byteLength - 22;
  while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("Not a valid ZIP/EPUB file.");
  const n = d.getUint16(e + 10, true);
  let p = d.getUint32(e + 16, true);
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    if (d.getUint32(p, true) !== 0x02014b50) break;
    const method = d.getUint16(p + 10, true);
    const cs = d.getUint32(p + 20, true);
    const nl = d.getUint16(p + 28, true);
    const el = d.getUint16(p + 30, true);
    const cl = d.getUint16(p + 32, true);
    const off = d.getUint32(p + 42, true);
    const name = dec.decode(u.subarray(p + 46, p + 46 + nl));
    const lp = off + 30 + d.getUint16(off + 26, true) + d.getUint16(off + 28, true);
    let data = u.slice(lp, lp + cs) as Uint8Array<ArrayBuffer>;
    if (method === 8) data = (await inflate(data)) as Uint8Array<ArrayBuffer>;
    out.push({ name, bytes: data, text: method === 8 || method === 0 ? dec.decode(data) : undefined });
    p += 46 + nl + el + cl;
  }
  return out;
}

/** Strip HTML to plain text with paragraph breaks. */
export function htmlToText(html: string): string {
  const doc = new DOMParser().parseFromString(
    html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, ""),
    "text/html"
  );
  doc.querySelectorAll("p,div,h1,h2,h3,h4,h5,h6,li,blockquote").forEach((el) => el.insertAdjacentText?.("beforebegin", "\n"));
  return (doc.body?.textContent || "")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n\n")
    .trim();
}

export type EpubBook = { title: string; author: string; cover?: Blob; chapters: { title: string; raw: string }[] };

export async function parseEpub(buf: ArrayBuffer): Promise<EpubBook> {
  const z = await readZip(buf);
  const opfName = z.find((k) => k.name.endsWith(".opf"));
  if (!opfName) throw new Error("EPUB package file (content.opf) not found.");
  const xml = opfName.text || "";
  const base = opfName.name.split("/").slice(0, -1).join("/");
  const items: Record<string, string> = {};
  for (const m of xml.matchAll(/<item\b[^>]*>/gi)) {
    const id = m[0].match(/id=["']([^"']+)/)?.[1];
    const href = m[0].match(/href=["']([^"']+)/)?.[1];
    if (id && href) items[id] = href;
  }
  const metaTitle = xml.match(/<dc:title[^>]*>([^<]+)</)?.[1] || "";
  const metaAuthor = xml.match(/<dc:creator[^>]*>([^<]+)</)?.[1] || "";
  const refs = [...xml.matchAll(/<itemref\b[^>]*idref=["']([^"']+)/gi)].map((m) => m[1]);
  const chapters: { title: string; raw: string }[] = [];
  for (const id of refs) {
    const href = items[id];
    if (!href) continue;
    let path = (base ? base + "/" : "") + decodeURIComponent(href).replace(/^\.\//, "");
    const parts = path.split("/");
    const resolved: string[] = [];
    for (const part of parts) {
      if (part === "..") resolved.pop();
      else resolved.push(part);
    }
    path = resolved.join("/");
    const entry = z.find((e) => e.name === path) || z.find((e) => e.name.endsWith(href.split("/").pop() || ""));
    if (!entry || entry.text === undefined) continue;
    const text = htmlToText(entry.text);
    if (text) {
      const t = text.split("\n")[0] || "";
      chapters.push({ title: t.length > 0 && t.length < 80 ? t : `Section ${chapters.length + 1}`, raw: text });
    }
  }
  // cover image, if declared
  let cover: Blob | undefined;
  const coverMatch = xml.match(/<meta\b[^>]*name=["']cover["'][^>]*content=["']([^"']+)/) || xml.match(/<item\b[^>]*id=["']([^"']+)["'][^>]*properties=["'][^"']*cover/);
  if (coverMatch) {
    const href = items[coverMatch[1]];
    if (href) {
      const path = (base ? base + "/" : "") + decodeURIComponent(href).replace(/^\.\//, "");
      const entry = z.find((e) => e.name === path) || z.find((e) => e.name.endsWith(href.split("/").pop() || ""));
      if (entry) cover = new Blob([entry.bytes as BlobPart]);
    }
  }
  if (!chapters.length) throw new Error("No readable chapters found in this EPUB.");
  return { title: metaTitle, author: metaAuthor, cover, chapters };
}

/** The bundled sample book: short chapters with realistic page furniture. */
export function sampleBookPages(): string[] {
  const page = (header: string, num: string, body: string, footnotes?: string) =>
    `${header}\n${num}\n${body}${footnotes ? "\n" + footnotes : ""}\n`;
  return [
    page("DOWN THE RABBIT-HOLE", "1",
      "Chapter 1 Down the Rabbit-Hole\n\nAlice was beginning to get very tired of sitting by her sister on the bank, and of having nothing to do: once or twice she had peeped into the book her sister was reading, but it had no pictures or conversations in it, \"and what is the use of a book,\" thought Alice, \"without pictures or conversations?\"",
      "1 A rabbit-hole under the hedge is how the journey begins."),
    page("DOWN THE RABBIT-HOLE", "2",
      "So she was considering in her own mind whether the pleasure of making a daisy-chain would be worth the trouble of getting up and picking the daisies, when suddenly a White Rabbit with pink eyes ran close by her."),
    page("DOWN THE RABBIT-HOLE", "3",
      "There was nothing so very remarkable in that; nor did Alice think it so very much out of the way to hear the Rabbit say to itself, \"Oh dear! Oh dear! I shall be late!\""),
    page("THE POOL OF TEARS", "4",
      "Chapter 2 The Pool of Tears\n\n\"Curiouser and curiouser!\" cried Alice. She was now more than nine feet high, and the little door was shut again."),
    page("THE POOL OF TEARS", "5",
      "\"Come, there's no use in crying like that!\" said Alice to herself, rather sharply. \"I advise you to leave off this minute!\"",
      "2 Nine feet is tall enough to reach any shelf in the hall."),
    page("A CAUCUS-RACE AND A LONG TALE", "6",
      "Chapter 3 A Caucus-Race and a Long Tale\n\nThey were indeed a queer-looking party that assembled on the bank — the birds with draggled feathers, the animals with their fur clinging close to them."),
    page("A CAUCUS-RACE AND A LONG TALE", "7",
      "The first question of course was, how to get dry again: they had a dreadful time over it, and at last the Dodo solemnly rose and said, \"A caucus-race will settle it.\""),
  ];
}
