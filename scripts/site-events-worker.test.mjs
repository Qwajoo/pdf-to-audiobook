import test from 'node:test';
import assert from 'node:assert/strict';
import { register } from 'node:module';
import { createHash } from 'node:crypto';
import siteConfig from '../lib/site-config.json' with { type: 'json' };

// Resolve the provider import to an in-memory fixture before loading the Worker.
// No merchant credentials, HTTP clients, live bindings or provider calls are used.
const providerSource = `
  export const calls = [];
  export class WaffoPancake {
    constructor() {
      this.checkout = { anonymous: { create: async params => {
        calls.push(params);
        return { sessionId: 'fixture-checkout-session', checkoutUrl: 'https://checkout.invalid/fixture' };
      } } };
    }
  }
  export function verifyWebhook() { throw new Error('unexpected webhook'); }
`;
const providerUrl = 'data:text/javascript,' + encodeURIComponent(providerSource);
const resolver = `export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@waffo/pancake-ts') return { url: ${JSON.stringify(providerUrl)}, shortCircuit: true };
  return nextResolve(specifier, context);
}`;
register('data:text/javascript,' + encodeURIComponent(resolver));
const { default: worker } = await import('../worker.mjs');
const { handleSiteApi } = await import('../backend/pay-credits.mjs');
const { recordServerEvent, orderIdDigest } = await import('../backend/events.mjs');
const { calls } = await import(providerUrl);

const origin = 'https://prj-00eda486-0b1-pdf-to-audioboo.shipsite-preview.dev';
const project = 'prj_00eda486-0b1';
const commit = '0123456789abcdef0123456789abcdef01234567';
const version = 'ver_fixture-2027.01';
const eventPath = '/api/_site/events';

