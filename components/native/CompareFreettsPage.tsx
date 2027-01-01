import type { ReactNode } from "react";
import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import { renderCopy } from "./prose";

type Cta = { label: string; href: string; primary?: boolean };
type Item = { title?: string; body?: string };
type Section = {
  id: string;
  title?: string;
  heading?: string;
  body?: string;
  items?: Item[];
};

/** Render frozen copy verbatim, keeping the copy's own line breaks. */
function renderProse(text: string): ReactNode[] {
  return text.split(/\n\n+/).map((para, pi) => (
    <p key={pi}>
      {para.split(/\n/).map((line, li, arr) => (
        <span key={li}>
          {renderCopy(line)}
          {li < arr.length - 1 ? <br /> : null}
        </span>
      ))}
    </p>
  ));
}

export default function CompareFreettsPage({ content, config }: { content: unknown; config: SiteConfig }) {
  const c = content as {
    h1?: string;
    heroText?: string;
    ctas?: Cta[];
    sections?: Section[];
    faq?: { question: string; answer: string }[];
  };

  return (
    <PageShell config={config}>
      <div className="ss-page">
        <header className="ss-doc-head">
          <h1>{c.h1}</h1>
          {c.heroText ? <p className="ss-lede">{renderCopy(c.heroText)}</p> : null}
          {c.ctas?.length ? (
            <p className="ss-cta-row">
              {c.ctas.map((cta) => (
                <a
                  key={cta.label}
                  className={cta.primary ? "ss-primary" : "ss-secondary"}
                  href={cta.href}
                  data-shipsite-cta
                  data-shipsite-moment="page"
                >
                  {cta.label}
                </a>
              ))}
            </p>
          ) : null}
        </header>

        {(c.sections ?? []).map((s) => (
          <section key={s.id} id={s.id} className="ss-section">
            <h2>{s.title ?? s.heading}</h2>
            {s.body ? (
              <div className="ss-prose">{renderProse(s.body)}</div>
            ) : null}
            {s.items?.length ? (
              <ul className="ss-cards" data-columns="2" data-odd={s.items.length % 2 === 1 || undefined}>
                {s.items.map((it, i) => (
                  <li key={i}>
                    {it.title ? <h3>{it.title}</h3> : null}
                    {it.body ? renderProse(it.body) : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ))}

        {c.faq?.length ? (
          <section id="faq" className="ss-section ss-faq">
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
      </div>
    </PageShell>
  );
}
