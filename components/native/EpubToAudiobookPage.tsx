import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import ToolClient from "./ToolClient";
import { renderCopy } from "./prose";

type Cta = { label: string; href: string; primary?: boolean };
type Item = { title?: string; body?: string };
type Section = {
  id: string;
  title?: string;
  heading?: string;
  body?: string;
  paragraphs?: string[];
  items?: Item[];
  table?: { caption?: string; columns?: string[]; rows?: (string | number)[][] };
};
type FaqItem = { question: string; answer: string };

function Table({ t }: { t: NonNullable<Section["table"]> }) {
  return (
    <div className="ss-scroll">
      <table>
        {t.caption ? <caption>{t.caption}</caption> : null}
        {t.columns?.length ? <thead><tr>{t.columns.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead> : null}
        {t.rows?.length ? <tbody>{t.rows.map((r, ri) => <tr key={ri}>{r.map((c, ci) => <td key={ci}>{String(c)}</td>)}</tr>)}</tbody> : null}
      </table>
    </div>
  );
}

export default function EpubToAudiobookPage({ content, config }: { content: unknown; config: SiteConfig }) {
  const c = content as { h1?: string; heroText?: string; ctas?: Cta[]; sections?: Section[]; faq?: FaqItem[] };
  const primary = c.ctas?.find((x) => x.primary) ?? c.ctas?.[0];
  return (
    <PageShell config={config}>
      <section id="tool" className="ss-hero-tool epub-hero">
        <div className="ss-lines ss-hero-head">
          <h1>{c.h1 ?? "EPUB to Audiobook Converter"}</h1>
          <p className="ss-hero-hint">Drop an EPUB or PDF below — or load the editable sample — to clean, preview and export chaptered audio free.</p>
        </div>
        <div className="epub-tool-wrap">
          <ToolClient ui={{}} />
        </div>
      </section>

      {(c.sections ?? []).map((s) => (
        <section key={s.id} id={s.id} className="ss-section">
          <div className="ss-section-inner">
            <h2>{s.title ?? s.heading}</h2>
            {s.body ? <p>{renderCopy(s.body)}</p> : null}
            {s.paragraphs?.map((p, i) => <p key={i}>{renderCopy(p)}</p>)}
            {s.items?.length ? (
              <ul>{s.items.map((it, i) => <li key={i}>{it.title ? <strong>{it.title}: </strong> : null}{it.body ? renderCopy(it.body) : null}</li>)}</ul>
            ) : null}
            {s.table ? <Table t={s.table} /> : null}
            {primary ? <p><a className="ss-btn ss-primary" href="#tool">Open the audiobook maker above</a></p> : null}
          </div>
        </section>
      ))}

      {c.faq?.length ? (
        <section id="faq" className="ss-section">
          <div className="ss-section-inner">
            <h2>Frequently asked questions</h2>
            <dl className="ss-faq">
              {c.faq.map((f) => <div key={f.question} className="ss-faq-item"><dt>{f.question}</dt><dd>{renderCopy(f.answer)}</dd></div>)}
            </dl>
          </div>
        </section>
      ) : null}

      <section className="ss-section ss-closing">
        <div className="ss-section-inner ss-closing-inner">
          <p>Ready to make your own chaptered audiobook? Add an EPUB or PDF and convert it right here.</p>
          <p><a className="ss-btn ss-primary" href="#tool">Make an audiobook now</a></p>
        </div>
      </section>
    </PageShell>
  );
}
