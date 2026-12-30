import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import { renderCopy } from "./prose";

type Cta = { label: string; href: string; primary?: boolean };
type Section = {
  id: string;
  title?: string;
  body?: string;
  items?: { title?: string; body: string }[];
};

export default function EpubToAudiobookPage({
  content,
  config,
}: {
  content: unknown;
  config: SiteConfig;
}) {
  const c = content as {
    h1?: string;
    title?: string;
    heroText?: string;
    ctas?: Cta[];
    sections?: Section[];
    faq?: { question: string; answer: string }[];
  };
  const h1 = c.h1 ?? c.title;

  return (
    <PageShell config={config}>
      <div className="ss-page">
        <header className="ss-doc-head">
          <h1>{h1}</h1>
          {c.heroText ? <p className="ss-lede">{renderCopy(c.heroText)}</p> : null}
          {c.ctas?.length ? (
            <p className="ss-cta-row">
              {c.ctas.map((cta) => (
                <a
                  key={cta.label}
                  className={cta.primary ? "ss-primary" : "ss-secondary"}
                  href={cta.href}
                  data-shipsite-cta
                >
                  {cta.label}
                </a>
              ))}
            </p>
          ) : null}
        </header>

        {(c.sections ?? []).map((s) => (
          <section key={s.id} id={s.id} className="ss-section">
            {s.title ? <h2>{s.title}</h2> : null}
            {s.body ? (
              <div className="ss-prose">
                <p>{renderCopy(s.body)}</p>
              </div>
            ) : null}
            {s.items?.length ? (
              <dl className="ss-items">
                {s.items.map((item) => (
                  <div key={item.title ?? item.body.slice(0, 24)} className="ss-item">
                    {item.title ? <dt>{renderCopy(item.title)}</dt> : null}
                    <dd>{renderCopy(item.body)}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
          </section>
        ))}

        {c.faq?.length ? (
          <section className="ss-section ss-faq">
            <h2>Frequently asked questions</h2>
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
