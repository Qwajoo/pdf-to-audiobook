import SimplePage from "./SimplePage";

export default function PrivacyPage(props: {
  content: unknown;
  config: import("@/lib/site-config").SiteConfig;
}) {
  return <SimplePage {...props} />;
}
