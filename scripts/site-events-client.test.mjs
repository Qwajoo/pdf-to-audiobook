import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import { webcrypto } from 'node:crypto';
import ts from 'typescript';

const read = path => readFileSync(path, 'utf8');
const config = JSON.parse(read('lib/site-config.json'));
const compiled = new Map();

// Execute the repository's actual client modules with a fresh browser, clock
// queue and transport for each fixture. No network or persistent storage.
function browser({ mode = 'aggregate', production = false, webdriver = false,
  referrer = '', search = '', navigation = 'navigate', signals = {},
  build, marker, beacon = true, firstPartyOnly = false } = {}) {
  const requests = [];
  const scripts = [];
  const timers = [];
  const listeners = new Map();
  const storage = new Map();
  const vendor = [];
  const location = new URL('https://fixture.invalid/' + search);
  const add = (name, fn) => {
    if (!listeners.has(name)) listeners.set(name, []);
    listeners.get(name).push(fn);
  };
  const fire = (name, detail) => {
    for (const fn of listeners.get(name) || []) fn({ type: name, detail });
  };
  const document = {
    referrer, readyState: 'complete', documentElement: {},
    addEventListener() {},
    querySelector: () => null,
    querySelectorAll: selector => selector === 'meta[name="shipsite-version"]' && marker ? [{ content: marker }] : [],
    createElement: () => ({ setAttribute(key, value) { this[key] = value; }, getAttribute(key) { return this[key]; } }),
    head: { querySelectorAll: () => scripts, appendChild: script => scripts.push(script) },
  };
  const navigator = {
    webdriver, ...signals,
    sendBeacon(url, body) {
      if (!beacon) return false;
      requests.push({ url, body, method: 'POST' });
      return true;
    },
  };
  const window = {
    location, document, navigator,
    performance: { getEntriesByType: () => [{ type: navigation }] },
    addEventListener: add, removeEventListener() {},
    dispatchEvent: event => fire(event.type, event.detail),
    setTimeout: fn => timers.push(fn),
    fetch(url, init) {
      requests.push({ url, ...init });
      return Promise.resolve({ ok: true, redirected: false, body: null });
    },
    gtag: (...args) => vendor.push(args), plausible: (...args) => vendor.push(args),
    clarity: (...args) => vendor.push(args),
  };
  const context = createContext({
    window, document, navigator, location, URL, URLSearchParams, Blob, Event,
    crypto: webcrypto, performance: window.performance,
    process: { env: { NEXT_PUBLIC_BUILD_ENV: production ? 'production' : 'preview', NEXT_PUBLIC_SHIPSITE_VERSION_ID: build } },
    sessionStorage: {
      getItem: k => storage.get(k) ?? null,
      setItem: (k, v) => storage.set(k, v),
      removeItem: k => storage.delete(k),
    },
    MutationObserver: class { observe() {} },
    setTimeout: window.setTimeout, clearTimeout() {},
    requestAnimationFrame: fn => timers.push(fn),
  });
  const modules = {
    react: { useEffect: fn => fn() },
    'next/navigation': { usePathname: () => location.pathname },
    '../lib/shipsite-steps': { TOOL_FRAME: '[data-operation]' },
    '../lib/shipsite-file-check': { installFileChecks() {} },
    './site-config.json': { __esModule: true, default: { ...config, firstPartyOnly, runtimePrivacy: { analytics: mode, requiresConsent: mode === 'session' } } },
  };
  function load(path) {
    if (!compiled.has(path)) compiled.set(path, ts.transpileModule(read(path), {
      fileName: path,
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
    }).outputText);
    const exports = {};
    runInContext('(function(exports, require) {\n' + compiled.get(path) + '\n})', context)(exports, id => {
      assert.ok(Object.hasOwn(modules, id), 'Unexpected fixture import: ' + id);
      return modules[id];
    });
    return exports;
  }
  modules['./site-config'] = modules['@/lib/site-config'] = load('lib/site-config.ts');
  modules['./shipsite-measure-mode'] = modules['../lib/shipsite-measure-mode'] = load('lib/shipsite-measure-mode.js');
  modules['./shipsite-funnel'] = modules['../lib/shipsite-funnel'] = load('lib/shipsite-funnel.js');
  const events = load('lib/shipsite-events.ts');
  modules['../lib/shipsite-events'] = modules['@/lib/shipsite-events'] = events;
  modules['@/lib/shipsite-measure-mode'] = modules['./shipsite-measure-mode'];
  const { SiteEvents } = load('components/SiteEvents.tsx');
  const { AnalyticsTags } = load('components/AnalyticsTags.tsx');
  function flush() {
    let limit = 100;
    while (timers.length) {
      assert.ok(--limit > 0, 'Unexpected recurring timer');
      timers.shift()();
    }
  }
  async function rows() {
    flush();
    return Promise.all(requests.map(async request => {
      assert.equal(request.url, '/api/_site/events');
      assert.equal(request.method, 'POST');
      return JSON.parse(typeof request.body === 'string' ? request.body : await request.body.text());
    }));
  }
  return { events, window, navigator, location, scripts, storage, vendor, fire, rows, requests, flush, mount: SiteEvents, tags: AnalyticsTags };
}

