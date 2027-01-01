const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { Readable } = require('node:stream');
const ts = require('typescript');
const Stripe = require('stripe');
const { PGlite } = require('@electric-sql/pglite');

const secret = 'whsec_fixture';
const compiled = ts.transpileModule(
  fs.readFileSync('src/pages/api/stripe/webhook.ts', 'utf8'),
  {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  },
).outputText;

function fixture() {
  const stripe = new Stripe('sk_test_fixture');
  const ctx = {
    calls: [],
    error: null,
    data: [{ id: 'row' }],
    subscription: {
      status: 'active',
      metadata: {},
      cancel_at_period_end: false,
      items: {
        data: [
          {
            price: { recurring: { interval: 'year' } },
            current_period_start: 1797324495,
            current_period_end: 1800002895,
          },
        ],
      },
    },
  };
  stripe.subscriptions.retrieve = async (id) => {
    assert.equal(id, 'sub_fixture');
    return ctx.subscription;
  };
  const db = {
    from(table) {
      if (table === 'avatar_unlocks' || table === 'team_orders')
        return {
          update(row) {
            const filters = {};
            return {
              eq(k, v) {
                filters[k] = v;
                return this;
              },
              select() {
                return this;
              },
              single() {
                ctx.calls.push({ table, row, filters });
                return ctx;
              },
            };
          },
        };
      return {
        upsert(row, options) {
          ctx.calls.push({ table, row, options });
          return ctx;
        },
        update(row) {
          return {
            eq(column, id) {
              ctx.calls.push({ table, row, column, id });
              return { select: () => ctx };
            },
          };
        },
      };
    },
  };
  const exports = {};
  vm.runInNewContext(compiled, {
    exports,
    Buffer,
    process: { env: { STRIPE_WEBHOOK_SECRET: secret } },
    console: { error() {} },
    require(name) {
      if (name === '@/lib/team-payment')
        return { settleTeam: require('./team-helper.cjs').settleTeam };
      if (name === '@/lib/unlock')
        return { settleUnlock: require('./unlock-helper.cjs').settleUnlock };
      if (name === 'stripe')
        return {
          default: function () {
            return stripe;
          },
        };
      assert.equal(name, '@/lib/supabase/server');
      return { createServiceClient: () => db };
    },
  });
  ctx.send = async (type, object, bad = false) => {
    const payload = JSON.stringify({ type, data: { object } });
    const signature = stripe.webhooks.generateTestHeaderString({
      payload,
      secret: bad ? 'other' : secret,
    });
    const req = Object.assign(Readable.from([Buffer.from(payload)]), {
      method: 'POST',
      headers: { 'stripe-signature': signature },
    });
    return exports.default(req, {
      status(code) {
        return { json: () => code };
      },
    });
  };
  return ctx;
}

test('signed checkout, renewal and stale failure use the current Stripe period', async () => {
  const f = fixture();
  const session = {
    payment_status: 'paid',
    metadata: { user_id: 'user', price_type: 'yearly' },
    subscription: 'sub_fixture',
  };
  assert.equal(await f.send('checkout.session.completed', session, true), 400);
  assert.equal(f.calls.length, 0);
  assert.equal(await f.send('checkout.session.completed', session), 200);
  assert.equal(f.calls[0].row.user_id, 'user');
  assert.equal(f.calls[0].row.plan_type, 'yearly');
  assert.equal(f.calls[0].row.current_period_end, '2027-01-15T08:48:15.000Z');
  assert.equal(
    await f.send('invoice.paid', {
      parent: { subscription_details: { subscription: 'sub_fixture' } },
    }),
    200,
  );
  assert.equal(f.calls[1].column, 'stripe_subscription_id');
  assert.equal(
    await f.send('invoice.payment_failed', { subscription: 'sub_fixture' }),
    200,
  );
  assert.equal(f.calls[2].row.status, 'active');
  f.data = [];
  assert.equal(
    await f.send('invoice.paid', { subscription: 'sub_fixture' }),
    500,
  );
  f.subscription.status = 'canceled';
  assert.equal(
    await f.send('customer.subscription.deleted', { id: 'sub_fixture' }),
    200,
  );
  assert.equal(f.calls.at(-1).row.plan_type, 'free');
  assert.equal(f.calls.at(-1).id, 'sub_fixture');
});

test('failed writes retry and unpaid sessions grant nothing', async () => {
  const f = fixture();
  const session = {
    metadata: { user_id: 'u', price_type: 'credits' },
    payment_status: 'unpaid',
    payment_intent: 'pi_1',
  };
  assert.equal(await f.send('checkout.session.completed', session), 200);
  assert.equal(f.calls.length, 0);
  f.error = { code: 'STORE_ERROR' };
  session.payment_status = 'paid';
  assert.equal(await f.send('checkout.session.completed', session), 500);
  assert.equal(
    await f.send('customer.subscription.updated', { id: 'sub_fixture' }),
    500,
  );
});

