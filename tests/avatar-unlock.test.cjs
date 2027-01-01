const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('crypto');
const fs = require('fs');
const ts = require('typescript');
const unlock = require('./unlock-helper.cjs');
const { PGlite } = require('@electric-sql/pglite');
process.env.SUPABASE_SERVICE_ROLE_KEY = 'fixture';
const owner = randomUUID(),
  id = randomUUID(),
  image = 'data:image/png;base64,YWJj';
const offer = unlock.sealOffer(owner, id, image);
test('offer is authenticated and bound to the signed-in owner', () => {
  assert.equal(unlock.openOffer(owner, offer).image, image);
  assert.throws(() => unlock.openOffer('other', offer));
  assert.throws(() => unlock.openOffer(owner, 'AAAA' + offer.slice(4)));
});
const usage = id;
for (const variant of ['A', 'B'])
  test(`choice ${variant} uses one Stripe session, owner-only recovery and replay-safe settlement`, async () => {
    const second = variant === 'B';
    const id = second ? randomUUID() : usage;
    const image = second
      ? 'data:image/png;base64,ZGVm'
      : 'data:image/png;base64,YWJj';
    const offer = unlock.sealOffer(
      owner,
      id,
      image,
      second ? usage : undefined,
    );
    let row,
      session,
      creates = 0,
      user = { id: owner };
    const db = {
      from(table) {
        assert.equal(table, 'avatar_unlocks');
        const filters = {};
        let patch;
        function select() {
          return Object.keys(filters).every((k) => row?.[k] === filters[k])
            ? row
            : null;
        }
        return {
          upsert(data) {
            row ||= { ...data, created_at: new Date().toISOString() };
            return {};
          },
          update(data) {
            patch = data;
            return this;
          },
          eq(k, v) {
            filters[k] = v;
            return this;
          },
          select() {
            return this;
          },
          maybeSingle() {
            return { data: select() };
          },
          single() {
            const data = select();
            if (data && patch) Object.assign(data, patch);
            return { data };
          },
        };
      },
    };
    const sessions = {
      create(opts, options) {
        creates++;
        assert.equal(opts.line_items[0].price_data.unit_amount, 99);
        assert.equal(options.idempotencyKey, 'avatar-' + id);
        session = {
          ...opts,
          id: 'cs_fixture',
          amount_total: opts.line_items[0].price_data.unit_amount,
          currency: opts.line_items[0].price_data.currency,
          created: Math.floor(Date.now() / 1000),
          url: 'https://checkout.stripe.com/fixture',
          status: 'open',
          payment_status: 'unpaid',
        };
        return session;
      },
      retrieve(key) {
        assert.equal(key, session.id);
        return session;
      },
    };
    const imports = {
      stripe: {
        default: class {
          checkout = { sessions };
        },
      },
      '@/lib/unlock': unlock,
      '@/lib/watermark': { addWatermark: () => 'preview' },
      '@/lib/supabase/server': {
        createServiceClient: () => db,
        createClient: () => ({ auth: { getUser: () => ({ data: { user } }) } }),
      },
    };
    const env = { AVATAR_UNLOCK_ENABLED: 'true' };
    const api = {};
    const code = ts.transpileModule(
      fs.readFileSync('src/pages/api/stripe/avatar.ts', 'utf8'),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          target: ts.ScriptTarget.ES2020,
        },
      },
    ).outputText;
    new Function('exports', 'require', 'process', code)(
      api,
      (n) => imports[n],
      {
        env,
      },
    );
    const send = (body) =>
      api.default(
        {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body,
        },
        {
          setHeader() {},
          status(n) {
            return { end: () => n };
          },
          json: (data) => data,
        },
      );
    const buy = { checkout: true, offer, amount: 1 };
    const started = await send(buy);
    assert.equal(started.url, session.url);
    assert.equal(started.amount, 99);
    assert.equal(session.metadata.price_cents, '99');
    assert.equal((await send(buy)).url, session.url);
    assert.equal(creates, 1);
    assert.equal(row.second_of, second ? usage : undefined);
    assert.equal(row.id, id);
    assert.equal(session.metadata.avatar_id, id);
    assert.ok(session.cancel_url.endsWith('?preview=' + id));
    assert.ok(session.success_url.endsWith('?unlock=' + id));
    if (second) assert.equal(await send({ order: usage }), 404);
    assert.equal((await send({ order: id })).image, 'preview');
    user = { id: randomUUID() };
    assert.equal(await send({ order: id }), 404);
    assert.equal(await send(buy), 400);
    user = { id: owner };
    Object.assign(session, {
      payment_status: 'paid',
      payment_intent: 'pi',
    });
    for (const change of [
      { amount_total: 98 },
      { amount_total: 199 },
      { metadata: { ...session.metadata, price_cents: '1' } },
      { currency: 'eur' },
      { id: 'other' },
      { metadata: { ...session.metadata, user_id: 'other' } },
    ])
      await assert.rejects(unlock.settleUnlock(db, { ...session, ...change }));
    assert.ok(!row.paid_at);
    env.AVATAR_UNLOCK_ENABLED = 'false';
    assert.equal((await send({ order: id })).image, image);
    const first = row.paid_at;
    await unlock.settleUnlock(db, session);
    assert.equal(row.paid_at, first);
    assert.equal(await send(buy), 403);
    user = null;
    assert.equal(await send({ order: id }), 401);
  });
