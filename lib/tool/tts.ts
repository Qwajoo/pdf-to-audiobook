// Client-side Kokoro-82M narration engine.
// Weights and tokenizer come from the published ONNX repo; the 8 narrator
// voices load from this site's own origin (/voices/<id>.bin, byte-identical
// copies of the model card files, so no voice data is fetched from a CDN).

export type VoiceDef = { id: string; label: string; note: string };

export const VOICES: VoiceDef[] = [
  { id: "af_heart", label: "Heart", note: "American English · female" },
  { id: "af_bella", label: "Bella", note: "American English · female" },
  { id: "am_michael", label: "Michael", note: "American English · male" },
  { id: "am_fenrir", label: "Fenrir", note: "American English · male" },
  { id: "bf_emma", label: "Emma", note: "British English · female" },
  { id: "bf_lily", label: "Lily", note: "British English · female" },
  { id: "bm_george", label: "George", note: "British English · male" },
  { id: "bm_daniel", label: "Daniel", note: "British English · male" },
];

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";
const CDN = "https://cdn.jsdelivr.net/npm/kokoro-js@1.2.1/+esm";

type Kokoro = {
  generate: (
    text: string,
    opts: { voice: string; speed: number },
  ) => Promise<{ audio: Float32Array }>;
};

let patched = false;
// kokoro-js fetches voice .bin files from the model repo; redirect those to
// this site's own /voices/ copies so synthesis never depends on the hub.
function patchVoiceFetch() {
  if (patched || typeof window === "undefined") return;
  const raw = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const m = url.match(/\/voices\/([a-z_]+)\.bin/i);
    if (m && VOICES.some((v) => v.id === m[1])) {
      return raw(`/voices/${m[1]}.bin`, init);
    }
    return raw(input as RequestInfo, init);
  };
  patched = true;
}

export async function loadTTS(onStatus?: (msg: string) => void): Promise<Kokoro> {
  patchVoiceFetch();
  let mod: any;
  try {
    mod = await import(/* webpackIgnore: true */ CDN);
  } catch {
    throw new Error("The speech script could not load from the network. Check your connection and try again.");
  }
  if (!mod?.KokoroTTS?.from_pretrained) {
    throw new Error("The speech script loaded but its speech runtime is missing. Reload the page and try again.");
  }
  let webgpu = false;
  if (typeof navigator !== "undefined" && "gpu" in navigator) {
    try { webgpu = Boolean(await (navigator as any).gpu.requestAdapter()); } catch { webgpu = false; }
  }
  onStatus?.("Loading the voice model…");
  try {
    return await mod.KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: webgpu ? "webgpu" : "wasm" });
  } catch (err) {
    if (webgpu) {
      try { return await mod.KokoroTTS.from_pretrained(MODEL, { dtype: "q8", device: "wasm" }); } catch {}
    }
    throw new Error("The local voice model or WebAssembly runtime could not load. Check your connection (model weights download once) and retry.");
  }
}

function chunkText(text: string, max = 300): string[] {
  const sentences = text.replace(/\s+/g, " ").match(/[^.!?;:]+[.!?;:]*\s*/g) ?? [text];
  const chunks: string[] = [];
  let cur = "";
  for (const s of sentences) {
    if ((cur + s).length > max && cur) {
      chunks.push(cur.trim());
      cur = s;
    } else {
      cur += s;
    }
  }
  if (cur.trim()) chunks.push(cur.trim());
  return chunks.filter(Boolean);
}

export async function synthesize(
  tts: Kokoro,
  text: string,
  voice: string,
  speed: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Float32Array> {
  const chunks = chunkText(text);
  const parts: Float32Array[] = [];
  let total = 0;
  for (let i = 0; i < chunks.length; i++) {
    const res = await tts.generate(chunks[i], { voice, speed });
    parts.push(res.audio);
    total += res.audio.length;
    onProgress?.(i + 1, chunks.length);
  }
  const out = new Float32Array(total);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

const SAMPLE_RATE = 24000;

export function encodeWav(samples: Float32Array): Blob {
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buf);
  const w = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(o + i, s.charCodeAt(i));
  };
  w(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  w(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  w(36, "data");
  view.setUint32(40, samples.length * 2, true);
  let o = 44;
  for (let i = 0; i < samples.length; i++, o += 2) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7fff, true);
  }
  return new Blob([buf], { type: "audio/wav" });
}

export async function encodeMp3(samples: Float32Array, kbps: number): Promise<Blob> {
  const lame: any = await import("@breezystack/lamejs");
  const enc = new lame.Mp3Encoder(1, SAMPLE_RATE, kbps);
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = v < 0 ? v * 0x8000 : v * 0x7fff;
  }
  const blocks: Uint8Array[] = [];
  const CHUNK = 1152;
  for (let i = 0; i < pcm.length; i += CHUNK) {
    const b = enc.encodeBuffer(pcm.subarray(i, i + CHUNK));
    if (b.length) blocks.push(new Uint8Array(b));
  }
  const end = enc.flush();
  if (end.length) blocks.push(new Uint8Array(end));
  return new Blob(blocks as BlobPart[], { type: "audio/mpeg" });
}

export function formatDuration(seconds: number): string {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
