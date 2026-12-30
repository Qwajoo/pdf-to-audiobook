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
      <p className="shell">
        Email us directly at{" "}
        <a href="mailto:hello@pdf-to-audiobook.com">hello@pdf-to-audiobook.com</a>, or use the form below.
      </p>
      <ContactForm />
    </PageShell>
  );
}
