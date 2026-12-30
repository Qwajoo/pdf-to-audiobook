import type { SiteConfig } from "@/lib/site-config";
import PageShell from "./PageShell";
import DocPage from "./DocPage";
import ContactForm from "./ContactForm";

export default function ContactPage({
  content,
  config,
}: {
  content: unknown;
  config: SiteConfig;
}) {
  return (
    <PageShell config={config}>
      <DocPage content={content} />
      <ContactForm />
    </PageShell>
  );
}
