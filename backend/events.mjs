// First-party event delivery into D1 (env.DB) table shipsite_events.
// Contract columns: id TEXT PRIMARY KEY, name TEXT, path TEXT, props TEXT, occurred_at TEXT, sid TEXT.
// Browser events go through POST /api/_site/events with an evt_ id; only server code calls
// recordServerEvent, which uses an evs_ id and never trusts a browser for payment events.

import siteConfig from '../lib/site-config.json' with { type: 'json' };

const PROJECT_ID = 'prj_00eda486-0b1';
const ORIGINS = {
  production: 'https://pdf-to-audiobook.com',
  preview: 'https://prj-00eda486-0b1-pdf-to-audioboo.shipsite-preview.dev',
};
const PUBLIC_PATHS = new Set(siteConfig.routes.map(route => route.path));
const PAYMENT_PATHS = new Set(['/api/pay/checkout', '/api/pay/return', '/api/pay/webhook']);
const REQUEST_POLICY = Symbol('firstPartyEventPolicy');
const NAME_RE = /^[a-z][a-z0-9_]{1,39}$/;
const BROWSER_EVENTS = new Set([
  'page_view', 'task_start', 'task_complete', 'task_error', 'export', 'tool_job',
  'cta_click', 'paywall_shown', 'price_view', 'first_paid_use', 'login_start',
  'proof_view', 'review_prompt', 'review_submitted', 'offer_feedback',
  'reason_once', 'reason_price', 'reason_quality', 'reason_feature', 'reason_privacy',
  'checkout_failure_return', 'checkout_cancel_return',
]);
const MOMENTS = new Set(['wait', 'limit', 'result', 'export', 'return', 'page']);
const PLANS = new Set(['pack-1000', 'pack-2500']);
const DIGEST_RE = /^[A-Za-z0-9_-]{43}$/;
const TAG_RE = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
const VARIANT_RE = /^[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7}(?:,[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7})*$/;
const PRIVATE_LABEL_RE = /(?:^|[._-])(?:user|uid|visitor|account|session|sid|email|customer|buyer|token|device|order|guest|client|contact|person)(?:[._-]|\d|$)|[a-f0-9]{16}|\d{7}|^[0-9]+$|^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-/i;

export const SERVER_ONLY_EVENTS = new Set([
  'purchase',
  'refund',
  'paid_task',
  'trial_task',
  'checkout_started',
  'checkout_completed',
  'checkout_expired',
  'payment_failed',
  'checkout_error',
]);

function configuredOrigin(env) {
  if (env?.SHIPSITE_PROJECT_ID !== PROJECT_ID || !Object.hasOwn(ORIGINS, env.SHIPSITE_ENVIRONMENT)) return null;
  const origin = ORIGINS[env.SHIPSITE_ENVIRONMENT];
  const configured = env.NEXT_PUBLIC_SITE_URL;
  if (configured !== undefined && configured !== origin && configured !== origin + '/') return null;
  return origin;
}

function sameOrigin(request, env, requireOrigin = true) {
  const expected = configuredOrigin(env);
  if (!expected || new URL(request.url).origin !== expected) return false;
  const origin = request.headers.get('origin');
  if ((requireOrigin || origin !== null) && origin !== expected) return false;
  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin') return false;
  const referer = request.headers.get('referer');
  if (referer !== null) {
    try { if (new URL(referer).origin !== expected) return false; } catch { return false; }
  }
  return true;
}

function anonymousCountsAllowed() {
  // This site's configured aggregate policy needs no identifiers. Fail closed
  // if it is changed to require an opt-in that this Worker cannot establish.
  const privacy = siteConfig.runtimePrivacy;
  return privacy?.analytics === 'aggregate' && privacy.requiresConsent === false;
}

function optedOut(request) {
  return ['dnt', 'sec-gpc'].some(key => /(?:^|,)\s*(?:1|yes|true)\s*(?:,|$)/i.test(request.headers.get(key) || ''));
}

function trustedBuild(env) {
  const version = env.SHIPSITE_EVENT_VERSION;
  if (typeof version === 'string' && /^ver_[A-Za-z0-9_.-]{1,124}$/.test(version)) return { site_version_id: version };
  // A dedicated, server-supplied deployment commit only. Cloudflare's Worker
  // version UUID, branch, clock and visitor-supplied fields are not Git SHAs.
  const commit = env.SHIPSITE_COMMIT_SHA;
  if (typeof commit === 'string' && /^[0-9a-f]{40}$/.test(commit)) return { site_commit_sha: commit };
  return {};
}

function safeTag(value) {
  return typeof value === 'string' && TAG_RE.test(value) && !PRIVATE_LABEL_RE.test(value);
}

