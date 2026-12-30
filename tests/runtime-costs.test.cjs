const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const { test } = require('node:test');
const ts = require('typescript');

function load(file, imports = {}, globals = {}) {
  const code = ts.transpileModule(
    fs.readFileSync(path.join(__dirname, '..', file), 'utf8'),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        jsx: ts.JsxEmit.ReactJSX,
      },
    },
  ).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    process: { env: {} },
    console: { error() {} },
    require(name) {
      if (name === '@/lib/ga') return imports[name] || { event() {} };
      if (name === '@/lib/unlock') return require('./unlock-helper.cjs');
      if (!(name in imports)) throw Error(`Unexpected import ${name}`);
      return imports[name];
    },
    ...globals,
  });
  return module.exports;
}
function response() {
  return {
    statusCode: 0,
    headers: {},
    setHeader(key, value) {
      this.headers[key] = value;
    },
    status(n) {
      this.statusCode = n;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}
function generation({
  fails = false,
  reservationError = false,
  failedWatermark = false,
  outputs,
  env = {},
  oldSchema = false,
  isPaid = false,
} = {}) {
  let held = false,
    modelCalls = 0,
    refunded = 0,
    completed = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const service = {
    from(table) {
      assert.equal(table, 'avatar_unlocks');
      return {
        select(column, options) {
          assert.equal(column, 'second_of');
          assert.equal(options.head, true);
          return {
            limit() {
              return { error: oldSchema };
            },
          };
        },
      };
    },
    rpc: async (name, args) => {
      if (name === 'reserve_avatar_generation') {
        if (reservationError) return { error: Error('migration missing') };
        if (held) return { data: { status: 'busy' } };
        held = true;
        return {
          data: { status: 'reserved', id: randomUUID(), isPaid },
        };
      }
      if (args.p_success) completed++;
      else {
        refunded++;
        held = false;
      }
      return { data: { status: args.p_success ? 'completed' : 'failed' } };
    },
  };
  const inputs = [];
  const { default: handler } = load(
    'src/pages/api/ai/generate-avatar.ts',
    {
      crypto: { randomUUID },
      '@/lib/gemini': {
        generateAvatar: async (mode, input, tier, ...extra) => {
          inputs.push({ mode, input, extra });
          assert.equal(tier, isPaid ? 'paid' : 'free');
          const i = modelCalls++;
          await gate;
          if (fails || outputs?.[i] === null)
            throw Error('upstream unavailable');
          return {
            image: outputs?.[i] || 'mock-image',
            generation: {
              mode,
              model: 'gemini-3.1-flash-lite-image',
              fallback: false,
              elapsedMs: 6123,
            },
          };
        },
      },
      '@/lib/supabase/server': {
        createClient: () => ({
          auth: { getUser: async () => ({ data: { user: { id: 'user' } } }) },
        }),
        createServiceClient: () => service,
        base64ToBuffer: (image) => image,
        uploadImageToStorage: async () => 'user/test.jpg',
      },
      '@/lib/date': { FREE_DAILY_LIMIT: 1 },
      '@/lib/watermark': {
        addWatermark: async (image) =>
          failedWatermark ? image : `${image}-watermarked`,
      },
    },
    { process: { env } },
  );
  const request = () => ({
    method: 'POST',
    headers: { 'idempotency-key': randomUUID() },
    body: { mode: 'text2avatar', description: 'offline test' },
  });
  return {
    handler,
    request,
    release,
    inputs,
    stats: () => ({ modelCalls, refunded, completed }),
  };
}
test('parallel API requests start only one model call after a successful reservation', async () => {
  const g = generation(),
    one = response(),
    two = response();
  const requests = Promise.all([
    g.handler(g.request(), one),
    g.handler(g.request(), two),
  ]);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(g.stats().modelCalls, 1);
  g.release();
  await requests;
  assert.deepEqual([one.statusCode, two.statusCode].sort(), [200, 409]);
  assert.deepEqual(g.stats(), { modelCalls: 1, completed: 1, refunded: 0 });
});
test('upstream failure refunds the reservation and missing migration never starts a model call', async () => {
  const failing = generation({ fails: true }),
    failed = response();
  failing.release();
  await failing.handler(failing.request(), failed);
  assert.equal(failed.statusCode, 500);
  assert.equal(failing.stats().refunded, 1);
  const missing = generation({ reservationError: true }),
    blocked = response();
  await missing.handler(missing.request(), blocked);
  assert.equal(blocked.statusCode, 503);
  assert.equal(missing.stats().modelCalls, 0);
});
test('generation response identifies the entitlement actually used for this image', async () => {
  for (const isPaid of [false, true]) {
    const g = generation({ isPaid });
    const res = response();
    g.release();
    await g.handler(g.request(), res);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.isPaid, isPaid);
    assert.equal(res.body.generation.mode, 'text2avatar');
    assert.equal(res.body.generation.model, 'gemini-3.1-flash-lite-image');
    assert.equal(res.body.generation.fallback, false);
    assert.equal(res.body.generation.elapsedMs, 6123);
    assert.equal(
      res.body.image,
      isPaid ? 'mock-image' : 'mock-image-watermarked',
    );
  }
});

// Exercise the page's real event handlers with local state and mocked I/O.
// The balance refresh runs between the API result and the next render.
function generationPage({
  isPaid,
  before,
  after,
  refreshFails = false,
  responses = [],
  user = { id: 'test-user' },
  storage,
}) {
  const events = [];
  const effects = [];
  const studio = load('src/lib/studio.ts', {}, { sessionStorage: storage });
  const React = require('react');
  const translation = { useTranslation: () => ({ t: (key) => key }) };
  const Result = load('src/components/AIGenerator/GeneratedResult.tsx', {
    './ResultPreview': { default: () => null },
    '@/styles/Result.module.css': { default: {} },
    '@/components/Studio/ExportPanel': { default: () => null },
    '@/components/Studio/ResultOffers': { default: () => null },
    '@/components/TeamLink': { default: () => null },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next-i18next': translation,
  }).default;
  const state = [];
  let cursor = 0,
    usage = before,
    downloads = 0;
  const saved = [];
  const imports = {
    '@/lib/studio': studio,
    '@/lib/avatar-models': load('src/lib/avatar-models.ts'),
    '@/lib/ga': { event: (e) => events.push(e) },
    '@/lib/checkout': {},
    '@/components/Studio/PhotoStart': { GuideLinks: () => null },
    react: {
      ...React,
      useState(initial) {
        const index = cursor++;
        if (!(index in state))
          state[index] = typeof initial === 'function' ? initial() : initial;
        return [
          state[index],
          (value) => {
            state[index] =
              typeof value === 'function' ? value(state[index]) : value;
          },
        ];
      },
      useEffect(effect) {
        effects.push(effect);
      },
      useMemo: (factory) => factory(),
    },
    'react/jsx-runtime': require('react/jsx-runtime'),
    'next/router': {
      useRouter: () => ({ isReady: true, locale: 'en', query: {} }),
    },
    'next-i18next': translation,
    'next-i18next/serverSideTranslations': {
      serverSideTranslations: async () => ({}),
    },
    'react-hot-toast': {
      default: { success() {}, error() {} },
      Toaster: 'Toaster',
    },
    'next/dynamic': { default: () => 'LazyComponent' },
    '@/contexts/AuthContext': {
      useAuth: () => ({ user, isLoading: false }),
    },
    '@/hooks/useAIUsage': {
      useAIUsage: () => ({
        usageState: usage,
        checkUsage: async () => {},
        incrementUsage: async () => {
          if (refreshFails) throw new Error('Balance unavailable');
          usage = after;
        },
      }),
    },
    '@/components/AIGenerator/GeneratedResult': { default: Result },
  };
  for (const name of [
    'next/head',
    'next/legacy/image',
    '@/components/Header',
    '@/components/Footer',
    '@/components/AIGenerator/ModeSelector',
    '@/components/AIGenerator/ImageUploader',
    '@/components/AIGenerator/TextInput',
    '@/components/AIGenerator/GeneratingStatus',
    '@/components/AIGenerator/DownloadUpgradePrompt',
    '@/components/AIGenerator/DailyLimitBanner',
    '@/components/ProductHuntBanner',
  ])
    imports[name] = { default: name.split('/').pop() };
  const requests = [];
  const Page = load('src/pages/ai-generator.tsx', imports, {
    crypto: { randomUUID },
    window: { location: { search: '' } },
    URLSearchParams,
    fetch: async (url, init) => {
      assert.equal(url, '/api/ai/generate-avatar');
      requests.push(JSON.parse(init.body));
      if (responses.length) {
        const data = responses.shift();
        return {
          status: data.status || (data.success ? 200 : 500),
          json: async () => data,
        };
      }
      return {
        status: 200,
        json: async () => ({
          success: true,
          image: 'data:image/png;base64,b2ZmbGluZQ==',
          isPaid,
        }),
      };
    },
    document: {
      getElementById: () => null,
      createElement: () => ({
        click() {
          downloads++;
          saved.push(this.href);
        },
      }),
      body: { appendChild() {}, removeChild() {} },
    },
  }).default;
  function elements(node) {
    if (Array.isArray(node)) return node.flatMap(elements);
    if (!node || typeof node !== 'object') return [];
    return [node, ...elements(node.props?.children)];
  }
  function render() {
    cursor = 0;
    effects.length = 0;
    return Page({});
  }
  function find(tree, type) {
    return elements(tree).find((node) => node.type === type);
  }
  return {
    Result,
    render,
    find,
    requests,
    events,
    studio,
    applyExample() {
      elements(render())
        .find((node) => node.props?.onApplyPrompt)
        .props.onApplyPrompt('test preset');
    },
    restore() {
      render();
      effects[0]();
    },
    button: (key) =>
      elements(render()).find(
        (node) => node.type === 'button' && node.props.children === key,
      ),
    async generate() {
      find(render(), 'ModeSelector').props.onModeChange('text2avatar');
      find(render(), 'TextInput').props.onChange('Offline regression test');
      const button = elements(render()).find(
        (node) =>
          node.type === 'button' && node.props.children === 'ai.generate',
      );
      assert.ok(button, 'generation action exists');
      await button.props.onClick();
      return find(render(), Result);
    },
    downloads: () => downloads,
    saved,
  };
}

test('last credit keeps its image paid after balance refresh and bypasses the upgrade prompt', async () => {
  const page = generationPage({
    isPaid: true,
    before: {
      remaining: 1,
      total: 1,
      freeRemaining: 0,
      paidCredits: 1,
      isUnlimited: false,
    },
    after: {
      remaining: 0,
      total: 1,
      freeRemaining: 0,
      paidCredits: 0,
      isUnlimited: false,
    },
  });
  const result = await page.generate();
  assert.equal(result.props.isPaidGeneration, true);
  const html = require('react-dom/server').renderToString(
    require('react').createElement(page.Result, result.props),
  );
  assert.doesNotMatch(html, /ai\.watermarkHint|ai\.tryAgain/);
  result.props.onDownload();
  assert.equal(page.downloads(), 1);
  assert.equal(
    page.find(page.render(), 'DownloadUpgradePrompt').props.isOpen,
    false,
  );
  result.props.onReset();
  assert.equal(page.find(page.render(), page.Result), undefined);
});

test('a free image retains the watermark hint and download prompt even when credits remain', async () => {
  const page = generationPage({
    isPaid: false,
    before: {
      remaining: 2,
      total: 1,
      freeRemaining: 1,
      paidCredits: 1,
      isUnlimited: false,
    },
    after: {
      remaining: 1,
      total: 1,
      freeRemaining: 0,
      paidCredits: 1,
      isUnlimited: false,
    },
  });
  const result = await page.generate();
  assert.equal(result.props.isPaidGeneration, false);
  const html = require('react-dom/server').renderToString(
    require('react').createElement(page.Result, result.props),
  );
  assert.match(html, /ai\.watermarkHint/);
  result.props.onDownload();
  assert.equal(page.downloads(), 0);
  assert.equal(
    page.find(page.render(), 'DownloadUpgradePrompt').props.isOpen,
    true,
  );
});

test('one account request returns session, subscription, credits and daily usage after validated authentication', async () => {
  let authCalls = 0,
    accountCalls = 0;
  const { default: handler } = load('src/pages/api/auth/session.ts', {
    '@/lib/supabase/server': {
      createClient: () => ({
        auth: {
          getUser: async () => {
            authCalls++;
            return { data: { user: { id: 'u' } } };
          },
        },
      }),
    },
    '@/lib/account': {
      getAccountState: async (_client, user) => {
        accountCalls++;
        return {
          user,
          subscription: null,
          credits: 2,
          usage: { remaining: 3 },
        };
      },
    },
    '@/types/account': {
      EMPTY_ACCOUNT: {
        user: null,
        subscription: null,
        credits: 0,
        usage: null,
      },
    },
  });
  const res = response();
  await handler({ method: 'GET' }, res);
  assert.equal(authCalls, 1);
  assert.equal(accountCalls, 1);
  assert.equal(res.body.usage.remaining, 3);
  assert.equal(res.headers['Cache-Control'], 'private, no-store');
});
test('anonymous account requests do not query subscription, credits or usage', async () => {
  const empty = { user: null, subscription: null, credits: 0, usage: null };
  const { default: handler } = load('src/pages/api/auth/session.ts', {
    '@/lib/supabase/server': {
      createClient: () => ({
        auth: {
          getUser: async () => ({
            data: { user: null },
            error: { name: 'AuthSessionMissingError' },
          }),
        },
      }),
    },
    '@/lib/account': {
      getAccountState: () => {
        throw Error('should not read account');
      },
    },
    '@/types/account': { EMPTY_ACCOUNT: empty },
  });
  const res = response();
  await handler({ method: 'GET' }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body, empty);
});
test('PWA caches public assets on demand and never caches private APIs, navigation or SSR JSON', () => {
  const rules = require('../pwa-cache');
  global.self = { location: { origin: 'https://example.test' } };
  function strategy(path, mode = 'cors') {
    const args = {
      url: new URL(path, 'https://example.test'),
      request: { mode },
    };
    return rules.find((rule) => rule.urlPattern(args))?.handler;
  }
  for (const route of [
    '/api/auth/session',
    '/api/usage/history?limit=10',
    '/api/user/subscription',
    '/_next/data/build/en/account.json',
  ])
    assert.equal(strategy(route), 'NetworkOnly');
  assert.equal(strategy('/zh/account', 'navigate'), 'NetworkOnly');
  assert.equal(
    strategy(
      '/_next/image?url=' +
        encodeURIComponent(
          'https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/sign/generated-avatars/private.jpg?token=x',
        ),
    ),
    'NetworkOnly',
  );
  assert.equal(strategy('/avatar/part/hair/hair-1.svg'), 'CacheFirst');
  assert.equal(
    strategy('/_next/image?url=%2Flogo.gif&w=64&q=75'),
    'CacheFirst',
  );
  assert.equal(
    strategy(
      'https://uclqvnpqvartezdtmgpn.supabase.co/storage/v1/object/sign/generated-avatars/private.jpg?token=secret',
    ),
    undefined,
  );
  delete global.self;
});

test('SSR hydration serves the account and history without a second browser fetch, isolated by user', () => {
  const React = require('react');
  const query = require('@tanstack/react-query');
  const { renderToString } = require('react-dom/server');
  const account = {
    user: { id: 'alice' },
    subscription: null,
    credits: 2,
    usage: { date: '2026-10-30', remaining: 3, total: 1, isUnlimited: false },
  };
  const types = {
    EMPTY_ACCOUNT: { user: null, subscription: null, credits: 0, usage: null },
  };
  const auth = load('src/contexts/AuthContext.tsx', {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    '@tanstack/react-query': query,
    '@/types/account': types,
  });
  const hooks = load('src/hooks/useAccountData.ts', {
    react: React,
    '@tanstack/react-query': query,
    '@/contexts/AuthContext': auth,
  });
  const serverCache = new query.QueryClient();
  serverCache.setQueryData(['accountState'], account);
  serverCache.setQueryData(
    ['usageHistory', 'alice', 10],
    [{ id: 'alice-image' }],
  );
  serverCache.setQueryData(['purchasedPacks', 'alice'], ['design-pack']);
  serverCache.setQueryData(['usageHistory', 'bob', 10], [{ id: 'bob-image' }]);
  const clientCache = new query.QueryClient();
  let snapshot;
  function Probe() {
    const accountData = auth.useAuth();
    const history = hooks.useUsageHistory(10, true);
    const packs = hooks.usePurchasedPacks();
    snapshot = {
      user: accountData.user.id,
      credits: accountData.credits,
      history: history.data,
      packs: packs.data,
    };
    return React.createElement('p', null, 'Account ready');
  }
  const html = renderToString(
    React.createElement(
      query.QueryClientProvider,
      { client: clientCache },
      React.createElement(
        query.HydrationBoundary,
        { state: query.dehydrate(serverCache) },
        React.createElement(
          auth.AuthProvider,
          null,
          React.createElement(Probe),
        ),
      ),
    ),
  );
  assert.match(html, /Account ready/);
  assert.deepEqual(snapshot, {
    user: 'alice',
    credits: 2,
    history: [{ id: 'alice-image' }],
    packs: ['design-pack'],
  });
  clientCache.clear();
  serverCache.clear();
});

test('session refresh preserves all cookie chunks and clears expired cookies in the same request', () => {
  let options;
  const mod = load('src/lib/supabase/server.ts', {
    '@supabase/ssr': {
      createServerClient: (_url, _key, opts) => {
        options = opts;
        return {};
      },
      serializeCookieHeader: require('@supabase/ssr').serializeCookieHeader,
    },
    '@supabase/supabase-js': { createClient: () => ({}) },
  });
  const req = { cookies: { old: 'old-session' } };
  const headers = { 'Set-Cookie': ['other=value; Path=/'] };
  const res = {
    getHeader: (key) => headers[key],
    setHeader: (key, value) => {
      headers[key] = value;
    },
  };
  mod.createClient(req, res);
  options.cookies.setAll([
    {
      name: 'token.0',
      value: 'part-one',
      options: { path: '/', httpOnly: true },
    },
    { name: 'token.1', value: 'part-two', options: { path: '/' } },
    { name: 'old', value: '', options: { maxAge: 0 } },
  ]);
  assert.equal(headers['Set-Cookie'].length, 4);
  assert.match(headers['Set-Cookie'][3], /Max-Age=0/);
  assert.deepEqual(
    Array.from(options.cookies.getAll(), (item) => item.name).sort(),
    ['token.0', 'token.1'],
  );
  assert.equal(headers['Cache-Control'], 'private, no-store');
});

test('quota days use UTC across client, server and database timezones', () => {
  const { getToday } = load('src/lib/date.ts');
  assert.equal(getToday(new Date('2026-10-31T00:15:00+08:00')), '2026-10-30');
  assert.equal(getToday(new Date('2026-10-30T17:15:00-07:00')), '2026-10-31');
});

test('obsolete adjustments and invalid descriptions never start a generation', async () => {
  const g = generation();
  g.release();
  for (const details of [
    { options: { style: 'classic' } },
    { description: '   ' },
    { description: 'x'.repeat(1001) },
    { referenceImage: 'data:image/png;base64,iVBORw0KGgo=' },
    { options: null },
    { options: [] },
    { options: { style: 'invalid' } },
    { options: { outfit: 'hoodie' } },
    { options: { note: 'x'.repeat(161) } },
    { options: { isPaid: 'true' } },
    { options: { framing: ['close'] } },
    {
      referenceImage: 'https://example.com/avatar.png',
      options: { style: 'fine' },
    },
    {
      referenceImage: 'data:image/png;base64,iVBORw0KGgo=',
      options: { note: '  ' },
    },
  ]) {
    const req = g.request(),
      res = response();
    Object.assign(req.body, details);
    await g.handler(req, res);
    assert.equal(res.statusCode, 400);
  }
  assert.equal(g.stats().modelCalls, 0);
});

test('photo generation sends only the original photo to the model and consumes one reservation', async () => {
  const g = generation();
  g.release();
  const req = g.request(),
    res = response();
  req.body = { mode: 'photo2avatar', image: 'data:image/jpeg;base64,YWJj' };
  await g.handler(req, res);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.generation.mode, 'photo2avatar');
  assert.equal(g.inputs[0].input, req.body.image);
  assert.equal(g.inputs[0].extra.length, 0);
  assert.deepEqual(g.stats(), { modelCalls: 1, completed: 1, refunded: 0 });
});
test('photo and text requests contain only one input and reset preserves the draft', async () => {
  const usage = {
    remaining: 5,
    total: 1,
    freeRemaining: 0,
    paidCredits: 5,
    isUnlimited: false,
  };
  const page = generationPage({ isPaid: true, before: usage, after: usage });
  const image = 'data:image/jpeg;base64,YWJj';
  page.find(page.render(), 'ImageUploader').props.onImageSelect(image);
  await page.button('ai.generate').props.onClick();
  assert.deepEqual(page.requests[0], { mode: 'photo2avatar', image });
  const first = page.find(page.render(), page.Result);
  assert.equal(first.props.onRefine, undefined);
  first.props.onReset();
  assert.equal(page.find(page.render(), 'ImageUploader').props.preview, image);
  await page.generate();
  assert.deepEqual(page.requests[1], {
    mode: 'text2avatar',
    description: 'Offline regression test',
  });
});
test('a new generation never inherits download rights from the previous one', async () => {
  const usage = {
    remaining: 2,
    total: 1,
    freeRemaining: 1,
    paidCredits: 1,
    isUnlimited: false,
  };
  const page = generationPage({
    before: usage,
    after: usage,
    responses: [
      { success: true, image: 'original', isPaid: true },
      { success: true, image: 'preview', isPaid: false, offer: 'offer-1' },
    ],
  });
  const first = await page.generate();
  first.props.onDownload();
  first.props.onReset();
  const second = await page.generate();
  assert.equal(second.props.isPaidGeneration, false);
  assert.equal(typeof second.props.onBuy, 'function');
  assert.equal(typeof second.props.onCredits, 'function');
  second.props.onDownload();
  assert.deepEqual(page.saved, ['original', 'preview']);
});