function fixture(overrides = {}) {
  const rows = [];
  const orders = [];
  const DB = {
    async batch() { return []; },
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() { return null; },
        async all() { return { results: [] }; },
        async run() {
          if (/INSERT INTO shipsite_events\b/i.test(sql)) {
            assert.equal(values.length, 6);
            const [id, name, path, props, occurred_at, sid] = values;
            rows.push({ id, name, path, props: JSON.parse(props), occurred_at, sid });
          } else if (/UPDATE pay_orders SET event_order_id/i.test(sql)) {
            orders.push(JSON.parse(values[1]));
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
    },
  };
  const env = {
    DB, SHIPSITE_PROJECT_ID: project, SHIPSITE_ENVIRONMENT: 'preview',
    NEXT_PUBLIC_SITE_URL: origin, SHIPSITE_EVENT_VERSION: version,
    PAYMENT_TEST_PRIVATE_KEY: 'fixture-only', PAYMENT_TEST_MERCHANT_ID: 'fixture-only',
    ASSETS: { async fetch() { throw new Error('unexpected static asset fallback'); } },
    ...overrides,
  };
  return { env, rows, orders };
}

function request(body, headers = {}, target = origin, path = eventPath) {
  return new Request(target + path, {
    method: 'POST', headers: { origin: target, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}
const post = (env, body, headers, target, path) => worker.fetch(request(body, headers, target, path), env, {});
const page = (props = {}) => ({ name: 'page_view', path: '/?secret=discard#private', sid: '', props });

function checkout(env, headers = {}, query = '') {
  return worker.fetch(new Request(origin + '/api/pay/checkout?plan=pack-1000' + query, {
    headers: { origin, 'sec-fetch-site': 'same-origin', ...headers },
  }), env, {});
}

test('configured hosted preview dispatches page_view into D1 before assets', async () => {
  const { env, rows } = fixture({ SHIPSITE_COMMIT_SHA: commit });
  const response = await post(env, page({ entrance: true, site_version_id: 'ver_forged', site_commit_sha: 'a'.repeat(40) }), { 'x-shipsite-probe': '1' });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).accepted, 1);
  assert.equal(rows.length, 1);
  assert.match(rows[0].id, /^evt_[0-9a-f]{16}$/);
  assert.equal(rows[0].name, 'page_view');
  assert.equal(rows[0].path, '/');
  assert.equal(rows[0].sid, '');
  assert.deepEqual(rows[0].props, { entrance: true, probe: 1, site_version_id: version });
  assert.equal(new Date(rows[0].occurred_at).toISOString(), rows[0].occurred_at);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
});

test('QA, automated browsers and kit exclusions persist numeric probe only', async () => {
  const { env, rows } = fixture();
  for (const [headers, props] of [
    [{ 'x-shipsite-qa-visit': 'fixture-visit' }, {}],
    [{ 'user-agent': 'Mozilla/5.0 HeadlessChrome/130.0' }, {}],
    [{}, { probe: true }], [{}, { probe: 1 }], [{}, { webdriver: true }],
    [{}, { test_run_id: 'private-run' }], [{}, { own_or_test: true }],
  ]) {
    assert.equal((await post(env, page(props), headers, origin, eventPath + '/')).status, 200);
    assert.deepEqual(rows.at(-1).props, { probe: 1, site_version_id: version });
  }
  assert.equal((await post(env, page())).status, 200);
  assert.deepEqual(rows.at(-1).props, { site_version_id: version });
});

test('browser and server writers use only a validated version or dedicated immutable commit', async () => {
  const cases = [
    [{ SHIPSITE_COMMIT_SHA: commit }, { site_version_id: version }],
    [{ SHIPSITE_EVENT_VERSION: undefined, SHIPSITE_COMMIT_SHA: commit }, { site_commit_sha: commit }],
    [{ SHIPSITE_EVENT_VERSION: 'not-a-version', SHIPSITE_COMMIT_SHA: commit }, { site_commit_sha: commit }],
    [{ SHIPSITE_EVENT_VERSION: 'ver_' + 'x'.repeat(125), SHIPSITE_COMMIT_SHA: commit.toUpperCase() }, {}],
    [{ SHIPSITE_EVENT_VERSION: 'ver_bad?value', SHIPSITE_COMMIT_SHA: 'a'.repeat(39) }, {}],
    [{ SHIPSITE_EVENT_VERSION: undefined, CF_VERSION_METADATA: { id: commit, tag: commit }, GITHUB_SHA: commit, BRANCH: commit }, {}],
  ];
  for (const [bindings, expected] of cases) {
    const { env, rows } = fixture(bindings);
    const claims = { site_version_id: 'ver_browser', site_commit_sha: 'b'.repeat(40), commit: commit, version: 'ver_other' };
    const response = await post(env, page(claims), { 'x-shipsite-event-version': 'ver_forged', 'x-shipsite-commit-sha': commit });
    assert.equal(response.status, 200);
    assert.deepEqual(rows[0].props, expected);
    for (const name of ['checkout_started', 'checkout_completed', 'purchase', 'refund', 'checkout_error', 'payment_failed', 'checkout_expired', 'paid_task']) {
      await recordServerEvent(env, name, claims, { sid: '0123456789abcdef' });
      assert.match(rows.at(-1).id, /^evs_[0-9a-f]{16}$/);
      assert.deepEqual(rows.at(-1).props, expected);
      assert.equal(rows.at(-1).sid, '');
    }
  }
});

test('server-only names, including forged free, paid, failed and replayed trial receipts, reject the entire batch', async () => {
  const { env, rows } = fixture();
  for (const name of ['purchase', 'refund', 'paid_task', 'checkout_started', 'checkout_completed', 'checkout_expired', 'payment_failed', 'checkout_error', 'trial_task']) {
    const response = await post(env, { events: [page(), { name, props: {} }] });
    assert.equal(response.status, 400);
  }
  for (const [access, outcome] of [['free', 'ok'], ['paid', 'ok'], ['paid', 'error'], ['free', 'ok']]) {
    const receipt = { name: 'trial_task', props: { access, outcome, stableJobId: 'mock-job', cost_micros: 0, hit: 1 } };
    assert.equal((await post(env, receipt)).status, 400);
    assert.equal((await handleSiteApi(request(receipt), env, {})).status, 400);
  }
  await assert.rejects(recordServerEvent(env, 'trial_task', {}), /settlement_required/);
  assert.equal(rows.length, 0);
});

test('exact project, destination and same origin are required on both dispatch paths', async () => {
  const { env, rows } = fixture();
  for (const other of ['https://other.shipsite-preview.dev', origin + '.invalid', origin + ':444', 'https://pdf-to-audiobook.com', 'https://pdf-to-audiobook.shipsite-preview.dev']) {
    assert.equal((await post(env, page(), { origin: other })).status, 403);
    assert.equal((await post(env, page(), {}, other)).status, 403);
  }
  for (const headers of [{ origin: 'null' }, { 'sec-fetch-site': 'cross-site' }, { 'sec-fetch-site': 'same-site' }, { referer: 'https://unrelated.invalid/' }]) {
    assert.equal((await handleSiteApi(request(page(), headers), env, {})).status, 403);
  }
  const missingOrigin = request(page());
  missingOrigin.headers.delete('origin');
  assert.equal((await worker.fetch(missingOrigin, env, {})).status, 403);
  assert.equal((await post({ ...env, SHIPSITE_PROJECT_ID: 'prj_other' }, page())).status, 403);
  assert.equal((await post({ ...env, SHIPSITE_ENVIRONMENT: 'production' }, page())).status, 403);
  assert.equal((await post({ ...env, NEXT_PUBLIC_SITE_URL: 'https://other.invalid' }, page())).status, 403);
  assert.equal(rows.length, 0);
});

test('opt-out signals prevent storage even when the request is marked as a probe', async () => {
  const { env, rows } = fixture();
  for (const headers of [{ dnt: '1' }, { dnt: 'yes' }, { 'sec-gpc': '1' }]) {
    const response = await post(env, page({ entrance: true, probe: 1 }), headers);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accepted, 0);
  }
  await post(env, { ...page(), consent: false });
  await post(env, page({ consent: false }));
  assert.equal(rows.length, 0);
});

test('external entrances retain validated labels and placement codes, not arbitrary data', async () => {
  const { env, rows } = fixture();
  const props = {
    entrance: true, referrer: 'ChatGPT.com', utm_source: 'ChatGPT.com', utm_medium: 'AI-Link',
    utm_campaign: 'Spring_2027', utm_content: 'bl_1234abcd-abc', utm_term: 'private',
    sid: '0123456789abcdef', attempt_id: '0123456789abcdef', ref: '0123456789abcdef',
    email: 'person@example.invalid', user_id: 'private', href: 'https://example.invalid/?q=private',
    title: 'private book', file: 'private.pdf', arbitrary: 123, order_id: 'private',
  };
  await post(env, { ...page(props), sid: '0123456789abcdef' });
  assert.equal(rows[0].sid, '');
  assert.deepEqual(rows[0].props, {
    entrance: true, referrer: 'chatgpt.com', utm_source: 'chatgpt.com', utm_medium: 'ai-link',
    utm_campaign: 'spring_2027', utm_content: 'bl_1234abcd-abc', site_version_id: version,
  });
  for (const referrer of [new URL(origin).hostname, 'pdf-to-audiobook.com', 'www.pdf-to-audiobook.com', 'https://external.invalid/?private=1', 'private@example.invalid']) {
    await post(env, page({ ...props, referrer }));
    assert.deepEqual(rows.at(-1).props, { site_version_id: version });
  }
  await post(env, page({ ...props, entrance: false }));
  assert.deepEqual(rows.at(-1).props, { site_version_id: version });
  await post(env, page({ entrance: true, utm_source: 'newsletter', utm_medium: 'bad?token=private', utm_campaign: 'user_123456', utm_content: 'not-a-placement' }));
  assert.deepEqual(rows.at(-1).props, { entrance: true, utm_source: 'newsletter', site_version_id: version });
  for (const source of ['https://example.invalid', 'a@b.invalid', 'source?x=1', 'x'.repeat(81), '0123456789abcdef', 'user_1234']) {
    await post(env, page({ entrance: true, utm_source: source, utm_medium: 'social', utm_content: 'bl_1234abcd-abc' }));
    assert.deepEqual(rows.at(-1).props, { entrance: true, site_version_id: version });
  }
  await post(env, { name: 'task_start', path: '/users/private?key=secret', props: { ...props, retry: true } });
  assert.equal(rows.at(-1).path, '/');
  assert.deepEqual(rows.at(-1).props, { retry: true, site_version_id: version });
});

test('ordinary funnel and tool fields have event-specific scalar allowlists', async () => {
  const { env, rows } = fixture();
  await post(env, [
    { name: 'cta_click', path: '/pricing/?q=private', props: { moment: 'page', offer_id: 'pack-1000', plan_id: 'pack-1000', variant: 'experiment:a', ref: '0123456789abcdef', unknown: true } },
    { name: 'task_error', props: { reason: 'unsupported_format', error: 'private text', retry: true } },
    { name: 'tool_job', props: { fmt: 'pdf', outcome: 'ok', lane: 'device', next: 'play', ms: 500, kbps: 128, raw: 'private', characters: 1234, email: 'person@example.invalid' } },
    { name: 'task_error', props: { reason: 'Bad file: private.pdf' } },
  ]);
  assert.equal(rows[0].path, '/pricing/');
  assert.deepEqual(rows[0].props, { moment: 'page', offer_id: 'pack-1000', plan_id: 'pack-1000', variant: 'experiment:a', site_version_id: version });
  assert.deepEqual(rows[1].props, { reason: 'unsupported_format', retry: true, site_version_id: version });
  assert.deepEqual(rows[2].props, { fmt: 'pdf', outcome: 'ok', lane: 'device', next: 'play', ms: 500, kbps: 128, site_version_id: version });
  assert.deepEqual(rows[3].props, { site_version_id: version });
});

test('real delegated checkout writer receives trusted attribution and keeps it out of provider metadata', async () => {
  const { env, rows, orders } = fixture();
  const before = calls.length;
  const response = await checkout(env, { 'x-shipsite-probe': '1', cookie: 'shipsite_ref=0123456789abcdef' }, '&offer=pack-1000&variant=a&moment=page&sfr=0123456789abcdef&site_version_id=ver_forged&site_commit_sha=' + commit);
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://checkout.invalid/fixture');
  assert.equal(calls.length, before + 1);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].name, 'checkout_started');
  assert.match(rows[0].id, /^evs_[0-9a-f]{16}$/);
  assert.equal(rows[0].sid, '');
  assert.deepEqual(rows[0].props, {
    plan_id: 'pack-1000', offer_id: 'pack-1000', variant: 'a', moment: 'page',
    order_id: createHash('sha256').update('fixture-checkout-session').digest('base64url'),
    provider: 'waffo', test: true, probe: 1, site_version_id: version,
  });
  assert.equal(orders.length, 1);
  assert.equal('ref' in orders[0], false);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /site_version_id|site_commit_sha|ver_fixture|ver_forged/);
  assert.equal(calls.at(-1).currency, 'USD');
  assert.equal(calls.at(-1).metadata.shipsite_project_id, project);
  assert.equal(calls.at(-1).metadata.shipsite_tier_id, 'pack-1000');
});

