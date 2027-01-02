"use client";

import { useMemo, useState } from "react";
import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import ToolClient from "./ToolClient";
import { renderCopy } from "./prose";

type Cta = { label: string; href: string; primary?: boolean };
type Item = { title?: string; body?: string };
type Step = { title: string; body: string };
type Row = string[] | { cells: string[] } | (string | number)[];
type Section = {
  id: string;
  title?: string;
  body?: string;
  paragraphs?: string[];
  items?: Item[];
  steps?: Step[];
  table?: { caption?: string; columns?: string[]; rows?: Row[] };
};
type FaqItem = { question: string; answer: string };
type RemovedItem = { text: string; reason: string };

const INITIAL_EXCERPT = [
  "Journal of Urban Ecology 14(2) | 2027",
  "Soil Microbial Responses to Urban Warming",
  "Leah Morales and Tom Becker",
  "Abstract",
  "Urban soils experi-",
  "ence warmer and more variable temperatures than surrounding rural soils.",
  "1. Department of Environmental Science, Example State University.",
  "Page 1 of 2",
  "[Page 2]",
  "Journal of Urban Ecology 14(2) | 2027",
  "Table 1 summarizes seasonal res-",
  "piration rates across the twelve study plots.",
  "Mean respiration increased by 18.4% under warming (p = 0.03), while soil moisture declined by 6.2%.",
  "2. Warming treatment maintained at +2.0 °C above ambient control.",
  "42",
].join("\n");

