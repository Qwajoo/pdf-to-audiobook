import { Faq, Points } from "@/components/Layout";
import type { CSSProperties, ReactNode } from "react";
import type { SiteConfig } from "@/lib/site-config";
import { SiteHeader, SiteFooter } from "@/components/site/SiteChrome";
import { renderCopy } from "./prose";
import ToolClient, { type ToolUi } from "@/components/native/ToolClient";

type Section = {
  id: string;
  title: string;
  body?: string;
  paragraphs?: string[];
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
  const sections = c.sections ?? [];
  const cta = c.ctas?.[0];
  const secondary = c.ctas?.find((x) => !x.primary);

  return (
    <>
      <a className="ss-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader config={config} />
      <main id="main" className="ss-home">
        <section className="ss-hero ss-lines">
          <div className="ss-hero-head">
            <h1>{h1}</h1>
            <p className="ss-hero-hint">Drop a PDF or EPUB below — or load the sample — and press Convert to hear chapter 1 free.</p>
          </div>
          <div className="ss-hero-tool">
            <ToolClient ui={ui ?? {}} uploadId="tool" />
          </div>
        </section>

        {sections.map((section) => {
          const flow: ReactNode[] = [];
          if (section.body) flow.push(<p key="body">{renderCopy(section.body)}</p>);
          section.paragraphs?.forEach((para, i) => flow.push(<p key={`p${i}`}>{renderCopy(para)}</p>));
          return (
            <section key={section.id} id={section.id} className="ss-section">
              <div className="ss-container">
                <h2>{section.title}</h2>
                {flow.length ? (
                  <div className="ss-flow ss-home-flow">
                    <div className="ss-grid" style={{ "--min": "21rem" } as CSSProperties}>
                      {flow}
                    </div>
                  </div>
                ) : null}
                {section.steps?.length ? (
                  <Points ordered items={section.steps.map(item => ({ title: item.title, text: renderCopy(item.body) }))} />
                ) : null}
                {section.items?.length ? (
                  <Points items={section.items.map(item => ({ title: item.title, text: renderCopy(item.body) }))} />
                ) : null}
                {section.table ? <SectionTable table={section.table as SectionTableData} /> : null}
              </div>
            </section>
          );
        })}

        {c.faq?.length ? (
          <section id="faq" className="ss-section ss-section-muted">
            <div className="ss-container">
              <h2>Frequently asked questions</h2>
              <Faq items={c.faq.map(f => ({ question: f.question, answer: renderCopy(f.answer) }))} />
            </div>
          </section>
        ) : null}

        {cta ? (
          <section className="ss-section ss-closing">
            <div className="ss-container ss-closing-inner">
              <h2>{cta.label}</h2>
              <p className="ss-cta-row">
                <a className="ss-btn ss-primary ss-cta-link" href="#tool">
                  {cta.label}
                </a>
                {secondary ? (
                  <a className="ss-cta-link ss-quiet-link" href={secondary.href}>
                    {secondary.label}
                  </a>
                ) : null}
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
  rows?: unknown[];
  caption?: string;
  [k: string]: unknown;
};

function SectionTable({ table }: { table: SectionTableData }): ReactNode {
  const columns = table.columns ?? [];
  const rows = table.rows ?? [];
  if (!columns.length || !rows.length) return null;
  return (
    <div className="ss-scroll">
      <table className="ss-table">
        {table.caption ? <caption>{table.caption}</caption> : null}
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
            const cells = (Array.isArray(row) ? row : (row as { cells?: unknown[] })?.cells ?? []) as string[];
            return (
              <tr key={i}>
                {cells.map((cell, j) =>
                  j === 0 ? (
                    <th key={j} scope="row">
                      {renderCopy(String(cell))}
                    </th>
                  ) : (
                    <td key={j}>{renderCopy(String(cell))}</td>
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