test('checkout commit fallback, omission and opt-out do not alter checkout dispatch', async () => {
  for (const [bindings, marker] of [
    [{ SHIPSITE_EVENT_VERSION: undefined, SHIPSITE_COMMIT_SHA: commit }, { site_commit_sha: commit }],
    [{ SHIPSITE_EVENT_VERSION: undefined, CF_VERSION_METADATA: { id: commit } }, {}],
  ]) {
    const { env, rows } = fixture(bindings);
    assert.equal((await checkout(env, {}, '&site_version_id=ver_client&site_commit_sha=' + commit)).status, 302);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].props.site_version_id, undefined);
    assert.equal(rows[0].props.site_commit_sha, marker.site_commit_sha);
  }
  const { env, rows, orders } = fixture();
  for (const headers of [{ dnt: '1' }, { 'sec-gpc': '1' }, { origin: 'https://other.invalid' }]) {
    const before = calls.length;
    assert.equal((await checkout(env, headers, '&variant=a&moment=page&sfr=0123456789abcdef')).status, 302);
    assert.equal(calls.length, before + 1);
    assert.equal('ref' in orders.at(-1), false);
    assert.equal('variant' in orders.at(-1), false);
    assert.equal('moment' in orders.at(-1), false);
  }
  assert.equal(rows.length, 0);
  assert.equal((await checkout(env)).status, 302);
  assert.equal(rows.length, 1, 'request-specific opt-out must not leak into another request');
});

