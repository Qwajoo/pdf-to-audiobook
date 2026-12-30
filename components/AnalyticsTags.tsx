"use client";

import { useEffect } from "react";
import siteConfig from "@/lib/site-config.json";

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[] };
  }
}

/**
 * Loads the owner's configured analytics tags in production builds only.
 * Renders nothing; every script is appended once to document.head in an effect.
 */
export default function AnalyticsTags() {
  useEffect(() => {
    if (process.env.NEXT_PUBLIC_BUILD_ENV !== "production") return;
    const tags = siteConfig.analyticsTags;
    if (!tags) return;

    const mountScript = (key: string, src: string, attrs?: Record<string, string>) => {
      if (document.querySelector(`script[data-shipsite-analytics="${key}"]`)) return;
      if (document.querySelector(`script[src="${src}"]`)) return;
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.setAttribute("data-shipsite-analytics", key);
      for (const [name, value] of Object.entries(attrs ?? {})) {
        script.setAttribute(name, value);
      }
      document.head.appendChild(script);
    };

    if (tags.ga4) {
      const ga4 = tags.ga4;
      window.dataLayer = window.dataLayer || [];
      window.gtag = window.gtag || function () {
        window.dataLayer?.push(arguments);
      };
      window.gtag("js", new Date());
      window.gtag("config", ga4);
      mountScript("ga4", `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga4)}`);
    }

    if (tags.clarity) {
      const clarityId = tags.clarity;
      window.clarity = window.clarity || function () {
        (window.clarity!.q = window.clarity!.q || []).push(arguments);
      };
      mountScript("clarity", `https://www.clarity.ms/tag/${encodeURIComponent(clarityId)}`);
    }

    if ("gtm" in tags && typeof (tags as { gtm?: string }).gtm === "string" && (tags as { gtm?: string }).gtm) {
      const gtm = (tags as { gtm: string }).gtm;
      window.dataLayer = window.dataLayer || [];
      window.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
      mountScript("gtm", `https://www.googletagmanager.com/gtm.js?id=${encodeURIComponent(gtm)}`);
    }

    if ("cloudflare" in tags && typeof (tags as { cloudflare?: string }).cloudflare === "string" && (tags as { cloudflare?: string }).cloudflare) {
      const token = (tags as { cloudflare: string }).cloudflare;
      mountScript("cloudflare", "https://static.cloudflareinsights.com/beacon.min.js", {
        "data-cf-beacon": JSON.stringify({ token }),
      });
    }

    if ("plausible" in tags && tags.plausible && typeof tags.plausible === "object") {
      const plausible = tags.plausible as { src?: string; domain?: string };
      try {
        if (plausible.src && new URL(plausible.src).protocol === "https:" && plausible.domain) {
          mountScript("plausible", plausible.src, { "data-domain": plausible.domain });
        }
      } catch {
        // Invalid Plausible URL: skip.
      }
    }
  }, []);

  return null;
}
