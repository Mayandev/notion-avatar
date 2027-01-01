const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');
const { load } = require('./team-helper.cjs');
const studio = load('lib/studio');

function tab(t) {
  const rows = new Map();
  const descriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'sessionStorage',
  );
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    value: {
      getItem: (key) => rows.get(key) ?? null,
      setItem: (key, value) => rows.set(key, value),
      removeItem: (key) => rows.delete(key),
    },
  });
  t.after(() => {
    if (descriptor)
      Object.defineProperty(globalThis, 'sessionStorage', descriptor);
    else delete globalThis.sessionStorage;
  });
  return rows;
}
test('photo handoff restores only the photo and source in this tab, discarding stale or invalid data', (t) => {
  const rows = tab(t);
  const photo = 'data:image/jpeg;base64,QUJD';
  studio.saveDraft(photo, 'style');
  const draft = studio.readDraft();
  assert.equal(draft.photo, photo);
  assert.equal(draft.source, 'style');
  assert.equal(draft.style, undefined);
  rows.set(studio.homePhotoKey, JSON.stringify({ ...draft, style: 'fine' }));
  assert.deepEqual(studio.readDraft(), draft);
  assert.ok(draft.expires <= Date.now() + 1200000);
  rows.set(
    studio.homePhotoKey,
    JSON.stringify({ ...draft, expires: Date.now() - 1 }),
  );
  assert.equal(studio.readDraft(), undefined);
  assert.equal(rows.size, 0);
  studio.saveDraft('https://example.test/name', 'home');
  assert.equal(studio.readDraft(), undefined);
  assert.equal(studio.entryOf('untrusted'), 'direct');
  assert.equal(rows.size, 0);
});
test('transparent PNG preserves white enclosed by ink, black outlines and translucent antialiasing', () => {
  const { clearPaper } = load('lib/avatar-export');
  const pixels = new Uint8ClampedArray(5 * 5 * 4).fill(255);
  const fill = (i, color) => pixels.fill(color, i * 4, i * 4 + 3);
  [6, 7, 8, 11, 13, 16, 17, 18].forEach((i) => fill(i, 0));
  fill(7, 110);
  clearPaper(pixels, 5, 5);
  const at = (i) => Array.from(pixels.slice(i * 4, i * 4 + 4));
  assert.deepEqual(at(4), [0, 0, 0, 0]);
  assert.deepEqual(at(12), [255, 255, 255, 255]);
  assert.deepEqual(at(7), [0, 0, 0, 145]);
  assert.deepEqual(at(8), [0, 0, 0, 255]);
});
test('purchase requires a matching verified checkout and emits no order or session ID, even on reload', async (t) => {
  tab(t);
  const calls = [];
  const checkout = load('lib/checkout', {
    './studio': studio,
    './avatar-models': load('lib/avatar-models'),
    './ga': { event: (e) => calls.push(e) },
  });
  let receipt = { product: 'credits', paid: false };
  const realFetch = global.fetch;
  t.after(() => {
    global.fetch = realFetch;
  });
  global.fetch = async (url, options) => {
    assert.equal(url, '/api/stripe/receipt');
    assert.equal(JSON.parse(options.body).sessionId, 'cs_test_private');
    return { ok: true, json: async () => receipt };
  };
  assert.equal(await checkout.verifyPlan(), undefined);
  checkout.begin('credits', 'cs_test_private', 'style', 4.99);
  assert.equal(await checkout.verifyPlan(), false);
  receipt = {
    ...receipt,
    product: 'monthly',
    paid: true,
    amount: 499,
    currency: 'usd',
  };
  assert.equal(await checkout.verifyPlan(), false);
  receipt.product = 'credits';
  assert.equal(await checkout.verifyPlan(), true);
  await checkout.verifyPlan();
  checkout.begin('avatar', 'private-order', 'home', 0.99);
  assert.equal(checkout.pending().avatarCents, 99);
  checkout.purchase('avatar', 'different-order', 99);
  checkout.purchase('team', 'private-order', 999);
  checkout.purchase('avatar', 'private-order', 99);
  checkout.purchase('avatar', 'private-order', 99);
  const sales = calls.filter((c) => c.action === 'purchase');
  assert.deepEqual(
    sales.map((c) => [c.params.value, c.params.currency, c.params.entry]),
    [
      [4.99, 'USD', 'style'],
      [0.99, 'USD', 'home'],
    ],
  );
  assert.notEqual(
    sales[0].params.transaction_id,
    sales[1].params.transaction_id,
  );
  assert.doesNotMatch(JSON.stringify(calls), /private|cs_test/);
});
test('plan receipt uses only server-side Stripe details for the authenticated owner', async () => {
  let user = null,
    reads = 0;
  const session = {
    payment_status: 'paid',
    amount_total: 499,
    currency: 'usd',
    metadata: { user_id: 'owner', price_type: 'credits' },
  };
  const handler = load('pages/api/stripe/receipt', {
    stripe: {
      default: class {
        constructor() {
          this.checkout = {
            sessions: {
              retrieve: async () => {
                reads++;
                return session;
              },
            },
          };
        }
      },
    },
    '@/lib/supabase/server': {
      createClient: () => ({
        auth: { getUser: async () => ({ data: { user } }) },
      }),
    },
  }).default;
  async function request(sessionId = 'cs_test_1234567890123') {
    const res = {
      code: 200,
      setHeader(name, value) {
        assert.equal(name, 'Cache-Control');
        assert.match(value, /no-store/);
      },
      status(code) {
        this.code = code;
        return this;
      },
      end() {
        return this.code;
      },
      json(body) {
        return body;
      },
    };
    return handler(
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { sessionId, paid: true, amount: 1 },
      },
      res,
    );
  }
  assert.equal(await request('bad'), 400);
  assert.equal(await request(), 401);
  assert.equal(reads, 0);
  user = { id: 'other' };
  assert.equal(await request(), 404);
  user = { id: 'owner' };
  session.payment_status = 'unpaid';
  assert.deepEqual(await request(), { paid: false });
  session.payment_status = 'paid';
  assert.deepEqual(await request(), {
    paid: true,
    product: 'credits',
    amount: 499,
    currency: 'usd',
  });
  session.metadata.price_type = 'avatar';
  assert.equal(await request(), 404);
});
test('all guides and export actions have ten localized versions with unique sitemap entries', () => {
  const sitemap = fs.readFileSync('public/sitemap.xml', 'utf8');
  const english = require('../public/locales/en/studio.json');
  for (const loc of [
    'en',
    'zh',
    'zh-TW',
    'ja',
    'ko',
    'es',
    'pt',
    'fr',
    'de',
    'ru',
  ]) {
    const dict = JSON.parse(
      fs.readFileSync('public/locales/' + loc + '/studio.json', 'utf8'),
    );
    assert.deepEqual(Object.keys(dict).sort(), Object.keys(english).sort());
    assert.deepEqual(
      Object.keys(dict.reason).sort(),
      Object.keys(english.reason).sort(),
    );
    assert.match(dict.unlockChoice, /{{name}}/);
    const common = JSON.parse(
      fs.readFileSync('public/locales/' + loc + '/common.json', 'utf8'),
    );
    const { AVATAR_PRICE_CENTS } = require('./unlock-helper.cjs');
    for (const label of [dict.unlockChoice, common.ai.downloadUpgrade.buy]) {
      assert.equal(
        label.match(/\d+[.,]\d{2}/)?.[0].replace(',', '.'),
        (AVATAR_PRICE_CENTS / 100).toFixed(2),
        loc + ' ' + label,
      );
    }
    const team = JSON.parse(
      fs.readFileSync('public/locales/' + loc + '/team.json', 'utf8'),
    );
    for (const k of ['casePhotos', 'caseAvatars', 'caseHeading', 'caseNote'])
      assert.ok(team[k]?.trim(), loc + ' ' + k);
    assert.equal(
      new Set(Object.keys(studio.guides).map((k) => dict[k].heading)).size,
      4,
    );
    for (const [key, slug] of Object.entries(studio.guides)) {
      assert.deepEqual(Object.keys(dict[key]), Object.keys(english[key]));
      const path =
        'https://notion-avatar.app/' + (loc === 'en' ? '' : loc + '/') + slug;
      assert.equal(sitemap.split('<loc>' + path + '</loc>').length, 2, path);
      assert.equal(
        sitemap.split('hreflang="' + loc + '" href="' + path + '"').length,
        11,
        path,
      );
    }
  }
});

