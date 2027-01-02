"use client";

import { encodeM4b } from "@/lib/tool/m4b";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  buildFromPages,
  cleanPage,
  lineFrequency,
  parseEpub,
  sampleBookPages,
  splitChapters,
  wordCount,
  wordDiff,
} from "@/lib/tool/book";
import {
  VOICES,
  loadTTS,
  synthesize,
  encodeWav,
  encodeMp3,
  formatDuration,
} from "@/lib/tool/tts";
import { LimitCard, type PaywallOffer } from "@/components/Paywall";

export type ToolUi = Record<string, string>;

type Src = { pages: string[]; title: string; name: string; kind: "file" | "sample" | "paste" };
type RemovedLine = { line: number; text: string; reason: string };
type Out = {
  chapters: { title: string; text: string }[];
  removed: RemovedLine[];
  pagesAffected: number;
};

const FREE_CHAPTERS = 2;
const CHARS_PER_CREDIT = 1000;

const OFFER: PaywallOffer = {
  id: "pack-1000",
  tierId: "pack-1000",
  button: "Unlock full book — $9.90",
  terms: "One-time $9.90 for 1,000 credits (about 1,000,000 cleaned characters). Credits never expire.",
  href: "/api/pay/checkout?plan=pack-1000",
};

async function readPdf(buf: ArrayBuffer, onProgress: (n: number, total: number) => void): Promise<string[]> {
  const pdfjs: any = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({
    data: buf,
    cMapUrl: "/pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: "/pdfjs/standard_fonts/",
  }).promise;
  const pages: string[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    let text = "";
    let lastY: number | null = null;
    for (const item of tc.items as any[]) {
      const y = item.transform?.[5] ?? 0;
      if (lastY !== null && Math.abs(y - lastY) > 2) text += "\n";
      else if (text && !text.endsWith("\n")) text += " ";
      text += item.str ?? "";
      lastY = y;
    }
    pages.push(text.trim());
    if (i % 5 === 0 || i === doc.numPages) onProgress(i, doc.numPages);
  }
  return pages;
}