test('duplicate delivery cannot refill used credits or duplicate resources', async () => {
  const db = new PGlite();
  try {
    await db.exec(
      'CREATE TABLE credit_packages(stripe_payment_intent_id text, credits_remaining int); CREATE TABLE resource_purchases(stripe_payment_intent_id text);',
    );
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20261216090000_stripe_payment_deduplication.sql',
        'utf8',
      ),
    );
    const f = fixture();
    for (const type of ['credits', 'resource-pack']) {
      const session = {
        metadata: {
          user_id: 'u',
          price_type: type,
          resource_pack_id: 'design-pack',
        },
        payment_status: 'paid',
        payment_intent: 'pi_' + type,
      };
      for (let i = 0; i < 2; i++) {
        assert.equal(await f.send('checkout.session.completed', session), 200);
        const { table, row, options } = f.calls.at(-1);
        assert.equal(options.ignoreDuplicates, true);
        const credit = table === 'credit_packages';
        await db.query(
          `INSERT INTO ${table} VALUES ($1${
            credit ? ', $2' : ''
          }) ON CONFLICT (${options.onConflict}) DO NOTHING`,
          credit
            ? [row.stripe_payment_intent_id, row.credits_remaining]
            : [row.stripe_payment_intent_id],
        );
        if (!i && credit)
          await db.exec('UPDATE credit_packages SET credits_remaining=7');
      }
    }
    assert.deepEqual(
      (await db.query('SELECT credits_remaining FROM credit_packages')).rows,
      [{ credits_remaining: 7 }],
    );
    assert.equal(
      (await db.query('SELECT * FROM resource_purchases')).rows.length,
      1,
    );
  } finally {
    await db.close();
  }
});

test('signed one-off webhook settles only paid avatar orders and retries failed writes', async () => {
  const f = fixture();
  const session = {
    id: 'cs_one',
    created: 1700000000,
    mode: 'payment',
    payment_intent: 'pi_one',
    amount_total: 199,
    currency: 'usd',
    metadata: { price_type: 'avatar', avatar_id: 'image', user_id: 'owner' },
  };
  const send = () => f.send('checkout.session.completed', session);
  session.payment_status = 'unpaid';
  assert.equal(await send(), 200);
  assert.equal(f.calls.length, 0);
  session.payment_status = 'paid';
  f.error = new Error('database offline');
  assert.equal(await send(), 500);
  f.error = null;
  assert.equal(await send(), 200);
  assert.equal(f.calls[1].table, 'avatar_unlocks');
  assert.deepEqual(f.calls[1].filters, {
    id: 'image',
    user_id: 'owner',
    session_id: 'cs_one',
  });
});

test('new avatar webhook requires the agreed discounted price', async () => {
  const f = fixture();
  const session = {
    id: 'cs_discount',
    created: 1700000000,
    mode: 'payment',
    payment_intent: 'pi_discount',
    payment_status: 'paid',
    amount_total: 98,
    currency: 'usd',
    metadata: {
      price_type: 'avatar',
      avatar_id: 'avatar',
      user_id: 'owner',
      price_cents: '99',
    },
  };
  const send = () => f.send('checkout.session.completed', session);
  assert.equal(await send(), 500);
  assert.equal(f.calls.length, 0);
  session.amount_total = 99;
  assert.equal(await send(), 200);
  assert.equal(f.calls[0].filters.session_id, session.id);
});

test('team webhook matches the paid amount, session, owner, group size and order', async () => {
  const f = fixture();
  f.data = { paid_at: new Date().toISOString() };
  const order = {
    id: 'cs_team',
    mode: 'payment',
    metadata: {
      user_id: 'owner',
      price_type: 'team',
      members: '6',
      team_id: 'team1',
    },
    payment_status: 'unpaid',
    payment_intent: 'pi_team',
    amount_total: 999,
    currency: 'usd',
  };
  const send = () => f.send('checkout.session.completed', order);
  assert.equal(await send(), 200);
  order.payment_status = 'paid';
  assert.equal(await send(), 500);
  assert.equal(f.calls.length, 0);
  order.amount_total = 1999;
  assert.equal(await send(), 200);
  assert.equal(f.calls[0].table, 'team_orders');
  assert.deepEqual(f.calls[0].filters, {
    id: 'team1',
    user_id: 'owner',
    members: 6,
    session_id: 'cs_team',
    amount: 1999,
  });
  assert.equal(f.calls[0].row.payment_intent, 'pi_team');
  order.amount_total = 499;
  assert.equal(await send(), 500);
  order.metadata.members = '5';
  for (const amount of [499, 999]) {
    order.amount_total = amount;
    assert.equal(await send(), 200);
    assert.equal(f.calls.at(-1).filters.amount, amount);
  }
});