test('the root layout mounts the existing silent watcher once without changing page ownership', () => {
  const layout = read('app/layout.tsx');
  assert.equal((layout.match(/<SiteEvents\s*\/>/g) || []).length, 1);
  assert.match(layout, /\{children\}/);
  assert.doesNotMatch(layout, /\b(?:pageView|track)\s*\(/);
  assert.equal(config.runtimePrivacy.analytics, 'aggregate');
  assert.equal(config.runtimePrivacy.requiresConsent, false);
  assert.equal(config.routes.find(route => route.path === '/').canonical, '/');
  const home = JSON.parse(read('content/home.json'));
  assert.equal(home.h1, 'PDF to Audiobook Converter');
  assert.equal(home.title, 'PDF to Audiobook Converter — Free Preview & MP3/M4B');
  assert.equal(home.ctas[1].href, '/pricing/');
});

test('duplicate watcher mounts produce one anonymous page view, with navigation counted separately', async () => {
  const b = browser({ production: true });
  b.mount(); b.mount(); b.flush(); b.mount();
  assert.equal(b.window.__shipsiteKit, true);
  assert.deepEqual(await b.rows(), [{ name: 'page_view', path: '/', props: { entrance: true }, sid: '' }]);
  b.location.pathname = '/pricing/'; b.mount();
  b.location.pathname = '/'; b.mount();
  const rows = await b.rows();
  assert.deepEqual(rows.map(row => row.path), ['/', '/pricing/', '/']);
  assert.ok(rows.slice(1).every(row => !row.props.entrance));
  assert.equal(b.storage.size, 0);
});

test('automation marks every eligible event, including fallback transport, without vendor calls', async () => {
  for (const firstPartyOnly of [false, true]) {
    const b = browser({ production: true, webdriver: true, beacon: false, firstPartyOnly });
    b.mount(); b.tags();
    b.events.track('task_start', { probe: false, user_id: 'private' });
    b.events.trackSeen('task_complete', {}, true);
    b.events.trackFunnel('cta_click', { offer_id: 'pack-1000', moment: 'limit' });
    b.events.track('export', { format: 'mp3' });
    const rows = await b.rows();
    assert.deepEqual(rows.map(row => row.name).sort(), ['cta_click', 'export', 'page_view', 'task_complete', 'task_start']);
    assert.ok(rows.every(row => row.props.probe === 1 && row.sid === ''));
    assert.ok(b.window.__shipsiteEvents.every(row => row.props.probe === 1));
    assert.ok(b.requests.every(request => request.keepalive === true));
    assert.equal(b.vendor.length, 0);
    assert.equal(b.scripts.length, 0);
  }
});

test('preview traffic is synthetic even without webdriver', async () => {
  const b = browser();
  b.mount(); b.tags(); b.events.track('task_error', { reason: 'unsupported_format' });
  const rows = await b.rows();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(row => row.props.probe === 1));
  assert.equal(b.scripts.length, 0);
  assert.equal(b.vendor.length, 0);
});

test('denial, none, DNT and GPC suppress collection, queued sends and vendor initialization', async () => {
  for (const options of [{ mode: 'none' }, { mode: 'session' }, { signals: { doNotTrack: '1' } }, { signals: { doNotTrack: 'yes' } }, { signals: { globalPrivacyControl: true } }, { signals: { msDoNotTrack: '1' } }, { denied: true }]) {
    const b = browser({ production: true, ...options });
    if (options.denied) b.fire('shipsite:analytics-consent', false);
    b.mount(); b.tags();
    b.events.track('task_start'); b.events.trackSeen('export');
    b.events.trackFunnel('cta_click', { moment: 'page' });
    assert.deepEqual(await b.rows(), []);
    assert.equal(b.window.__shipsiteEvents, undefined);
    assert.equal(b.window.__shipsiteViewPath, undefined);
    assert.equal(b.storage.size, 0);
    assert.equal(b.scripts.length, 0);
    assert.equal(b.vendor.length, 0);
  }
  const b = browser({ production: true });
  b.mount(); b.events.trackSeen('task_start');
  b.navigator.globalPrivacyControl = true;
  assert.deepEqual(await b.rows(), []);
  assert.equal(b.window.__shipsiteEvents, undefined);
});

test('session consent starts one view; withdrawal discards pending events and session identifiers', async () => {
  const b = browser({ mode: 'session', production: true });
  b.mount(); b.tags(); b.events.trackSeen('task_start');
  assert.deepEqual(await b.rows(), []);
  b.fire('shipsite:analytics-consent', true);
  b.mount();
  b.events.track('task_start', { attempt_id: 'caller-supplied', user_id: 'private' });
  b.events.trackSeen('export');
  b.fire('shipsite:analytics-consent', false);
  b.events.track('task_complete');
  const rows = await b.rows();
  assert.deepEqual(rows.map(row => row.name), ['page_view', 'task_start']);
  assert.match(rows[0].sid, /^[0-9a-f]{16}$/);
  assert.equal(rows[0].sid, rows[1].sid);
  assert.match(rows[1].props.attempt_id, /^[0-9a-f]{16}$/);
  assert.equal(rows[1].props.user_id, undefined);
  assert.equal(b.storage.size, 0);
});

