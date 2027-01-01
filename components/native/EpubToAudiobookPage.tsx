import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import ToolClient from "./ToolClient";
import { renderCopy } from "./prose";

type Cta = { label: string; href: string; primary?: boolean };
type Item = { title?: string; body?: string };
type Row = string[] | { cells: string[] } | (string | number)[];
type Section = {
  id: string;
  title?: string;
  heading?: string;
  body?: string;
  paragraphs?: string[];
  items?: Item[];
  steps?: { title: string; body: string }[];
  table?: { caption?: string; columns?: string[]; rows?: Row[] };
};
type FaqItem = { question: string; answer: string };

function Table({ t }: { t: NonNullable<Section["table"]> }) {
  return (
    <div className="ss-scroll">
      <table className="ss-table">
        {t.caption ? <caption>{t.caption}</caption> : null}
        {t.columns?.length ? (
          <thead>
            <tr>
              {t.columns.map((c, i) => (
                <th key={i} scope="col">
                  {renderCopy(c)}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        {t.rows?.length ? (
          <tbody>
            {t.rows.map((r, ri) => {
              const cells = (Array.isArray(r) ? r : r.cells) as (string | number)[];
              return (
                <tr key={ri}>
                  {cells.map((c, ci) =>
                    ci === 0 ? (
                      <th key={ci} scope="row">
                        {renderCopy(String(c))}
                      </th>
                    ) : (
                      <td key={ci}>{renderCopy(String(c))}</td>
                    )
                  )}
                </tr>
              );
            })}
          </tbody>
        ) : null}
      </table>
    </div>
  );
}

export default function EpubToAudiobookPage({ content, config }: { content: unknown; config: SiteConfig }) {
  const c = content as { h1?: string; heroText?: string; ctas?: Cta[]; sections?: Section[]; faq?: FaqItem[] };
  const primary = c.ctas?.find((x) => x.primary) ?? c.ctas?.[0];
  return (
    <PageShell config={config}>
      <section id="workbench" className="ss-hero-tool epub-hero">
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
            {s.steps?.length ? (
              <ol className="ss-steps">
                {s.steps.map((st, i) => (
                  <li key={i}>
                    <strong>{st.title}</strong> — {renderCopy(st.body)}
                  </li>
                ))}
              </ol>
            ) : null}
            {s.items?.length ? (
              <ul>
                {s.items.map((it, i) => (
                  <li key={i}>
                    {it.title ? <strong>{it.title}: </strong> : null}
                    {it.body ? renderCopy(it.body) : null}
                  </li>
                ))}
              </ul>
            ) : null}
            {s.table ? <Table t={s.table} /> : null}
          </div>
        </section>
      ))}

      {c.faq?.length ? (
        <section id="faq" className="ss-section">
          <div className="ss-section-inner">
            <h2>Frequently asked questions</h2>
            <dl className="ss-faq">
              {c.faq.map((f) => (
                <div key={f.question} className="ss-faq-item">
                  <dt>{f.question}</dt>
                  <dd>{renderCopy(f.answer)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>
      ) : null}

      <section id="start" className="ss-section ss-closing">
        <div className="ss-section-inner ss-closing-inner">
          <h2>Start listening to your EPUB</h2>
          <p>Ready to make your own chaptered audiobook? Add an EPUB or PDF above and hear the first two chapters free.</p>
          <p className="ss-cta-row">
            <a className="ss-btn ss-primary" href="#workbench">
              {primary ? primary.label : "Make an audiobook now"}
            </a>
          </p>
        </div>
      </section>
    </PageShell>
  );
}