test('stored checkout properties cannot reintroduce identities or forged markers downstream', async () => {
  const { env, rows } = fixture();
  const order_id = await orderIdDigest('fixture-checkout-session');
  await recordServerEvent(env, 'refund', {
    tier: 'pack-2500', provider: 'waffo', order_id, amount_usd: 19.9,
    ref: '0123456789abcdef', sid: '0123456789abcdef', buyer_key: 'private',
    site_version_id: 'ver_forged', site_commit_sha: commit, variant: 'user_12345',
    offer_id: 'https://bad.invalid', raw: 'private', test: true,
  }, { path: '/api/pay/webhook?private=1', sid: '0123456789abcdef' });
  assert.deepEqual(rows[0].props, { tier: 'pack-2500', provider: 'waffo', order_id, amount_usd: 19.9, test: true, site_version_id: version });
  assert.equal(rows[0].sid, '');
  assert.equal(rows[0].path, '/api/pay/webhook');
});

test('unrelated Worker API and assets retain their dispatch and site configuration', async () => {
  const { env, rows } = fixture({ ASSETS: { async fetch() { return new Response('fixture asset'); } } });
  const status = await worker.fetch(new Request(origin + '/api/pay/status'), env, {});
  assert.equal((await status.json()).provider, 'waffo');
  const plan = await (await worker.fetch(new Request(origin + '/api/pay/plan'), env, {})).json();
  assert.deepEqual(plan.tiers.map(tier => [tier.price, tier.credits]), [[9.9, 1000], [19.9, 2500]]);
  assert.equal((await worker.fetch(new Request(origin + eventPath), env, {})).status, 405);
  assert.equal(await (await worker.fetch(new Request(origin + '/fixture.txt'), env, {})).text(), 'fixture asset');
  assert.equal(rows.length, 0);
  assert.deepEqual(siteConfig.runtimePrivacy, { analytics: 'aggregate', requiresConsent: false });
  assert.deepEqual(siteConfig.analyticsTags, {
    ga4: 'G-LH2L9NMR5P', clarity: '100wu07uyyi', gtm: 'GTM-TKCXFTLV',
    plausible: { src: 'https://plausible.shipsolo.io/js/script.js', domain: 'pdf-to-audiobook.com' },
  });
});
