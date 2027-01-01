import { WaffoPancake, verifyWebhook } from '@waffo/pancake-ts';
import { handleSiteEvents, isProbeRequest, orderIdDigest, recordServerEventSafe } from './events.mjs';

export const CREDIT_TIERS = {
  'pack-1000': { tierId: 'pack-1000', productId: 'PROD_7kuvpcwovqIEohb6sS40SP', price: 9.9, credits: 1000, label: '1,000 Credits' },
  'pack-2500': { tierId: 'pack-2500', productId: 'PROD_5sTHPLbyFDhL6d4Y5czQ8X', price: 19.9, credits: 2500, label: '2,500 Credits' },
};
const TIER_ALIASES = { 'credits-1000': 'pack-1000', 'credits-2500': 'pack-2500', 'pack-1000': 'pack-1000', 'pack-2500': 'pack-2500' };
const STORE_ID = 'STO_4vGFcfQVPHTcv0zxwpLoFZ';
const PROJECT_ID = 'prj_00eda486-0b1';
const ENC = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}
function bytesToHex(b) { return Array.from(new Uint8Array(b)).map((x) => x.toString(16).padStart(2, '0')).join(''); }
async function sha256(s) { return bytesToHex(await crypto.subtle.digest('SHA-256', ENC.encode(String(s)))); }
function randomToken(n = 24) { const b = new Uint8Array(n); crypto.getRandomValues(b); return bytesToHex(b.buffer); }
function parseCookies(req) { const out = {}; const h = req.headers.get('cookie') || ''; for (const part of h.split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim(); } return out; }

async function ensureTables(env) {
  if (!env.DB) throw new Error('D1 binding DB is not configured');
  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '', body TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS contacts (id TEXT PRIMARY KEY, email TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '', message TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS shipsite_contact_messages (id TEXT PRIMARY KEY, email TEXT NOT NULL, name TEXT NOT NULL DEFAULT '', topic TEXT NOT NULL DEFAULT '', message TEXT NOT NULL, path TEXT NOT NULL DEFAULT '', payload TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')))`),
    env.DB.prepare(`ALTER TABLE shipsite_contact_messages ADD COLUMN path TEXT NOT NULL DEFAULT ''`),
    env.DB.prepare(`ALTER TABLE shipsite_contact_messages ADD COLUMN payload TEXT NOT NULL DEFAULT '{}'`),
  ]).catch(() => null);
}

async function buyerIdentity(request, env, create = true) {
  const user = await currentUser(request, env);
  if (user) return { key: `user:${user.user_sub}`, user, headers: {} };
  const cookies = parseCookies(request);
  let token = cookies.p2a_buyer;
  const extra = {};
  if (!token && create) {
    token = randomToken(24);
    extra['set-cookie'] = `p2a_buyer=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000`;
  }
  if (!token) return { key: null, user: null, headers: {} };
  return { key: `guest:${await sha256(token)}`, token, user: null, headers: extra };
}

async function currentUser(request, env) {
  const cookies = parseCookies(request);
  const cookieNames = ['shipsite_session', '__Host-shipsite_session', 'ss_session', 'shipsite_auth'];
  for (const n of cookieNames) {
    const tok = cookies[n];
    if (!tok) continue;
    const hash = await sha256(tok);
    const row = await env.DB.prepare(`SELECT user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1`).bind(hash).first().catch(() => null);
    if (row && (!row.expires_at || row.expires_at > Date.now() / 1000 || row.expires_at > Date.now())) return row;
  }
  // Fallback: query by token_hash regardless of cookie name
  for (const [, tok] of Object.entries(cookies)) {
    if (typeof tok !== 'string' || tok.length < 30) continue;
    const hash = await sha256(tok);
    const row = await env.DB.prepare(`SELECT user_sub, user_email, expires_at FROM shipsite_sessions WHERE token_hash = ? LIMIT 1`).bind(hash).first().catch(() => null);
    if (row) return row;
  }
  return null;
}