test('a failed watermark refunds the attempt without returning a clean image', async () => {
  const job = generation({ failedWatermark: true });
  const res = response();
  job.release();
  await job.handler(job.request(), res);
  assert.ok(res.statusCode >= 500);
  assert.equal(res.body.image, undefined);
  assert.deepEqual(job.stats(), { modelCalls: 1, refunded: 1, completed: 0 });
});

test('login and 401 preserve the active text only, then restore once without spending a turn', async () => {
  const usage = {
    remaining: 1,
    freeRemaining: 1,
    total: 1,
    isUnlimited: false,
  };
  for (const expired of [false, true]) {
    const rows = new Map();
    const storage = {
      setItem: (k, v) => rows.set(k, v),
      getItem: (k) => rows.get(k),
      removeItem: (k) => rows.delete(k),
    };
    const options = { before: usage, after: usage, storage };
    const page = generationPage({
      ...options,
      user: expired ? { id: 'expired' } : null,
      responses: [{ status: 401 }],
    });
    await page.generate();
    assert.equal(page.requests.length, expired ? 1 : 0);
    assert.equal(
      page.studio.readDraft().description,
      'Offline regression test',
    );
    assert.doesNotMatch(JSON.stringify(page.events), /Offline regression/);
    const returned = generationPage(options);
    returned.restore();
    assert.equal(
      returned.find(returned.render(), 'TextInput').props.value,
      'Offline regression test',
    );
    assert.equal(returned.requests.length, 0);
    assert.equal(rows.size, 0);
    assert.doesNotMatch(JSON.stringify(returned.events), /Offline regression/);
  }
});

