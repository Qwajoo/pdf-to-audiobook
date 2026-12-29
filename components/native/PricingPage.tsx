import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import { renderCopy } from "./prose";

type Cta = { label: string; href: string; primary?: boolean; action?: string; product?: string };
type Row = string[] | { cells: string[] };
type PricingSection = {
  id: string;
  title?: string;
  body?: string;
  items?: { title?: string; body: string }[];
  table?: { columns?: string[]; rows?: Row[]; caption?: string; lastCheckedAt?: string };
};
type PricingContent = {
  h1?: string;
  title?: string;
  heroText?: string;
  ctas?: Cta[];
  sections?: PricingSection[];
  faq?: { question: string; answer: string }[];
};

function checkoutHref(cta: Cta): string {
  return `/api/pay/checkout?plan=${encodeURIComponent(cta.product ?? "")}`;
}

export default function PricingPage({
  content,
  config,
}: {
  content: unknown;
  config: SiteConfig;
}) {
  const c = content as PricingContent;
  const h1 = c.h1 ?? c.title;
  const [packs, comparison, ...rest] = c.sections ?? [];

  return (
    <PageShell config={config}>
      <div className="ss-page">
        <header className="ss-doc-head">
          <h1>{h1}</h1>
          {c.heroText ? <p className="ss-lede">{renderCopy(c.heroText)}</p> : null}
          {c.ctas?.length ? (
            <p className="ss-cta-row">
              {c.ctas.map((cta) =>
                cta.action === "checkout" && cta.product ? (
                  <a
                    key={cta.label}
                    className={cta.primary ? "ss-primary" : "ss-secondary"}
                    href={checkoutHref(cta)}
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
                )
              )}
            </p>
          ) : null}
        </header>

        {packs?.items?.length ? (
          <section id={packs.id} className="ss-section">
            {packs.title ? <h2>{packs.title}</h2> : null}
            {packs.body ? <div className="ss-prose"><p>{renderCopy(packs.body)}</p></div> : null}
            <div className="ss-plans">
              {packs.items.map((item) => {
                const product = item.title?.match(/pack-\d+|credits-\d+/)?.[0] ?? "";
                return (
                  <div key={item.title ?? item.body.slice(0, 24)} className="ss-plan">
                    <h3>{item.title?.replace(/\s*\(plan [a-z0-9-]+\)/i, "")}</h3>
                    <p>{renderCopy(item.body)}</p>
                    {product ? (
                      <a
                        className="ss-primary ss-plan-buy"
                        href={checkoutHref({ ...({} as Cta), product })}
                        data-shipsite-checkout
                        data-product={product}
                        data-shipsite-cta
                        data-shipsite-moment="page"
                        data-shipsite-offer={product}
                      >
                        Buy this pack
                      </a>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {comparison ? (
          <section id={comparison.id} className="ss-section">
            {comparison.title ? <h2>{comparison.title}</h2> : null}
            {comparison.body ? <div className="ss-prose"><p>{renderCopy(comparison.body)}</p></div> : null}
            {comparison.table?.rows?.length ? (
              <div className="ss-table-wrap">
                {comparison.table.lastCheckedAt ? (
                  <p className="ss-table-note">
                    Last checked <time dateTime={comparison.table.lastCheckedAt}>{comparison.table.lastCheckedAt}</time>
                  </p>
                ) : null}
                <table className="ss-table">
                  {comparison.table.caption ? <caption>{comparison.table.caption}</caption> : null}
                  {comparison.table.columns?.length ? (
                    <thead>
                      <tr>
                        {comparison.table.columns.map((col) => (
                          <th key={col} scope="col">{col}</th>
                        ))}
                      </tr>
                    </thead>
                  ) : null}
                  <tbody>
                    {comparison.table.rows.map((row, i) => {
                      const cells = Array.isArray(row) ? row : row.cells;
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
          </section>
        ) : null}

        {rest.map((s) => (
          <section key={s.id} id={s.id} className="ss-section">
            {s.title ? <h2>{s.title}</h2> : null}
            {s.body ? <div className="ss-prose"><p>{renderCopy(s.body)}</p></div> : null}
          </section>
        ))}

        {c.faq?.length ? (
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
      </div>
    </PageShell>
  );
}