export async function getBalance(env, buyerKey) {
  if (!buyerKey) return { balance: 0, packs: [] };
  const row = await env.DB.prepare(`SELECT balance FROM credit_accounts WHERE buyer_key = ?`).bind(buyerKey).first().catch(() => null);
  const packs = await env.DB.prepare(`SELECT order_ref, tier_id, credits_total, credits_remaining, created_at FROM credit_ledger WHERE buyer_key = ? ORDER BY created_at ASC`).bind(buyerKey).all().catch(() => ({ results: [] }));
  return { balance: row?.balance ?? 0, packs: (packs?.results || []).filter((p) => p.credits_remaining > 0) };
}

function waffoClient(env, useTest = true) {
  const isTest = useTest && env.SHIPSITE_ENVIRONMENT !== 'production';
  const merchantId = isTest ? env.PAYMENT_TEST_MERCHANT_ID : (env.PAYMENT_MERCHANT_ID || env.PAYMENT_TEST_MERCHANT_ID);
  const privateKey = isTest ? env.PAYMENT_TEST_PRIVATE_KEY : (env.PAYMENT_PRIVATE_KEY || env.PAYMENT_TEST_PRIVATE_KEY);
  return { client: new WaffoPancake({ merchantId, privateKey }), isTest: isTest && Boolean(env.PAYMENT_TEST_PRIVATE_KEY && (!env.PAYMENT_PRIVATE_KEY || env.SHIPSITE_ENVIRONMENT !== 'production')) };
}

function waffoMode(env) {
  if (env.SHIPSITE_ENVIRONMENT === 'production') {
    return env.PAYMENT_PRIVATE_KEY ? 'live' : 'setup';
  }
  return env.PAYMENT_TEST_PRIVATE_KEY ? 'test' : (env.PAYMENT_PRIVATE_KEY ? 'live' : 'setup');
}

function tierProductId(env, tierId, isTest) {
  const override = tierId === 'pack-1000' ? env.WAFFO_PRODUCT_PACK_1000 : env.WAFFO_PRODUCT_PACK_2500;
  return String(override || CREDIT_TIERS[tierId]?.productId || '').trim();
}

// Waffo's test API returns checkout-sandbox.waffo.ai URLs for the same hosted
// checkout cashier served at Waffo's canonical checkout.waffo.ai host. Only map
// the hostname of the genuine API-returned session URL; never synthesize a URL.
function normalizeWaffoCheckoutUrl(raw) {
  const value = String(raw || '').trim();
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && u.hostname === 'checkout-sandbox.waffo.ai') {
      u.hostname = 'checkout.waffo.ai';
      return u.href;
    }
  } catch {}
  return value;
}

function waffoProductMap(env) {
  return {
    'pack-1000': tierProductId(env, 'pack-1000', waffoMode(env) !== 'live'),
    'pack-2500': tierProductId(env, 'pack-2500', waffoMode(env) !== 'live'),
  };
}

export function plansPayload(env) {
  return {
    project: env.SHIPSITE_PROJECT_ID || PROJECT_ID,
    provider: 'waffo',
    mode: waffoMode(env),
    keysBound: Boolean(env.PAYMENT_TEST_PRIVATE_KEY || env.PAYMENT_PRIVATE_KEY),
    publicSalesAllowed: true,
    tiers: [
      { id: 'pack-1000', tierId: 'pack-1000', name: '1,000 Credits', price: 9.9, currency: 'USD', billing: 'one_time', credits: 1000, checkout: '/api/pay/checkout?plan=pack-1000', entitlements: ['Full-book MP3, ZIP and chaptered M4B export', '128 kbps mono MP3 and chaptered M4B with cover', 'Credits never expire; downloads never re-charge'] },
      { id: 'pack-2500', tierId: 'pack-2500', name: '2,500 Credits', price: 19.9, currency: 'USD', billing: 'one_time', credits: 2500, checkout: '/api/pay/checkout?plan=pack-2500', entitlements: ['Full-book MP3, ZIP and chaptered M4B export', '2,500 credits for thick books or several books', 'Credits never expire; downloads never re-charge'] },
    ],
    plans: [
      { id: 'pack-1000', priceUsd: 9.9, credits: 1000, entitlements: { mp3Export: true, m4bExport: true, zipExport: true, fullBookExport: true, maxCharsPerCredit: 1000 } },
      { id: 'pack-2500', priceUsd: 19.9, credits: 2500, entitlements: { mp3Export: true, m4bExport: true, zipExport: true, fullBookExport: true, maxCharsPerCredit: 1000 } },
    ],
  };
}