test('text replaces photo in the tab and malformed, stale or ambiguous drafts are rejected', (t) => {
  const rows = tab(t);
  const photo = 'data:image/jpeg;base64,QUJD';
  studio.saveDraft(photo, 'home');
  studio.saveTextDraft('  眼镜和耳机  ', 'style');
  const draft = studio.readDraft();
  assert.deepEqual(draft, {
    mode: 'text2avatar',
    description: '  眼镜和耳机  ',
    source: 'style',
    expires: draft.expires,
  });
  assert.equal(rows.size, 1);
  for (const override of [
    { description: ' ' },
    { description: 'a'.repeat(1001) },
    { description: [] },
    { photo },
    { expires: Date.now() - 1 },
    { expires: Date.now() + 3600000 },
  ]) {
    rows.set(studio.homePhotoKey, JSON.stringify({ ...draft, ...override }));
    assert.equal(studio.readDraft(), undefined);
    assert.equal(rows.size, 0);
  }
});

test('checkout restores only approved model fields for the verified purchase in this tab', (t) => {
  const rows = tab(t),
    calls = [];
  const models = load('lib/avatar-models');
  const checkout = load('lib/checkout', {
    './studio': studio,
    './avatar-models': models,
    './ga': { event: (e) => calls.push(e) },
  });
  const source = {
    mode: 'photo2avatar',
    model: models.lite,
    fallback: false,
    description: 'private-prompt',
    image: 'private-photo',
  };
  checkout.begin('avatar', 'private-order', 'home', 0.99, source);
  assert.doesNotMatch(
    [...rows.values()].join(''),
    /private-prompt|private-photo/,
  );
  checkout.purchase('avatar', 'mismatch', 99);
  checkout.purchase('avatar', 'private-order', 99);
  checkout.purchase('avatar', 'private-order', 99);
  assert.deepEqual(
    calls.map((c) => c.action),
    ['begin_checkout', 'purchase'],
  );
  for (const { params } of calls) {
    assert.equal(params.avatar_model, models.lite);
    assert.equal(params.mode, 'photo2avatar');
    assert.equal(params.model_fallback, 'no');
  }
  checkout.begin('credits', 'private-order-2', 'direct', 4.99, source);
  const row = checkout.pending();
  row.source.model = 'private-tampered';
  rows.set('avatar:checkout', JSON.stringify(row));
  checkout.purchase('credits', 'private-order-2', 499);
  assert.equal(calls.at(-1).params.avatar_model, undefined);
  assert.doesNotMatch(JSON.stringify(calls), /private-/);
});