test('migration isolates orders and deletes abandoned images', async () => {
  const db = new PGlite();
  try {
    await db.exec(`create schema auth; create table auth.users(id uuid primary key);
 create table public.usage_records(id uuid primary key);
 create role anon; create role authenticated; create role service_role;
 create schema cron; create table cron.jobs(sql text);
 create function cron.schedule(text,text,text) returns void language sql as 'insert into cron.jobs values ($3)';
 insert into auth.users values ('${owner}'); insert into usage_records values ('${id}');`);
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20261217090000_avatar_unlocks.sql',
        'utf8',
      ),
    );
    await db.exec(
      `insert into avatar_unlocks(id,user_id,image,created_at) values ('${id}','${owner}','data',now()-interval '50 hours'); set role authenticated;`,
    );
    await assert.rejects(db.query('select image from avatar_unlocks'));
    await db.exec('reset role');
    await db.exec((await db.query('select sql from cron.jobs')).rows[0].sql);
    assert.equal(
      (await db.query('select * from avatar_unlocks')).rows.length,
      0,
    );
    await db.exec(
      `insert into avatar_unlocks(id,user_id,image) values ('${id}','${owner}','data');`,
    );
    const settle = () =>
      db.query('update avatar_unlocks set paid_at=now() returning paid_at');
    const first = await settle();
    assert.deepEqual((await settle()).rows, first.rows);
    await db.exec(
      fs.readFileSync(
        'supabase/migrations/20261230090000_avatar_choices.sql',
        'utf8',
      ),
    );
    const second = randomUUID();
    const insert = (other, parent = id) =>
      db.query(
        "insert into avatar_unlocks(id,user_id,image,second_of) values ($1,$2,'second',$3)",
        [other, owner, parent],
      );
    await insert(second);
    const orders = (
      await db.query(
        'select id, paid_at,usage_id from avatar_unlocks order by paid_at nulls last',
      )
    ).rows;
    assert.deepEqual(
      orders.map((o) => o.usage_id),
      [id, id],
    );
    assert.equal(orders[1].paid_at, null);
    assert.equal(orders[1].id, second);
    assert.deepEqual(orders[0].paid_at, first.rows[0].paid_at);
    await assert.rejects(insert(randomUUID()));
    await assert.rejects(insert(randomUUID(), randomUUID()));
    await db.exec('delete from avatar_unlocks where paid_at is not null');
    assert.equal(
      (await db.query('select id from avatar_unlocks')).rows[0].id,
      second,
    );
    await db.exec('delete from usage_records');
    assert.equal(
      (await db.query('select id from avatar_unlocks')).rows.length,
      0,
    );
  } finally {
    await db.close();
  }
});