export async function handleSiteApi(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '');
  if (!path.startsWith('/api')) return null;

  // Sign-in config: the platform bridge answers these when its bindings exist
  // (handleShipsiteAuth runs before us); until then answer directly so pages
  // never see a 500.
  if (path === '/api/auth/config' && request.method === 'GET') {
    return json({ sign_in_ready: false, unified_broker: true, provider: 'google' });
  }
  if (path === '/api/auth/me' && request.method === 'GET') {
    return json({ user: null });
  }


  // First-party events: always shipsite_events (env.DB) via the shared helper.
  if (path === '/api/_site/events') {
    return handleSiteEvents(request, env, ctx);
  }

  if (path === '/api/contact' || path === '/api/contact/') {
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    await ensureTables(env);
    const isJson = (request.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? (await request.json().catch(() => ({}))) : Object.fromEntries((await request.formData().catch(() => new FormData())).entries());
    const email = String(data.email || '').trim();
    const message = String(data.message || data.body || '').trim();
    const name = String(data.name || '').trim();
    const topic = String(data.topic || data.subject || 'General question').trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ ok: false, error: 'invalid_email', message: 'Enter a valid email address so we can reply.' }, 400);
    if (message.length < 10) return json({ ok: false, error: 'message_too_short', message: 'Write a little more detail (at least 10 characters).' }, 400);
    const msgId = `msg_${randomToken(8)}`;
    const now = new Date().toISOString();
    const payload = JSON.stringify({ name, email, message, topic });
    const pagePath = String(data.path || '/contact/').slice(0, 200);
    await env.DB.prepare(`INSERT INTO messages (id, email, name, topic, body, created_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(msgId, email, name, topic, message, now).run();
    await env.DB.prepare(`INSERT INTO contacts (id, email, subject, message, created_at) VALUES (?, ?, ?, ?, ?)`).bind(msgId, email, topic, message, now).run();
    await env.DB.prepare(`INSERT INTO shipsite_contact_messages (id, email, name, topic, message, path, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(msgId, email, name, topic, message, pagePath, payload, now).run();
    return json({ ok: true, stored: true, id: msgId, message: 'Your message is stored. We reply to the email address you gave us.' });
  }

  await ensureTables(env);

  if (path === '/api/pay/status') {
    const mode = waffoMode(env);
    return json({
      keysBound: mode !== 'setup',
      mode,
      ready: mode !== 'setup',
      provider: 'waffo',
      project: env.SHIPSITE_PROJECT_ID || PROJECT_ID,
      store: env.WAFFO_STORE_ID || STORE_ID,
      storeId: env.WAFFO_STORE_ID || STORE_ID,
      products: waffoProductMap(env),
      publicSalesAllowed: true,
    });
  }
  if (path === '/api/pay/plan') {
    const who = await buyerIdentity(request, env, false);
    const { balance, packs } = await getBalance(env, who.key);
    const out = plansPayload(env);
    out.balance = balance;
    out.credits = balance;
    out.tier = balance > 0 ? 'credits' : 'free';
    out.packs = packs;
    return json(out, 200, who.headers);
  }

  if (path === '/api/credits' || path === '/api/credits/consume') {
    const who = await buyerIdentity(request, env, path === '/api/credits');
    if (path === '/api/credits') {
      const { balance, packs } = await getBalance(env, who.key);
      return json({ ok: true, balance, credits: balance, remaining: balance, packs, tier: balance > 0 ? 'credits' : 'free', signedIn: Boolean(who.user), mode: waffoMode(env) }, 200, who.headers);
    }
    if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405);
    const body = await request.json().catch(() => ({}));
    const chars = Math.max(1, Math.min(50000000, Number(body.characters || body.chars || body.amount || 1000)));
    const needed = Math.max(1, Math.ceil(chars / 1000));
    const ref = String(body.reference || body.grantKey || randomToken(16)).slice(0, 120);
    if (!who.key) return json({ ok: false, error: 'credits_required', needed, balance: 0 }, 402);
    const prior = await env.DB.prepare(`SELECT credits_used FROM credit_usage WHERE ref = ?`).bind(ref).first().catch(() => null);
    if (prior) {
      const { balance } = await getBalance(env, who.key);
      return json({ ok: true, consumed: prior.credits_used, balance, duplicate: true });
    }
    const { balance } = await getBalance(env, who.key);
    if (balance < needed) return json({ ok: false, error: 'insufficient_credits', needed, balance }, 402);
    let remaining = needed;
    const rows = await env.DB.prepare(`SELECT id, credits_remaining FROM credit_ledger WHERE buyer_key = ? AND credits_remaining > 0 ORDER BY created_at ASC`).bind(who.key).all();
    for (const r of rows.results || []) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, r.credits_remaining);
      await env.DB.prepare(`UPDATE credit_ledger SET credits_remaining = credits_remaining - ? WHERE id = ?`).bind(take, r.id).run();
      remaining -= take;
    }
    await env.DB.prepare(`UPDATE credit_accounts SET balance = balance - ? WHERE buyer_key = ?`).bind(needed, who.key).run();
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS credit_usage (ref TEXT PRIMARY KEY, buyer_key TEXT NOT NULL, credits_used INTEGER NOT NULL, created_at TEXT NOT NULL)`).run();
    await env.DB.prepare(`INSERT INTO credit_usage (ref, buyer_key, credits_used, created_at) VALUES (?, ?, ?, ?)`).bind(ref, who.key, needed, new Date().toISOString()).run();
    const after = await getBalance(env, who.key);
    return json({ ok: true, consumed: needed, balance: after.balance, remaining: after.balance, characters: chars });
  }

  if (path === '/api/pay/checkout') {
    const planParam = url.searchParams.get('plan') || url.searchParams.get('tier') || 'pack-1000';
    const tierId = TIER_ALIASES[planParam];
    if (!tierId || !CREDIT_TIERS[tierId]) return json({ ok: false, error: 'unknown_plan', message: 'Unknown credit pack.' }, 400);
    const tier = CREDIT_TIERS[tierId];
    if (!(Number(tier.price) > 0)) return json({ ok: false, error: 'missing_price', message: 'This plan has no price configured.' }, 400);
    const intervalParam = String(url.searchParams.get('period') || url.searchParams.get('interval') || url.searchParams.get('billing') || 'one_time').toLowerCase();
    if (!['one_time', 'onetime', 'once'].includes(intervalParam)) return json({ ok: false, error: 'wrong_interval', message: 'Credit packs are one-time purchases; there is no subscription period.' }, 400);
    const mode = waffoMode(env);
    if (mode === 'setup') return json({ ok: false, error: 'payments_not_configured', message: 'Payment checkout is not connected yet.' }, 503);
    const { client, isTest } = waffoClient(env, mode === 'test');
    const who = await buyerIdentity(request, env, true);
    const orderRef = `ord_${randomToken(14)}`;
    const origin = url.origin;
    const successUrl = `${origin}/api/pay/return?ref=${encodeURIComponent(orderRef)}`;
    await env.DB.prepare(`CREATE TABLE IF NOT EXISTS pay_orders (order_ref TEXT PRIMARY KEY, buyer_key TEXT NOT NULL, tier_id TEXT NOT NULL, product_id TEXT NOT NULL, amount_usd REAL NOT NULL, store_id TEXT NOT NULL, mode TEXT NOT NULL, status TEXT NOT NULL, provider_session TEXT, provider_order TEXT, created_at TEXT NOT NULL, granted_at TEXT)`).run();
    const prodId = tierProductId(env, tierId, isTest);
    await env.DB.prepare(`INSERT INTO pay_orders (order_ref, buyer_key, tier_id, product_id, amount_usd, store_id, mode, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).bind(orderRef, who.key, tierId, prodId, tier.price, env.WAFFO_STORE_ID || STORE_ID, isTest ? 'test' : 'live', new Date().toISOString()).run();

    const probe = isProbeRequest(request);
    try {
      const params = {
        productId: prodId,
        currency: 'USD',
        orderMerchantExternalId: orderRef,
        successUrl,
        cancelUrl: `${origin}/pricing/?checkout=cancelled`,
        orderMetadata: { shipsite_project_id: env.SHIPSITE_PROJECT_ID || PROJECT_ID, shipsite_tier_id: tierId, order_ref: orderRef, ...(probe ? { probe: 1 } : {}) },
        metadata: { shipsite_project_id: env.SHIPSITE_PROJECT_ID || PROJECT_ID, shipsite_tier_id: tierId, order_ref: orderRef, ...(probe ? { probe: 1 } : {}) },
      };
      const session = client.checkout.anonymous
        ? await client.checkout.anonymous.create(params)
        : await client.checkout.createSession(params);
      const checkoutUrl = normalizeWaffoCheckoutUrl(session.checkoutUrl || session.checkout_url || session.url);
      const sessionId = session.sessionId || session.id || session.checkoutSessionId;
      await env.DB.prepare(`UPDATE pay_orders SET provider_session = ?, status = 'redirected' WHERE order_ref = ?`).bind(String(sessionId || ''), orderRef).run();
      const orderDigest = await orderIdDigest(String(sessionId || checkoutUrl));
      const cookies = parseCookies(request);
      const rawRef = url.searchParams.get('sfr') || cookies.shipsite_ref || '';
      const ref = /^[0-9a-f]{16}$/.test(rawRef) ? rawRef : '';
      const tagRe = /^[a-z0-9][a-z0-9_.-]{0,39}$/;
      const offerParam = url.searchParams.get('offer') || '';
      const variantParam = url.searchParams.get('variant') || '';
      const momentParam = url.searchParams.get('moment') || '';
      const checkoutProps = {
        plan_id: tierId,
        offer_id: tagRe.test(offerParam) ? offerParam : tierId,
        order_id: orderDigest,
        provider: 'waffo',
        ...(tagRe.test(variantParam) ? { variant: variantParam } : {}),
        ...(['wait', 'limit', 'result', 'export', 'return', 'page'].includes(momentParam) ? { moment: momentParam } : {}),
        ...(ref ? { ref } : {}),
        ...(isTest ? { test: true } : {}),
      };
      await ensureOrderEventColumns(env);
      await env.DB.prepare(`UPDATE pay_orders SET event_order_id = ?, event_props = ? WHERE order_ref = ?`)
        .bind(orderDigest, JSON.stringify(checkoutProps), orderRef).run();
      await recordServerEventSafe(env, 'checkout_started', checkoutProps, { path: url.pathname, probe });
      const headers = { location: checkoutUrl };
      if (who.headers['set-cookie']) headers['set-cookie'] = who.headers['set-cookie'];
      if (url.searchParams.get('format') === 'json' || request.headers.get('accept')?.includes('application/json')) {
        return json({ ok: true, url: checkoutUrl, checkoutUrl, orderRef }, 200, who.headers);
      }
      return new Response(null, { status: 302, headers });
    } catch (err) {
      return json({ ok: false, error: 'checkout_failed', message: 'Could not open checkout. Please try again.', detail: String(err?.message || err).slice(0, 200) }, 502, who.headers);
    }
  }

  if (path === '/api/pay/return') {
    const ref = url.searchParams.get('ref') || '';
    const order = await env.DB.prepare(`SELECT * FROM pay_orders WHERE order_ref = ?`).bind(ref).first();
    let status = 'pending';
    if (order) {
      try {
        const storeId = env.WAFFO_STORE_ID || STORE_ID;
        const who = await buyerIdentity(request, env, false);
        const buyerOk = order.status === 'granted' || !who?.key || who.key === order.buyer_key;
        const { client } = waffoClient(env, order.mode === 'test');
        const gql = `query($storeId: String!) { onetimeOrders(storeId: $storeId, limit: 50) { id productId status amount currency orderMerchantExternalId } }`;
        const res = await client.graphql.query({ query: gql, variables: { storeId } }).catch(() => null);
        const list = res?.data?.onetimeOrders || res?.onetimeOrders || (Array.isArray(res) ? res : []);
        const match = (list || []).find((o) => o.orderMerchantExternalId === ref) || (order.provider_session && (list || []).find((o) => o.id === order.provider_session));
        const amountOk = match?.amount == null || Math.abs(Number(match.amount) - Number(order.amount_usd)) < 0.01;
        const currencyOk = !match?.currency || String(match.currency).toUpperCase() === 'USD';
        const productOk = !match?.productId || String(match.productId) === String(order.product_id);
        const storeOk = !match?.storeId || String(match.storeId) === String(order.store_id || storeId);
        if (match && buyerOk && amountOk && currencyOk && productOk && storeOk && String(match.status).toUpperCase().match(/COMPLETED|PAID|SUCCESS|SUCCEEDED/)) {
          const paidAmount = Number(match.amount || order.amount_usd);
          await grantOrder(env, order, match.id, paidAmount);
          await recordCheckoutCompletedOnce(env, order, paidAmount);
          status = 'paid';
        } else {
          status = match ? String(match.status).toLowerCase() : 'pending';
        }
      } catch (e) {
        status = order.status === 'granted' ? 'paid' : 'pending';
      }
      const fresh = await env.DB.prepare(`SELECT status FROM pay_orders WHERE order_ref = ?`).bind(ref).first();
      if (fresh?.status === 'granted') status = 'paid';
    }
    const dest = new URL(status === 'paid' ? '/' : '/pricing/', url.origin);
    dest.searchParams.set('purchase', status);
    if (status === 'paid') dest.hash = 'tool';
    return new Response(null, { status: 302, headers: { location: dest.pathname + dest.search + dest.hash } });
  }

  if (path === '/api/pay/webhook' && request.method === 'POST') {
    const raw = await request.text();
    const sig = request.headers.get('x-waffo-signature') || '';
    try {
      const sigMode = waffoMode(env) === 'test' ? 'test' : 'prod';
      // process.env is not populated in a Workers runtime, so pass the
      // documented WAFFO_WEBHOOK_*_PUBLIC_KEY overrides explicitly; without
      // one, verify against Waffo's built-in key for the mode.
      const sigKey = (sigMode === 'test' ? env.WAFFO_WEBHOOK_TEST_PUBLIC_KEY : env.WAFFO_WEBHOOK_PROD_PUBLIC_KEY) || env.WAFFO_WEBHOOK_PUBLIC_KEY;
      const event = verifyWebhook(raw, sig, sigKey ? { publicKey: sigKey } : { environment: sigMode });
      const data = event?.data || event?.payload || {};
      const ref = data.orderMerchantExternalId || data.order_metadata?.order_ref || data.orderMetadata?.order_ref;
      const type = String(event.event || event.type || '');
      if (type === 'order.completed' || type === 'order.paid' || type === 'payment.succeeded') {
        const order = ref ? await env.DB.prepare(`SELECT * FROM pay_orders WHERE order_ref = ?`).bind(ref).first() : null;
        if (order) {
          const storeOk = !data.storeId || data.storeId === (env.WAFFO_STORE_ID || STORE_ID);
          // Reject conflicting bindings: the signed event must match this
          // project's saved checkout (project, tier, amount, currency) or the
          // order stays ungranted.
          const md = data.orderMetadata || data.order_metadata || {};
          const projOk = !md.shipsite_project_id || md.shipsite_project_id === (env.SHIPSITE_PROJECT_ID || PROJECT_ID);
          const tierOk = !md.shipsite_tier_id || md.shipsite_tier_id === order.tier_id;
          const rawAmount = data.amount != null ? Number(data.amount) : (data.total != null ? Number(data.total) : null);
          const amountOk = rawAmount == null || (Number.isFinite(rawAmount) && Math.abs(rawAmount - Number(order.amount_usd)) < 0.01);
          const currencyOk = !data.currency || String(data.currency).toUpperCase() === 'USD';
          if (storeOk && projOk && tierOk && amountOk && currencyOk) {
            const amount = rawAmount != null && Number.isFinite(rawAmount) ? rawAmount : Number(order.amount_usd);
            await recordCheckoutCompletedOnce(env, order, amount);
            await grantOrder(env, order, String(data.orderId || data.id || ref), amount);
          }
        }
      } else if (type.includes('refund')) {
        const order = ref ? await env.DB.prepare(`SELECT * FROM pay_orders WHERE order_ref = ?`).bind(ref).first() : null;
        if (order && order.status === 'granted') {
          const storeOk = !data.storeId || data.storeId === (env.WAFFO_STORE_ID || STORE_ID);
          const refundStatus = String(data.status || 'succeeded').toLowerCase();
          if (storeOk && !/fail|pend|cancel/.test(refundStatus)) {
            await ensureOrderEventColumns(env);
            const claim = await env.DB.prepare(`UPDATE pay_orders SET refunded_at = ? WHERE order_ref = ? AND refunded_at IS NULL`)
              .bind(new Date().toISOString(), order.order_ref).run();
            if ((claim?.meta?.changes ?? 0) > 0) {
              const props = { ...(parseStoredProps(order.event_props)), provider: 'waffo', order_id: order.event_order_id || '', tier: order.tier_id, amount_usd: Number(data.refundAmount || data.amount || order.amount_usd) };
              if (!props.order_id && order.provider_session) props.order_id = await orderIdDigest(order.provider_session);
              delete props.plan_id;
              await recordServerEventSafe(env, 'refund', props, { path: '/api/pay/webhook', probe: Boolean(props.probe) });
            }
          }
        }
      }
      return json({ received: true });
    } catch (err) {
      return json({ ok: false, error: 'invalid_signature' }, 401);
    }
  }

  if (path === '/api/pay/portal') {
    return json({ ok: false, error: 'one_time_purchases_have_no_portal' }, 200);
  }

  return null;
}

