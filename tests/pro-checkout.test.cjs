const { test } = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./team-helper.cjs');

test('all locales offer monthly Pro and credits without an annual upsell', () => {
  for (const locale of require('../next-i18next.config').i18n.locales) {
    const { ai, pricing } = require('../public/locales/' +
      locale +
      '/common.json');
    assert.equal(ai.pricing.proPrice, '$7.99');
    assert.equal(pricing.plans.pro.price, '$7.99');
    assert.equal(pricing.upgradeModal.proPrice, '$7.99');
    assert.equal(pricing.upgradeModal.creditPackPrice, '$4.99');
    assert.equal(pricing.toggle, undefined);
    assert.doesNotMatch(JSON.stringify(pricing), /yearly|79\.99|6\.67/i);
  }
});

test('new subscriptions are $7.99 monthly, retired yearly checkout is rejected and credits stay one-time', async (t) => {
  const env = {
    STRIPE_MONTHLY_PRICE_ID: 'price_month',
    STRIPE_YEARLY_PRICE_ID: 'price_old_year',
    STRIPE_CREDITS_PRICE_ID: 'price_credits',
    STRIPE_SECRET_KEY: 'sk_test_fixture',
  };
  for (const [name, value] of Object.entries(env)) {
    const old = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (old === undefined) delete process.env[name];
      else process.env[name] = old;
    });
  }
  const price = {
    currency: 'usd',
    active: true,
    unit_amount: 999,
    product: 'prod_pro',
    billing_scheme: 'per_unit',
    recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' },
    tax_behavior: 'unspecified',
  };
  const sessions = [];
  let priceReads = 0;
  const stripe = {
    prices: {
      retrieve(id) {
        priceReads++;
        assert.equal(id, 'price_month');
        return price;
      },
    },
    customers: { retrieve: () => ({ id: 'cus' }) },
    checkout: {
      sessions: {
        create(options) {
          sessions.push(options);
          return {
            id: 'cs_test',
            url: 'https://checkout.stripe.com/fixture',
            amount_total: options.mode === 'subscription' ? 799 : 499,
            currency: 'usd',
          };
        },
      },
    },
  };
  const db = {
    auth: { getUser: () => ({ data: { user: { id: 'owner' } } }) },
    from: () => db,
    select: () => db,
    eq: () => db,
    single: () => ({ data: { stripe_customer_id: 'cus' } }),
  };
  const handler = load('pages/api/stripe/create-checkout', {
    stripe: {
      default: class {
        constructor() {
          return stripe;
        }
      },
    },
    '@/lib/supabase/server': { createClient: () => db },
  }).default;
  const send = (priceType) =>
    handler(
      {
        method: 'POST',
        body: {
          priceType,
          locale: 'zh',
          amount: 1,
          price: 'price_old_year',
          interval: 'year',
        },
      },
      {
        setHeader() {},
        status(status) {
          return { json: (data) => ({ status, data }) };
        },
      },
    );
  assert.equal((await send('yearly')).status, 400);
  assert.equal(priceReads, 0);
  assert.equal(sessions.length, 0);
  const started = await send('monthly');
  assert.equal(started.status, 200);
  assert.equal(started.data.amount, 799);
  assert.equal(sessions[0].mode, 'subscription');
  assert.equal(sessions[0].metadata.price_type, 'monthly');
  assert.equal(sessions[0].subscription_data.metadata.user_id, 'owner');
  assert.deepEqual(sessions[0].line_items, [
    {
      quantity: 1,
      price_data: {
        product: 'prod_pro',
        currency: 'usd',
        unit_amount: 799,
        recurring: { interval: 'month' },
        tax_behavior: 'unspecified',
      },
    },
  ]);
  price.unit_amount = 799;
  assert.equal((await send('monthly')).status, 200);
  assert.deepEqual(sessions[1].line_items, [
    { price: 'price_month', quantity: 1 },
  ]);
  price.recurring.interval = 'year';
  const log = t.mock.method(console, 'error', () => {});
  assert.equal((await send('monthly')).status, 500);
  log.mock.restore();
  assert.equal(sessions.length, 2);
  assert.equal((await send('credits')).status, 200);
  assert.equal(sessions[2].mode, 'payment');
  assert.deepEqual(sessions[2].line_items, [
    { price: 'price_credits', quantity: 1 },
  ]);
  assert.equal(sessions[2].subscription_data, undefined);
  assert.equal(priceReads, 3);
});
