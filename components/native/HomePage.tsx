import type { ReactNode } from "react";
import type { SiteConfig } from "@/lib/site-config";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { renderCopy } from "./prose";
import ToolClient, { type ToolUi } from "@/components/native/ToolClient";

type Section = {
  id: string;
  title: string;
  body?: string;
  steps?: { title: string; body: string }[];
  items?: { title: string; body: string }[];
  table?: unknown;
};

type Faq = { question: string; answer: string };
type Cta = { label: string; href: string; primary?: boolean };

export default function HomePage({
  content,
  config,
  ui,
}: {
  content: {
    title?: string;
    description?: string;
    h1?: string;
    sections?: Section[];
    faq?: Faq[];
    ctas?: Cta[];
  };
  config: SiteConfig;
  ui?: ToolUi;
}) {
  const c = content as {
    title: string;
    h1?: string;
    sections?: Section[];
    faq?: Faq[];
    ctas?: Cta[];
  };
  const h1 = c.h1 ?? c.title;
  const intro = c.sections?.[0];
  const rest = (c.sections ?? []).slice(1);
  const cta = c.ctas?.[0];

  return (
    <>
      <a className="ss-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader config={config} />
      <main id="main">
        <section className="ss-hero ss-lines" id="tool">
          <div className="ss-hero-head">
            <h1>{h1}</h1>
            <p className="ss-hero-hint">Drop a PDF or EPUB below — or load the sample — and press Convert to hear chapter 1 free.</p>
          </div>
          <div className="ss-hero-tool">
            <ToolClient ui={ui ?? {}} />
          </div>
          {intro ? (
            <div className="ss-hero-intro">
              <p>{renderCopy(intro.body ?? "")}</p>
              <p className="ss-cta-row">
                {c.ctas?.map((cta) =>
                  cta.primary ? (
                    <a key={cta.href} className="ss-btn ss-primary ss-cta-link" href={cta.href}>
                      {cta.label}
                    </a>
                  ) : (
                    <a key={cta.href} className="ss-cta-link ss-quiet-link" href={cta.href}>
                      {cta.label}
                    </a>
                  )
                )}
              </p>
            </div>
          ) : null}
        </section>

        {rest.map((section) => (
          <section key={section.id} id={section.id} className="ss-section">
            <div className="ss-section-inner">
              <h2>{section.title}</h2>
              {section.body ? (
                <div className="ss-prose">
                  {section.body.split("\n\n").map((para, i) => (
                    <p key={i}>{renderCopy(para)}</p>
                  ))}
                </div>
              ) : null}
              {section.steps?.length ? (
                <ol className="ss-steps">
                  {section.steps.map((step, i) => (
                    <li key={i}>
                      <strong>{step.title}</strong> — {renderCopy(step.body)}
                    </li>
                  ))}
                </ol>
              ) : null}
              {section.items?.length ? (
                <div className="ss-items">
                  {section.items.map((item) => (
                    <div key={item.title} className="ss-item">
                      <h3>{item.title}</h3>
                      <p>{renderCopy(item.body)}</p>
                    </div>
                  ))}
                </div>
              ) : null}
              {section.table ? (
                <SectionTable table={section.table as SectionTableData} />
              ) : null}
            </div>
          </section>
        ))}

        {c.faq?.length ? (
          <section id="faq" className="ss-section ss-section-muted">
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

        {cta ? (
          <section className="ss-section ss-closing">
            <div className="ss-section-inner ss-closing-inner">
              <h2>{cta.label}</h2>
              <p>
                <a className="ss-btn ss-primary ss-cta-link" href={cta.href}>
                  {cta.label}
                </a>
              </p>
            </div>
          </section>
        ) : null}
      </main>
      <SiteFooter config={config} />
    </>
  );
}

type SectionTableData = {
  columns?: string[];
  rows?: (string | number)[][];
  [k: string]: unknown;
};



function SectionTable({ table }: { table: SectionTableData }) {
  const columns = table.columns ?? [];
  const rows = table.rows ?? [];
  if (!columns.length || !rows.length) return null;
  return (
    <div className="ss-scroll">
      <table className="ss-table">
        <thead>
          <tr>
            {columns.map((col) => (
              <th key={col} scope="col">
                {col}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const cells = (Array.isArray(row) ? row : (row as { cells?: unknown[] }).cells ?? []) as string[];
            return (
            <tr key={i}>
              {cells.map((cell, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={j}>{cell}</td>
                )
              )}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
