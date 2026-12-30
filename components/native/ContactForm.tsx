"use client";

import { useState } from "react";

export default function ContactForm() {
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setStatus("Sending…");
    try {
      const res = await fetch("/api/contact", {
        method: "POST",
        body: new FormData(form),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (res.ok && data.ok) {
        setStatus("Message stored. We reply by email within two business days.");
        form.reset();
      } else {
        setStatus(data.error ?? "The message could not be stored. Please try again.");
      }
    } catch {
      setStatus("Network error: the message was not sent. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="ss-form" data-shipsite-contact onSubmit={onSubmit}>
      <div className="ss-field">
        <label htmlFor="cf-name">Name</label>
        <input id="cf-name" name="name" type="text" autoComplete="name" />
      </div>
      <div className="ss-field">
        <label htmlFor="cf-email">Email</label>
        <input id="cf-email" name="email" type="email" required autoComplete="email" />
      </div>
      <div className="ss-field">
        <label htmlFor="cf-message">Message</label>
        <textarea id="cf-message" name="message" rows={6} required />
      </div>
      <button className="ss-primary" type="submit" disabled={busy} aria-busy={busy}>
        Send message
      </button>
      <p data-shipsite-status role="status" aria-live="polite" className="ss-status">
        {status}
      </p>
    </form>
  );
}