function countWords(value: string): number {
  const trimmed = value.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

function checkPaperExcerpt(input: string, keepNotes: boolean) {
  const pages = input
    .split(/\n?\[Page \d+\]\n?/)
    .map((page) => page.split(/\r?\n/).map((line) => line.trim()).filter(Boolean));
  const nonEmptyPages = pages.filter((lines) => lines.length > 0);
  const pageCount = Math.max(1, nonEmptyPages.length);
  const firstLine = nonEmptyPages[0]?.[0] ?? "";
  const repeatedTop = pageCount > 1 && nonEmptyPages.every((lines) => lines[0] === firstLine);
  const removed: RemovedItem[] = [];
  const kept: string[] = [];

  pages.forEach((lines) => {
    lines.forEach((line, lineIndex) => {
      const reason = lineIndex === 0 && repeatedTop
        ? "Running header"
        : /^(?:page\s+\d+(?:\s+of\s+\d+)?|\d{1,4})$/i.test(line)
          ? "Page number"
          : !keepNotes && /^\d+\.\s+/.test(line)
            ? "Footnote block"
            : null;
      if (reason) removed.push({ text: line, reason });
      else kept.push(line);
    });
  });

  let hyphenJoins = 0;
  const joined = kept
    .join("\n")
    .replace(/([A-Za-z])-\n([a-z])/g, (_match, left: string, right: string) => {
      hyphenJoins += 1;
      return `${left}${right}`;
    })
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  return {
    output: joined,
    removed,
    hyphenJoins,
    headerCount: removed.filter((r) => r.reason === "Running header").length,
    pageNumberCount: removed.filter((r) => r.reason === "Page number").length,
    footnoteCount: removed.filter((r) => r.reason === "Footnote block").length,
    beforeWords: countWords(input.replace(/\[Page \d+\]/g, " ")),
    afterWords: countWords(joined),
    lineCount: pages.reduce((sum, lines) => sum + lines.length, 0),
  };
}

function Table({ t }: { t: NonNullable<Section["table"]> }) {
  return (
    <div className="table-scroll">
      <table>
        {t.caption ? <caption>{t.caption}</caption> : null}
        {t.columns?.length ? (
          <thead>
            <tr>
              {t.columns.map((column, index) => <th key={index} scope="col">{renderCopy(column)}</th>)}
            </tr>
          </thead>
        ) : null}
        {t.rows?.length ? (
          <tbody>
            {t.rows.map((row, rowIndex) => {
              const cells = (Array.isArray(row) ? row : row.cells) as (string | number)[];
              return (
                <tr key={rowIndex}>
                  {cells.map((cell, cellIndex) => cellIndex === 0
                    ? <th key={cellIndex} scope="row">{renderCopy(String(cell))}</th>
                    : <td key={cellIndex}>{renderCopy(String(cell))}</td>)}
                </tr>
              );
            })}
          </tbody>
        ) : null}
      </table>
    </div>
  );
}

export default function ListenToResearchPdfPage({ content, config }: { content: unknown; config: SiteConfig }) {
  const c = content as { h1?: string; heroText?: string; ctas?: Cta[]; sections?: Section[]; faq?: FaqItem[] };
  const [excerpt, setExcerpt] = useState(INITIAL_EXCERPT);
  const [keepNotes, setKeepNotes] = useState(false);
  const result = useMemo(() => checkPaperExcerpt(excerpt, keepNotes), [excerpt, keepNotes]);
  const edited = excerpt !== INITIAL_EXCERPT || keepNotes;

  return (
    <PageShell config={config}>
      <style>{`
        .rp-page{min-width:0}
        .rp-page .rp-hero{padding:14px 14px 16px}
        .rp-page .rp-hero-head{max-width:1180px;margin:0 auto 10px;padding:0}
        .rp-page .rp-hero h1{font-size:clamp(1.4rem,2.4vw,2rem);line-height:1.14;margin:0 0 5px;max-width:100%}
        .rp-page .rp-hero-hint{font-size:.95rem;line-height:1.35;margin:0;max-width:78ch}
        .rp-page .rp-tool-wrap{max-width:1180px;margin:0 auto}
        .rp-page .rp-tool .ss-tool{margin:0}
        .rp-page .rp-tool .ss-drop{padding:10px}
        .rp-page .rp-tool .ss-drop>svg{display:none}
        .rp-page .rp-tool button,.rp-page .rp-tool select,.rp-page .rp-tool input[type="range"]{min-height:44px}
        .rp-page .rp-tool textarea{min-height:48px}
        .rp-page .rp-section-inner{max-width:1120px;margin:0 auto;padding:0 16px}
        .rp-page .rp-section{padding:26px 0}
        .rp-page .rp-section h2{font-size:clamp(1.35rem,2.2vw,1.8rem);margin:0 0 10px}
        .rp-page .rp-section h3{font-size:1.12rem;margin:14px 0 6px}
        .rp-page .rp-example-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px;margin-top:14px}
        .rp-page .rp-example-panel{background:#fff;border-radius:12px;padding:14px;min-width:0}
        .rp-page .rp-example-panel textarea{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:.88rem;line-height:1.42;min-height:250px;white-space:pre;overflow:auto}
        .rp-page .rp-checked-output{white-space:normal;background:#F3F4F1;border-radius:8px;padding:12px;min-height:120px;line-height:1.5}
        .rp-page .rp-cut-list{display:flex;flex-wrap:wrap;gap:8px;padding:0;list-style:none}
        .rp-page .rp-cut-list li{margin:0}
        .rp-page .rp-cut-item{display:inline-block}
        .rp-page .rp-cut-reason{display:block;text-decoration:none;font-size:.78rem;font-weight:700}
        .rp-page .rp-preset-badge{display:inline-block;background:#E6EAE5;color:#1D1713;border-radius:8px;padding:6px 10px;font-weight:700;font-size:.88rem;margin:0 0 10px}
        .rp-page .rp-stats{font-weight:600;background:#E6EAE5;border-radius:8px;padding:10px}
        .rp-page .rp-controls{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-top:10px}
        .rp-page .rp-check-label{display:inline-flex;align-items:center;gap:8px;min-height:44px;font-weight:600;cursor:pointer}
        .rp-page .rp-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 14px;border-radius:10px;background:#D99614;color:#1D1713;border:2px solid #5C3F00;font-weight:700;text-decoration:none}
        .rp-page .rp-btn-secondary{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:8px 14px;border-radius:10px;background:#fff;color:#1D1713;border:2px solid #4F5953;font-weight:600;text-decoration:none}
        .rp-page .rp-actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:14px}
        .rp-page .rp-return{margin-top:18px}
        .rp-page .rp-related-links{display:flex;flex-wrap:wrap;gap:12px;margin-top:12px}
        .rp-page .rp-meta{font-size:.92rem;color:#3E4742}
        .rp-page .rp-meta a{display:inline-flex;align-items:center;min-height:44px}
        .rp-page .rp-figure{margin:12px 0;padding:10px;background:#F7F8F6;border-radius:10px;display:inline-block;max-width:100%}
        .rp-page .rp-figure img{display:block;max-width:100%;height:auto}
        .rp-page .rp-figure figcaption{font-size:.86rem;margin-top:6px}
        .rp-page .ss-faq-item{background:#fff;border-radius:10px;padding:12px 14px;margin-bottom:10px}
        .rp-page .ss-faq-item dt{font-weight:700;font-size:1.04rem;margin-bottom:4px}
        .rp-page .ss-faq-item dd{margin:0}
        @media(max-width:720px){
          .rp-page .rp-hero{padding:8px 8px 10px}
          .rp-page .rp-hero-head{margin-bottom:6px}
          .rp-page .rp-hero h1{font-size:1.28rem;line-height:1.12;margin-bottom:3px}
          .rp-page .rp-hero-hint{font-size:.84rem;line-height:1.28}
          .rp-page .rp-tool .ss-drop{padding:7px}
          .rp-page .rp-tool .ss-drop strong{font-size:.88rem}
          .rp-page .rp-tool .ss-choose-row{display:flex;flex-wrap:wrap;gap:6px;margin-top:5px}
          .rp-page .rp-tool .ss-choose-row button{padding:6px 10px;font-size:.88rem}
          .rp-page .rp-tool .ss-paste{margin-top:6px}
          .rp-page .rp-tool .ss-tiny-fields{display:grid;grid-template-columns:1fr 1fr;gap:6px}
          .rp-page .rp-tool .ss-field-slim{min-width:0}
          .rp-page .rp-tool select{font-size:.84rem;padding-left:6px;padding-right:20px}
          .rp-page .rp-example-grid{grid-template-columns:1fr}
          .rp-page .rp-section{padding:20px 0}
        }
        @media(max-width:340px){
          .rp-page .rp-hero h1{font-size:1.18rem}
          .rp-page .rp-hero-hint{font-size:.8rem}
        }
      `}</style>

      <div className="rp-page">
        <section id="workbench" className="ss-hero-tool epub-hero rp-hero">
          <div className="ss-lines ss-hero-head rp-hero-head">
            <h1>{c.h1 ?? "Listen to Research Paper PDF Files Without Page Noise"}</h1>
            <p className="ss-hero-hint rp-hero-hint">Upload a text-based PDF below to clean page noise and hear chapters free.</p>
          </div>
          <div className="epub-tool-wrap rp-tool-wrap rp-tool" data-cleaning-preset="paper">
            <ToolClient
              ui={{
                toolDropHint: "Drop a research paper PDF here — text layer required",
                toolChooseFile: "Choose research PDF",
                toolPasteLabel: "Or paste a paper excerpt to clean",
                toolPastePlaceholder: "Paste a page or passage with a running header and line-end hyphens…",
                exportExample: "Free chapters 1–2 use local browser narration; full-book MP3 ZIP or M4B export uses one-time credit packs ($9.90 or $19.90).",
              }}
            />
          </div>
        </section>

        <section id="worked-example" className="rp-section" style={{ background: "#E6EAE5" }}>
          <div className="rp-section-inner">
            <p className="rp-preset-badge">Paper-cleaning preset: headers on · page numbers on · footnote blocks stripped · dehyphenation on</p>
            <h2>Editable two-page paper example with checked output</h2>
            <p>
              Below is a mock excerpt from two pages of a fictional soil-ecology paper, not a real published result. It contains the four defects that interrupt most attempts to listen to research paper pdf text: a repeated running header on each page, page-number lines, numbered footnote blocks and two words split across line breaks. Edit the text or toggle note retention to re-run the same transparent fixture rules; then upload your own paper in the working tool above.
            </p>
            <p className="rp-meta">
              Settings: page boundary marker <code>[Page 2]</code> is structural and never narrated; a top line identical on every page is a header; standalone digits or “Page X of Y” are page numbers; lines beginning with a number and period are footnotes; letter + hyphen + newline + lowercase letter joins without a space. Units below are lines, removed lines and words.
            </p>

            <div className="rp-controls">
              <label className="rp-check-label">
                <input type="checkbox" checked={keepNotes} onChange={(e) => setKeepNotes(e.target.checked)} />
                Keep footnote blocks in this check
              </label>
              <button type="button" className="rp-btn-secondary" onClick={() => { setExcerpt(INITIAL_EXCERPT); setKeepNotes(false); }}>
                Reset example input
              </button>
            </div>

            <div className="rp-example-grid">
              <div className="rp-example-panel">
                <h3>Editable source excerpt (2 pages)</h3>
                <label className="ss-field-label" htmlFor="rp-excerpt">Mock paper text with page boundary markers</label>
                <textarea id="rp-excerpt" value={excerpt} onChange={(e) => setExcerpt(e.target.value)} rows={16} spellCheck={false} />
                <p className="rp-meta">
                  {result.lineCount} non-blank source lines · {result.beforeWords} source words (excluding boundary markers).
                </p>
              </div>
              <div className="rp-example-panel">
                <h3>Checked cleaned narration</h3>
                <p className="rp-checked-output">{result.output || "No narration text remains for these settings."}</p>
                <p className="rp-stats">
                  {result.removed.length} lines removed ({result.headerCount} headers, {result.pageNumberCount} page numbers, {result.footnoteCount} footnote blocks) · {result.hyphenJoins} hyphen breaks rejoined · {result.afterWords} words to narrate
                </p>
                <h3>Removed lines and reasons</h3>
                {result.removed.length ? (
                  <ul className="rp-cut-list">
                    {result.removed.map((item, index) => (
                      <li key={`${item.text}-${index}`} className="rp-cut-item">
                        <span className="cut-strip rp-cut-item">
                          {item.text}
                          <span className="rp-cut-reason">{item.reason}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : <p>No lines removed under the current settings.</p>}
              </div>
            </div>

            <div className="table-scroll" style={{ marginTop: 16 }}>
              <table>
                <caption>{edited ? "Live verification against your edited input" : "Initial fixture verification (frozen baseline before your edits)"}</caption>
                <thead>
                  <tr>
                    <th scope="col">Check</th>
                    <th scope="col">Input form</th>
                    <th scope="col">Expected / observed cleaned result</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th scope="row">Dehyphenation</th>
                    <td>experi- + ence; res- + piration</td>
                    <td>experience and respiration joined with no space; normal spaces preserved</td>
                  </tr>
                  <tr>
                    <th scope="row">Page furniture</th>
                    <td>Journal banner ×2; Page 1 of 2; 42; footnotes 1 and 2</td>
                    <td>Initial preset removes exactly 6 lines (2 headers, 2 folios, 2 notes) and keeps the 18.4% and 6.2% measurements</td>
                  </tr>
                  <tr>
                    <th scope="row">Current run</th>
                    <td>{edited ? "Modified textarea input or note toggle" : "Unmodified fixture with footnotes stripped"}</td>
                    <td>{result.headerCount} headers + {result.pageNumberCount} page-number lines + {result.footnoteCount} footnotes removed; {result.hyphenJoins} hyphen joins; {result.beforeWords - result.afterWords} net word-count change</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <figure className="rp-figure">
              <img
                src="/images/entities/clean-hyphen-elasticity.svg"
                alt="Hyphenated word elastic- and ity split across a line break, rejoined as elasticity for narration"
                width={180}
                height={96}
                loading="lazy"
              />
              <figcaption>Line-end hyphen joining restores a split word before the voice sees a sentence break.</figcaption>
            </figure>

            <div className="rp-actions">
              <a className="rp-btn" href="#workbench">Run my paper in the working tool</a>
              <a className="rp-btn-secondary" href="/">Open the main converter</a>
            </div>
          </div>
        </section>

        {(c.sections ?? []).map((section, index) => (
          <section
            key={section.id}
            id={section.id}
            className="ss-section rp-section"
            style={index % 2 === 1 ? { background: "#E6EAE5" } : undefined}
          >
            <div className="ss-section-inner rp-section-inner">
              <h2>{section.title}</h2>
              {section.body ? <p>{renderCopy(section.body)}</p> : null}
              {section.paragraphs?.map((paragraph, i) => <p key={i}>{renderCopy(paragraph)}</p>)}
              {section.steps?.length ? (
                <ol className="ss-steps">
                  {section.steps.map((step, i) => (
                    <li key={i}><strong>{step.title}</strong> — {renderCopy(step.body)}</li>
                  ))}
                </ol>
              ) : null}
              {section.items?.length ? (
                <ul>
                  {section.items.map((item, i) => (
                    <li key={i}><strong>{item.title}</strong>: {item.body ? renderCopy(item.body) : null}</li>
                  ))}
                </ul>
              ) : null}
              {section.table ? <Table t={section.table} /> : null}
              {section.id === "paper-cleaning-preset" || section.id === "reproducible-workflow" || section.id === "troubleshooting" ? (
                <p className="rp-return"><a className="rp-btn-secondary" href="#workbench">Back to the working paper-cleaning tool</a></p>
              ) : null}
              {section.id === "pricing-and-local-processing" ? (
                <div className="rp-related-links">
                  <a className="rp-btn-secondary" href="/pricing/">Verify current credit pack prices</a>
                  <a className="rp-btn-secondary" href="#workbench">Test free chapters in the tool</a>
                </div>
              ) : null}
            </div>
          </section>
        ))}

        {c.faq?.length ? (
          <section id="faq" className="ss-section rp-section" style={{ background: "#E6EAE5" }}>
            <div className="ss-section-inner rp-section-inner">
              <h2>Frequently asked questions about listening to papers</h2>
              <dl className="ss-faq">
                {c.faq.map((faq) => (
                  <div key={faq.question} className="ss-faq-item">
                    <dt>{faq.question}</dt>
                    <dd>{renderCopy(faq.answer)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </section>
        ) : null}

        <section id="start" className="ss-section rp-section">
          <div className="ss-section-inner rp-section-inner">
            <h2>Turn your research PDF into clean listening audio</h2>
            <p>Return to the upload control at the top of this page to test your own paper, compare the removed lines and hear the first two chapters free on your device. Published January 2, 2027 by PDF to Audiobook and last reviewed January 2, 2027.</p>
            <div className="rp-actions">
              <a className="rp-btn" href="#workbench">Back to the working PDF tool</a>
              <a className="rp-btn-secondary" href="/epub-to-audiobook/">Listen to an EPUB instead</a>
            </div>
            <p className="rp-meta">
              Publisher: PDF to Audiobook (pdf-to-audiobook.com). Questions or corrections: <a href="mailto:hello@pdf-to-audiobook.com">hello@pdf-to-audiobook.com</a>. Hub: <a href="/">PDF to Audiobook home converter</a>.
            </p>
          </div>
        </section>
      </div>
    </PageShell>
  );
}