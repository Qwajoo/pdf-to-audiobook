// First-party event delivery into D1 (env.DB) table shipsite_events.
// Contract columns: id TEXT PRIMARY KEY, name TEXT, path TEXT, props TEXT, occurred_at TEXT, sid TEXT.
// Browser events go through POST /api/_site/events with an evt_ id; only server code calls
// recordServerEvent, which uses an evs_ id and never trusts a browser for payment events.

const NAME_RE = /^[a-z][a-z0-9_]{1,39}$/;
const KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const SERVER_ONLY_EVENTS = new Set([
  'purchase',
  'refund',
  'paid_task',
  'checkout_started',
  'checkout_completed',
  'checkout_expired',
  'payment_failed',
  'checkout_error',
]);

const CREATE_SQL = `CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT NOT NULL DEFAULT '/',
  props TEXT NOT NULL DEFAULT '{}',
  occurred_at TEXT NOT NULL,
  sid TEXT NOT NULL DEFAULT ''
)`;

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

export function cleanEventPath(value) {
  let raw = typeof value === 'string' ? value.trim() : '';
  if (!raw) return '/';
  try {
    if (/^https?:\/\//i.test(raw)) raw = new URL(raw).pathname;
  } catch {
    return '/';
  }
  raw = raw.split('?')[0].split('#')[0];
  if (!raw.startsWith('/')) raw = '/' + raw;
  return raw.slice(0, 200) || '/';
}

function sanitizeProps(rawProps, { sid = '', isServer = false, env = null } = {}) {
  const out = {};
  const src = rawProps && typeof rawProps === 'object' && !Array.isArray(rawProps) ? rawProps : {};
  let count = 0;
  for (const [key, value] of Object.entries(src)) {
    if (count >= 24) break;
    if (!KEY_RE.test(key) || key === 'sid' || key === 'site_version_id') continue;
    if (key === 'probe') {
      if (value === 1 || value === true) out.probe = 1;
      continue;
    }
    if (!isServer && !sid && (key === 'attempt_id' || key === 'ref')) continue;
    if (key === 'ref' && (typeof value !== 'string' || !/^[0-9a-f]{16}$/.test(value))) continue;
    if (typeof value === 'boolean') {
      out[key] = value;
    } else if (typeof value === 'number' && Number.isFinite(value)) {
      out[key] = value;
    } else if (typeof value === 'string') {
      const v = value.trim().slice(0, 80);
      if (!v || EMAIL_RE.test(v) || v.includes('://')) continue;
      out[key] = v;
    } else {
      continue;
    }
    count++;
  }
  if (!isServer && typeof src.site_version_id === 'string' && /^[A-Za-z0-9._-]{1,80}$/.test(src.site_version_id)) {
    out.site_version_id = src.site_version_id;
  }
  if (isServer && env && env.SHIPSITE_EVENT_VERSION) {
    out.site_version_id = String(env.SHIPSITE_EVENT_VERSION).slice(0, 80);
  }
  return out;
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
  const bind = () =>
    env.DB.prepare(
      'INSERT INTO shipsite_events (id, name, path, props, occurred_at, sid) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(row.id, row.name, row.path, row.props, row.occurred_at, row.sid)
      .run();
  try {
    await bind();
  } catch (err) {
    const message = String((err && err.message) || err);
    if (!/no such table/i.test(message)) throw err;
    // Local development safety net when migrations have not been replayed yet.
    await env.DB.prepare(CREATE_SQL).run();
    await bind();
  }
}

// The single server-side helper for payment/server-only events.
export async function recordServerEvent(env, name, props = {}, options = {}) {
  if (!SERVER_ONLY_EVENTS.has(name)) {
    throw new Error('not_a_server_only_event:' + String(name));
  }
  const cleanProps = sanitizeProps(props, { sid: options.sid || '', isServer: true, env });
  if (options.probe) cleanProps.probe = 1;
  const row = {
    id: makeId('evs_'),
    name,
    path: cleanEventPath(options.path || '/'),
    props: JSON.stringify(cleanProps),
    occurred_at: new Date().toISOString(),
    sid: typeof options.sid === 'string' ? options.sid.slice(0, 64) : '',
  };
  await insertEventRow(env, row);
  return row.id;
}

async function recordServerEventSafe(env, name, props, options) {
  try {
    await recordServerEvent(env, name, props, options);
  } catch (err) {
    console.error('server_event_write_failed', name, String((err && err.message) || err));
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
  const probe = String(request.headers.get('x-shipsite-probe') || '').trim().toLowerCase();
  const qaVisit = String(request.headers.get('x-shipsite-qa-visit') || '').trim();
  return (probe && probe !== '0' && probe !== 'false') || Boolean(qaVisit);
}

export async function handleSiteEvents(request, env, ctx) {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { allow: 'POST, OPTIONS' } });
  }
  if (request.method !== 'POST') {
    return jsonResponse({ ok: false, error: 'method_not_allowed' }, 405, { allow: 'POST' });
  }
  if (!env.DB) {
    return jsonResponse({ ok: false, error: 'events_store_unavailable' }, 503);
  }
  if (!checkRateLimit(request)) {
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
    const name = String(item.name || '');
    if (isServerOnlyEventName(name)) {
      return jsonResponse({ ok: false, error: 'server_only_event' }, 400);
    }
    if (!NAME_RE.test(name)) {
      return jsonResponse({ ok: false, error: 'invalid_event_name' }, 400);
    }
  }

  const probe = isProbeRequest(request);
  const ids = [];
  for (const item of items) {
    const rawProps =
      item.props && typeof item.props === 'object' && !Array.isArray(item.props) ? { ...item.props } : {};
    if (probe) rawProps.probe = 1;
    const sid =
      item.sid !== undefined && item.sid !== null && item.sid !== ''
        ? String(item.sid).slice(0, 64)
        : '';
    const cleanProps = sanitizeProps(rawProps, { sid, isServer: false, env });
    const row = {
      id: makeId('evt_'),
      name: String(item.name),
      path: cleanEventPath(item.path),
      props: JSON.stringify(cleanProps),
      occurred_at: new Date().toISOString(),
      sid,
    };
    try {
      await insertEventRow(env, row);
      ids.push(row.id);
    } catch (err) {
      console.error('browser_event_write_failed', String((err && err.message) || err));
      return jsonResponse({ ok: false, error: 'event_store_failed' }, 500);
    }
  }

  return jsonResponse({ ok: true, accepted: ids.length, id: ids[0] }, 200);
}

export { recordServerEventSafe };
