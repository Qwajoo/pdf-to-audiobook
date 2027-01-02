import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { DatabaseSync } from 'node:sqlite';

// Exercise the real Worker and delegated handlers without a provider or remote DB.
const provider = 'data:text/javascript,' + encodeURIComponent(`
  export class WaffoPancake { constructor() { throw new Error('unexpected provider call'); } }
  export function verifyWebhook() { throw new Error('unexpected webhook'); }
`);
register('data:text/javascript,' + encodeURIComponent(`
  export async function resolve(specifier, context, nextResolve) {
    if (specifier === '@waffo/pancake-ts') return { url: ${JSON.stringify(provider)}, shortCircuit: true };
    return nextResolve(specifier, context);
  }
`));
const { default: worker } = await import('../worker.mjs');
const { handleSiteApi, plansPayload } = await import('../backend/pay-credits.mjs');
const { recordServerEvent } = await import('../backend/events.mjs');

const origin = 'https://prj-00eda486-0b1-pdf-to-audioboo.shipsite-preview.dev';
const project = 'prj_00eda486-0b1';
const eventRoute = '/api/_site/events';
const cookie = 'fixture-buyer';
const buyer = 'guest:' + createHash('sha256').update(cookie).digest('hex');
const version = 'ver_trial-fixture';