test('only short campaign labels and a Shipsite placement survive an external entrance', async () => {
  const b = browser({ production: true, referrer: 'https://news.example/story?email=private', search: '?utm_source=ChatGPT.com&utm_medium=Referral&utm_campaign=Spring-2027&utm_content=bl_0123abcd-abc&utm_term=private&uid=private&site_version_id=ver_forged' });
  b.mount();
  const [row] = await b.rows();
  assert.equal(row.path, '/');
  assert.deepEqual(row.props, { entrance: true, utm_source: 'chatgpt.com', utm_medium: 'referral', utm_campaign: 'spring-2027', utm_content: 'bl_0123abcd-abc' });
  assert.doesNotMatch(JSON.stringify(row), /private|https:|ver_forged|\?/);
  b.location.pathname = '/about/'; b.mount();
  assert.deepEqual((await b.rows())[1].props, {});
});

test('internal entries, reloads, history restores and invalid referrers have no campaign attribution', async () => {
  for (const options of [{ referrer: 'https://fixture.invalid/pricing/' }, { referrer: 'https://www.fixture.invalid/' }, { navigation: 'reload' }, { navigation: 'back_forward' }, { referrer: 'not a URL' }, { referrer: 'javascript:void(0)' }]) {
    const b = browser({ production: true, search: '?utm_source=partner&utm_campaign=spring', ...options });
    b.mount();
    assert.deepEqual((await b.rows())[0].props, {});
  }
});

test('malformed, duplicate, sensitive and identifier-shaped campaign values are dropped', async () => {
  for (const value of ['a@b.example', 'https://example.invalid/path', 'foo?token=secret', 'user_12345', 'session-abc', '123456789', '0123456789abcdef', 'a'.repeat(41), 'x y', 'a..b', '192.168.1.1']) {
    const b = browser({ production: true, referrer: 'https://outside.example/', search: '?utm_source=partner&utm_campaign=' + encodeURIComponent(value) + '&utm_content=ordinary-text' });
    b.mount();
    assert.deepEqual((await b.rows())[0].props, { entrance: true, utm_source: 'partner' });
  }
  const b = browser({ production: true, search: '?utm_source=one&utm_source=two&utm_campaign=spring&utm_content=bl_0123abcd-abc' });
  b.mount();
  assert.deepEqual((await b.rows())[0].props, { entrance: true });
});

test('server-only event names and browser settlement, identity, URL and build claims never leave the helper', async () => {
  const b = browser({ production: true, marker: 'ver_browser' });
  for (const name of ['trial_task', 'purchase', 'refund', 'paid_task', 'checkout_started', 'checkout_start', 'checkout_completed', 'checkout_expired', 'payment_failed', 'checkout_error']) {
    b.events.track(name); b.events.trackSeen(name); b.events.trackFunnel(name, {});
  }
  b.events.track('task_complete', { site_version_id: 'ver_browser', build: 'ver_fake', userId: 'private', email: 'a@b.example', sid: 'private', attempt_id: 'private', ref: '1111222233334444', access: 'paid', outcome: 'ok', cost_micros: 1200, hit: 1, allowance: 2, covered_from: '2026-01-01', url: 'https://private.example/', utm_source: 'fake', entrance: true });
  assert.deepEqual(await b.rows(), [{ name: 'task_complete', path: '/', props: {}, sid: '' }]);
  assert.equal(b.window.__shipsiteEvents.length, 1);
  assert.doesNotMatch(JSON.stringify(b.vendor), /private|ver_browser|ver_fake|cost_micros/);
});

test('compiled rendering marker is optional, first-party only and suppressed on conflicting HTML', async () => {
  for (const marker of ['ver_deployed', 'ver_conflict']) {
    const b = browser({ production: true, build: 'ver_deployed', marker });
    b.events.track('export', { format: 'mp3', site_version_id: 'ver_forged' });
    const [row] = await b.rows();
    assert.equal(row.props.site_version_id, marker === 'ver_deployed' ? 'ver_deployed' : undefined);
    assert.doesNotMatch(JSON.stringify(b.vendor), /site_version_id|ver_/);
    assert.ok(b.vendor.length > 0);
  }
});

test('the configured production tag loaders stay deduplicated', () => {
  const b = browser({ production: true });
  b.tags(); b.tags();
  assert.deepEqual(b.scripts.map(script => script.src).sort(), [
    'https://www.googletagmanager.com/gtag/js?id=' + config.analyticsTags.ga4,
    'https://www.clarity.ms/tag/' + config.analyticsTags.clarity,
    'https://www.googletagmanager.com/gtm.js?id=' + config.analyticsTags.gtm,
    config.analyticsTags.plausible.src,
  ].sort());
  assert.equal(b.scripts.find(script => script.src === config.analyticsTags.plausible.src)['data-domain'], 'pdf-to-audiobook.com');
});