// The existing checkout handler also saves its funnel tags in pay_orders.
// Remove unauthorized measurement inputs before it reads them. Never change
// the plan, amount, payment credentials, buyer cookie or fulfillment path.
export function paymentEventContext(request, env) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (!PAYMENT_PATHS.has(path)) return { request, env };
  const checkout = path === '/api/pay/checkout';
  const allowed = anonymousCountsAllowed() && !optedOut(request) &&
    url.origin === configuredOrigin(env) && (!checkout || sameOrigin(request, env, false));
  const scoped = Object.create(env);
  scoped[REQUEST_POLICY] = { allowed, probe: isProbeRequest(request) };
  if (!checkout) return { request, env: scoped };

  let changed = false;
  for (const key of ['sfr', 'offer', 'variant', 'moment']) {
    const values = url.searchParams.getAll(key);
    if (!values.length) continue;
    const valid = key === 'moment' ? MOMENTS.has(values[0]) : safeTag(values[0]);
    if (key === 'sfr' || !allowed || values.length !== 1 || !valid) {
      url.searchParams.delete(key);
      changed = true;
    }
  }
  const cookie = request.headers.get('cookie');
  const cookies = cookie?.split(';').filter(part => !/^\s*shipsite_ref\s*=/.test(part));
  const stripRef = cookie != null && cookies.length !== cookie.split(';').length;
  if (changed || stripRef) {
    request = new Request(url, request);
    if (stripRef) {
      if (cookies.length) request.headers.set('cookie', cookies.join(';'));
      else request.headers.delete('cookie');
    }
  }
  return { request, env: scoped };
}

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...extraHeaders,
    },
  });
}