function fixture(t, withPack = false) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  for (const migration of ['0001_initial', '0002_contact_payload', '0003_shipsite_events']) {
    db.exec(readFileSync(new URL(`../migrations/${migration}.sql`, import.meta.url), 'utf8'));
  }
  if (withPack) {
    db.prepare('INSERT INTO credit_accounts (buyer_key, balance) VALUES (?, 1000)').run(buyer);
    db.prepare(`INSERT INTO credit_ledger (id, buyer_key, order_ref, tier_id, credits_total, credits_remaining)
      VALUES ('fixture-ledger', ?, 'fixture-order', 'pack-1000', 1000, 1000)`).run(buyer);
  }
  const DB = {
    prepare(sql) {
      let args = [];
      return {
        bind(...values) { args = values; return this; },
        async first() { return db.prepare(sql).get(...args) ?? null; },
        async all() { return { results: db.prepare(sql).all(...args) }; },
        async run() { return { success: true, meta: { changes: db.prepare(sql).run(...args).changes } }; },
      };
    },
    async batch(statements) {
      const results = [];
      db.exec('BEGIN');
      try {
        for (const statement of statements) results.push(await statement.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const env = {
    DB, SHIPSITE_PROJECT_ID: project, SHIPSITE_ENVIRONMENT: 'preview',
    NEXT_PUBLIC_SITE_URL: origin, SHIPSITE_EVENT_VERSION: version,
    ASSETS: { async fetch() { throw new Error('unexpected asset fallback'); } },
  };
  const request = (path, body, headers = {}) => new Request(origin + path, {
    method: 'POST',
    headers: { origin, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', cookie: `p2a_buyer=${cookie}`, ...headers },
    body: JSON.stringify(body),
  });
  const post = (path, body, headers) => worker.fetch(request(path, body, headers), env, {});
  const events = () => db.prepare('SELECT * FROM shipsite_events ORDER BY rowid').all();
  const assertNoReceipts = () => {
    assert.equal(db.prepare("SELECT count(*) AS n FROM shipsite_events WHERE name = 'trial_task'").get().n, 0);
  };
  return { db, env, post, request, events, assertNoReceipts };
}

// These are deliberately untrusted browser claims, not a settlement fixture.
const claims = {
  stableJobId: 'fixture-device-job', account: 'fixture-account', access: 'free',
  outcome: 'ok', cost_micros: 123, allowance: 2, hit: 1,
  covered_from: '2020-01-01T00:00:00.000Z', site_version_id: 'ver_forged',
  settled: true, usable: true, lane: 'device',
};
const report = (name, props = {}) => ({ name, path: '/?private=discard', sid: '0123456789abcdef', props: { ...claims, ...props } });

test('free device completion remains anonymous browser telemetry, not a settled job', async t => {
  const { post, events, assertNoReceipts } = fixture(t);
  const response = await post(eventRoute, [report('task_complete'), report('tool_job', { next: 'download' })]);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).accepted, 2);
  const rows = events();
  assert.deepEqual(rows.map(row => row.name), ['task_complete', 'tool_job']);
  assert.deepEqual(JSON.parse(rows[0].props), { site_version_id: version });
  assert.deepEqual(JSON.parse(rows[1].props), { outcome: 'ok', lane: 'device', next: 'download', site_version_id: version });
  for (const row of rows) {
    assert.match(row.id, /^evt_[0-9a-f]{16}$/);
    assert.equal(row.sid, '');
    assert.equal(row.path, '/');
  }
  assertNoReceipts();
});

test('paid pack consumption and debit replay preserve accounting but cannot prove delivery', async t => {
  const { db, env, post, assertNoReceipts } = fixture(t, true);
  assert.deepEqual(plansPayload(env).plans.map(p => [p.id, p.priceUsd, p.credits, p.entitlements.maxCharsPerCredit]), [
    ['pack-1000', 9.9, 1000, 1000], ['pack-2500', 19.9, 2500, 1000],
  ]);
  const body = { chars: 1001, reason: 'export', reference: 'fixture-debit', ...claims, access: 'paid' };
  const debit = await post('/api/credits/consume', body);
  assert.equal(debit.status, 200);
  assert.deepEqual(await debit.json(), { ok: true, consumed: 2, balance: 998, remaining: 998, characters: 1001 });
  assertNoReceipts();
  const replay = await post('/api/credits/consume', body);
  assert.equal(replay.status, 200);
  assert.deepEqual(await replay.json(), { ok: true, consumed: 2, balance: 998, duplicate: true });
  assert.equal(db.prepare('SELECT balance FROM credit_accounts').get().balance, 998);
  assert.equal(db.prepare('SELECT credits_remaining FROM credit_ledger').get().credits_remaining, 998);
  assert.equal(db.prepare('SELECT count(*) AS n FROM credit_usage').get().n, 1);
  for (let i = 0; i < 2; i++) {
    const result = await post(eventRoute, report('tool_job', { access: 'paid', reference: body.reference, next: 'download' }));
    assert.equal(result.status, 200);
  }
  assertNoReceipts();
});

test('an insufficient balance is not a failed settlement; failure after a debit is still device-only', async t => {
  const { db, post, events, assertNoReceipts } = fixture(t, true);
  const refused = await post('/api/credits/consume', { chars: 1000001, reason: 'export' });
  assert.equal(refused.status, 402);
  assert.equal(db.prepare('SELECT count(*) AS n FROM credit_usage').get().n, 0);
  assertNoReceipts();
  // This is the existing ToolClient request shape: no logical job reference.
  const debit = await post('/api/credits/consume', { chars: 1, reason: 'export' });
  assert.equal(debit.status, 200);
  assert.equal((await debit.json()).consumed, 1);
  const failure = await post(eventRoute, report('task_error', { access: 'paid', outcome: 'error', reason: 'export_failed' }));
  assert.equal(failure.status, 200);
  assert.deepEqual(events().map(row => row.name), ['task_error']);
  assert.deepEqual(JSON.parse(events()[0].props), { reason: 'export_failed', site_version_id: version });
  assert.equal(db.prepare('SELECT balance FROM credit_accounts').get().balance, 999);
  assertNoReceipts();
});

test('browser receipt claims fail atomically on both dispatch paths, even with a matching debit reference', async t => {
  const { env, post, request, events } = fixture(t, true);
  const debit = await post('/api/credits/consume', { chars: 1, reference: 'fixture-debit', reason: 'export' });
  assert.equal(debit.status, 200);
  for (const props of [{}, { access: 'paid' }, { outcome: 'error' }, { owner: true }, { sample: true }, { probe: 1 }, { test: true }, { consent: false }]) {
    const forged = report('trial_task', { reference: 'fixture-debit', ...props });
    const batch = { events: [report('task_complete'), forged] };
    assert.equal((await post(eventRoute, batch)).status, 400);
    assert.equal((await handleSiteApi(request(eventRoute, forged), env, {})).status, 400);
  }
  await assert.rejects(recordServerEvent(env, 'trial_task', claims), /trial_task_settlement_required/);
  assert.equal(events().length, 0);
});

test('opt-out suppresses browser reports without changing credit consumption', async t => {
  const { db, post, events } = fixture(t, true);
  for (const headers of [{ dnt: '1' }, { 'sec-gpc': '1' }]) {
    const response = await post(eventRoute, report('task_complete'), headers);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).accepted, 0);
  }
  const response = await post('/api/credits/consume', { chars: 1, reason: 'export' }, { 'sec-gpc': '1' });
  assert.equal(response.status, 200);
  assert.equal(db.prepare('SELECT balance FROM credit_accounts').get().balance, 999);
  assert.equal(events().length, 0);
});