let orderEventColsReady = false;
function parseStoredProps(raw) {
  try { const v = JSON.parse(raw || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch { return {}; }
}
async function ensureOrderEventColumns(env) {
  if (orderEventColsReady) return;
  await env.DB.prepare(`ALTER TABLE pay_orders ADD COLUMN event_order_id TEXT`).run().catch(() => null);
  await env.DB.prepare(`ALTER TABLE pay_orders ADD COLUMN event_props TEXT`).run().catch(() => null);
  await env.DB.prepare(`ALTER TABLE pay_orders ADD COLUMN checkout_completed_at TEXT`).run().catch(() => null);
  await env.DB.prepare(`ALTER TABLE pay_orders ADD COLUMN refunded_at TEXT`).run().catch(() => null);
  orderEventColsReady = true;
}

async function recordCheckoutCompletedOnce(env, order, paidAmount) {
  await ensureOrderEventColumns(env);
  const fresh = await env.DB.prepare(`SELECT checkout_completed_at FROM pay_orders WHERE order_ref = ?`).bind(order.order_ref).first().catch(() => null);
  if (fresh?.checkout_completed_at) return;
  const claim = await env.DB.prepare(`UPDATE pay_orders SET checkout_completed_at = ? WHERE order_ref = ? AND checkout_completed_at IS NULL`)
    .bind(new Date().toISOString(), order.order_ref).run();
  if ((claim?.meta?.changes ?? 0) === 0) return;
  const saved = parseStoredProps(order.event_props);
  const props = {
    plan: order.tier_id,
    amount_usd: Number(paidAmount || order.amount_usd),
    provider: 'waffo',
    order_id: order.event_order_id || (order.provider_session ? await orderIdDigest(order.provider_session) : ''),
    ...(order.mode === 'test' ? { test: true } : {}),
    ...(saved.offer_id ? { offer_id: saved.offer_id } : {}),
    ...(saved.variant ? { variant: saved.variant } : {}),
    ...(saved.moment ? { moment: saved.moment } : {}),
    ...(saved.ref ? { ref: saved.ref } : {}),
  };
  await recordServerEventSafe(env, 'checkout_completed', props, { path: '/api/pay/webhook', probe: Boolean(saved.probe) });
}

async function grantOrder(env, order, providerOrderId, paidAmount) {
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS credit_usage (ref TEXT PRIMARY KEY, buyer_key TEXT NOT NULL, credits_used INTEGER NOT NULL, created_at TEXT NOT NULL)`).run();
  await ensureOrderEventColumns(env);
  const credits = CREDIT_TIERS[order.tier_id]?.credits || 0;
  if (!credits) return;
  const now = new Date().toISOString();
  const claim = await env.DB.prepare(`UPDATE pay_orders SET status = 'granted', provider_order = ?, granted_at = ? WHERE order_ref = ? AND status != 'granted'`).bind(String(providerOrderId || ''), now, order.order_ref).run();
  if ((claim?.meta?.changes ?? 0) === 0) return;
  const ledgerId = `led_${order.order_ref}`;
  await env.DB.prepare(`INSERT OR IGNORE INTO credit_ledger (id, buyer_key, order_ref, tier_id, credits_total, credits_remaining, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(ledgerId, order.buyer_key, order.order_ref, order.tier_id, credits, credits, now).run();
  await env.DB.prepare(`INSERT INTO credit_accounts (buyer_key, balance, updated_at) VALUES (?, ?, ?) ON CONFLICT(buyer_key) DO UPDATE SET balance = balance + excluded.balance, updated_at = excluded.updated_at`).bind(order.buyer_key, credits, now).run();

  const saved = parseStoredProps(order.event_props);
  const orderDigest = order.event_order_id || (order.provider_session ? await orderIdDigest(order.provider_session) : '');
  const purchaseProps = {
    ...(saved.offer_id ? { offer_id: saved.offer_id } : {}),
    ...(saved.variant ? { variant: saved.variant } : {}),
    ...(saved.moment ? { moment: saved.moment } : {}),
    ...(saved.ref ? { ref: saved.ref } : {}),
    ...(order.mode === 'test' ? { test: true } : {}),
    provider: 'waffo',
    order_id: orderDigest,
    tier: order.tier_id,
    amount_usd: Number(paidAmount || order.amount_usd),
  };
  await recordServerEventSafe(env, 'purchase', purchaseProps, { path: '/api/pay/webhook', probe: Boolean(saved.probe) });
}
