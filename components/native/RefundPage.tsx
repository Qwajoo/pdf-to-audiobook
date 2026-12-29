import SimplePage from "./SimplePage";

export default function RefundPage(props: {
  content: unknown;
  config: import("@/lib/site-config").SiteConfig;
}) {
  return <SimplePage {...props} />;
}