test('photo draft survives header sign-in, then switching modes discards stale data', () => {
  const rows = new Map();
  const storage = {
    setItem: (k, v) => rows.set(k, v),
    getItem: (k) => rows.get(k),
    removeItem: (k) => rows.delete(k),
  };
  const page = generationPage({
    before: { remaining: 1 },
    storage,
    user: null,
  });
  const photo = 'data:image/jpeg;base64,YWJj';
  page.find(page.render(), 'ImageUploader').props.onImageSelect(photo);
  page.find(page.render(), 'Header').props.onLoginClick();
  assert.equal(page.studio.readDraft().photo, photo);
  page.find(page.render(), 'ModeSelector').props.onModeChange('text2avatar');
  assert.equal(rows.size, 0);
});

test('generation and download report the model that succeeded without leaking input or output', async () => {
  const usage = { remaining: 1 };
  const page = generationPage({
    before: usage,
    after: usage,
    responses: [
      {
        success: true,
        isPaid: false,
        image: 'private-png',
        offer: 'private-offer',
        generation: {
          mode: 'text2avatar',
          model: 'gemini-2.5-flash-image',
          fallback: true,
          elapsedMs: 1234,
        },
      },
    ],
  });
  const result = await page.generate();
  result.props.onDownload();
  const events = page.events.filter((e) =>
    ['avatar_generated', 'avatar_download'].includes(e.action),
  );
  assert.equal(events.length, 2);
  for (const { params } of events) {
    assert.equal(params.avatar_model, 'gemini-2.5-flash-image');
    assert.equal(params.model_fallback, 'yes');
    assert.equal(params.mode, 'text2avatar');
  }
  assert.equal(events[0].params.generation_ms, 1234);
  assert.doesNotMatch(
    JSON.stringify(page.events),
    /Offline regression|private-/,
  );
});

