import type { ReactNode } from "react";
import DocPage, { type DocSection } from "./DocPage";
import { renderCopy } from "./prose";

/** Renders the approved copy sections the page component itself, each as <section id={s.id}>. */
export default function CopySections({
  content,
  children,
}: {
  content: unknown;
  children?: ReactNode;
}) {
  const c = content as { sections?: DocSection[] };
  return (
    <DocPage content={{ ...c, sections: [] }}>
      {children}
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
  );
}
