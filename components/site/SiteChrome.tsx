"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SiteConfig } from "@/lib/site-config";
import { SiteEvents } from "@/components/SiteEvents";
import { AccountArea } from "@/components/AccountArea";

export function SiteHeader({ config, currentPath }: { config: SiteConfig; currentPath?: string }) {
  const pathname = usePathname();
  const current = currentPath ?? pathname;
  return (
    <header className="site-header">
      <div className="shell site-header-row">
        <Link href="/" className="brand" aria-label="PDF to Audiobook home">
          <img className="brand-logo" src={config.brandLogo ?? "/brand/icon.svg"} alt="PDF to Audiobook logo" width={28} height={28} />
          <span className="brand-name">PDF to Audiobook</span>
        </Link>
        <nav className="site-nav" aria-label="Primary">
          {config.nav.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="site-nav-link"
              aria-current={current === item.href ? "page" : undefined}
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="site-header-end">
          {pathname === "/" ? (
            <a href="#tool" className="ss-secondary ss-btn">Open the converter</a>
          ) : (
            <Link href="/#tool" className="ss-secondary ss-btn">Open the converter</Link>
          )}
          <AccountArea pricingHref="/pricing/" />
        </div>
      </div>
      <SiteEvents />
    </header>
  );
}

export function SiteFooter({ config }: { config: SiteConfig }) {
  return (
    <footer className="site-footer">
      <div className="shell site-footer-grid">
        {(config.footerGroups ?? []).map((group) => (
          <div key={group.title} className="site-footer-group">
            <h2 className="site-footer-title">{group.title}</h2>
            <ul className="site-footer-links">
              {group.links.map((link) => (
                <li key={link.href}>
                  <Link href={link.href}>{link.label}</Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
        <div className="site-footer-note">
          <p>{config.footerNote}</p>
          <p>
            <Link href="/contact/">Contact us</Link> · <a href="mailto:hello@pdf-to-audiobook.com">hello@pdf-to-audiobook.com</a>
          </p>
        </div>
      </div>
    </footer>
  );
}