const firstPng = 'data:image/png;base64,YWJj';
const secondPng = 'data:image/png;base64,ZGVm';
async function makePair(options = {}, mode = 'text2avatar') {
  const g = generation({ outputs: [firstPng, secondPng], ...options });
  const req = g.request(),
    res = response();
  req.headers['x-avatar-choices'] = '2';
  if (mode === 'photo2avatar')
    req.body = { mode, image: 'data:image/jpeg;base64,YWJj' };
  g.release();
  await g.handler(req, res);
  return { res, stats: g.stats() };
}
test('two free draws share one allowance but only their own original is unlocked', async () => {
  const { openOffer } = require('./unlock-helper.cjs');
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
  for (const mode of ['photo2avatar', 'text2avatar']) {
    const { res, stats } = await makePair(
      { env: { AVATAR_UNLOCK_ENABLED: 'true' } },
      mode,
    );
    assert.equal(res.statusCode, 200);
    assert.deepEqual(stats, { modelCalls: 2, completed: 1, refunded: 0 });
    assert.equal(res.body.image, firstPng + '-watermarked');
    assert.equal(res.body.alternative.image, secondPng + '-watermarked');
    const a = openOffer('user', res.body.offer),
      b = openOffer('user', res.body.alternative.offer);
    assert.equal(a.image, firstPng);
    assert.equal(b.image, secondPng);
    assert.notEqual(a.id, b.id);
    assert.equal(b.secondOf, a.id);
    assert.equal(a.secondOf, undefined);
    assert.throws(() => openOffer('not-the-owner', res.body.alternative.offer));
  }
});
test('a failed, duplicate or oversized alternative never discards a valid first result', async () => {
  for (const outputs of [
    [null, firstPng],
    [firstPng, null],
    [firstPng, firstPng],
    [firstPng, 'x'.repeat(4000000)],
  ]) {
    const { res, stats } = await makePair({ outputs });
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.image, firstPng + '-watermarked');
    assert.equal(res.body.alternative, undefined);
    assert.deepEqual(stats, { modelCalls: 2, completed: 1, refunded: 0 });
  }
  for (const options of [{ fails: true }, { failedWatermark: true }]) {
    const { res, stats } = await makePair(options);
    assert.equal(res.statusCode, 500);
    assert.equal(res.body.image, undefined);
    assert.deepEqual(stats, { modelCalls: 2, completed: 0, refunded: 1 });
  }
});
test('paid, disabled and pre-migration requests never pay for a second model call', async () => {
  for (const options of [
    { isPaid: true },
    { env: { AVATAR_DUAL_PREVIEW: 'false' } },
    { oldSchema: true, env: { AVATAR_UNLOCK_ENABLED: 'true' } },
  ]) {
    const { res, stats } = await makePair(options);
    assert.equal(res.statusCode, 200);
    assert.equal(res.body.alternative, undefined);
    assert.deepEqual(stats, { modelCalls: 1, completed: 1, refunded: 0 });
  }
});
test('selection updates preview download and model attribution without requesting another generation', async () => {
  const usage = { remaining: 1, freeRemaining: 1 };
  const meta = {
    mode: 'text2avatar',
    model: 'gemini-3.1-flash-lite-image',
    fallback: false,
  };
  const page = generationPage({
    before: usage,
    after: usage,
    responses: [
      {
        success: true,
        image: 'first',
        offer: 'one',
        isPaid: false,
        generation: meta,
        alternative: {
          image: 'second',
          offer: 'two',
          generation: {
            ...meta,
            model: 'gemini-2.5-flash-image',
            fallback: true,
          },
        },
      },
    ],
  });
  const initial = await page.generate();
  assert.equal(initial.props.original, undefined);
  assert.equal(initial.props.choices.length, 2);
  initial.props.onChoose(1);
  const second = page.find(page.render(), page.Result);
  assert.equal(second.props.source.variant, 'B');
  second.props.onDownload();
  second.props.onChoose(0);
  page.find(page.render(), page.Result).props.onDownload();
  assert.deepEqual(page.saved, ['second', 'first']);
  assert.equal(page.requests.length, 1);
  assert.equal(
    page.events.filter((e) => e.action === 'avatar_generated').length,
    1,
  );
  assert.deepEqual(
    page.events
      .filter((e) => e.action === 'avatar_download')
      .map((e) => e.params.model_fallback),
    ['yes', 'no'],
  );
});

