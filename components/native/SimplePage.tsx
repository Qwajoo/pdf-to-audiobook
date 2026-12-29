import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import DocPage from "./DocPage";

/** A doc-style inner page: approved copy in, one composition out. */
export default function SimplePage({
  content,
  config,
}: {
  content: unknown;
  config: SiteConfig;
}) {
  return (
    <PageShell config={config}>
      <DocPage content={content} />
    </PageShell>
  );
}