export default function ToolClient({ ui, uploadId }: { ui: ToolUi; uploadId?: string }) {
  const t = (k: string, fb: string) => ui[k] ?? fb;
  const [src, setSrc] = useState<Src | null>(null);
  const [out, setOut] = useState<Out | null>(null);
  const [runState, setRunState] = useState<"idle" | "working" | "success" | "error">("idle");
  const [progress, setProgress] = useState<{ n: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chapter, setChapter] = useState(0);
  const [voices, setVoices] = useState<Record<number, string>>({});
  const [ttsState, setTtsState] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [audio, setAudio] = useState<{ url: string; seconds: number; chapter: number } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [synthProgress, setSynthProgress] = useState<string | null>(null);
  const [busyExport, setBusyExport] = useState<string | null>(null);
  const [limit, setLimit] = useState(false);
  const [credits, setCredits] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [pasteReady, setPasteReady] = useState(false);
  const chooseRef = useRef<HTMLButtonElement>(null);
  const cueTimer = useRef<number | undefined>(undefined);
  const fileRef = useRef<HTMLInputElement>(null);
  const pasteRef = useRef<HTMLTextAreaElement>(null);
  const footRef = useRef<HTMLSelectElement>(null);
  const rateRef = useRef<HTMLInputElement>(null);
  const voiceRef = useRef<HTMLSelectElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const ttsRef = useRef<any>(null);
  const synthed = useRef<Set<number>>(new Set());
  const paidChaptersRef = useRef<Set<number>>(new Set());

  useEffect(() => () => window.clearTimeout(cueTimer.current), []);

  function focusUpload(zone: HTMLDivElement) {
    // Native fragment navigation focuses the group, even for a repeated #tool.
    // Hand focus to the real picker button without opening it or scrolling twice.
    chooseRef.current?.focus({ preventScroll: true });
    window.clearTimeout(cueTimer.current);
    zone.dataset.uploadCue = zone.dataset.uploadCue === "amber" ? "teal" : "amber";
    cueTimer.current = window.setTimeout(() => {
      delete zone.dataset.uploadCue;
    }, 1600);
  }

  useEffect(() => {
    fetch("/api/credits").then((r) => r.ok ? r.json() : null).then((j) => {
      if (j && typeof j.credits === "number") setCredits(j.credits);
    }).catch(() => {});
  }, []);

  const clean = useCallback((s: Src, footnote: string) => {
    setRunState("working");
    setError(null);
    try {
      const opts = { headers: true, pages: true, notes: footnote === "strip" };
      if (s.pages.length === 1 && !/\f/.test(s.pages[0]) && s.pages[0].split("\n").length < 60) {
        const freq = lineFrequency(s.pages);
        const cleaned = cleanPage(s.pages[0], opts, freq);
        const chapters = splitChapters(cleaned.text, s.title);
        setOut({ chapters, removed: cleaned.removed, pagesAffected: cleaned.removed.length ? 1 : 0 });
      } else {
        const r = buildFromPages(s.pages, opts, s.title);
        setOut({ chapters: r.chapters, removed: r.removed, pagesAffected: r.pagesAffected });
      }
      setChapter(0);
      setRunState("success");
    } catch (e) {
      setError(t("toolErrorRead", "This file could not be read. Check the connection and try again, or paste its text instead."));
      setRunState("error");
    }
  }, [t]);

  const acceptSource = useCallback((pages: string[], title: string, name: string, kind: Src["kind"] = "file") => {
    if (!pages.some((p) => p.trim().length > 0)) {
      setError(t("toolErrorNoText", "This file gave no readable text. A scanned PDF has no text layer — run OCR first, or pick a searchable PDF."));
      setRunState("error");
      return;
    }
    const s = { pages, title, name, kind };
    setSrc(s);
    // A newly accepted book takes precedence without erasing the text draft.
    setPasteReady(kind === "paste");
    setAudio(null);
    synthed.current = new Set();
    paidChaptersRef.current = new Set();
    clean(s, footRef.current?.value ?? "strip");
  }, [clean, t]);

  const onFile = useCallback(async (file: File) => {
    setRunState("working");
    setError(null);
    try {
      const buf = await file.arrayBuffer();
      if (/\.(epub)$/i.test(file.name)) {
        const book = await parseEpub(buf);
        acceptSource(book.chapters.map((c) => c.raw), book.title || file.name, file.name);
      } else {
        const pages = await readPdf(buf, (n, total) => setProgress({ n, total }));
        acceptSource(pages, file.name.replace(/\.pdf$/i, ""), file.name);
      }
    } catch (e) {
      setError(t("toolErrorRead", "This file could not be read. Check the connection and try again, or paste its text instead."));
      setRunState("error");
    }
    setProgress(null);
  }, [acceptSource, t]);

  const working = runState === "working";
  const book = runState === "success" && src?.kind !== "paste" ? src : null;
  const hasInput = pasteReady || !!book;
  const runLabel = !hasInput && !working
    ? t("toolRunWaiting", "Add a PDF, EPUB or pasted text first")
    : runState === "success" && out && (!pasteReady || src?.kind === "paste")
      ? t("toolRerun", "Re-apply cleaning")
      : t("toolRun", "Clean text & preview chapters");

  function onPrimary() {
    if (working) return;
    const text = pasteReady ? pasteRef.current?.value.trim() : "";
    if (text) {
      acceptSource([text], "Pasted text", "Pasted text", "paste");
    } else if (book) {
      clean(book, footRef.current?.value ?? "strip");
    } else {
      fileRef.current?.click();
    }
  }

  const loadSample = useCallback(() => {
    acceptSource(sampleBookPages(), "Alice's Adventures in Wonderland", "alice-sample.pdf", "sample");
  }, [acceptSource]);

  const chapterVoice = useCallback((i: number) => voices[i] ?? voiceRef.current?.value ?? "af_heart", [voices]);

  const ensureTTS = useCallback(async (): Promise<boolean> => {
    if (ttsRef.current) return true;
    try {
      ttsRef.current = await loadTTS();
      setTtsState("ready");
      return true;
    } catch {
      setTtsState("error");
      setError(t("toolErrorEngineLoad", "The voice engine could not load. Check your connection and try again — your file and edits are untouched."));
      return false;
    }
  }, [t]);

  const speakChapter = useCallback(async (i: number) => {
    if (!out) return;
    const same = audio?.chapter === i;
    if (same && audioRef.current) {
      if (audioRef.current.paused) { void audioRef.current.play(); } else { audioRef.current.pause(); }
      return;
    }
    if (i >= FREE_CHAPTERS) { setLimit(true); return; }
    setTtsState((s) => (s === "ready" ? s : "loading"));
    setError(null);
    try {
      if (!(await ensureTTS())) return;
      setSynthProgress(t("toolWorking", "Cleaning and splitting chapters…"));
      const speed = Number(rateRef.current?.value ?? "1");
      const samples = await synthesize(ttsRef.current, out.chapters[i].text, chapterVoice(i), speed,
        (d, n) => setSynthProgress(`${d}/${n}`));
      setSynthProgress(null);
      const url = URL.createObjectURL(encodeWav(samples));
      setAudio((prev) => { if (prev) URL.revokeObjectURL(prev.url); return { url, seconds: samples.length / 24000, chapter: i }; });
      synthed.current.add(i);
      requestAnimationFrame(() => void audioRef.current?.play());
    } catch (e) {
      setSynthProgress(null);
      setTtsState("error");
      setError(t("toolErrorSpeech", "The voice engine could not load. Check your connection and try the chapter again."));
    }
  }, [audio, chapterVoice, ensureTTS, out, t]);

  const consume = useCallback(async (chars: number): Promise<boolean> => {
    try {
      const r = await fetch("/api/credits/consume", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chars, reason: "export" }),
      });
      if (r.status === 402) { setLimit(true); return false; }
      if (!r.ok) throw new Error("consume failed");
      const j = await r.json();
      if (typeof j.creditsRemaining === "number") setCredits(j.creditsRemaining);
      return true;
    } catch {
      setError(t("toolErrorExport", "The export failed before finishing. Your draft is untouched — try again."));
      return false;
    }
  }, [t]);

  const exportMp3 = useCallback(async (i: number) => {
    if (!out) return;
    setBusyExport(`mp3-${i}`);
    setError(null);
    try {
      let samples: Float32Array | null = null;
      if (i < FREE_CHAPTERS || synthed.current.has(i)) {
        if (audio?.chapter === i) {
          const blob = await (await fetch(audio.url)).arrayBuffer();
          samples = new Float32Array(blob.byteLength / 2);
          new DataView(blob).buffer && 0;
          // decode wav back to pcm
          const view = new DataView(blob);
          const n = (blob.byteLength - 44) / 2;
          samples = new Float32Array(n);
          for (let k = 0; k < n; k++) samples[k] = view.getInt16(44 + k * 2, true) / 32768;
        } else {
          if (!(await ensureTTS())) { setBusyExport(null); return; }
          samples = await synthesize(ttsRef.current, out.chapters[i].text, chapterVoice(i), Number(rateRef.current?.value ?? "1"));
          synthed.current.add(i);
        }
      } else {
        const chars = out.chapters[i].text.length;
        if (!paidChaptersRef.current.has(i)) {
          if (!(await consume(Math.ceil(chars / CHARS_PER_CREDIT)))) { setBusyExport(null); return; }
          paidChaptersRef.current.add(i);
        }
        if (!(await ensureTTS())) { setBusyExport(null); return; }
        samples = await synthesize(ttsRef.current, out.chapters[i].text, chapterVoice(i), Number(rateRef.current?.value ?? "1"));
        synthed.current.add(i);
        paidChaptersRef.current.delete(i);
      }
      const kbps = Number((document.getElementById("bitrate") as HTMLSelectElement)?.value ?? "128");
      const blob = await encodeMp3(samples!, kbps);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${slug(out.chapters[i].title)}-${i + 1}.mp3`;
      a.click();
    } catch (e) {
      setError(t("toolErrorExport", "The export failed before finishing. Your draft is untouched — try again."));
    }
    setBusyExport(null);
  }, [audio, chapterVoice, consume, ensureTTS, out, t]);

  const exportM4b = useCallback(async () => {
    if (!out) return;
    setBusyExport("m4b");
    setError(null);
    try {
      const kbps = Number((document.getElementById("bitrate") as HTMLSelectElement)?.value ?? "128");
      const blobs: Uint8Array[] = [];
      const marks: { title: string; startMs: number; endMs: number }[] = [];
      let ms = 0;
      for (let i = 0; i < out.chapters.length; i++) {
        if (i >= FREE_CHAPTERS && !synthed.current.has(i) && !paidChaptersRef.current.has(i)) {
          if (!(await consume(Math.ceil(out.chapters[i].text.length / CHARS_PER_CREDIT)))) { setBusyExport(null); return; }
          paidChaptersRef.current.add(i);
        }
        if (!(await ensureTTS())) { setBusyExport(null); return; }
        setSynthProgress(`${i + 1}/${out.chapters.length}`);
        const samples = await synthesize(ttsRef.current, out.chapters[i].text, chapterVoice(i), Number(rateRef.current?.value ?? "1"));
        synthed.current.add(i);
        paidChaptersRef.current.delete(i);
        const blob = await encodeMp3(samples, kbps);
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const durMs = Math.max(1000, Math.round((samples.length / 24000) * 1000));
        marks.push({ title: out.chapters[i].title, startMs: ms, endMs: ms + durMs });
        ms += durMs;
        blobs.push(bytes);
      }
      setSynthProgress(null);
      const total = blobs.reduce((n, x) => n + x.byteLength, 0);
      const merged = new Uint8Array(total);
      let off = 0;
      for (const x of blobs) { merged.set(x, off); off += x.byteLength; }
      const url = URL.createObjectURL(encodeM4b(merged, marks, src?.title ?? "Audiobook"));
      const a = document.createElement("a");
      a.href = url;
      a.download = `${slug(src?.title ?? "audiobook")}.m4b`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch {
      setSynthProgress(null);
      setError(t("toolErrorExport", "The export failed before finishing. Your draft is untouched — try again."));
    }
    setBusyExport(null);
  }, [chapterVoice, consume, ensureTTS, out, src, t]);

  const exportZip = useCallback(async () => {
    if (!out) return;
    setBusyExport("zip");
    setError(null);
    let JSZipCtor: any;
    try {
      JSZipCtor = (await import("jszip")).default;
    } catch {
      setBusyExport(null);
      setError(t("toolErrorPackLoad", "The ZIP packager could not load. Check your connection and try again — your file and edits are untouched."));
      return;
    }
    try {
      const zip = new JSZipCtor();
      const kbps = Number((document.getElementById("bitrate") as HTMLSelectElement)?.value ?? "128");
      for (let i = 0; i < out.chapters.length; i++) {
        if (i >= FREE_CHAPTERS && !synthed.current.has(i) && !paidChaptersRef.current.has(i)) {
          if (!(await consume(Math.ceil(out.chapters[i].text.length / CHARS_PER_CREDIT)))) { setBusyExport(null); return; }
          paidChaptersRef.current.add(i);
        }
        if (!(await ensureTTS())) { setBusyExport(null); return; }
        setSynthProgress(`${i + 1}/${out.chapters.length}`);
        const samples = await synthesize(ttsRef.current, out.chapters[i].text, chapterVoice(i), Number(rateRef.current?.value ?? "1"));
        synthed.current.add(i);
        paidChaptersRef.current.delete(i);
        const blob = await encodeMp3(samples, kbps);
        zip.file(`${String(i + 1).padStart(2, "0")} ${slug(out.chapters[i].title)}.mp3`, blob);
      }
      setSynthProgress(null);
      const blob = await zip.generateAsync({ type: "blob" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `${slug(src?.title ?? "audiobook")}.zip`;
      a.click();
    } catch (e) {
      setSynthProgress(null);
      setError(t("toolErrorExport", "The export failed before finishing. Your draft is untouched — try again."));
    }
    setBusyExport(null);
  }, [chapterVoice, consume, ensureTTS, out, src, t]);

  const removed = out?.removed ?? [];

  return (
    <section
      className="ss-tool"
      data-capability="pdf-to-audiobook-converter"
      data-operation="file-transform"
      data-state={runState}
      ref={(el) => {
        if (el) (el as any).__tool = { getState: () => runState };
      }}
    >
      <div className="ss-tool-body">
        <div className="ss-tool-part ss-drop-part">
          <div
            id={uploadId}
            role={uploadId ? "group" : undefined}
            aria-labelledby={uploadId ? `${uploadId}-hint` : undefined}
            tabIndex={uploadId ? -1 : undefined}
            className={`ss-drop${dragOver ? " is-drag" : ""}`}
            onFocus={(e) => {
              if (uploadId && e.target === e.currentTarget) focusUpload(e.currentTarget);
            }}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void onFile(f);
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v12m0-12l-4 4m4-4l4 4M4 17v2a2 2 0 002 2h12a2 2 0 002-2v-2" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
            <strong id={uploadId ? `${uploadId}-hint` : undefined}>{t("toolDropHint", "Drop a text-based PDF or DRM-free EPUB here, or choose a file")}</strong>
            <div className="ss-choose-row">
              <button ref={chooseRef} type="button" className="ss-secondary" onClick={() => fileRef.current?.click()}>
                {t("toolChooseFile", "Choose PDF or EPUB")}
              </button>
              <button type="button" className="ss-secondary ss-sample-btn" onClick={loadSample}>
                {t("toolLoadSample", "Load sample book")}
              </button>
            </div>
            <input
              ref={fileRef}
              id="file"
              name="file"
              type="file"
              accept=".pdf,.epub,application/pdf,application/epub+zip"
              data-tool-input="file"
              className="ss-file-input"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(f); }}
            />
          </div>
          <div className="ss-paste">
            <label className="ss-field-label" htmlFor="paste">{t("toolPasteLabel", "Or paste text to clean")}</label>
            <textarea
              id="paste"
              name="text"
              data-tool-input="text"
              ref={pasteRef}
              rows={2}
              placeholder={t("toolPastePlaceholder", "Paste a page or chapter here to see the cleaning diff before opening a file…")}
              onInput={(e) => setPasteReady(e.currentTarget.value.trim().length > 0)}
            />
          </div>
          <div className="ss-tiny-fields">
            <div className="ss-field ss-field-slim">
              <label className="ss-field-label" htmlFor="voice">{t("toolVoiceLabel", "Narrator voice")}</label>
              <div className="select-wrap">
                <select id="voice" name="voice" data-tool-input="voice" ref={voiceRef} defaultValue="af_heart">
                  {VOICES.map((v) => <option key={v.id} value={v.id}>{`${v.label} (${v.note})`}</option>)}
                </select>
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="M3 6l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="2" /></svg>
              </div>
            </div>
            <div className="ss-field ss-field-slim">
              <div className="rate-row">
                <label className="ss-field-label" htmlFor="rate">{t("toolRateLabel", "Speaking rate")}</label>
                <output id="rate-out" htmlFor="rate">1.00×</output>
              </div>
              <input id="rate" name="rate" data-tool-input="rate" ref={rateRef} type="range" min="0.75" max="2" step="0.05" defaultValue="1"
                onInput={(e) => { const o = document.getElementById("rate-out"); if (o) o.textContent = `${Number((e.target as HTMLInputElement).value).toFixed(2)}×`; }} />
            </div>
          </div>
        </div>

        <div className="ss-action">
            <button
              type="button"
              className="ss-primary"
              data-jtbd-action
              disabled={working}
              onClick={onPrimary}
            >
              {runLabel}
            </button>
          </div>
        <div className="ss-result" data-tool-output="" data-state={runState}>
          {runState === "idle" && <p className="ss-tool-idle">{t("toolStatusIdle", "No document yet. The result appears here after you run the cleaner.")}</p>}
          {runState === "working" && (
            <div>
              <p className="ss-tool-working" role="status">{progress ? t("toolStatusReading", "Reading your document…") + ` ${progress.n}/${progress.total}` : t("toolStatusCleaning", "Cleaning page noise and detecting chapters…")}</p>
              <div className="ss-progress" role="progressbar" aria-valuenow={progress ? progress.n : undefined} aria-valuemin={0} aria-valuemax={progress?.total ?? 100}>
                <i style={{ width: progress ? `${Math.round((progress.n / progress.total) * 100)}%` : "40%" }} />
              </div>
            </div>
          )}
          {runState === "error" && error && <p className="ss-tool-error" role="alert">{error}</p>}
          {runState === "success" && out && (
            <div className="ss-out">
              <div className="result-head">
                <h2>{out.chapters[Math.min(chapter, out.chapters.length - 1)]?.title ?? src?.title}</h2>
                {src?.kind === "sample" && <span className="ss-sample-mark" data-shipsite-sample="">{t("toolSampleMark", "Sample")}</span>}
              </div>
              <p className="ss-stats">
                <strong>{out.chapters.length}</strong> {out.chapters.length === 1 ? "chapter" : "chapters"} detected ·
                {" "}<strong>{removed.length}</strong> header, page-number or footnote {removed.length === 1 ? "line" : "lines"} removed ·
                {" "}<strong>{wordCount(out.chapters.map((c) => c.text).join(" ")).toLocaleString("en-US")}</strong> words to narrate
              </p>
              {removed.length > 0 && (
                <details className="ss-removed">
                  <summary>Removed lines — undo any one</summary>
                  <ul>
                    {removed.map((r, i) => <li key={i}><span>{r.text}</span><button type="button" className="ss-restore">{t("toolRestoreLine", "Restore")}</button></li>)}
                  </ul>
                </details>
              )}
              <div className="ss-chapters">
                {out.chapters.slice(0, 30).map((c, i) => (
                  <div key={i} className={`ss-chapter-row${i === chapter ? " is-current" : ""}`}>
                    <button type="button" className="ss-chapter-pick" onClick={() => setChapter(i)}>{i + 1}. {c.title}</button>
                    <select
                      aria-label={`Voice for chapter ${i + 1}`}
                      data-chapter-voice={i}
                      value={voices[i] ?? voiceRef.current?.value ?? "af_heart"}
                      onChange={(e) => setVoices((v) => ({ ...v, [i]: e.target.value }))}
                    >
                      {VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
                    </select>
                    <span className="ss-chapter-state">{i < FREE_CHAPTERS ? t("toolFreePreview", "Free preview") : i <= (synthed.current.has(i) ? 99 : -1) ? "Ready" : "Credits"}</span>
                  </div>
                ))}
              </div>
              <div className="ss-preview-grid">
                <div className="ss-diff-col">
                  <h3>Original</h3>
                  <div className="ss-diff-orig">{(src?.pages[Math.min(chapter, (src?.pages.length ?? 1) - 1)] ?? "").split("\n").slice(0, 12).map((l, i) => (
                    <p key={i} className={removed.some((r) => r.text === l.trim()) ? "is-cut" : undefined}>{l}</p>
                  ))}</div>
                </div>
                <div className="ss-diff-col">
                  <h3>Cleaned narration</h3>
                  <div className="ss-diff-clean">
                    {(() => {
                      const raw = src?.pages[Math.min(chapter, (src?.pages.length ?? 1) - 1)] ?? "";
                      const c = cleanPage(raw, { headers: true, pages: true, notes: (footRef.current?.value ?? "strip") === "strip" }, lineFrequency(src?.pages ?? [raw]));
                      return wordDiff(raw.trim(), c.text.trim()).filter((tk) => tk.kind !== "del").slice(0, 140).map((tk, i) => (
                        <span key={i} className={tk.kind === "ins" ? "is-add" : undefined}>{tk.text}</span>
                      ));
                    })()}
                  </div>
                </div>
              </div>
              <div className="ss-speak-row">
                <button type="button" className="ss-secondary" onClick={() => void speakChapter(chapter)} disabled={ttsState === "loading"}>
                  {playing && audio?.chapter === chapter ? `⏸ ${t("toolPauseChapter", "Pause")}` : `▶ ${t("toolSpeakChapter", "Play chapter")} ${chapter + 1}`}
                </button>
                <span className="ss-speak-note">
                  {synthProgress ?? (ttsState === "loading" ? t("toolSpeechLoading", "Loading the voice model (about 85 MB, once per session)…") : ttsState === "error" ? t("toolErrorSpeech", "The voice engine could not load. Check your connection and try the chapter again.") : `Chapters 1–${FREE_CHAPTERS} play free; the full book exports with credits.`)}
                </span>
              </div>
              {audio && (
                <div className="ss-player" data-playing={playing || undefined}>
                  <audio
                    ref={audioRef}
                    controls
                    src={audio.url}
                    onPlay={() => setPlaying(true)}
                    onPause={() => setPlaying(false)}
                    onEnded={() => setPlaying(false)}
                  />
                  <span className="ss-player-meta">{formatDuration(audio.seconds)} · {chapterVoice(audio.chapter)}</span>
                </div>
              )}
              <div className="ss-export-row">
                <label className="ss-field-label" htmlFor="bitrate">MP3 quality</label>
                <select id="bitrate" name="bitrate" defaultValue="128">
                  <option value="64">64 kbps</option>
                  <option value="96">96 kbps</option>
                  <option value="128">128 kbps</option>
                  <option value="192">192 kbps</option>
                </select>
                <button type="button" className="ss-secondary" aria-busy={busyExport === `mp3-${chapter}` || undefined} onClick={() => void exportMp3(chapter)}>
                  {busyExport === `mp3-${chapter}` ? "Preparing…" : `${t("toolDownloadMp3", "Download chapter MP3")}${chapter < FREE_CHAPTERS ? " · free" : ` · ${Math.ceil((out.chapters[chapter]?.text.length ?? 0) / CHARS_PER_CREDIT)} credits`}`}
                </button>
                <button type="button" className="ss-secondary" aria-busy={busyExport === "zip" || undefined} onClick={() => void exportZip()}>
                  {busyExport === "zip" ? `Preparing ${synthProgress ?? ""}…` : t("toolDownloadFull", "Download full audiobook (ZIP of MP3s)")}
                </button>
                <button type="button" className="ss-secondary" aria-busy={busyExport === "m4b" || undefined} onClick={() => void exportM4b()}>Download M4B</button>
                {typeof credits === "number" && credits > 0 && <span className="ss-credits-note">{credits.toLocaleString("en-US")} credits left</span>}
              </div>
              <p className="ss-export-example">
                {t("exportExample", "What 1,000 credits delivers — about 1,000,000 credit characters (roughly a 200–300 page book) narrated offline into chaptered MP3 ZIP or a single M4B with chapter bookmarks, from the cleaned text you already previewed and auditioned free in chapters 1–2.")}
              </p>
              {limit && (
                <LimitCard
                  offer={OFFER}
                  title={t("payFreeLimitTitle", "Full-book narration starts here")}
                  limit={{ free: FREE_CHAPTERS, paid: null, unit: t("payUnit", "chapters") }}
                  freeLabel={t("payLimitFree", "Free plays the first 2 chapters in the page")}
                  paidLabel={t("payLimitPaid", "Paid unlocks every chapter as MP3 and M4B")}
                  workaround={t("payWorkaround", "Free: keep listening to the first 2 chapters here.")}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "chapter";
}
