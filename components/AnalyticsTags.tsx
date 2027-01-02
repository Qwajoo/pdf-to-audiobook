"use client";

import { useEffect } from "react";
import { siteConfig } from "@/lib/site-config";
import { automated, mayReport } from "@/lib/shipsite-events";
import { firstPartyOnly } from "@/lib/shipsite-measure-mode";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: {
      (...args: unknown[]): void;
      q?: unknown[];
    };
  }
}

function hasScript(src: string): boolean {
  return Array.from(document.head.querySelectorAll("script[src]")).some(
    (el) => el.getAttribute("src") === src,
  );
}

function appendScript(src: string, attributes?: Record<string, string>): void {
  if (hasScript(src)) return;
  const script = document.createElement("script");
  script.src = src;
  script.async = true;
  script.defer = true;
  for (const [name, value] of Object.entries(attributes ?? {})) {
    script.setAttribute(name, value);
  }
  document.head.appendChild(script);
}

function loadAnalyticsTags(): void {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production" || firstPartyOnly || !mayReport() || automated()) return;
    const tags = siteConfig.analyticsTags as
      | {
          ga4?: string;
          clarity?: string;
          gtm?: string;
          cloudflare?: string;
          plausible?: { src?: string; domain?: string };
        }
      | undefined;
    if (!tags) return;

    try {
      const ga4 = typeof tags.ga4 === "string" ? tags.ga4.trim() : "";
      const ga4Src = `https://www.googletagmanager.com/gtag/js?id=${ga4}`;
      if (ga4 && !hasScript(ga4Src)) {
        window.dataLayer = window.dataLayer || [];
        window.gtag = function () {
          window.dataLayer!.push(arguments);
        };
        window.gtag("js", new Date());
        window.gtag("config", ga4);
        appendScript(ga4Src);
      }
    } catch {
      // Analytics must never block page use.
    }

    try {
      const clarityId = typeof tags.clarity === "string" ? tags.clarity.trim() : "";
      const claritySrc = `https://www.clarity.ms/tag/${clarityId}`;
      if (clarityId && !hasScript(claritySrc)) {
        window.clarity =
          window.clarity ||
          function () {
            (window.clarity!.q = window.clarity!.q || []).push(arguments);
          };
        appendScript(claritySrc);
      }
    } catch {
      // Analytics must never block page use.
    }

    try {
      const gtm = typeof tags.gtm === "string" ? tags.gtm.trim() : "";
      const gtmSrc = `https://www.googletagmanager.com/gtm.js?id=${gtm}`;
      if (gtm && !hasScript(gtmSrc)) {
        window.dataLayer = window.dataLayer || [];
        window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
        appendScript(gtmSrc);
      }
    } catch {
      // Analytics must never block page use.
    }

    try {
      const cfToken = typeof tags.cloudflare === "string" ? tags.cloudflare.trim() : "";
      const cfSrc = "https://static.cloudflareinsights.com/beacon.min.js";
      if (cfToken && !hasScript(cfSrc)) {
        appendScript(cfSrc, { "data-cf-beacon": JSON.stringify({ token: cfToken }) });
      }
    } catch {
      // Analytics must never block page use.
    }

    try {
      const plausibleSrc = tags.plausible?.src;
      if (typeof plausibleSrc === "string" && plausibleSrc.trim()) {
        const url = new URL(plausibleSrc);
        if (url.protocol === "https:") {
          const domain = tags.plausible?.domain || url.hostname;
          appendScript(plausibleSrc, { "data-domain": domain });
        }
      }
    } catch {
      // Skip invalid Plausible URLs; analytics must never block page use.
    }
}

export function AnalyticsTags() {
  useEffect(() => {
    loadAnalyticsTags();
    window.addEventListener("shipsite:measurement-change", loadAnalyticsTags);
    return () => window.removeEventListener("shipsite:measurement-change", loadAnalyticsTags);
  }, []);

  return null;
}

export default AnalyticsTags;