test('exhausted allowance and balance refresh failures do not discard a delivered preview', async () => {
  for (const refreshFails of [true, false]) {
    const page = generationPage({
      before: { remaining: 1, freeRemaining: 1 },
      after: { remaining: 0, freeRemaining: 0 },
      isPaid: false,
      refreshFails,
    });
    const result = await page.generate();
    assert.ok(result.props.image);
    if (!refreshFails) page.applyExample();
    assert.equal(
      page.find(page.render(), page.Result).props.image,
      result.props.image,
    );
    assert.equal(
      page.events.filter((e) => e.action === 'avatar_generated').length,
      1,
    );
    assert.equal(
      page.events.filter((e) => e.action === 'avatar_usage_refresh_error')
        .length,
      Number(refreshFails),
    );
    assert.ok(!page.events.some((e) => e.action === 'avatar_generation_error'));
  }
});
test('ratings, reasons and photo comparison remain scoped to the selected avatar and never include images', () => {
  const state = [],
    events = [];
  let cursor = 0;
  const models = load('src/lib/avatar-models.ts');
  const Preview = load('src/components/AIGenerator/ResultPreview.tsx', {
    './ImageComparison': { default: () => null },
    '@/styles/Result.module.css': { default: {} },
    '@/lib/avatar-models': models,
    '@/lib/ga': { event: (e) => events.push(e) },
    'next-i18next': { useTranslation: () => ({ t: (k) => k }) },
    'react/jsx-runtime': require('react/jsx-runtime'),
    react: {
      useState(init) {
        const idx = cursor++;
        if (!(idx in state)) state[idx] = init;
        return [
          state[idx],
          (v) => {
            state[idx] = typeof v === 'function' ? v(state[idx]) : v;
          },
        ];
      },
    },
  }).default;
  function buttons(el) {
    if (Array.isArray(el)) return el.flatMap(buttons);
    if (!el?.props) return [];
    return el.type === 'button' ? [el.props] : buttons(el.props.children);
  }
  const action = (selected, key) => {
    cursor = 0;
    const view = Preview({
      image: 'private-preview',
      original: 'private-photo',
      selected,
      paid: false,
      entry: 'photo',
      source: {
        mode: 'photo2avatar',
        fallback: false,
        variant: selected ? 'B' : 'A',
        model: models.lite,
        description: 'private-text',
      },
    });
    return buttons(view).find(
      (b) => b['aria-label'] === key || [b.children].flat().includes(key),
    );
  };
  action(0, 'down').onClick();
  action(0, 'reason.likeness').onClick();
  action(1, 'compare').onClick();
  action(1, 'up').onClick();
  assert.equal(action(0, 'up').disabled, true);
  assert.equal(action(0, 'reason.likeness')['aria-pressed'], true);
  assert.equal(action(1, 'reason.likeness'), undefined);
  assert.deepEqual(
    events.map((e) => [e.action, e.params.avatar_variant]),
    [
      ['avatar_feedback', 'A'],
      ['avatar_feedback_reason', 'A'],
      ['avatar_compare', 'B'],
      ['avatar_feedback', 'B'],
    ],
  );
  assert.doesNotMatch(JSON.stringify(events), /private-/);
});
