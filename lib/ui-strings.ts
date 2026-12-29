// The words the site's own code writes, in every language the site serves.
//
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: a tool's labels, buttons, placeholders, progress and result
// states, error messages and their fixes, aria-labels, the header's and the
// footer's own words. A component never writes a sentence inline.
//
// How a page uses it: the page (a server component) knows its language
// (the resolved locale's code, or siteConfig.language) and passes
// `uiStringsFor(language)` to its "use client" tool as a prop; the tool
// renders `t.someKey`. This module imports nothing, so a client component
// that does import it ships only these strings, never lib/site-config.json.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Header / footer chrome
  navConverter: "Converter",
  navPricing: "Pricing",
  headerCta: "Open the converter",
  footerContact: "Contact",
  footerEmailLabel: "Email us",
  skipToContent: "Skip to content",
  menuOpen: "Menu",
  menuClose: "Close",

  // Tool: inputs
  toolChooseFile: "Choose PDF or EPUB",
  toolDropHint: "Drop a text-based PDF or DRM-free EPUB here, or choose a file",
  toolPasteLabel: "Or paste text to clean",
  toolPastePlaceholder: "Paste a page or chapter here to see the cleaning diff before opening a file…",
  toolVoiceLabel: "Narrator voice",
  toolRateLabel: "Speaking rate",
  toolFootnoteLabel: "Footnotes",
  toolFootnoteStrip: "Strip footnote blocks",
  toolFootnoteKeep: "Keep footnotes in narration",

  // Tool: actions
  toolLoadSample: "Load sample book",
  toolRun: "Clean text & preview chapters",
  toolRunWaiting: "Add a PDF, EPUB or pasted text first",
  toolWorking: "Cleaning and splitting chapters…",
  toolRerun: "Re-apply cleaning",
  toolSpeakChapter: "Play chapter",
  toolPauseChapter: "Pause",
  toolStopSpeech: "Stop",
  toolDownloadMp3: "Download chapter MP3",
  toolDownloadFull: "Download full audiobook",
  toolRestoreLine: "Restore",
  toolRestored: "Restored",

  // Tool: states and errors
  toolStatusIdle: "No document yet. The result appears here after you run the cleaner.",
  toolStatusReading: "Reading your document…",
  toolStatusCleaning: "Cleaning page noise and detecting chapters…",
  toolErrorNoText: "This file gave no readable text. A scanned PDF has no text layer — run OCR first, or pick a searchable PDF.",
  toolErrorRead: "This file could not be read. Check the connection and try again, or paste its text instead.",
  toolErrorSpeech: "The voice engine could not load. Check your connection and try the chapter again.",
  toolErrorExport: "The export failed before finishing. Your draft is untouched — try again.",
  toolSpeechLoading: "Loading the voice model (about 85 MB, once per session)…",
  toolSpeechReady: "Voice ready.",
  toolFreePreview: "Free preview",
  toolCharsCleaned: "{removed} characters removed",
  toolWordsTotal: "{words} words to narrate",
  toolChaptersFound: "{count} chapters detected",
  toolCleaningMode: "Cleaning: {mode}",
  toolSampleMark: "Sample",
  toolSampleNote: "Sample text loaded in the tool, marked so sample runs are never counted as visitor work.",
  toolDraftSaved: "Draft saved in this browser for 7 days.",

  // Paywall
  payFreeLimitTitle: "Full-book narration starts here",
  payFreeLimitBody: "The first 2 chapters play free. Exporting the whole book as chaptered files uses credits: packs start at $9.90, pay once, credits never expire.",
  payLimitFree: "Free plays the first 2 chapters in the page",
  payLimitPaid: "Paid unlocks every chapter as MP3 and M4B",
  payUnit: "chapters",
  payWorkaround: "Free: keep listening to the first 2 chapters here.",
  payOfferButton: "Unlock full book — $9.90",
  payOfferTerms: "One-time $9.90 for 1,000 credits (up to 1,000,000 cleaned characters). Credits never expire.",
  payCompare: "2,500 Credits — $19.90 · best value per credit",
  payDismiss: "Not now",
  payChecking: "Checking payment…",
  payRetryCheck: "Retry",

  // Contact form
  contactName: "Your name (optional)",
  contactEmail: "Email for our reply",
  contactMessage: "What do you need help with?",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactStored: "Message stored. We reply to {email} within 2 working days.",
  contactFailed: "The message could not be stored. Check your connection and try again.",

  // Legal pages
  legalLastUpdated: "Last updated",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code ("es", "pt"). Written
 * for that market, not translated word for word: its examples, units and
 * genres are the ones its visitors know. A key left out shows the primary
 * text, which QA reports on that locale's pages. */
const translations: Record<string, Partial<UiStrings>> = {
};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill a template string's {placeholders} with values. */
export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, key: string) =>
    key in values ? String(values[key]) : m,
  );
}