function makeId(prefix) {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function isServerOnlyEventName(name) {
  return SERVER_ONLY_EVENTS.has(String(name || ''));
}

export function cleanEventPath(value, server = false) {
  if (typeof value !== 'string') return '/';
  const path = value.split(/[?#]/, 1)[0];
  if (server && PAYMENT_PATHS.has(path.replace(/\/+$/, ''))) return path.replace(/\/+$/, '');
  const canonical = path.endsWith('/') ? path : path + '/';
  return PUBLIC_PATHS.has(canonical) ? canonical : '/';
}

function marked(value) {
  return value === true || value === 1 || (typeof value === 'string' && /^(?:1|true)$/i.test(value.trim()));
}

function isExcludedBrowserEvent(src) {
  return ['probe', 'webdriver', 'automated', 'self_test', 'own_or_test', 'ownOrTest', 'is_test', 'qa_probe', 'synthetic', 'test', 'owner'].some(key => marked(src[key])) ||
    src.livemode === false || src.livemode === 0 || ['test', 'sandbox'].includes(src.mode) ||
    [src.test_run_id, src.testRunId].some(value => typeof value === 'string' && value.trim());
}

function campaignLabel(value) {
  return typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(value) && !PRIVATE_LABEL_RE.test(value);
}

function entranceProps(out, src) {
  if (src.entrance !== true) return;
  const referrer = src.referrer;
  let host = '';
  if (referrer != null && referrer !== '') {
    if (typeof referrer !== 'string' || referrer.length > 253 || PRIVATE_LABEL_RE.test(referrer) ||
        !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(referrer)) return;
    host = referrer.toLowerCase();
    const firstParty = [new URL(ORIGINS.production).hostname, new URL(ORIGINS.preview).hostname, siteConfig.domain];
    if (firstParty.some(own => host === own || host.endsWith('.' + own))) return;
  }
  out.entrance = true;
  if (siteConfig.firstPartyOnly === true) return;
  if (host) out.referrer = host;
  if (!campaignLabel(src.utm_source)) return;
  out.utm_source = src.utm_source.toLowerCase();
  for (const key of ['utm_medium', 'utm_campaign']) {
    if (campaignLabel(src[key])) out[key] = src[key].toLowerCase();
  }
  if (typeof src.utm_content === 'string' && /^bl_[0-9a-f]{8}-[0-9a-f]{3}$/.test(src.utm_content)) {
    out.utm_content = src.utm_content;
  }
}

function funnelProps(out, src) {
  if (PLANS.has(src.plan_id)) out.plan_id = src.plan_id;
  if (safeTag(src.offer_id)) out.offer_id = src.offer_id;
  if (MOMENTS.has(src.moment)) out.moment = src.moment;
  const variant = src.variant;
  if (safeTag(variant) || (typeof variant === 'string' && variant.length <= 80 && VARIANT_RE.test(variant) && !PRIVATE_LABEL_RE.test(variant))) out.variant = variant;
}

function browserProps(name, src) {
  const out = {};
  if (isExcludedBrowserEvent(src)) out.probe = 1;
  if (name === 'page_view') entranceProps(out, src);
  if (['cta_click', 'paywall_shown', 'price_view', 'first_paid_use'].includes(name)) {
    funnelProps(out, src);
    if (['pricing', 'processing', 'result', 'export', 'tool'].includes(src.where)) out.where = src.where;
    if (name === 'paywall_shown' && ['wait', 'limit', 'length', 'size', 'quality', 'export', 'over_limit', 'over_duration', 'over_size'].includes(src.reason)) out.reason = src.reason;
  }
  if (['task_start', 'task_complete', 'task_error', 'export', 'tool_job'].includes(name)) {
    if (src.retry === true) out.retry = true;
    if (marked(src.sample)) out.sample = true;
    if (marked(src.demo)) out.demo = true;
    if (src.capability === 'pdf-to-audiobook-converter') out.capability = src.capability;
    if (['pdf', 'epub', 'txt', 'mp3', 'zip', 'm4b'].includes(src.format)) out.format = src.format;
    if (['task_error', 'tool_job'].includes(name) && typeof src.reason === 'string' && /^[a-z][a-z0-9_]{1,39}$/.test(src.reason) && !PRIVATE_LABEL_RE.test(src.reason)) out.reason = src.reason;
  }
  if (name === 'tool_job') {
    if (['play', 'download', 'adjust', 'retry', 'another', 'leave'].includes(src.next)) out.next = src.next;
    if (['ok', 'error', 'stopped'].includes(src.outcome)) out.outcome = src.outcome;
    if (['device', 'cloud'].includes(src.lane)) out.lane = src.lane;
    if (typeof src.fmt === 'string' && /^(?:pdf|epub|txt)(?:\+(?:pdf|epub|txt)){0,2}$/.test(src.fmt)) out.fmt = src.fmt;
    for (const [key, max] of [['ms', 86400000], ['dur_s', 864000], ['kbps', 4096]]) {
      if (Number.isFinite(src[key]) && src[key] >= 0 && src[key] <= max) out[key] = src[key];
    }
  }
  return out;
}

function serverProps(name, src) {
  const out = {};
  if (marked(src.probe)) out.probe = 1;
  if (src.test === true) out.test = true;
  if (name === 'checkout_error') {
    if (['invalid_plan', 'timeout_or_network', 'other'].includes(src.reason)) out.reason = src.reason;
    return out;
  }
  funnelProps(out, src);
  for (const key of ['plan', 'tier']) if (PLANS.has(src[key])) out[key] = src[key];
  if (src.provider === 'waffo' || src.provider === 'stripe') out.provider = src.provider;
  if (typeof src.order_id === 'string' && DIGEST_RE.test(src.order_id)) out.order_id = src.order_id;
  if (['checkout_completed', 'purchase', 'refund'].includes(name) && Number.isFinite(src.amount_usd) && src.amount_usd >= 0) out.amount_usd = src.amount_usd;
  if (name === 'paid_task') {
    if (['started', 'debited', 'failed', 'delivered', 'compensated', 'revoked'].includes(src.state)) out.state = src.state;
    for (const key of ['task_id', 'debit_id']) if (typeof src[key] === 'string' && DIGEST_RE.test(src[key])) out[key] = src[key];
  }
  return out;
}

function sanitizeProps(name, props, env, server = false) {
  const src = props && typeof props === 'object' && !Array.isArray(props) ? props : {};
  // No arbitrary scalar copying: attribution is added only after the event's
  // own allowlist, and it never comes from request data or stored order tags.
  return { ...(server ? serverProps(name, src) : browserProps(name, src)), ...trustedBuild(env) };
}

export async function orderIdDigest(rawId) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(rawId)));
  let bin = '';
  for (const b of new Uint8Array(digest)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function insertEventRow(env, row) {
  if (!env || !env.DB || typeof env.DB.prepare !== 'function') {
    throw new Error('events_db_binding_missing');
  }
  await env.DB.prepare(
    'INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(row.id, row.name, row.path, row.props, row.occurred_at, row.sid).run();
}

// The single server-side helper for payment/server-only events.
export async function recordServerEvent(env, name, props = {}, options = {}) {
  if (!SERVER_ONLY_EVENTS.has(name)) {
    throw new Error('not_a_server_only_event:' + String(name));
  }
  // Trial receipts require their own authoritative final settlement and
  // deterministic logical-job key, never a random generic server event ID.
  if (name === 'trial_task') throw new Error('trial_task_settlement_required');
  const policy = env?.[REQUEST_POLICY];
  if (!configuredOrigin(env) || !anonymousCountsAllowed() || policy?.allowed === false) return null;
  const cleanProps = sanitizeProps(name, props, env, true);
  if (options.probe || policy?.probe) cleanProps.probe = 1;
  const row = {
    id: makeId('evs_'),
    name,
    path: cleanEventPath(options.path || '/', true),
    props: JSON.stringify(cleanProps),
    occurred_at: new Date().toISOString(),
    sid: '',
  };
  await insertEventRow(env, row);
  return row.id;
}

async function recordServerEventSafe(env, name, props, options) {
  try {
    await recordServerEvent(env, name, props, options);
  } catch (err) {
    console.error('server_event_write_failed', name);
  }
}

const rateBuckets = new Map();
function rateLimitKey(request) {
  return (
    request.headers.get('x-shipsite-qa-visit') ||
    request.headers.get('cf-connecting-ip') ||
    (request.headers.get('x-forwarded-for') || '').split(',')[0].trim() ||
    'anon'
  );
}

function checkRateLimit(request) {
  const now = Date.now();
  const key = rateLimitKey(request);
  const limit = request.headers.get('x-shipsite-qa-visit') ? 600 : 240;
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start > 60_000) {
    bucket = { start: now, count: 0 };
    rateBuckets.set(key, bucket);
  }
  bucket.count += 1;
  if (rateBuckets.size > 5000) {
    for (const [k, b] of rateBuckets) {
      if (now - b.start > 60_000) rateBuckets.delete(k);
    }
  }
  return bucket.count <= limit;
}

export function isProbeRequest(request) {
  const probe = request.headers.get('x-shipsite-probe')?.trim().toLowerCase();
  const automation = /headlesschrome|playwright|puppeteer|selenium|webdriver|phantomjs/i;
  return Boolean((probe && probe !== '0' && probe !== 'false') ||
    request.headers.has('x-shipsite-qa-visit') ||
    automation.test(request.headers.get('user-agent') || '') ||
    automation.test(request.headers.get('sec-ch-ua') || ''));
}

export async function handleSiteEvents(request, env, ctx) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { allow: 'POST, OPTIONS' } });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405, { allow: 'POST' });
  }
  if (!sameOrigin(request, env)) {
    return jsonResponse({ ok: false, error: 'origin_not_allowed' }, 403);
  }
  const allowed = anonymousCountsAllowed() && !optedOut(request);
  if (allowed && !checkRateLimit(request)) {
    return jsonResponse({ ok: false, error: 'rate_limited' }, 429, { 'retry-after': '60' });
  }

  let body;
  try {
    const text = await request.text();
    if (text.length > 32_000) return jsonResponse({ ok: false, error: 'body_too_large' }, 413);
    body = JSON.parse(text);
  } catch {
    return jsonResponse({ ok: false, error: 'invalid_json' }, 400);
  }

  const items = Array.isArray(body)
    ? body
    : body && Array.isArray(body.events)
      ? body.events
      : body && typeof body === 'object'
        ? [body]
        : null;

  if (!items || items.length === 0 || items.length > 20) {
    return jsonResponse({ ok: false, error: 'invalid_payload' }, 400);
  }

  // Validate every event before storing anything: a server-only name stores nothing at all.
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return jsonResponse({ ok: false, error: 'invalid_event' }, 400);
    }
    const name = item.name;
    if (isServerOnlyEventName(name)) {
      return jsonResponse({ ok: false, error: 'server_only_event' }, 400);
    }
    if (typeof name !== 'string' || !NAME_RE.test(name) || !BROWSER_EVENTS.has(name)) {
      return jsonResponse({ ok: false, error: 'invalid_event_name' }, 400);
    }
  }

  if (!allowed || body.consent === false || items.some(item => item.consent === false || item.props?.consent === false)) {
    return jsonResponse({ ok: true, accepted: 0 });
  }
  if (!env.DB) return jsonResponse({ ok: false, error: 'events_store_unavailable' }, 503);
  const probe = isProbeRequest(request);
  const ids = [];
  for (const item of items) {
    const cleanProps = sanitizeProps(item.name, item.props, env);
    if (probe) cleanProps.probe = 1;
    const row = {
      id: makeId('evt_'),
      name: item.name,
      path: cleanEventPath(item.path),
      props: JSON.stringify(cleanProps),
      occurred_at: new Date().toISOString(),
      sid: '',
    };
    try {
      await insertEventRow(env, row);
      ids.push(row.id);
    } catch (err) {
      console.error('browser_event_write_failed');
      return jsonResponse({ ok: false, error: 'event_store_failed' }, 500);
    }
  }

  return jsonResponse({ ok: true, accepted: ids.length, id: ids[0] }, 200);
}

export { recordServerEventSafe };
