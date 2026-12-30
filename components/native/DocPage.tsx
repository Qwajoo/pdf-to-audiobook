import type { ReactNode } from "react";

import { renderCopy } from "./prose";

export type DocCta = {
  label: string;
  href: string;
  primary?: boolean;
  action?: string;
  product?: string;
};
export type DocItem = { title?: string; body: string };
export type DocSection = {
  id: string;
  title?: string;
  body?: string;
  paragraphs?: string[];
  items?: DocItem[];
  steps?: { title: string; body: string }[];
  table?: { columns?: string[]; rows?: (string | number)[][] };
};
export type DocFaq = { question: string; answer: string };
export type DocContent = {
  h1?: string;
  title?: string;
  heroText?: string;
  ctas?: DocCta[];
  sections?: DocSection[];
  faq?: DocFaq[];
};

export function ctaHref(cta: DocCta): string {
  if (cta.action === "checkout" && cta.product) {
    return `/api/pay/checkout?plan=${encodeURIComponent(cta.product)}`;
  }
  return cta.href;
}

function CtaRow({ ctas }: { ctas?: DocCta[] }) {
  if (!ctas || ctas.length === 0) return null;
  return (
    <p className="ss-cta-row">
      {ctas.map((cta) =>
        cta.action === "checkout" && cta.product ? (
          <a
            key={cta.label}
            className={cta.primary ? "ss-primary" : "ss-secondary"}
            href={ctaHref(cta)}
            data-shipsite-checkout
            data-product={cta.product}
            data-shipsite-cta
            data-shipsite-moment="page"
            data-shipsite-offer={cta.product}
          >
            {cta.label}
          </a>
        ) : (
          <a
            key={cta.label}
            className={cta.primary ? "ss-primary" : "ss-secondary"}
            href={cta.href}
          >
            {cta.label}
          </a>
        ),
      )}
    </p>
  );
}

function SectionBody({ s }: { s: DocSection }) {
  const paragraphs = s.paragraphs ?? (s.body ? [s.body] : []);
  return (
    <>
      {paragraphs.map((p, i) => (
        <p key={i}>{renderCopy(p)}</p>
      ))}
      {s.table ? (
        <div className="ss-table-wrap">
          <table className="ss-table">
            {s.table.columns ? (
              <thead>
                <tr>
                  {s.table.columns.map((col) => (
                    <th key={col} scope="col">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
            ) : null}
            <tbody>
              {(s.table.rows ?? []).map((row, i) => {
                const cells = Array.isArray(row) ? row : (row as { cells?: unknown[] }).cells ?? [];
                return (
                <tr key={i}>
                  {cells.map((cell, j) => (
                    <td key={j}>{renderCopy(String(cell))}</td>
                  ))}
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : null}
      {s.items ? (
        <dl className="ss-items">
          {s.items.map((item) => (
            <div key={item.title ?? item.body.slice(0, 24)} className="ss-item">
              {item.title ? <dt>{renderCopy(item.title)}</dt> : null}
              <dd>{renderCopy(item.body)}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {s.steps ? (
        <ol className="ss-steps">
          {s.steps.map((step) => (
            <li key={step.title}>
              <strong>{step.title}</strong> — {renderCopy(step.body)}
            </li>
          ))}
        </ol>
      ) : null}
    </>
  );
}

export default function DocPage({
  content,
  children,
  childrenAfter,
}: {
  content: unknown;
  children?: ReactNode;
  childrenAfter?: ReactNode;
}) {
  const c = content as DocContent;
  return (
    <div className="ss-page ss-doc">
      <header className="ss-doc-head">
        <h1>{c.h1 ?? c.title}</h1>
        {c.heroText ? <p className="ss-lede">{renderCopy(c.heroText)}</p> : null}
        <CtaRow ctas={c.ctas} />
      </header>
      {children}
      {c.sections?.map((s) => (
        <section key={s.id} id={s.id} className="ss-section">
          {s.title ? <h2>{s.title}</h2> : null}
          <SectionBody s={s} />
        </section>
      ))}
      {c.faq && c.faq.length > 0 ? (
        <section className="ss-section ss-faq">
          <h2>FAQ</h2>
          <dl>
            {c.faq.map((f) => (
              <div key={f.question}>
                <dt>{f.question}</dt>
                <dd>{renderCopy(f.answer)}</dd>
              </div>
            ))}
          </dl>
        </section>
      ) : null}
      {childrenAfter}
    </div>
  );
}
