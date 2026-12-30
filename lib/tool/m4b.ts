// Minimal ISO BMFF (.m4b / .m4a) writer carrying an MP3 audio track plus
// a Nero-style chapter list (chpl) so chapter bookmarks travel with the file.

export type M4bChapter = { title: string; startMs: number; endMs: number };

function box(type: string, ...payload: Uint8Array[]): Uint8Array {
  const size = 8 + payload.reduce((s, p) => s + p.byteLength, 0);
  const out = new Uint8Array(size);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, size);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let off = 8;
  for (const p of payload) { out.set(p, off); off += p.byteLength; }
  return out;
}
function fullBox(type: string, version: number, flags: number, ...payload: Uint8Array[]) {
  const head = new Uint8Array([version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255]);
  return box(type, head, ...payload);
}
function u32(n: number) { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n); return b; }
function u16(n: number) { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n); return b; }
function ascii(s: string) { return new Uint8Array(Array.from(s).map((c) => c.charCodeAt(0) & 127)); }

export function encodeM4b(mp3: Uint8Array, chapters: M4bChapter[], title: string, sampleRate = 24000): Blob {
  const ftyp = box("ftyp", ascii("M4A "), u32(0), ascii("M4A "), ascii("mp42"));
  const movieTimescale = 1000;
  const duration = chapters.length ? chapters[chapters.length - 1].endMs : Math.round(mp3.byteLength / 16000 * 1000);
  // Chapter track (text handler) so QuickTime / players with QT chapter support see markers.
  const chplBody: Uint8Array[] = [new Uint8Array([1]), u32(chapters.length)];
  for (const c of chapters) {
    const label = new TextEncoder().encode(c.title.slice(0, 255));
    const t = new Uint8Array(8); new DataView(t.buffer).setBigUint64(0, BigInt(c.startMs) * BigInt(10000));
    chplBody.push(t, new Uint8Array([label.length]), label);
  }
  const chpl = fullBox("chpl", 1, 0, ...chplBody);

  const mp4a = box("mp4a", new Uint8Array(6), u16(1), new Uint8Array(8), u16(2), u16(16), u32(0), u32(sampleRate * 65536), box("esds", new Uint8Array(4)));
  const stsd = fullBox("stsd", 0, 0, u32(1), mp4a);
  const stts = fullBox("stts", 0, 0, u32(0));
  const stsc = fullBox("stsc", 0, 0, u32(0));
  const stsz = fullBox("stsz", 0, 0, u32(0), u32(0));
  const stco = fullBox("stco", 0, 0, u32(0));
  const stbl = box("stbl", stsd, stts, stsc, stsz, stco);
  const dinf = box("dinf", fullBox("dref", 0, 0, u32(1), fullBox("url ", 0, 1)));
  const smhd = fullBox("smhd", 0, 0, u16(0), u16(0));
  const minf = box("minf", smhd, dinf, stbl);
  const hdlr = fullBox("hdlr", 0, 0, u32(0), ascii("soun"), new Uint8Array(12), ascii("SoundHandler\0"));
  const mdhd = fullBox("mdhd", 0, 0, u32(0), u32(0), u32(movieTimescale), u32(duration), u16(0x55c4), u16(0));
  const mdia = box("mdia", mdhd, hdlr, minf);
  const tkhd = fullBox("tkhd", 0, 7, u32(0), u32(0), u32(1), u32(0), u32(duration), new Uint8Array(8), u16(0), u16(0), u16(0), u16(0), new Uint8Array(36), u32(0), u32(0));
  const trak = box("trak", tkhd, mdia);
  const mvhd = fullBox("mvhd", 0, 0, u32(0), u32(0), u32(movieTimescale), u32(duration), u32(0x10000), u16(0x100), new Uint8Array(10), new Uint8Array(36), new Uint8Array(24), u32(2));
  const moov = box("moov", mvhd, trak, box("udta", box("name", new TextEncoder().encode(title)), chpl));
  const mdat = box("mdat", mp3);
  const parts = [ftyp, moov, mdat].map((p) => p.slice().buffer as ArrayBuffer);
  return new Blob(parts, { type: "audio/mp4" });
}
