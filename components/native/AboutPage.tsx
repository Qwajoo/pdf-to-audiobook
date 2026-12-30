import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import DocPage, { type DocSection } from "./DocPage";
import { renderCopy } from "./prose";

export default function AboutPage({
  content,
  config,
}: {
  content: unknown;
  config: SiteConfig;
}) {
  const c = content as { sections?: DocSection[] };
  return (
    <PageShell config={config}>
      <DocPage content={{ ...c, sections: [] }}>
        {c.sections?.map((s) => (
          <section key={s.id} id={s.id} className="ss-section">
            {s.title ? <h2>{s.title}</h2> : null}
            {s.body ? <p>{renderCopy(s.body)}</p> : null}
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
          </section>
        ))}
      </DocPage>
    </PageShell>
  );
}
