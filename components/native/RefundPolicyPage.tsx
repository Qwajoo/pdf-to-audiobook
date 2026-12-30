import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import CopySections from "./CopySections";

export default function RefundPolicyPage({
  content,
  config,
}: {
  content: unknown;
  config: SiteConfig;
}) {
  return (
    <PageShell config={config}>
      <CopySections content={content} />
    </PageShell>
  );
}
